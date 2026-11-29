// Structured desk items (server/src/desk/items.ts, docs/desk-items.md): the schemas and caps,
// the studio making JSON for every interactive kind (with a scripted LLM), the same safety check,
// "Remake for this app", and HTML items from before still served in the sandbox as they were.

import { beforeEach, describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { openDb, type DB } from "../src/db.js";
import { config } from "../src/config.js";
import { createSession, registerAuth } from "../src/auth.js";
import { CompanionProfile, saveProfile } from "../src/settings.js";
import { KINDS, SANDBOX_CSP, Studio } from "../src/desk/studio.js";
import { registerRoutes } from "../src/routes.js";
import { CAPS, cleanSvg, isStructured, itemTexts, outSchema, parseOut, rowsOf, STRUCTURED_KINDS, type StructuredKind, wordSearch } from "../src/desk/items.js";
import type { CallOpts, LLM } from "../src/llm.js";
import type { SafetyChecker } from "../src/safety/check.js";
import type { OutputVerdict } from "../src/safety/types.js";

const text = (t: string) => ({
  id: "m", type: "message", role: "assistant", model: "m", stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: t, citations: null }],
}) as unknown as Anthropic.Message;

class MarkerSafety implements SafetyChecker {
  read: string[] = [];
  async checkInput() { return { level: "none" as const, categories: [], parentSummary: "", steer: "", source: "rules" as const }; }
  async checkOutput(t: string): Promise<OutputVerdict> {
    this.read.push(t);
    return t.includes("FORBIDDEN") ? { ok: false, categories: ["grown_up_content"], reason: "marker" } : { ok: true, categories: [], reason: "" };
  }
}

const PIC = '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#D9A3E0"/></svg>';
/** A good answer per kind, as Pip would fill the schema in. */
export const SAMPLES: Record<StructuredKind, unknown> = {
  quiz: { intro: "Ten on the Victorians", questions: [{ q: "Who was queen?", choices: ["Victoria", "Anne"], answer: 0, explain: "Victoria reigned 1837–1901." }] },
  flashcards: { cards: [{ front: "Nucleus", back: "Holds the DNA" }, { front: "Ribosome", back: "Makes proteins" }] },
  timer: { phases: [{ label: "Focus", minutes: 25, kind: "focus" }, { label: "Break", minutes: 5, kind: "break" }], rounds: 4, tip: "You've got this." },
  timeline: { events: [{ when: "1837", what: "Victoria crowned", detail: "Aged 18." }] },
  slides: { slides: [{ title: "1851", body: "- The Great Exhibition", svg: PIC }] },
  adventure: { start: "a", nodes: [{ id: "a", text: "A door.", choices: [{ label: "Open it", to: "b" }, { label: "Nowhere", to: "zz" }] }, { id: "b", text: "Home. The end.", choices: [] }] },
  comic: { panels: [{ svg: PIC, caption: "Morning", bubbles: [{ who: "Mia", text: "Hello!" }] }] },
  poster: { headline: "Save water", tagline: "Every drop", body: "Turn the tap off.", points: ["Short showers"], svg: "" },
  card: { front: "Happy birthday", svg: PIC, message: "Have a lovely day!", from: "Pip" },
  palette: { swatches: [{ name: "Plum", hex: "#1c1219", note: "Backgrounds" }, { name: "Lilac", hex: "d9a3e0", note: "Accents" }, { name: "Nope", hex: "purple", note: "" }] },
  game: { template: "memory", intro: "Match them", pairs: [{ a: "H", b: "Hydrogen" }, { a: "O", b: "Oxygen" }, { a: "C", b: "Carbon" }], words: [{ word: "stray", hint: "" }], buckets: [], statements: [] },
};

