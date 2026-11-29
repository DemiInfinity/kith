// Little comments while she creates: the limits, quiet hours, resting, her setting, never twice
// about the same thing, the safety failure path (silence), the local lines, the route's auth, and
// that nothing goes into chat history, memory or reports. No network: the model is a fake.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { all, openDb, type DB } from "../src/db.js";
import { createSession, registerAuth } from "../src/auth.js";
import { config } from "../src/config.js";
import { CompanionProfile, loadParentSettings, loadProfile, saveParentSettings, saveProfile } from "../src/settings.js";
import { registerRoutes } from "../src/routes.js";
import { Studio } from "../src/desk/studio.js";
import { saveCharacter } from "../src/desk/oc.js";
import { createWorld } from "../src/desk/ocWorlds.js";
import { withThreadLock } from "../src/companion/threadLock.js";
import {
  _resetRemarks, decideRemark, eventWords, factsFor, lineOk, localLine, remarkLimits, remarkNote, remarkState, remarkStatus, remarkSystem, takeRemark,
  type RemarkBody, type RemarkDeps,
} from "../src/companion/remarks.js";
import type { CallOpts, LLM } from "../src/llm.js";
import type { SafetyChecker } from "../src/safety/check.js";
import type { OutputVerdict } from "../src/safety/types.js";
import type { Reporter, Report } from "../src/reporting/reporter.js";

const NOON = Date.UTC(2026, 10, 25, 12, 0); // midday in London: outside quiet hours
const NIGHT = Date.UTC(2026, 10, 25, 23, 30);
const MIN = 60_000;

const msg = (t: string) => ({
  id: "m", type: "message", role: "assistant", model: "m", stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: "text", text: t, citations: null }],
}) as unknown as Anthropic.Message;
function fakeLlm(text = "", o: { available?: boolean; throws?: boolean } = {}) {
  const calls: CallOpts[] = [];
  const llm: LLM = { available: o.available ?? true, async call(opts) { calls.push(opts); if (o.throws) throw new Error("no network"); return msg(JSON.stringify({ text })); } };
  return { llm, calls };
}
class StubSafety implements SafetyChecker {
  outputs: string[] = [];
  constructor(private mode: "ok" | "no" | "throws" = "ok") {}
  async checkInput() { return { level: "none" as const, categories: [], parentSummary: "", steer: "", source: "rules" as const }; }
  async checkOutput(t: string): Promise<OutputVerdict> {
    this.outputs.push(t);
    if (this.mode === "throws") throw new Error("the check couldn't run");
    return this.mode === "no" ? { ok: false, categories: ["grown_up_content"], reason: "no" } : { ok: true, categories: [], reason: "" };
  }
}

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
  saveProfile(db, CompanionProfile.parse({ name: "Pip", setupDone: true }));
  _resetRemarks();
});

/** Always says something when the rules allow it, on a local line unless `model`. */
function deps(o: Partial<RemarkDeps> & { model?: boolean } = {}): RemarkDeps {
  return { db, llm: fakeLlm().llm, safety: new StubSafety(), energyMode: () => "full", deskCanWork: () => true, rand: (what) => (what === "speak" ? 0 : o.model ? 0 : 0.99), ...o };
}
const luna = () => {
  const c = saveCharacter(db, { fields: { name: "Luna", relationships: [{ with: "Bramble", kind: "rival", note: "" }] } });
  if (!c.ok) throw new Error("no Luna");
  return c.character.id;
};
const tail = (characterId?: number): RemarkBody => ({ screen: "oc", events: [{ kind: "oc.look", part: "tail", characterId }] });

describe("the limits", () => {
  it("Now and then is the default, gentler than Chatty, and Off is off", () => {
    expect(loadProfile(db).remarks).toBe("sometimes");
    const some = remarkLimits("sometimes"), chatty = remarkLimits("chatty");
    expect(chatty.gapMs).toBe(config.remarks.minGapSeconds * 1000);
    expect(chatty.perDay).toBe(config.remarks.maxPerDay);
    expect(some.gapMs).toBeGreaterThan(chatty.gapMs);
    expect(some.perDay).toBeLessThan(chatty.perDay);
    expect(remarkLimits("off").perDay).toBe(0);
  });
  it("at most one every few minutes", async () => {
    saveProfile(db, { ...loadProfile(db), remarks: "chatty" });
    const id = luna();
    expect((await decideRemark(deps(), tail(id), NOON)).said).toBe(true);
    const r = await decideRemark(deps(), { screen: "oc", events: [{ kind: "oc.look", part: "hair", characterId: id }] }, NOON + MIN);
    expect(r).toEqual({ said: false, why: "too soon" });
    expect((await decideRemark(deps(), { screen: "oc", events: [{ kind: "oc.look", part: "hair", characterId: id }] }, NOON + 3 * MIN)).said).toBe(true);
  });
  it("and only so many a day", async () => {
    saveProfile(db, { ...loadProfile(db), remarks: "chatty" });
    const { perDay, gapMs } = remarkLimits("chatty");
    let said = 0;
    for (let i = 0; i < perDay + 3; i++) {
      const r = await decideRemark(deps(), { screen: "study", events: [{ kind: "study.quiz", subjectId: i + 1, n: 3, of: 4 }] }, NOON + i * gapMs);
      if (r.said) said++;
      else expect(r).toEqual({ said: false, why: "enough today" });
    }
    expect(said).toBe(perDay);
    expect(remarkStatus(db, NOON).today).toBe(perDay);
  });
  it("usually nothing: a roll of the dice first", async () => {
    expect(await decideRemark(deps({ rand: () => 0.99 }), tail(luna()), NOON)).toEqual({ said: false, why: "not now" });
  });
});

