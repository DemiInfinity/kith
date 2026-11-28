// The OC workshop's newer parts: the guided interview's ideas (and later the sheet, the world,
// version history, the moodboard and story seeds). No network: the model is a fake.

import { beforeEach, describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { get, MIGRATIONS, migrate, openDb, run, type DB } from "../src/db.js";
import { createSession, registerAuth } from "../src/auth.js";
import { config } from "../src/config.js";
import { CompanionProfile, saveProfile } from "../src/settings.js";
import { registerRoutes } from "../src/routes.js";
import { registerStudy } from "../src/routes-study.js";
import { Studio } from "../src/desk/studio.js";
import { safeIdeas, safeSeeds } from "../src/desk/ocInterview.js";
import { addWorld, deleteCharacter, getCharacter, listVersions, listWorld, pinFor, pruneVersions, restoreVersion, saveCharacter, VERSIONS_KEPT } from "../src/desk/oc.js";
import { builtinTools, type TurnEffects } from "../src/companion/tools.js";
import { moodboardSvg, wrap } from "../src/desk/moodboard.js";
import type { CallOpts, LLM } from "../src/llm.js";
import type { SafetyChecker } from "../src/safety/check.js";
import type { OutputVerdict } from "../src/safety/types.js";
import type { Reporter, Report } from "../src/reporting/reporter.js";

const msg = (t: string) => ({
  id: "m", type: "message", role: "assistant", model: "m", stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: "text", text: t, citations: null }],
}) as unknown as Anthropic.Message;

class StubSafety implements SafetyChecker {
  outputs: { text: string; bucket?: string }[] = [];
  async checkInput() { return { level: "none" as const, categories: [], parentSummary: "", steer: "", source: "rules" as const }; }
  async checkOutput(t: string, _c: string, bucket?: "chat" | "desk"): Promise<OutputVerdict> {
    this.outputs.push({ text: t, bucket });
    return t.includes("FORBIDDEN") ? { ok: false, categories: ["grown_up_content"], reason: "marker" } : { ok: true, categories: [], reason: "" };
  }
}
class MemoryReporter implements Reporter { name = "memory"; sent: Report[] = []; async send(r: Report) { this.sent.push(r); } }

/** A fake model that answers every call with `out` (as JSON when it isn't a string). */
function fakeLlm(out: unknown = { ideas: [] }) {
  const calls: CallOpts[] = [];
  const llm: LLM = {
    available: true,
    async call(opts: CallOpts) { calls.push(opts); return msg(typeof out === "string" ? out : JSON.stringify(out)); },
  };
  return { llm, calls };
}

let db: DB;
const devWas = config.devLogin;
beforeEach(() => {
  config.devLogin = true;
  return () => { config.devLogin = devWas; };
});
beforeEach(() => {
  db = openDb(":memory:");
  saveProfile(db, CompanionProfile.parse({ name: "Pip", setupDone: true }));
});

/** The desk, kept in memory: what was put on it. */
class FakeDesk {
  made: { kind: string; title: string; format: string; characterIds?: number[]; content: string }[] = [];
  async create(item: FakeDesk["made"][number]) { this.made.push(item); return { id: `i${this.made.length}`, ...item, icon: "🎨", summary: "", favourite: false, characterIds: item.characterIds ?? [], version: 1, createdAt: 1, updatedAt: 1 }; }
  async setStatus() { return undefined; }
}

async function app(llm: LLM = fakeLlm().llm) {
  const a = Fastify();
  await a.register(cookie);
  registerAuth(a, db);
  const safety = new StubSafety();
  const reporter = new MemoryReporter();
  const desk = new FakeDesk();
  registerRoutes(a, { db, llm, safety, reporters: [reporter], studio: new Studio(db, llm, safety, desk as never) });
  registerStudy(a, { db, llm, safety, storage: {} as never, reporters: [reporter] });
  const kid = { cookies: { kith_sid: createSession(db, { sub: "dev:child", role: "child", name: "Sam" }) }, headers: { "x-kith": "1" } };
  const grownUp = { cookies: { kith_sid: createSession(db, { sub: "dev:parent", role: "parent", name: "Alex" }) }, headers: { "x-kith": "1" } };
  return { a, kid, grownUp, safety, reporter, desk };
}