describe("the schemas", () => {
  it("covers every interactive kind and is what structured outputs accept", () => {
    const interactive = Object.entries(KINDS).filter(([, k]) => k.format === "json").map(([n]) => n).sort();
    expect(interactive).toEqual([...STRUCTURED_KINDS].sort());
    const strict = (s: Record<string, unknown>): void => {
      if (s.type === "object") {
        expect(s.additionalProperties).toBe(false);
        expect(Object.keys(s.properties as object).sort()).toEqual([...(s.required as string[])].sort());
        for (const v of Object.values(s.properties as Record<string, Record<string, unknown>>)) strict(v);
      }
      if (s.type === "array") strict(s.items as Record<string, unknown>);
    };
    for (const k of STRUCTURED_KINDS) strict(outSchema(k));
    expect(isStructured("story")).toBe(false);
    expect(isStructured("constructor")).toBe(false);
  });

  it("caps lengths and counts, and drops what can't work", () => {
    const many = Array.from({ length: 45 }, (_, i) => ({ q: `Q${i} ${"x".repeat(400)}`, choices: ["a", "b"], answer: 1, explain: "" }));
    const bad = [{ q: "Only one choice", choices: ["a"], answer: 0, explain: "" }, { q: "Answer out of range", choices: ["a", "b"], answer: 4, explain: "" }];
    const out = parseOut("quiz", { title: "T".repeat(200), summary: "s", data: { intro: "", questions: [...bad.slice(0, 1), ...many] } });
    const qs = (out.data as unknown as { questions: { q: string }[] }).questions;
    expect(qs).toHaveLength(CAPS.questions - 1); // capped at 30, then the broken one dropped
    expect(qs[0].q.length).toBe(300);
    expect(out.title.length).toBe(80);
    expect(out.data).toMatchObject({ type: "quiz", v: 1 });
    expect(() => parseOut("quiz", { title: "t", summary: "s", data: { intro: "", questions: bad } })).toThrow(/without any questions/);
    const pal = parseOut("palette", { title: "t", summary: "s", data: SAMPLES.palette }).data as unknown as { swatches: { hex: string }[] };
    expect(pal.swatches.map((s) => s.hex)).toEqual(["#1C1219", "#D9A3E0"]);
    const adv = parseOut("adventure", { title: "t", summary: "s", data: SAMPLES.adventure }).data as unknown as { nodes: { choices: unknown[] }[] };
    expect(adv.nodes[0].choices).toHaveLength(1); // the choice to a node that isn't there went
    const game = parseOut("game", { title: "t", summary: "s", data: SAMPLES.game }).data as unknown as { words: unknown[]; pairs: unknown[] };
    expect(game.words).toEqual([]); // only the chosen template's list is kept
    expect(game.pairs).toHaveLength(3);
  });

  it("keeps a drawing only when nothing in it can run or reach out", () => {
    expect(cleanSvg(PIC)).toBe(PIC);
    expect(cleanSvg('<svg><a href="#x"><rect/></a></svg>')).not.toBe("");
    for (const bad of [
      '<svg><script>alert(1)</script></svg>', '<svg onload="x()"></svg>', '<svg><image href="https://x/y.png"/></svg>',
      '<svg><rect fill="url(https://x/f)"/></svg>', '<svg><foreignObject><p>hi</p></foreignObject></svg>',
      '<svg><a href="javascript:x()">x</a></svg>', '<svg><style>@import "https://x";</style></svg>', "<p>not svg</p>",
      '<svg><use href="https://x/s.svg#a"/></svg>',
    ]) expect(cleanSvg(bad)).toBe("");
  });

  it("makes word search grids in code, with every kept word in it", () => {
    let seed = 1;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const { grid, placed } = wordSearch(["PLANET", "COMET", "ORBIT", "STAR"], rand);
    expect(grid.length).toBe(8);
    expect(grid.every((r) => r.length === 8 && /^[A-Z]+$/.test(r))).toBe(true);
    const lines = [...grid, ...grid[0].split("").map((_, c) => grid.map((r) => r[c]).join(""))];
    for (let s = 0; s < 8; s++) lines.push(grid.map((r, i) => r[i + s] ?? "").join(""), grid.map((r, i) => r[i - s] ?? "").join(""));
    for (const w of placed) expect(lines.some((l) => l.includes(w))).toBe(true);
    const out = parseOut("game", { title: "t", summary: "s", data: { template: "wordsearch", intro: "", pairs: [], words: ["planet", "comet", "orbit", "x1"].map((word) => ({ word, hint: "" })), buckets: [], statements: [] } }, rand);
    expect((out.data as unknown as { words: { word: string }[] }).words.map((w) => w.word).sort()).toEqual(["COMET", "ORBIT", "PLANET"]);
  });

  it("reads every shown word for the safety check, but not ids or colours", () => {
    const t = itemTexts(parseOut("adventure", { title: "t", summary: "s", data: SAMPLES.adventure }).data).join("\n");
    expect(t).toContain("Open it");
    expect(t).not.toMatch(/\badventure\b/);
    expect(itemTexts({ type: "comic", panels: [{ svg: '<svg><text>Boo FORBIDDEN</text></svg>', caption: "" }] }).join(" ")).toContain("FORBIDDEN");
    expect(rowsOf(parseOut("quiz", { title: "t", summary: "s", data: SAMPLES.quiz }).data)).toEqual([["Who was queen?", "Victoria"]]);
  });
});

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
  saveProfile(db, CompanionProfile.parse({ name: "Pip", setupDone: true }));
});

