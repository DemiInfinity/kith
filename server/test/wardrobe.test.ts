// Pip's wardrobe and routine: the outfit for now (school, after school, weekend, holidays, bank
// holidays, the override, a DST edge), the caps, the school-name block, bank holidays from GOV.UK
// (cached, never failing), and who may change what.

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
import { bankHolidayDates, outfitLine, refreshBankHolidays, Routine, SCHOOL_NAME, todaysOutfit, Wardrobe, wardrobeProblems, MAX_OUTFITS } from "../src/pip/wardrobe.js";
import type { LLM } from "../src/llm.js";
import type { SafetyChecker } from "../src/safety/check.js";

const TZ = "Europe/London";
/** A London wall-clock time as an instant. */
const at = (s: string) => { const d = new Date(`${s}Z`); const off = new Date(d.toLocaleString("en-US", { timeZone: TZ })).getTime() - new Date(d.toLocaleString("en-US", { timeZone: "UTC" })).getTime(); return d.getTime() - off; };
const HAVE = new Set(["school", "home", "pjs", "sat", "sun", "summer", "hols", "bank", "party"]);
const R = (p: Partial<Routine> = {}) => Routine.parse({ on: true, school: "school", home: "home", pyjamas: "pjs", weekend: ["sat", "sun"], ...p });

describe("today's outfit", () => {
  it("is off until she turns the routine on", () => {
    expect(todaysOutfit(at("2026-11-30T10:00:00"), TZ, Routine.parse({}), HAVE, [], "22:00")).toEqual({ outfit: null, reason: "none" });
  });
  it("is the school outfit in school hours (from an hour before) on a school day, and home after", () => {
    expect(todaysOutfit(at("2026-11-30T07:30:00"), TZ, R(), HAVE, [], "22:00")).toEqual({ outfit: "school", reason: "school" }); // Monday
    expect(todaysOutfit(at("2026-11-30T15:29:00"), TZ, R(), HAVE, [], "22:00").outfit).toBe("school");
    expect(todaysOutfit(at("2026-11-30T15:30:00"), TZ, R(), HAVE, [], "22:00")).toEqual({ outfit: "home", reason: "after-school" });
    expect(todaysOutfit(at("2026-11-30T06:30:00"), TZ, R(), HAVE, [], "22:00").outfit).toBe("home");
  });
  it("puts pyjamas on from her quiet hours, only if she asked", () => {
    expect(todaysOutfit(at("2026-11-30T22:05:00"), TZ, R({ bedtime: true }), HAVE, [], "22:00")).toEqual({ outfit: "pjs", reason: "bedtime" });
    expect(todaysOutfit(at("2026-12-01T01:00:00"), TZ, R({ bedtime: true }), HAVE, [], "22:00").outfit).toBe("pjs");
    expect(todaysOutfit(at("2026-11-30T22:05:00"), TZ, R(), HAVE, [], "22:00").outfit).toBe("home");
  });
  it("rotates weekend outfits one a day, and follows edited school days", () => {
    expect(todaysOutfit(at("2026-11-28T11:00:00"), TZ, R(), HAVE, [], null)).toMatchObject({ reason: "weekend" }); // Saturday
    const sat = todaysOutfit(at("2026-11-28T11:00:00"), TZ, R(), HAVE, [], null).outfit, sun = todaysOutfit(at("2026-11-29T11:00:00"), TZ, R(), HAVE, [], null).outfit;
    expect([sat, sun].sort()).toEqual(["sat", "sun"]);
    expect(todaysOutfit(at("2026-11-28T20:00:00"), TZ, R(), HAVE, [], null).outfit).toBe(sat); // the same all day
    expect(todaysOutfit(at("2026-11-28T10:00:00"), TZ, R({ schoolDays: [6] }), HAVE, [], null).outfit).toBe("school");
  });
  it("wears the holiday outfit in her term holidays, and on bank holidays", () => {
    const r = R({ holidays: [{ name: "Christmas holidays", from: "2026-12-19", to: "2027-01-04", outfits: ["hols"] }], bankHolidays: { region: "england-and-wales", outfits: ["bank"] } });
    expect(todaysOutfit(at("2026-12-21T10:00:00"), TZ, r, HAVE, [], null)).toEqual({ outfit: "hols", reason: "holiday", holiday: "Christmas holidays" });
    expect(todaysOutfit(at("2027-01-05T10:00:00"), TZ, r, HAVE, [], null).outfit).toBe("school");
    expect(todaysOutfit(at("2026-08-31T10:00:00"), TZ, r, HAVE, ["2026-08-31"], null)).toEqual({ outfit: "bank", reason: "bank-holiday" });
  });
  it("uses summer and winter variants for home and weekends, not school", () => {
    const r = R({ seasonal: { summer: "summer", winter: null } });
    expect(todaysOutfit(at("2026-07-04T10:00:00"), TZ, r, HAVE, [], null)).toEqual({ outfit: "summer", reason: "season" });
    expect(todaysOutfit(at("2026-07-06T10:00:00"), TZ, r, HAVE, [], null).outfit).toBe("school");
    expect(todaysOutfit(at("2026-07-06T17:00:00"), TZ, r, HAVE, [], null).outfit).toBe("summer");
  });
  it("lets 'wear this today' win until midnight, and skips outfits no longer in the wardrobe", () => {
    const r = R({ override: { outfit: "party", date: "2026-11-30" } });
    expect(todaysOutfit(at("2026-11-30T10:00:00"), TZ, r, HAVE, [], null)).toEqual({ outfit: "party", reason: "override" });
    expect(todaysOutfit(at("2026-11-30T23:59:00"), TZ, r, HAVE, [], null).outfit).toBe("party");
    expect(todaysOutfit(at("2026-12-01T00:00:00"), TZ, r, HAVE, [], null).outfit).toBe("home");
    expect(todaysOutfit(at("2026-11-30T10:00:00"), TZ, r, new Set(["home"]), [], null)).toEqual({ outfit: "home", reason: "after-school" });
  });
  it("works in local time across the clocks changing (DST)", () => {
    // The clocks go forward at 01:00 on 29 March 2026: 08:30 local Monday 30 March is school time
    expect(todaysOutfit(Date.parse("2026-03-30T07:30:00Z"), TZ, R(), HAVE, [], null).outfit).toBe("school");
    // and back on 25 October: 15:00 UTC on Monday 26 October is 15:00 local (still school), 15:30 UTC is after school
    expect(todaysOutfit(Date.parse("2026-10-26T15:00:00Z"), TZ, R(), HAVE, [], null).outfit).toBe("school");
    expect(todaysOutfit(Date.parse("2026-10-26T15:30:00Z"), TZ, R(), HAVE, [], null).outfit).toBe("home");
    // and a family elsewhere gets their own clock
    expect(todaysOutfit(Date.parse("2026-11-30T14:00:00Z"), "America/New_York", R(), HAVE, [], null).outfit).toBe("school");
  });
  it("is mentioned lightly", () => {
    expect(outfitLine({ id: "sat", name: "Saturday hoodie", outfit: { clothes: {} }, reason: "weekend" }, "Pip")).toMatch(/Saturday hoodie.*never push/);
    expect(outfitLine(null, "Pip")).toBe("");
  });
});