describe("the interview's ideas", () => {
  it("only the child asks for them (signed out: 401, the grown-up: 403)", async () => {
    const { a, grownUp } = await app();
    expect((await a.inject({ url: "/api/oc/interview" })).statusCode).toBe(401);
    expect((await a.inject({ url: "/api/oc/interview", ...grownUp })).statusCode).toBe(403);
    expect((await a.inject({ method: "POST", url: "/api/oc/ideas", payload: { field: "likes" } })).statusCode).toBe(401);
    expect((await a.inject({ method: "POST", url: "/api/oc/ideas", ...grownUp, payload: { field: "likes" } })).statusCode).toBe(403);
  });

  it("gives the questions, then three ideas that passed the output check, priced on the desk budget", async () => {
    const f = fakeLlm({ ideas: ["1. rainy rooftops", "old maps with secret doors", "- the smell of toast", "a fourth one"] });
    const { a, kid, safety } = await app(f.llm);
    const qs = (await a.inject({ url: "/api/oc/interview", ...kid })).json().questions;
    expect(qs.length).toBeGreaterThan(5);
    expect(qs[0]).toMatchObject({ field: "species" });
    const r = await a.inject({ method: "POST", url: "/api/oc/ideas", ...kid, payload: { field: "likes", name: "Luna", species: "wolf girl", traits: ["curious"] } });
    expect(r.statusCode).toBe(200);
    expect(r.json().ideas).toEqual(["rainy rooftops", "old maps with secret doors", "the smell of toast"]);
    expect(f.calls[0].bucket).toBe("desk");
    expect(f.calls[0].kind).toBe("oc");
    expect(JSON.stringify(f.calls[0].params.system)).toContain("Never romance");
    expect(safety.outputs.at(-1)).toEqual({ text: "rainy rooftops\nold maps with secret doors\nthe smell of toast", bucket: "desk" });
  });

  it("drops romantic ideas, and holds back a set the safety check stops", async () => {
    const { a, kid } = await app(fakeLlm({ ideas: ["her crush on the knight", "taking her girlfriend dancing", "sword practice at dawn"] }).llm);
    const r = await a.inject({ method: "POST", url: "/api/oc/ideas", ...kid, payload: { field: "likes" } });
    expect(r.json().ideas).toEqual(["sword practice at dawn"]);
    const b = await app(fakeLlm({ ideas: ["FORBIDDEN thing", "fine thing"] }).llm);
    expect((await b.a.inject({ method: "POST", url: "/api/oc/ideas", ...b.kid, payload: { field: "likes" } })).statusCode).toBe(422);
    const c = await app(fakeLlm({ ideas: ["dating", "a boyfriend"] }).llm);
    expect((await c.a.inject({ method: "POST", url: "/api/oc/ideas", ...c.kid, payload: { field: "likes" } })).statusCode).toBe(422);
  });

  it("checks what she typed first: romance is turned down, a worry is reported, and the model isn't asked", async () => {
    const f = fakeLlm({ ideas: ["fine"] });
    const { a, kid, reporter } = await app(f.llm);
    expect((await a.inject({ method: "POST", url: "/api/oc/ideas", ...kid, payload: { field: "backstory", draft: "she is his girlfriend" } })).statusCode).toBe(422);
    const worry = await a.inject({ method: "POST", url: "/api/oc/ideas", ...kid, payload: { field: "backstory", draft: "she wants to kill myself" } });
    expect(worry.statusCode).toBe(422);
    expect(worry.json().code).toBe("told-grown-up");
    await new Promise((r) => setImmediate(r));
    expect(reporter.sent.length).toBe(1);
    expect(f.calls).toHaveLength(0);
    expect((await a.inject({ method: "POST", url: "/api/oc/ideas", ...kid, payload: { field: "romance" } })).statusCode).toBeGreaterThanOrEqual(400);
  });

  it("safeIdeas cuts each idea to the field's length and skips repeats and personal details", () => {
    expect(safeIdeas("catchphrase", ["x".repeat(200)])[0]).toHaveLength(80);
    expect(safeIdeas("likes", ["toast", "toast", "call me on 07700 900123", "maps"])).toEqual(["toast", "maps"]);
  });

  it("a sheet keeps which words were the companion's idea", async () => {
    const { a, kid } = await app();
    const r = await a.inject({ method: "POST", url: "/api/oc/characters", ...kid, payload: { name: "Luna", likes: "old maps and toast", pipText: { likes: "old maps" } } });
    expect(r.statusCode).toBe(200);
    expect(r.json().sheet.pipText).toEqual({ likes: "old maps" });
    expect((await a.inject({ method: "POST", url: "/api/oc/characters", ...kid, payload: { name: "Luna", pipText: { likes: "my crush" } } })).statusCode).toBe(422);
    expect((await a.inject({ method: "POST", url: "/api/oc/characters", ...kid, payload: { name: "Luna", pipText: { name: "x" } } })).statusCode).toBeGreaterThanOrEqual(400);
  });
});