function studioWith(answers: unknown[], safety: SafetyChecker = new MarkerSafety()) {
  const items: { id: string; kind: string; format: string; content: string; title: string }[] = [];
  const calls: CallOpts[] = [];
  const desk = {
    setStatus: async () => undefined,
    create: async (i: { content: string; title: string; format: string; kind: string }) => {
      items.push({ id: `d${items.length}`, ...i });
      return { id: `d${items.length - 1}`, title: i.title, format: i.format, kind: i.kind, version: 1, characterIds: [] };
    },
    update: async (id: string, i: { content: string; title?: string }) => {
      const it = items.find((x) => x.id === id)!;
      it.content = i.content;
      return { id, title: i.title ?? it.title, format: it.format, kind: it.kind, version: 2, characterIds: [] };
    },
    read: async (id: string) => {
      const it = items.find((x) => x.id === id)!;
      return { meta: { id, kind: it.kind, title: it.title, format: it.format, characterIds: [], version: 1 }, content: it.content, versions: [1] };
    },
  };
  const llm: LLM = {
    available: true,
    async call(o) {
      calls.push(o);
      return text(JSON.stringify(answers.shift() ?? answers[answers.length - 1]));
    },
  };
  return { studio: new Studio(db, llm, safety, desk as never), items, calls };
}
async function done(studio: Studio, r: ReturnType<Studio["enqueue"]>) {
  expect(r.ok).toBe(true);
  const id = (r as { job: { id: number } }).job.id;
  for (let i = 0; i < 400; i++) {
    const j = studio.job(id)!;
    if (j.status === "done" || j.status === "failed") return j;
    await new Promise((res) => setTimeout(res, 5));
  }
  throw new Error("job didn't finish");
}

