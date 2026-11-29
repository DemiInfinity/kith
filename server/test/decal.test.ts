// Stickers and drawing on a look: vector data only, capped, and text stamps checked like chat
// before a look is saved (My Pip and characters).

import { beforeEach, describe, expect, it } from "vitest";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { openDb, type DB } from "../src/db.js";
import { createSession, registerAuth } from "../src/auth.js";
import { config } from "../src/config.js";
import { CompanionProfile, saveProfile } from "../src/settings.js";
import { registerRoutes } from "../src/routes.js";
import { Studio } from "../src/desk/studio.js";
import { listCharacters } from "../src/desk/oc.js";
import { Decal, decalWords, DEFAULT_LOOK, loadPipLook, Look, NEW_CHARACTER } from "../src/pip/look.js";
import type { LLM } from "../src/llm.js";
import type { SafetyChecker } from "../src/safety/check.js";
import type { OutputVerdict } from "../src/safety/types.js";

class StubSafety implements SafetyChecker {
  outputs: string[] = [];
  async checkInput() { return { level: "none" as const, categories: [], parentSummary: "", steer: "", source: "rules" as const }; }
  async checkOutput(t: string): Promise<OutputVerdict> {
    this.outputs.push(t);
    return t.includes("FORBIDDEN") ? { ok: false, categories: ["grown_up_content"], reason: "marker" } : { ok: true, categories: [], reason: "" };
  }
}
const llm: LLM = { available: true, async call() { throw new Error("no model in these tests"); } } as LLM;
const decal = (t?: string) => ({
  stickers: [{ k: "star", x: 0.3, y: 0.3, s: 0.2, r: 0, c: "#F4C542" }],
  strokes: [{ c: "#FFFFFF", w: 4, p: [0.1, 0.1, 0.5, 0.5] }],
  texts: t ? [{ t, x: 0.5, y: 0.7, s: 0.12, c: "#6C8FE6" }] : [],
});

let db: DB;
const devWas = config.devLogin;
beforeEach(() => { config.devLogin = true; return () => { config.devLogin = devWas; }; });
beforeEach(() => { db = openDb(":memory:"); saveProfile(db, CompanionProfile.parse({ name: "Pip", setupDone: true })); });
async function app() {
  const a = Fastify();
  await a.register(cookie);
  registerAuth(a, db);
  const safety = new StubSafety();
  registerRoutes(a, { db, llm, safety, reporters: [], studio: new Studio(db, llm, safety) });
  const kid = { cookies: { kith_sid: createSession(db, { sub: "dev:child", role: "child", name: "Sam" }) }, headers: { "x-kith": "1" } };
  return { a, kid, safety };
}

describe("a decal", () => {
  it("is vector shapes only, within the caps", () => {
    expect(Decal.safeParse(decal("hi")).success).toBe(true);
    expect(Decal.safeParse({ ...decal(), image: "data:image/png;base64,AAAA" }).success).toBe(false);
    expect(Decal.safeParse({ ...decal(), stickers: [{ k: "photo", x: 0, y: 0, s: 0.2, r: 0, c: "#FFFFFF" }] }).success).toBe(false);
    expect(Decal.safeParse({ ...decal(), stickers: Array(25).fill(decal().stickers[0]) }).success).toBe(false);
    expect(Decal.safeParse({ ...decal(), texts: [{ t: "x".repeat(21), x: 0, y: 0, s: 0.1, c: "#FFFFFF" }] }).success).toBe(false);
    expect(Decal.safeParse({ ...decal(), strokes: [{ c: "#FFFFFF", w: 4, p: [0.1, 0.2, 0.3] }] }).success).toBe(false);
    expect(Decal.safeParse({ ...decal(), strokes: [{ c: "#FFFFFF", w: 4, p: [0.1, 2] }] }).success).toBe(false);
    const huge = { stickers: [], texts: [], strokes: Array(24).fill({ c: "#FFFFFF", w: 4, p: Array(240).fill(0.123456789) }) };
    expect(Decal.safeParse(huge).success).toBe(false); // over the byte cap
    expect(Look.safeParse({ ...NEW_CHARACTER, decal: decal("hi") }).success).toBe(true);
    expect(decalWords({ decal: Decal.parse(decal("hello")) })).toEqual(["hello"]);
  });
  it("its words are checked before My Pip is saved", async () => {
    const { a, kid, safety } = await app();
    const ok = await a.inject({ method: "PUT", url: "/api/pip/look", ...kid, payload: { look: { ...DEFAULT_LOOK, decal: decal("PIP ROCKS") }, picture: null } });
    expect(ok.statusCode).toBe(200);
    expect(safety.outputs.join(" ")).toContain("PIP ROCKS");
    expect(loadPipLook(db)?.look.decal?.texts[0].t).toBe("PIP ROCKS");
    const bad = await a.inject({ method: "PUT", url: "/api/pip/look", ...kid, payload: { look: { ...DEFAULT_LOOK, decal: decal("FORBIDDEN") }, picture: null } });
    expect(bad.statusCode).toBe(422);
    expect(loadPipLook(db)?.look.decal?.texts[0].t).toBe("PIP ROCKS");
  });
  it("its words are checked before a character is saved", async () => {
    const { a, kid } = await app();
    const bad = await a.inject({ method: "POST", url: "/api/oc/characters", ...kid, payload: { name: "Luna", model: { ...NEW_CHARACTER, decal: decal("FORBIDDEN") } } });
    expect(bad.statusCode).toBe(422);
    expect(listCharacters(db)).toHaveLength(0);
    const ok = await a.inject({ method: "POST", url: "/api/oc/characters", ...kid, payload: { name: "Luna", model: { ...NEW_CHARACTER, decal: decal("Luna") } } });
    expect(ok.statusCode).toBe(200);
  });
});