describe("when it stays quiet", () => {
  it("Off means off", async () => {
    saveProfile(db, { ...loadProfile(db), remarks: "off" });
    expect(await decideRemark(deps(), tail(), NOON)).toEqual({ said: false, why: "off" });
  });
  it("never in quiet hours", async () => {
    expect(await decideRemark(deps(), tail(), NIGHT)).toEqual({ said: false, why: "quiet hours" });
    saveParentSettings(db, { ...loadParentSettings(db), quietHours: { start: "11:00", end: "13:00" } });
    expect(await decideRemark(deps(), tail(), NOON)).toEqual({ said: false, why: "quiet hours" });
  });
  it("never when the energy is resting", async () => {
    const { llm, calls } = fakeLlm("Nice!");
    expect(await decideRemark(deps({ llm, energyMode: () => "resting", model: true }), tail(), NOON)).toEqual({ said: false, why: "resting" });
    expect(calls).toHaveLength(0);
  });
  it("never while a chat reply is pending", async () => {
    let finish!: () => void;
    const turn = withThreadLock(1, () => new Promise<void>((r) => { finish = r; }));
    expect(await decideRemark(deps(), tail(), NOON)).toEqual({ said: false, why: "chatting" });
    finish(); await turn; await new Promise((r) => setTimeout(r, 0));
    expect((await decideRemark(deps(), tail(), NOON)).said).toBe(true);
  });
  it("never twice about the same thing (in a day)", async () => {
    saveProfile(db, { ...loadProfile(db), remarks: "chatty" });
    const id = luna();
    expect((await decideRemark(deps(), tail(id), NOON)).said).toBe(true);
    expect(await decideRemark(deps(), tail(id), NOON + 10 * MIN)).toEqual({ said: false, why: "nothing new" });
    // Something else in the same batch is fine; so is the same thing tomorrow.
    const both: RemarkBody = { screen: "oc", events: [...tail(id).events, { kind: "oc.look", part: "hat", characterId: id }] };
    const r = await decideRemark(deps(), both, NOON + 20 * MIN);
    expect(r.said && r.remark.text).toMatch(/hat/i);
    expect((await decideRemark(deps(), tail(id), NOON + 24 * 60 * MIN)).said).toBe(true);
  });
  it("short sessions and blank scores aren't worth a word", async () => {
    expect((await decideRemark(deps(), { screen: "study", events: [{ kind: "study.flashcards", n: 1 }] }, NOON)).said).toBe(false);
    expect((await decideRemark(deps(), { screen: "study", events: [{ kind: "study.quiz", n: 2 }] }, NOON)).said).toBe(false);
  });
});