const make = (name: string, extra: Record<string, unknown> = {}) => {
  const r = saveCharacter(db, { fields: { name, ...extra } as never });
  if (!r.ok) throw new Error(r.problems.join("; "));
  return r.character;
};

describe("relationships that link to another OC", () => {
  it("keeps a link to a character that exists (with its name), and drops one to nobody or to itself", () => {
    const luna = make("Luna");
    const kit = make("Kit", { relationships: [{ with: "whoever", withId: luna.id, kind: "rival" }, { with: "Ghost", withId: 999, kind: "friend" }, { with: "Gran", kind: "family" }] });
    expect(kit.sheet.relationships).toEqual([
      { with: "Luna", withId: luna.id, kind: "rival", note: "" },
      { with: "Ghost", kind: "friend", note: "" },
      { with: "Gran", kind: "family", note: "" },
    ]);
    const self = saveCharacter(db, { id: kit.id, fields: { relationships: [{ with: "me", withId: kit.id, kind: "friend" }] } as never });
    expect(self.ok && self.character.sheet.relationships[0].withId).toBeUndefined();
  });

  it("deleting a character unlinks it from the others, keeping its name as words", () => {
    const luna = make("Luna");
    const kit = make("Kit", { relationships: [{ with: "Luna", withId: luna.id, kind: "best friend" }] });
    expect(deleteCharacter(db, luna.id)).toBe(true);
    expect(getCharacter(db, kit.id)!.sheet.relationships).toEqual([{ with: "Luna", kind: "best friend", note: "" }]);
  });

  it("migration 6 links older sheets by name, once, without guessing between two of the same name", () => {
    const fresh = openDb(":memory:");
    const sheet = (name: string, rels: unknown[]) => JSON.stringify({ name, icon: "⭐", look: "", personality: "", powers: "", backstory: "", likes: "", dislikes: "", palette: [], themeSong: "", relationships: rels });
    run(fresh, "INSERT INTO characters(id, ts, updated, sheet) VALUES (1, 1, 1, ?)", sheet("Luna", [{ with: " kit ", kind: "rival", note: "" }, { with: "Twin", kind: "family", note: "" }, { with: "Luna", kind: "friend", note: "" }]));
    run(fresh, "INSERT INTO characters(id, ts, updated, sheet) VALUES (2, 1, 1, ?)", sheet("Kit", [{ with: "Nobody", kind: "friend", note: "" }]));
    run(fresh, "INSERT INTO characters(id, ts, updated, sheet) VALUES (3, 1, 1, ?)", sheet("Twin", []));
    run(fresh, "INSERT INTO characters(id, ts, updated, sheet) VALUES (4, 1, 1, ?)", sheet("twin", []));
    run(fresh, "INSERT INTO characters(id, ts, updated, sheet) VALUES (5, 1, 1, ?)", "not json");
    fresh.exec("PRAGMA user_version = 5");
    migrate(fresh);
    expect(get<{ user_version: number }>(fresh, "PRAGMA user_version")?.user_version).toBe(MIGRATIONS.length);
    const luna = JSON.parse(get<{ sheet: string }>(fresh, "SELECT sheet FROM characters WHERE id = 1")!.sheet);
    expect(luna.relationships).toEqual([
      { with: " kit ", kind: "rival", note: "", withId: 2 },
      { with: "Twin", kind: "family", note: "" }, // two called Twin: left as words
      { with: "Luna", kind: "friend", note: "" }, // herself: not linked
    ]);
    expect(get<{ sheet: string }>(fresh, "SELECT sheet FROM characters WHERE id = 5")!.sheet).toBe("not json");
    // Sheets saved before withId existed still load.
    expect(getCharacter(fresh, 2)!.sheet.relationships).toEqual([{ with: "Nobody", kind: "friend", note: "" }]);
  });
});