describe("the wardrobe", () => {
  const outfit = (i: number, extra: object = {}) => ({ id: `o${i}`, name: `Outfit ${i}`, outfit: { clothes: { top: { id: "hoodie" } } }, ...extra });
  it("holds up to 20 outfits of clothes, a hat and extras only", () => {
    expect(Wardrobe.safeParse({ outfits: Array.from({ length: MAX_OUTFITS }, (_, i) => outfit(i)) }).success).toBe(true);
    expect(Wardrobe.safeParse({ outfits: Array.from({ length: MAX_OUTFITS + 1 }, (_, i) => outfit(i)) }).success).toBe(false);
    for (const bad of [{ hairStyle: "long" }, { skin: "deep" }, { ear: { id: "fox" } }, { tune: {} }, { eyes: {} }, { kind: "blob" }])
      expect(Wardrobe.safeParse({ outfits: [{ ...outfit(1), outfit: { clothes: {}, ...bad } }] }).success, JSON.stringify(bad)).toBe(false);
    expect(Wardrobe.safeParse({ outfits: [outfit(1), outfit(1)] }).success).toBe(false);
  });
  it("migrates: a stored wardrobe with no version loads as version 1", () => {
    expect(Wardrobe.parse({ outfits: [] }).v).toBe(1);
  });
  it("refuses a school's name, and uniforms only use uniform pieces (they have no text at all)", () => {
    for (const n of ["Greenfield Academy", "St Mary's Primary", "Oakwood High", "Riverside School", "School of St Jude"]) expect(SCHOOL_NAME.test(n), n).toBe(true);
    for (const n of ["School", "School day", "PE kit", "Comfy weekend", "Party", "Rainy day"]) expect(SCHOOL_NAME.test(n), n).toBe(false);
    expect(wardrobeProblems(Wardrobe.parse({ outfits: [{ ...outfit(1), name: "Oakwood High" }] }))).toMatch(/school’s name/);
    expect(wardrobeProblems(Wardrobe.parse({ outfits: [{ ...outfit(1), uniform: true, outfit: { clothes: { top: { id: "wizard" } } } }] }))).toMatch(/uniform pieces/);
    expect(wardrobeProblems(Wardrobe.parse({ outfits: [{ ...outfit(1), uniform: true, outfit: { clothes: { top: { id: "school", c: "#ffffff" }, outer: { id: "blazer", c: "#2b3560" }, bottom: { id: "pleated", p: "plaid" } } } }] }))).toBeNull();
    // there is nowhere to put text on a uniform
    expect(Wardrobe.safeParse({ outfits: [{ ...outfit(1), uniform: true, outfit: { clothes: { top: { id: "school" } }, badge: "Oakwood" } }] }).success).toBe(false);
  });
});