describe("local lines", () => {
  it("use her OC's names, deterministically", async () => {
    const id = luna();
    const f = factsFor(db, { kind: "oc.look", part: "tail", characterId: id });
    expect(f.name).toBe("Luna");
    const a = localLine({ kind: "oc.look", part: "tail", characterId: id }, f, "seed-1");
    expect(a).toBe(localLine({ kind: "oc.look", part: "tail", characterId: id }, f, "seed-1"));
    const all3 = new Set(["a", "b", "c", "d", "e", "f", "g"].map((s) => localLine({ kind: "oc.look", part: "tail", characterId: id }, f, s)));
    expect([...all3].some((l) => l?.includes("Very Luna"))).toBe(true);
    const r = await decideRemark(deps(), { screen: "oc", events: [{ kind: "oc.relationship", characterId: id }] }, NOON);
    expect(r.said && r.remark).toMatchObject({ source: "local", mood: "happy" });
    expect(r.said && r.remark.text).toMatch(/Luna|rival/);
  });
  it("cover every event, and every one passes the fixed rules", () => {
    const id = luna();
    const w = createWorld(db, { name: "Mistvale" });
    if (!w.ok) throw new Error("no world");
    const events = [
      { kind: "oc.created", characterId: id }, { kind: "oc.saved", characterId: id }, { kind: "oc.renamed", characterId: id },
      { kind: "oc.world", characterId: id, worldId: w.world.id }, { kind: "oc.timeline", worldId: w.world.id }, { kind: "map.pin" }, { kind: "map.region" },
      { kind: "map.path" }, { kind: "study.quiz", n: 4, of: 4 }, { kind: "study.quiz", n: 1, of: 4 }, { kind: "study.flashcards", n: 12 },
      { kind: "lang.flashcards", n: 8 }, { kind: "story.chapter" }, { kind: "art.piece" }, { kind: "idle" },
      ...(["hair", "tail", "ears", "eyes", "outfit", "hat", "accessories", "colours", "sticker", "face"] as const).map((part) => ({ kind: "oc.look", part, characterId: id })),
    ] as const;
    for (const e of events) {
      for (const seed of ["x", "y", "z"]) {
        const line = localLine(e, factsFor(db, e), seed);
        expect(line, e.kind).toBeTruthy();
        expect(lineOk(line!), line!).toBe(true);
      }
      expect(eventWords(e, factsFor(db, e))).toBeTruthy();
    }
    expect(localLine({ kind: "oc.world", characterId: id, worldId: w.world.id }, factsFor(db, { kind: "oc.world", characterId: id, worldId: w.world.id }), "q")).toMatch(/Mistvale/);
  });
  it("the fixed rules refuse pushy, guilt-tripping, nagging or romantic lines", () => {
    for (const bad of ["Come and chat with me!", "I missed you", "Don't forget your homework", "Time to take a break?", "Luna has a crush!", "Talk to me when you're done"]) {
      expect(lineOk(bad), bad).toBe(false);
    }
    expect(lineOk("Ooh, a dragon tail. Very Luna.")).toBe(true);
  });
});

describe("model lines", () => {
  it("sometimes: the small model, on the desk's budget, cached, checked", async () => {
    const { llm, calls } = fakeLlm("That map's coming on! Is the castle where the bridge story happened?");
    const safety = new StubSafety();
    const r = await decideRemark(deps({ llm, safety, model: true }), { screen: "map", events: [{ kind: "map.pin" }] }, NOON);
    expect(r.said && r.remark).toMatchObject({ source: "model", text: expect.stringMatching(/castle/) });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ bucket: "desk", kind: "remark" });
    expect(calls[0].params.model).toBe(config.anthropic.lowModel);
    expect(calls[0].params.max_tokens).toBeLessThanOrEqual(100);
    expect(JSON.stringify(calls[0].params.system)).toContain("ephemeral");
    expect(safety.outputs).toHaveLength(1);
  });
  it("not when the desk is out of energy (a local line instead)", async () => {
    const { llm, calls } = fakeLlm("Nice!");
    const r = await decideRemark(deps({ llm, deskCanWork: () => false, model: true }), tail(luna()), NOON);
    expect(r.said && r.remark.source).toBe("local");
    expect(calls).toHaveLength(0);
  });
  it("silence when the safety check says no, can't run, or the model fails", async () => {
    for (const [i, d] of [
      deps({ llm: fakeLlm("Lovely tail!").llm, safety: new StubSafety("no"), model: true }),
      deps({ llm: fakeLlm("Lovely tail!").llm, safety: new StubSafety("throws"), model: true }),
      deps({ llm: fakeLlm("", { throws: true }).llm, model: true }),
      deps({ llm: fakeLlm("I missed you! Come and chat with me.").llm, model: true }),
      deps({ llm: fakeLlm("").llm, model: true }),
    ].entries()) {
      _resetRemarks();
      const r = await decideRemark(d, tail(i + 1), NOON + i * 60 * MIN);
      expect(r, String(i)).toEqual({ said: false, why: "held back" });
    }
    expect(remarkState(db, NOON).count).toBe(0);
  });
  it("never invites the model to guess which character it is", () => {
    expect(eventWords({ kind: "oc.look", part: "hat", characterId: 999 }, factsFor(db, { kind: "oc.look", part: "hat", characterId: 999 }))).toMatch(/don't name or guess/);
    expect(eventWords({ kind: "oc.look", part: "hat" }, factsFor(db, { kind: "oc.look", part: "hat" }))).toMatch(/don't guess a name/);
  });
  it("the prompt keeps to the rules and uses profile.name", () => {
    const p = { ...loadProfile(db), name: "Nova" };
    const s = remarkSystem(p, "");
    expect(s).toContain("You are Nova");
    expect(s).toMatch(/Never ask her to come and chat/);
    expect(s).toMatch(/never romance/);
    expect(s).toMatch(/homework/);
  });
});

