// The scene composer's comic panels: every word is checked before anything is saved, the bubbles
// in the saved SVG are drawn from that checked text, and the panel is a desk item of kind "panel"
// with the characters in it.

import { beforeEach, describe, expect, it } from "vitest";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { openDb, type DB } from "../src/db.js";
import { createSession, registerAuth } from "../src/auth.js";
import { config } from "../src/config.js";
import { CompanionProfile, saveProfile } from "../src/settings.js";
import { registerRoutes } from "../src/routes.js";
import { Studio } from "../src/desk/studio.js";
import { saveCharacter } from "../src/desk/oc.js";
import { bubbleSvg, PanelBody, panelSvg, wrapLines } from "../src/pip/panel.js";
import type { LLM } from "../src/llm.js";
import type { SafetyChecker } from "../src/safety/check.js";
import type { OutputVerdict } from "../src/safety/types.js";

const IMG = `data:image/jpeg;base64,${Buffer.from("a tiny pretend jpeg").toString("base64")}`;
const bubble = (text: string, kind: "speech" | "thought" = "speech") => ({ text, kind, x: 0.4, y: 0.2, w: 0.6, tx: 0.35, ty: 0.45 });
const body = (o: Record<string, unknown> = {}) => ({ title: "At the park", width: 1200, height: 800, image: IMG, bubbles: [bubble("Hi there!")], characterIds: [], ...o });

class StubSafety implements SafetyChecker {
  outputs: string[] = [];
  inputs: string[] = [];
  async checkInput(t: string) { this.inputs.push(t); return { level: "none" as const, categories: [], parentSummary: "", steer: "", source: "rules" as const }; }
  async checkOutput(t: string): Promise<OutputVerdict> {
    this.outputs.push(t);
    return t.includes("FORBIDDEN") ? { ok: false, categories: ["grown_up_content"], reason: "marker" } : { ok: true, categories: [], reason: "" };
  }
}
const llm: LLM = { available: true, async call() { throw new Error("no model in these tests"); } } as LLM;

let db: DB;
const devWas = config.devLogin;
beforeEach(() => { config.devLogin = true; return () => { config.devLogin = devWas; }; });
beforeEach(() => {
  db = openDb(":memory:");
  saveProfile(db, CompanionProfile.parse({ name: "Pip", setupDone: true }));
});

async function app() {
  const a = Fastify();
  await a.register(cookie);
  registerAuth(a, db);
  const safety = new StubSafety();
  const saved: Record<string, unknown>[] = [];
  const desk = { async create(item: Record<string, unknown>) { saved.push(item); return { id: "panel-1", ...item }; } };
  registerRoutes(a, { db, llm, safety, reporters: [], studio: new Studio(db, llm, safety, desk as never) });
  const kid = { cookies: { kith_sid: createSession(db, { sub: "dev:child", role: "child", name: "Sam" }) }, headers: { "x-kith": "1" } };
  const grownUp = { cookies: { kith_sid: createSession(db, { sub: "dev:parent", role: "parent", name: "Alex" }) }, headers: { "x-kith": "1" } };
  return { a, kid, grownUp, safety, saved };
}

describe("a comic panel", () => {
  it("takes only a drawn picture, a few short bubbles and up to three characters", () => {
    expect(PanelBody.safeParse(body()).success).toBe(true);
    expect(PanelBody.safeParse(body({ image: "https://example.com/x.jpg" })).success).toBe(false);
    expect(PanelBody.safeParse(body({ image: "data:image/svg+xml;base64,PHN2Zz4=" })).success).toBe(false);
    expect(PanelBody.safeParse(body({ bubbles: Array(5).fill(bubble("hi")) })).success).toBe(false);
    expect(PanelBody.safeParse(body({ bubbles: [bubble("x".repeat(141))] })).success).toBe(false);
    expect(PanelBody.safeParse(body({ characterIds: [1, 2, 3, 4] })).success).toBe(false);
    expect(PanelBody.safeParse(body({ bubbles: [{ ...bubble("hi"), x: 2 }] })).success).toBe(false);
  });
  it("draws bubbles from the text, escaped, wrapped and never as markup", () => {
    expect(wrapLines("one two three four", 9)).toEqual(["one two", "three", "four"]);
    expect(wrapLines("abcdefghijkl", 5)).toEqual(["abcde", "fghij", "kl"]);
    const svg = bubbleSvg(PanelBody.parse(body()).bubbles[0], 1200, 800);
    expect(svg).toContain(">Hi there!</text>");
    const sneaky = panelSvg(PanelBody.parse(body({ title: "<script>", bubbles: [bubble("<a href='x'>hi</a> & bye")] })));
    expect(sneaky).not.toMatch(/<script|<a href/);
    expect(sneaky).toContain("&lt;a href=&#39;x&#39;&gt;hi&lt;/a&gt; &amp; bye");
    expect(panelSvg(PanelBody.parse(body({ bubbles: [bubble("hmm", "thought")] })))).toContain("<ellipse");
    expect(sneaky).toContain("made in Kith");
  });
  it("is saved on the desk after every word passes both checks", async () => {
    const { a, kid, safety, saved } = await app();
    const c = saveCharacter(db, { fields: { name: "Luna" } });
    const id = c.ok ? c.character.id : 0;
    const r = await a.inject({ method: "POST", url: "/api/pip/panel", ...kid, payload: body({ characterIds: [id], bubbles: [bubble("Race you to the swings!"), bubble("You're on!")] }) });
    expect(r.statusCode).toBe(200);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ kind: "panel", format: "svg", title: "At the park", characterIds: [id], icon: "💬" });
    expect(String(saved[0].content)).toContain("Race you to the swings!");
    expect(safety.outputs.join(" ")).toContain("Race you to the swings!");
    expect(safety.outputs.join(" ")).toContain("At the park");
    expect(safety.inputs.join(" ")).toContain("You're on!");
  });
  it("is refused, and nothing saved, when a bubble doesn't pass", async () => {
    const { a, kid, saved } = await app();
    const r = await a.inject({ method: "POST", url: "/api/pip/panel", ...kid, payload: body({ bubbles: [bubble("fine"), bubble("FORBIDDEN words")] }) });
    expect(r.statusCode).toBe(422);
    expect(saved).toHaveLength(0);
  });
  it("is refused for characters that don't exist, bad bodies, and grown-ups", async () => {
    const { a, kid, grownUp, saved } = await app();
    expect((await a.inject({ method: "POST", url: "/api/pip/panel", ...kid, payload: body({ characterIds: [99] }) })).statusCode).toBe(400);
    expect((await a.inject({ method: "POST", url: "/api/pip/panel", ...kid, payload: body({ image: "nope" }) })).statusCode).toBe(400);
    expect((await a.inject({ method: "POST", url: "/api/pip/panel", ...grownUp, payload: body() })).statusCode).toBe(403);
    expect(saved).toHaveLength(0);
  });
});