describe("bank holidays from GOV.UK", () => {
  let db: DB;
  beforeEach(() => { db = openDb(":memory:"); });
  const body = { "england-and-wales": { division: "england-and-wales", events: [{ title: "Christmas Day", date: "2026-12-25" }] }, scotland: { events: [{ date: "2026-12-25" }, { date: "2027-01-04" }] }, "northern-ireland": { events: [] } };
  it("fetches gov.uk only, sending nothing, caches a day, and keeps the cache when it fails", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const ok = (async (u: string, i?: RequestInit) => { calls.push([u, i]); return new Response(JSON.stringify(body)); }) as unknown as typeof fetch;
    expect(await refreshBankHolidays(db, ok, 1000)).toBe(true);
    expect(calls[0][0]).toBe("https://www.gov.uk/bank-holidays.json");
    expect(calls[0][1]?.method).toBe("GET");
    expect(calls[0][1]?.body).toBeUndefined();
    expect(bankHolidayDates(db, "scotland")).toEqual(["2026-12-25", "2027-01-04"]);
    expect(await refreshBankHolidays(db, ok, 2000)).toBe(false); // cached for a day
    const broken = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect(await refreshBankHolidays(db, broken, 1000 + 86_400_001)).toBe(false);
    expect(bankHolidayDates(db, "england-and-wales")).toEqual(["2026-12-25"]);
    expect(bankHolidayDates(openDb(":memory:"), "england-and-wales")).toEqual([]);
  });
});

describe("the wardrobe and routine endpoints", () => {
  let db: DB;
  const devWas = config.devLogin;
  beforeEach(() => { config.devLogin = true; db = openDb(":memory:"); saveProfile(db, CompanionProfile.parse({ name: "Pip", setupDone: true })); return () => { config.devLogin = devWas; }; });
  const safety: SafetyChecker = { async checkInput() { return { level: "none", categories: [], parentSummary: "", steer: "", source: "rules" }; }, async checkOutput() { return { ok: true, categories: [], reason: "" }; } } as SafetyChecker;
  const llm = { available: false, async call() { return {} as Anthropic.Message; } } as unknown as LLM;
  async function app() {
    const a = Fastify(); await a.register(cookie); registerAuth(a, db);
    registerRoutes(a, { db, llm, safety, reporters: [], studio: new Studio(db, llm, safety) });
    const kid = { cookies: { kith_sid: createSession(db, { sub: "dev:child", role: "child", name: "Sam" }) }, headers: { "x-kith": "1" } };
    const grownUp = { cookies: { kith_sid: createSession(db, { sub: "dev:parent", role: "parent", name: "Alex" }) }, headers: { "x-kith": "1" } };
    return { a, kid, grownUp };
  }
  const w = { outfits: [{ id: "school", name: "School", outfit: { clothes: { top: { id: "school" } } } }, { id: "comfy", name: "Comfy weekend", outfit: { clothes: { top: { id: "hoodie" } }, hat: { id: "beanie" } } }] };
  it("lets her change them, the parent only look, and nobody else in", async () => {
    const { a, kid, grownUp } = await app();
    expect((await a.inject({ url: "/api/pip/wardrobe" })).statusCode).toBe(401);
    expect((await a.inject({ method: "PUT", url: "/api/pip/wardrobe", ...grownUp, payload: w })).statusCode).toBe(403);
    expect((await a.inject({ method: "PUT", url: "/api/pip/routine", ...grownUp, payload: {} })).statusCode).toBe(403);
    expect((await a.inject({ method: "POST", url: "/api/pip/wear-today", ...grownUp, payload: { outfit: null } })).statusCode).toBe(403);
    expect((await a.inject({ method: "PUT", url: "/api/pip/wardrobe", ...kid, payload: w })).statusCode).toBe(200);
    expect((await a.inject({ url: "/api/pip/wardrobe", ...grownUp })).json().outfits).toHaveLength(2);
    expect((await a.inject({ url: "/api/pip/routine", ...grownUp })).statusCode).toBe(200);
  });
  it("refuses a school's name and wear-today for an outfit that isn't there; the state shows what's worn", async () => {
    const { a, kid } = await app();
    const bad = await a.inject({ method: "PUT", url: "/api/pip/wardrobe", ...kid, payload: { outfits: [{ ...w.outfits[0], name: "Oakwood High" }] } });
    expect(bad.statusCode).toBe(422);
    await a.inject({ method: "PUT", url: "/api/pip/wardrobe", ...kid, payload: w });
    expect((await a.inject({ method: "POST", url: "/api/pip/wear-today", ...kid, payload: { outfit: "nope" } })).statusCode).toBe(404);
    const r = await a.inject({ method: "POST", url: "/api/pip/wear-today", ...kid, payload: { outfit: "comfy" } });
    expect(r.json().current).toMatchObject({ id: "comfy", reason: "override" });
    const st = (await a.inject({ url: "/api/state", ...kid })).json();
    expect(st.outfit).toMatchObject({ id: "comfy", name: "Comfy weekend" });
    expect((await a.inject({ url: "/api/pip/wardrobe?for=999", ...kid })).statusCode).toBe(404);
  });
});