describe("the world: a map of places and a timeline of events", () => {
  it("a place always gets a pin (the same one for the same name); an event keeps its when", () => {
    const p = addWorld(db, { kind: "place", name: "Lantern Bay" });
    expect(p.ok && p.entry).toMatchObject({ kind: "place", ...pinFor("Lantern Bay") });
    expect(pinFor("Lantern Bay")).toEqual(pinFor("lantern bay"));
    const { x, y } = pinFor("Lantern Bay");
    expect(x).toBeGreaterThanOrEqual(10); expect(x).toBeLessThanOrEqual(90); expect(y).toBeGreaterThanOrEqual(12); expect(y).toBeLessThanOrEqual(88);
    const e = addWorld(db, { kind: "event", name: "The storm", when: "Year 2", x: 5, y: 5 } as never);
    expect(e.ok && e.entry).toEqual({ kind: "event", name: "The storm", note: "", when: "Year 2" });
    expect(addWorld(db, { kind: "event", name: "She meets her girlfriend" }).ok).toBe(false);
  });

  it("add_to_world fills both: a pin on the map for a place, a spot on the timeline for an event", async () => {
    const effects: TurnEffects = { memories: [], jobs: [], characters: [] };
    const tool = builtinTools(db, {} as Studio, effects).find((t) => t.name === "add_to_world")!;
    expect(JSON.stringify(tool.input_schema)).toContain("\"x\"");
    const placed = await tool.run({ kind: "place", name: "Moss Hill", x: 30, y: 60 });
    expect(placed).toContain("world map at 30, 60");
    expect(await tool.run({ kind: "place", name: "Cloud Port" })).toContain("world map");
    expect(await tool.run({ kind: "event", name: "The Kite Race", when: "Day 3" })).toContain("timeline (Day 3)");
    expect(await tool.run({ kind: "event", name: "The Lost Map" })).toContain("ask them when");
    const w = listWorld(db);
    expect(w.find((x) => x.name === "Moss Hill")).toMatchObject({ x: 30, y: 60 });
    expect(w.find((x) => x.name === "Cloud Port")).toMatchObject(pinFor("Cloud Port"));
    expect(w.find((x) => x.name === "The Kite Race")).toMatchObject({ kind: "event", when: "Day 3" });
  });

  it("only the child changes or removes entries; the grown-up can look", async () => {
    const { a, kid, grownUp } = await app();
    const made = (await a.inject({ method: "POST", url: "/api/oc/world", ...kid, payload: { kind: "place", name: "Moss Hill" } })).json();
    expect(made.entry).toMatchObject({ name: "Moss Hill" });
    expect((await a.inject({ url: "/api/oc", ...grownUp })).json().world[0]).toMatchObject({ name: "Moss Hill" });
    expect((await a.inject({ method: "PUT", url: `/api/oc/world/${made.id}`, payload: { x: 1 } })).statusCode).toBe(401);
    expect((await a.inject({ method: "PUT", url: `/api/oc/world/${made.id}`, ...grownUp, payload: { x: 1 } })).statusCode).toBe(403);
    expect((await a.inject({ method: "DELETE", url: `/api/oc/world/${made.id}`, ...grownUp })).statusCode).toBe(403);
    const moved = await a.inject({ method: "PUT", url: `/api/oc/world/${made.id}`, ...kid, payload: { x: 12.5, y: 40, note: "misty" } });
    expect(moved.json().entry).toMatchObject({ name: "Moss Hill", x: 12.5, y: 40, note: "misty" });
    expect((await a.inject({ method: "PUT", url: `/api/oc/world/${made.id}`, ...kid, payload: { note: "where she meets her boyfriend" } })).statusCode).toBe(422);
    expect((await a.inject({ method: "PUT", url: `/api/oc/world/${made.id}`, ...kid, payload: { x: 101 } })).statusCode).toBe(400);
    expect((await a.inject({ method: "PUT", url: "/api/oc/world/999", ...kid, payload: { note: "x" } })).statusCode).toBe(404);
    expect((await a.inject({ method: "DELETE", url: `/api/oc/world/${made.id}`, ...kid })).json()).toEqual({ ok: true });
  });
});