describe("the studio", () => {
  it.each(STRUCTURED_KINDS)("makes a %s as JSON with structured outputs", async (kind) => {
    const { studio, items, calls } = studioWith([{ title: `My ${kind}`, summary: "made", data: SAMPLES[kind] }]);
    const job = await done(studio, studio.enqueue({ kind, title: `My ${kind}`, brief: "something nice" }));
    expect(job.status).toBe("done");
    expect(items).toHaveLength(1);
    expect(items[0].format).toBe("json");
    expect(JSON.parse(items[0].content)).toMatchObject({ type: kind, v: 1 });
    const format = (calls[0].params as unknown as { output_config: { format: { schema: unknown } } }).output_config.format;
    expect(format.schema).toEqual(outSchema(kind));
    expect(JSON.stringify(calls[0].params)).toContain("no HTML, no CSS and no scripts");
  });

  it("runs the same safety check on what's inside, with one retry", async () => {
    const bad = { title: "Quiz", summary: "1 question", data: { intro: "", questions: [{ q: "Q", choices: ["a", "b"], answer: 0, explain: "a FORBIDDEN thing" }] } };
    const safety = new MarkerSafety();
    const { studio, items, calls } = studioWith([bad, bad], safety);
    const job = await done(studio, studio.enqueue({ kind: "quiz", title: "Quiz", brief: "a quiz" }));
    expect(job.status).toBe("failed");
    expect(items).toHaveLength(0);
    expect(calls).toHaveLength(2);
    expect(safety.read.join("\n")).toContain("a FORBIDDEN thing");
  });

  it("fails kindly when the answer has nothing usable", async () => {
    const { studio, items } = studioWith([{ title: "Cards", summary: "", data: { cards: [] } }]);
    const job = await done(studio, studio.enqueue({ kind: "flashcards", title: "Cards", brief: "cards" }));
    expect(job.status).toBe("failed");
    expect(job.error).toMatch(/without any cards/);
    expect(items).toHaveLength(0);
  });

  it("changes a JSON item as JSON, and an HTML item from before as HTML", async () => {
    const { studio, items } = studioWith([
      { title: "Cells", summary: "2 cards", data: SAMPLES.flashcards },
      { title: "Cells", summary: "3 cards", data: { cards: [{ front: "a", back: "b" }, { front: "c", back: "d" }, { front: "e", back: "f" }] } },
      { title: "Old quiz", summary: "harder", content: "<html><body><p>Harder</p></body></html>", rows: [], slides: [] },
    ]);
    await done(studio, studio.enqueue({ kind: "flashcards", title: "Cells", brief: "cells" }));
    await done(studio, studio.enqueue({ kind: "edit", title: "A change", brief: "one more", fileId: "d0" }));
    expect(JSON.parse(items[0].content).cards).toHaveLength(3);
    items.push({ id: "old", kind: "quiz", format: "html", title: "Old quiz", content: "<html><body><p>Easy</p></body></html>" });
    const j = await done(studio, studio.enqueue({ kind: "edit", title: "A change", brief: "harder", fileId: "old" }));
    expect(j.status).toBe("done");
    expect(items.find((i) => i.id === "old")!.content).toContain("Harder");
  });

  it("remakes an HTML item from before as a new JSON item from its text", async () => {
    const { studio, items, calls } = studioWith([{ title: "Old quiz", summary: "1 question", data: SAMPLES.quiz }]);
    items.push({ id: "old", kind: "quiz", format: "html", title: "Old quiz", content: "<html><body><h1>Victorians</h1><script>const q=['Who was queen?']</script></body></html>" });
    const r = await studio.remake("old");
    const j = await done(studio, r as ReturnType<Studio["enqueue"]>);
    expect(j.status).toBe("done");
    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({ kind: "quiz", format: "json", title: "Old quiz" });
    expect(JSON.stringify(calls[0].params)).toContain("Who was queen?");
    expect(await studio.remake(items[1].id)).toEqual({ ok: false, error: "That one already opens everywhere." });
  });
});

describe("HTML items from before", () => {
  it("are still served in the locked sandbox, unchanged, and JSON items aren't", async () => {
    const was = config.devLogin;
    config.devLogin = true;
    try {
      const { studio, items } = studioWith([]);
      const page = "<!doctype html><html><head><title>Q</title></head><body><button>Go</button><script>let s=0</script></body></html>";
      items.push({ id: "old", kind: "quiz", format: "html", title: "Old quiz", content: page });
      items.push({ id: "new", kind: "quiz", format: "json", title: "New quiz", content: JSON.stringify({ type: "quiz", v: 1, ...(SAMPLES.quiz as object) }) });
      const a = Fastify();
      await a.register(cookie);
      registerAuth(a, db);
      const llm: LLM = { available: true, call: async () => { throw new Error("no"); } };
      registerRoutes(a, { db, llm, safety: new MarkerSafety() as never, reporters: [], studio });
      const h = { cookies: { kith_sid: createSession(db, { sub: "dev:child", role: "child", name: "Sam" }) }, headers: { "x-kith": "1" } };
      const r = await a.inject({ method: "GET", url: "/api/desk/items/old/frame", ...h });
      expect(r.statusCode).toBe(200);
      expect(r.headers["content-security-policy"]).toBe(SANDBOX_CSP);
      expect(r.body).toContain("<script>let s=0</script>");
      expect(r.body).toContain("<button>Go</button>");
      expect((await a.inject({ method: "GET", url: "/api/desk/items/new/frame", ...h })).statusCode).toBe(415);
      const j = await a.inject({ method: "GET", url: "/api/desk/items/new", ...h });
      expect(JSON.parse(JSON.parse(j.body).content).type).toBe("quiz");
    } finally {
      config.devLogin = was;
    }
  });
});
