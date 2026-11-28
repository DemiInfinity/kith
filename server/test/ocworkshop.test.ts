// The OC workshop's newer parts: the guided interview's ideas (and later the sheet, the world,
// version history, the moodboard and story seeds). No network: the model is a fake.

import { beforeEach, describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { openDb, type DB } from "../src/db.js";
import { createSession, registerAuth } from "../src/auth.js";
import { config } from "../src/config.js";
import { CompanionProfile, saveProfile } from "../src/settings.js";
import { registerRoutes } from "../src/routes.js";
import { Studio } from "../src/desk/studio.js";
import { safeIdeas } from "../src/desk/ocInterview.js";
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

async function app(llm: LLM = fakeLlm().llm) {
  const a = Fastify();
  await a.register(cookie);
  registerAuth(a, db);
  const safety = new StubSafety();
  const reporter = new MemoryReporter();
  registerRoutes(a, { db, llm, safety, reporters: [reporter], studio: new Studio(db, llm, safety) });
  const kid = { cookies: { kith_sid: createSession(db, { sub: "dev:child", role: "child", name: "Sam" }) }, headers: { "x-kith": "1" } };
  const grownUp = { cookies: { kith_sid: createSession(db, { sub: "dev:parent", role: "parent", name: "Alex" }) }, headers: { "x-kith": "1" } };
  return { a, kid, grownUp, safety, reporter };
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