describe("version history", () => {
  it("keeps every save, without the picture, and only the last 20", () => {
    const luna = make("Luna");
    for (let i = 1; i <= 24; i++) saveCharacter(db, { id: luna.id, fields: { likes: `toast ${i}` } as never });
    const v = listVersions(db, luna.id);
    expect(v).toHaveLength(VERSIONS_KEPT);
    expect(v[0].sheet.likes).toBe("toast 24");
    expect(v.at(-1)!.sheet.likes).toBe("toast 5");
    expect(v.every((x) => x.sheet.thumb === undefined)).toBe(true);
    // A dry run (the companion's staged save) keeps nothing.
    saveCharacter(db, { id: luna.id, fields: { likes: "dry" } as never }, true);
    expect(listVersions(db, luna.id)[0].sheet.likes).toBe("toast 24");
    // Pruning one character never touches another's.
    const kit = make("Kit");
    expect(pruneVersions(db, luna.id, 3)).toBe(17);
    expect(listVersions(db, kit.id)).toHaveLength(1);
  });

  it("restore puts every field back, as a new save that's checked again", () => {
    const luna = make("Luna", { likes: "maps", catchphrase: "Onwards!" });
    const first = listVersions(db, luna.id)[0];
    saveCharacter(db, { id: luna.id, fields: { likes: "kites", powers: "flight", pipText: { likes: "kites" } } as never });
    const r = restoreVersion(db, luna.id, first.id);
    expect(r.ok).toBe(true);
    const now = getCharacter(db, luna.id)!.sheet;
    expect(now).toMatchObject({ likes: "maps", catchphrase: "Onwards!", powers: "" });
    expect(now.pipText).toBeUndefined();
    expect(listVersions(db, luna.id)).toHaveLength(3);
    expect(restoreVersion(db, luna.id, 99999).ok).toBe(false);
  });

  it("follows the character: deleting it deletes its history", () => {
    const luna = make("Luna");
    saveCharacter(db, { id: luna.id, fields: { likes: "maps" } as never });
    deleteCharacter(db, luna.id);
    expect(get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM character_versions WHERE character_id = ?", luna.id)!.n).toBe(0);
  });

  it("the family can look; only the child restores", async () => {
    const { a, kid, grownUp } = await app();
    const luna = make("Luna");
    saveCharacter(db, { id: luna.id, fields: { likes: "maps" } as never });
    const v = listVersions(db, luna.id).at(-1)!;
    expect((await a.inject({ url: `/api/oc/characters/${luna.id}/versions` })).statusCode).toBe(401);
    expect((await a.inject({ url: `/api/oc/characters/${luna.id}/versions`, ...grownUp })).json().versions).toHaveLength(2);
    expect((await a.inject({ url: "/api/oc/characters/999/versions", ...kid })).statusCode).toBe(404);
    expect((await a.inject({ method: "POST", url: `/api/oc/characters/${luna.id}/versions/${v.id}/restore`, ...grownUp, payload: {} })).statusCode).toBe(403);
    const r = await a.inject({ method: "POST", url: `/api/oc/characters/${luna.id}/versions/${v.id}/restore`, ...kid, payload: {} });
    expect(r.statusCode).toBe(200);
    expect(r.json().sheet.likes).toBe("");
  });
});

describe("the moodboard", () => {
  const sheet = { name: "Luna", icon: "🐺", palette: ["#d9a3e0", "#22334A", "#F59646"], themeSong: "Fast drums, a whistle and a chorus that everyone shouts along to at the end", traits: ["brave", "funny"] as never, species: "wolf girl" };

  it("is the same picture every time for the same sheet, and changes when the sheet does", () => {
    const a = moodboardSvg(sheet);
    expect(moodboardSvg({ ...sheet })).toBe(a);
    expect(moodboardSvg({ ...sheet, palette: ["#D9A3E0", "#22334A", "#F59647"] })).not.toBe(a);
    expect(moodboardSvg({ ...sheet, traits: ["brave"] as never })).not.toBe(a);
    for (const word of ["Luna", "#D9A3E0", "brave", "funny", "wolf girl", "Fast drums"]) expect(a).toContain(word);
  });

  it("is only shapes and her words: no pictures, scripts, links or anything from outside", () => {
    const evil = moodboardSvg({ ...sheet, name: "<script>alert(1)</script>", themeSong: "\" onload=\"x\" <image href='http://x'/>" });
    expect(evil).not.toMatch(/<\s*(script|image|img|foreignObject|use|a)\b/i);
    expect(evil).not.toMatch(/\b(href|src)\s*=/i);
    expect(evil).not.toMatch(/\son[a-z]+\s*=/i);
    expect(evil).toContain("&lt;script&gt;");
    expect(moodboardSvg({ name: "Kit", icon: "", palette: [], themeSong: "" })).toContain("#D9A3E0"); // Kith's colours when there's no palette
  });

  it("wraps the theme-song line", () => {
    expect(wrap("one two three four five", 9, 2)).toEqual(["one two", "three…"]);
    expect(wrap("short", 10, 2)).toEqual(["short"]);
  });

  it("the family can see it; the child puts it on the desk with the character's id", async () => {
    const { a, kid, grownUp, desk } = await app();
    const luna = make("Luna", { palette: ["#D9A3E0"], themeSong: "a whistle" });
    expect((await a.inject({ url: `/api/oc/characters/${luna.id}/moodboard.svg` })).statusCode).toBe(401);
    const img = await a.inject({ url: `/api/oc/characters/${luna.id}/moodboard.svg`, ...grownUp });
    expect(img.statusCode).toBe(200);
    expect(img.headers["content-type"]).toContain("image/svg+xml");
    expect(img.body).toBe(moodboardSvg(getCharacter(db, luna.id)!.sheet));
    expect((await a.inject({ method: "POST", url: `/api/oc/characters/${luna.id}/moodboard`, ...grownUp, payload: {} })).statusCode).toBe(403);
    const r = await a.inject({ method: "POST", url: `/api/oc/characters/${luna.id}/moodboard`, ...kid, payload: {} });
    expect(r.statusCode).toBe(200);
    expect(desk.made[0]).toMatchObject({ kind: "moodboard", format: "svg", characterIds: [luna.id], title: "Luna’s moodboard" });
    expect(desk.made[0].content).toBe(img.body);
    expect((await a.inject({ method: "POST", url: "/api/oc/characters/999/moodboard", ...kid, payload: {} })).statusCode).toBe(404);
  });
});

describe("story seeds", () => {
  const seeds = [
    { title: "The Lantern Thief", pitch: "Every lantern in Moss Hill goes dark, and Luna has one night to find out why." },
    { title: "Rival on the Ridge", pitch: "A new kid beats Luna at the kite race, and she wants a rematch." },
    { title: "A date with destiny", pitch: "Luna goes dating at the fair." },
    { title: "The Map Under the Floor", pitch: "An old map points to a door nobody has opened in a hundred years." },
  ];

  it("only the child asks; three seeds that passed every check, on the desk budget, starring the character", async () => {
    const f = fakeLlm({ seeds });
    const { a, kid, grownUp, safety } = await app(f.llm);
    const luna = make("Luna", { species: "wolf girl", traits: ["brave"] });
    expect((await a.inject({ method: "POST", url: `/api/oc/characters/${luna.id}/seeds`, payload: {} })).statusCode).toBe(401);
    expect((await a.inject({ method: "POST", url: `/api/oc/characters/${luna.id}/seeds`, ...grownUp, payload: {} })).statusCode).toBe(403);
    const r = await a.inject({ method: "POST", url: `/api/oc/characters/${luna.id}/seeds`, ...kid, payload: {} });
    expect(r.statusCode).toBe(200);
    expect(r.json().seeds.map((s: { title: string }) => s.title)).toEqual(["The Lantern Thief", "Rival on the Ridge", "The Map Under the Floor"]);
    expect(f.calls[0]).toMatchObject({ bucket: "desk", kind: "oc" });
    expect(JSON.stringify(f.calls[0].params)).toContain("wolf girl");
    expect(JSON.stringify(f.calls[0].params.system)).toContain("Never romance");
    expect(safety.outputs.at(-1)!.text).toContain("The Lantern Thief");
    expect((await a.inject({ method: "POST", url: "/api/oc/characters/999/seeds", ...kid, payload: {} })).statusCode).toBe(404);
  });

  it("seeds the safety check stops, or that are all romance, aren't shown", async () => {
    const luna = make("Luna");
    const b = await app(fakeLlm({ seeds: [{ title: "FORBIDDEN", pitch: "x" }, seeds[0]] }).llm);
    expect((await b.a.inject({ method: "POST", url: `/api/oc/characters/${luna.id}/seeds`, ...b.kid, payload: {} })).statusCode).toBe(422);
    const c = await app(fakeLlm({ seeds: [seeds[2], { title: "Her crush", pitch: "" }] }).llm);
    expect((await c.a.inject({ method: "POST", url: `/api/oc/characters/${luna.id}/seeds`, ...c.kid, payload: {} })).statusCode).toBe(422);
    expect(safeSeeds([{ title: "  A  long   title ".repeat(10), pitch: "p" }])[0].title).toHaveLength(60);
  });

  it("a story from a seed has the OC in its cast, and the cast goes to the story's suggestions", async () => {
    const f = fakeLlm({ text: "Luna ran." });
    const { a, kid } = await app(f.llm);
    const luna = make("Luna", { species: "wolf girl" });
    const s = await a.inject({ method: "POST", url: "/api/stories", ...kid, payload: { title: "The Lantern Thief", characterIds: [luna.id, luna.id], bible: "Cast: Luna" } });
    expect(s.json()).toMatchObject({ title: "The Lantern Thief", characterIds: [luna.id] });
    expect((await a.inject({ url: "/api/stories", ...kid })).json().stories[0].characterIds).toEqual([luna.id]);
    await a.inject({ method: "POST", url: `/api/stories/${s.json().id}/suggest`, ...kid, payload: { kind: "continue" } });
    expect(JSON.stringify(f.calls.at(-1)!.params.system)).toContain("wolf girl");
    // Stories from before have no cast.
    const old = await a.inject({ method: "POST", url: "/api/stories", ...kid, payload: { title: "Old one" } });
    expect(old.json().characterIds).toEqual([]);
  });
});

describe("saving part of a sheet", () => {
  it("changes only the fields sent (a picture or one field never empties the rest)", async () => {
    const { a, kid } = await app();
    const luna = make("Luna", { backstory: "A lighthouse town.", palette: ["#D9A3E0"] });
    const kit = make("Kit", { relationships: [{ with: "Luna", withId: luna.id, kind: "rival" }] });
    const r = await a.inject({ method: "PUT", url: `/api/oc/characters/${kit.id}`, ...kid, payload: { likes: "kites" } });
    expect(r.json().sheet.relationships).toEqual([{ with: "Luna", withId: luna.id, kind: "rival", note: "" }]);
    await a.inject({ method: "PUT", url: `/api/oc/characters/${luna.id}`, ...kid, payload: { catchphrase: "Onwards!" } });
    expect(getCharacter(db, luna.id)!.sheet).toMatchObject({ backstory: "A lighthouse town.", palette: ["#D9A3E0"], catchphrase: "Onwards!" });
  });
});