describe("ephemeral", () => {
  it("nothing goes into chat history, memory or reports: only a daily count", async () => {
    saveProfile(db, { ...loadProfile(db), remarks: "chatty" });
    const id = luna();
    await decideRemark(deps(), tail(id), NOON);
    await decideRemark(deps({ llm: fakeLlm("Ooh, nice hair!").llm, model: true }), { screen: "oc", events: [{ kind: "oc.look", part: "hair", characterId: id }] }, NOON + 5 * MIN);
    expect(all(db, "SELECT * FROM messages")).toEqual([]);
    expect(all(db, "SELECT * FROM memories")).toEqual([]);
    expect(all(db, "SELECT * FROM reports")).toEqual([]);
    expect(all(db, "SELECT * FROM checkins")).toEqual([]);
    const st = remarkState(db, NOON + 5 * MIN);
    expect(st.count).toBe(2);
    // The kept state has no words in it: counts, a time and topic keys made of ids.
    expect(JSON.stringify(st)).not.toMatch(/hair!|tail\./i);
    expect(JSON.stringify(st)).not.toContain("Luna");
  });
  it("a remark she answers is held for one chat turn only", async () => {
    const r = await decideRemark(deps(), tail(luna()), NOON);
    if (!r.said) throw new Error("said nothing");
    const text = takeRemark(r.remark.id, NOON + MIN);
    expect(text).toBe(r.remark.text);
    expect(remarkNote(text)).toContain(r.remark.text);
    expect(takeRemark(r.remark.id, NOON + MIN)).toBeNull();
    expect(remarkNote(null)).toBe("");
  });
});

// ── the route ─────────────────────────────────────────────────────────────────────────────
describe("POST /api/pip/remark", () => {
  const devWas = config.devLogin;
  beforeEach(() => { config.devLogin = true; });
  afterEach(() => { config.devLogin = devWas; });
  async function app(llm: LLM = fakeLlm().llm) {
    const a = Fastify();
    await a.register(cookie);
    registerAuth(a, db);
    const safety = new StubSafety();
    const reporter: Reporter & { sent: Report[] } = { name: "memory", sent: [], async send(r: Report) { this.sent.push(r); } };
    registerRoutes(a, { db, llm, safety, reporters: [reporter], studio: new Studio(db, llm, safety) });
    const kid = { cookies: { kith_sid: createSession(db, { sub: "dev:child", role: "child", name: "Sam" }) }, headers: { "x-kith": "1" } };
    const grownUp = { cookies: { kith_sid: createSession(db, { sub: "dev:parent", role: "parent", name: "Alex" }) }, headers: { "x-kith": "1" } };
    return { a, kid, grownUp, reporter };
  }
  const payload = { screen: "oc", events: [{ kind: "oc.look", part: "tail" }] };
  it("is the child's only, with X-Kith", async () => {
    const { a, kid, grownUp } = await app();
    expect((await a.inject({ method: "POST", url: "/api/pip/remark", payload })).statusCode).toBe(401);
    expect((await a.inject({ method: "POST", url: "/api/pip/remark", ...grownUp, payload })).statusCode).toBe(403);
    expect((await a.inject({ method: "POST", url: "/api/pip/remark", cookies: kid.cookies, payload })).statusCode).toBe(403);
    expect((await a.inject({ method: "POST", url: "/api/pip/remark", ...kid, payload: { screen: "oc", events: [{ kind: "keystroke", key: "a" }] } })).statusCode).toBe(400);
    expect((await a.inject({ method: "POST", url: "/api/pip/remark", ...kid, payload: { screen: "oc", events: [{ kind: "oc.saved", text: "what she typed" }] } })).statusCode).toBe(400);
    const r = await a.inject({ method: "POST", url: "/api/pip/remark", ...kid, payload });
    expect([200, 204]).toContain(r.statusCode);
    expect(all(db, "SELECT * FROM messages")).toEqual([]);
  });
  it("the status: her setting and today's count, for her and the parent (read-only)", async () => {
    const { a, kid, grownUp } = await app();
    const s = (await a.inject({ url: "/api/pip/remark/status", ...grownUp })).json();
    expect(s).toMatchObject({ level: "sometimes", today: 0 });
    expect((await a.inject({ url: "/api/pip/remark/status", ...kid })).statusCode).toBe(200);
    // She changes it with her profile; the parent can't.
    expect((await a.inject({ method: "PUT", url: "/api/profile", ...kid, payload: { remarks: "chatty" } })).json().remarks).toBe("chatty");
    expect((await a.inject({ method: "PUT", url: "/api/profile", ...grownUp, payload: { remarks: "off" } })).statusCode).toBe(403);
    expect((await a.inject({ method: "PUT", url: "/api/profile", ...kid, payload: { remarks: "always" } })).statusCode).toBeGreaterThanOrEqual(400);
    expect(loadProfile(db).remarks).toBe("chatty");
  });
});
