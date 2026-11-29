import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { all, openDb, type DB } from "../src/db.js";
import { config } from "../src/config.js";
import { createSession, registerAuth } from "../src/auth.js";
import { registerAsks } from "../src/routes-asks.js";
import { Browser } from "../src/desk/browse.js";
import { ASK_TTL_MS, decideAsk, raiseAsk } from "../src/desk/asks.js";
import {
  ageFrom, BAND_DEFAULTS, bandDefaults, bandForAge, blockRules, CategoryLists, classify, domainHash, effectiveBand, HashList, PRIMARY,
} from "../src/desk/blocklist.js";
import { BrowserSettings, loadParentSettings, ParentSettings, saveParentSettings, upgradeBrowser } from "../src/settings.js";
import { DeskStream } from "../src/desk/stream.js";
import type { DeskClient } from "../src/desk/deskClient.js";
import type { SafetyChecker } from "../src/safety/check.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "kith-asks-"));
const noFetch = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
const okSafety: SafetyChecker = {
  checkInput: async () => ({ level: "none", categories: [], parentSummary: "", steer: "", source: "rules" }),
  checkOutput: async () => ({ ok: true, categories: [], reason: "" }),
};
const fakeDesk = (text = "Cells are the basic unit of life.") => ({ browse: async (url: string) => ({ url, title: "A page", text }) }) as unknown as DeskClient;
const setBrowser = (db: DB, patch: Partial<BrowserSettings>) => { const s = loadParentSettings(db); saveParentSettings(db, { ...s, browser: { ...s.browser, ...patch } }); };

describe("age bands", () => {
  it("each age gets its band", () => {
    expect([8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 6].map(bandForAge)).toEqual(["8-10", "8-10", "11-12", "11-12", "13-15", "13-15", "13-15", "16-17", "16-17", "16-17", "8-10"]);
  });
  it("works the age out from a birth year and month", () => {
    const now = new Date(2026, 10, 29); // 29 November 2026
    expect(ageFrom(2012, 6, now)).toBe(14);
    expect(ageFrom(2012, 12, now)).toBe(13); // not had this year's birthday yet
    expect(ageFrom(0, 0, now)).toBeNull();
    expect(effectiveBand({ birthYear: 2012, birthMonth: 6, band: "auto" }, now)).toBe("13-15");
    expect(effectiveBand({ birthYear: 2012, birthMonth: 6, band: "16-17" }, now)).toBe("16-17"); // the parent's pick wins
    expect(effectiveBand({ birthYear: 0, birthMonth: 0, band: "auto" }, now)).toBeNull();
  });
  it("13–15 blocks what the parent asked for and leaves the rest of the web open", () => {
    const d = BAND_DEFAULTS["13-15"];
    for (const c of ["adult", "selfharm", "gambling", "dating", "strangers", "substances", "weapons", "violence"] as const) expect(d).toContain(c);
    expect(d).not.toContain("social");
    expect(d).not.toContain("stunts");
    const s = BrowserSettings.parse({ categories: d });
    const r = blockRules(s, null);
    for (const h of ["www.reddit.com", "www.youtube.com", "en.wikipedia.org", "minecraft.fandom.com", "store.steampowered.com", "news.ycombinator.com"]) expect(classify(h, r).blocked, h).toBe(false);
    for (const h of ["pornhub.com", "www.bet365.com", "tinder.com", "omegle.com", "myproana.com", "bestgore.fun"]) expect(classify(h, r).blocked, h).toBe(true);
  });
  it("every band blocks the primary priority categories; the youngest block social media too", () => {
    for (const b of ["8-10", "11-12", "13-15", "16-17"] as const) for (const c of PRIMARY) expect(BAND_DEFAULTS[b]).toContain(c);
    expect(BAND_DEFAULTS["8-10"]).toContain("social");
    expect(BAND_DEFAULTS["11-12"]).toContain("social");
    expect(BAND_DEFAULTS["16-17"]).not.toContain("violence");
    expect(bandDefaults(null)).toEqual(BrowserSettings.parse({}).categories); // no age yet: everything
  });
  it("the age lives in the parent settings, and old browser settings upgrade without losing anything", () => {
    expect(ParentSettings.parse({}).age).toEqual({ birthYear: 0, birthMonth: 0, band: "auto" });
    expect(() => ParentSettings.parse({ age: { birthYear: 1950 } })).toThrow();
    const up = upgradeBrowser({ categories: ["adult", "harm", "social"], blockLists: ["https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/gambling-porn/hosts", "https://lists.example/mine.txt"] });
    expect(up.categories).toEqual(expect.arrayContaining(["adult", "violence", "selfharm", "weapons", "substances", "social", "strangers", "hate"]));
    expect(up.extraLists).toEqual([{ url: "https://lists.example/mine.txt", category: "adult" }]);
    expect(up.blockLists).toBeUndefined();
  });
});

describe("category lists", () => {
  it("hashes the same way as the egress proxy (egress/test/allow.test.ts pins the same values)", () => {
    expect(domainHash("example.com")).toBe(2361327466091400);
    expect(domainHash("bet365.com")).toBe(2857915010059138);
    const l = new HashList(["b.example", "a.example", "b.example"]);
    expect(l.size).toBe(2);
    expect(l.has("a.example")).toBe(true);
    expect(l.has("c.example")).toBe(false);
  });
  it("loads verified lists, keeps the cached copy when a download fails or looks wrong, and caps the size", async () => {
    const dir = tmp();
    const def = { id: "test-gambling", category: "gambling" as const, name: "t", url: "https://lists.example/g", licence: "MIT", home: "" };
    const many = Array.from({ length: 2000 }, (_, i) => `site${i}.example`).join("\n");
    let body = `# a list\n${many}\nyoutube.com\n`;
    const f = (async () => new Response(body)) as unknown as typeof fetch;
    const l = new CategoryLists(dir, f, { maxBytes: 1_000_000, maxDomains: 5000 });
    await l.refresh([def]);
    expect(l.forCategory("gambling")[0].has("site7.example")).toBe(true);
    expect(l.forCategory("gambling")[0].has("youtube.com")).toBe(false); // big sites never come from a public list
    // A broken download (HTML, a much shorter list, too big): the last good copy stays.
    for (const bad of ["<html><body>Oops</body></html>", "only.example\n", "x".repeat(2_000_000)]) {
      body = bad;
      await l.refresh([def], true);
      expect(l.forCategory("gambling")[0].has("site7.example"), bad.slice(0, 20)).toBe(true);
    }
    expect(l.status()[0]).toMatchObject({ id: "test-gambling", ok: false });
    // A fresh start reads the cache from disk, even when the network is down.
    const again = new CategoryLists(dir, noFetch);
    await again.refresh([def], true);
    expect(again.forCategory("gambling")[0].has("site1999.example")).toBe(true);
  });
  it("the allow list beats a category, never a primary priority one", () => {
    const s = BrowserSettings.parse({});
    const allow = new Map<string, number | null>([["omegle.com", null], ["pornhub.com", null], ["bet365.com", Date.now() - 1]]);
    const r = blockRules(s, null, allow);
    expect(classify("omegle.com", r)).toEqual({ blocked: false, why: "allowed" });
    expect(classify("pornhub.com", r)).toMatchObject({ blocked: true, category: "adult", locked: true });
    expect(classify("bet365.com", r)).toMatchObject({ blocked: true, category: "gambling", locked: false }); // that allowance ran out
    expect(classify("www.samaritans.org", r)).toEqual({ blocked: false, why: "support" });
  });
});

describe("asking to visit a site", () => {
  let db: DB;
  let app: FastifyInstance;
  let kid: string, mum: string;
  let browser: Browser;
  let wasDev: boolean;
  let changes = 0;
  beforeEach(async () => {
    db = openDb(":memory:");
    wasDev = config.devLogin;
    config.devLogin = true;
    app = Fastify();
    await app.register(cookie);
    registerAuth(app, db);
    browser = new Browser(db, fakeDesk(), okSafety, noFetch, tmp());
    changes = 0;
    registerAsks(app, { db, studio: { browser } as never, reporters: [], safety: okSafety, onChange: () => { changes++; } });
    kid = createSession(db, { sub: "dev:child", role: "child", name: "Sam" });
    mum = createSession(db, { sub: "dev:parent", role: "parent", name: "Mum" });
  });
  afterEach(async () => { config.devLogin = wasDev; await app.close(); });
  const as = (who: string) => ({
    get: (url: string) => app.inject({ url, cookies: { kith_sid: who } }),
    post: (url: string, payload: unknown = {}) => app.inject({ method: "POST", url, cookies: { kith_sid: who }, headers: { "x-kith": "1" }, payload }),
    del: (url: string) => app.inject({ method: "DELETE", url, cookies: { kith_sid: who }, headers: { "x-kith": "1" } }),
  });

  it("she asks, the parent allows it for a week, and the site opens (logged for her to see)", async () => {
    expect(browser.allowed("https://omegle.com/")).toBe(false);
    const r = await as(kid).post("/api/browser/asks", { url: "https://omegle.com/", reason: "my friend's art stream" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ duplicate: false, ask: { host: "omegle.com", status: "open" } });
    expect(changes).toBe(1);
    // Asking twice is one ask.
    expect((await as(kid).post("/api/browser/asks", { url: "https://www.omegle.com/x" })).json()).toMatchObject({ duplicate: true });
    const parent = (await as(mum).get("/api/browser/asks")).json();
    expect(parent.asks[0]).toMatchObject({ host: "omegle.com", category: "strangers", reason: "my friend's art stream", by: "child", label: "Anonymous chat and meeting strangers" });
    expect("title" in parent.asks[0]).toBe(true);
    const id = parent.asks[0].id;
    // Only the parent answers.
    expect((await as(kid).post(`/api/parent/browser/asks/${id}`, { choice: "always" })).statusCode).toBe(403);
    const d = await as(mum).post(`/api/parent/browser/asks/${id}`, { choice: "week" });
    expect(d.json()).toMatchObject({ words: "allowed for a week", ask: { status: "allowed", choice: "week" } });
    expect(browser.allowed("https://omegle.com/")).toBe(true);
    // Her view: no preview, kind words.
    const mine = (await as(kid).get("/api/browser/asks")).json().asks[0];
    expect(mine.title).toBeUndefined();
    expect(mine.outcome).toMatch(/said yes: omegle.com is allowed for a week/);
    const acts = all<{ text: string }>(db, "SELECT text FROM desk_activity").map((a) => a.text);
    expect(acts).toContain(`Asked ${config.people.parentLabel} about omegle.com, allowed for a week`);
    // Taken off the list again.
    expect((await as(mum).del("/api/parent/browser/allow?host=omegle.com")).json()).toEqual({ removed: true });
    expect(browser.allowed("https://omegle.com/")).toBe(false);
  });

  it("never for primary priority categories: she can't ask, and the parent can't allow", async () => {
    const r = await as(kid).post("/api/browser/asks", { url: "https://pornhub.com/" });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ code: "locked" });
    // Even an ask that somehow exists can't be allowed.
    db.prepare("INSERT INTO web_asks(ts, host, url, category, by) VALUES (?,?,?,?,?)").run(Date.now(), "pornhub.com", "https://pornhub.com/", "adult", "child");
    const id = all<{ id: number }>(db, "SELECT id FROM web_asks")[0].id;
    expect((await as(mum).post(`/api/parent/browser/asks/${id}`, { choice: "always" })).statusCode).toBe(409);
    expect(browser.allowed("https://pornhub.com/")).toBe(false);
  });

  it("'Not this one' goes back to her kindly; 'Allow once' lasts as long as the parent set", async () => {
    setBrowser(db, { asks: { ...loadParentSettings(db).browser.asks, onceMinutes: 15 } });
    await as(kid).post("/api/browser/asks", { url: "https://bet365.com/" });
    await as(kid).post("/api/browser/asks", { url: "https://tinder.com/" });
    const asks = (await as(mum).get("/api/browser/asks")).json().asks as { id: number; host: string }[];
    await as(mum).post(`/api/parent/browser/asks/${asks.find((a) => a.host === "bet365.com")!.id}`, { choice: "no" });
    const once = await as(mum).post(`/api/parent/browser/asks/${asks.find((a) => a.host === "tinder.com")!.id}`, { choice: "once" });
    expect(once.json().words).toBe("allowed for 15 minutes");
    expect(once.json().ask.until - once.json().ask.decided_ts).toBe(15 * 60_000);
    const mine = (await as(kid).get("/api/browser/asks")).json().asks as { host: string; outcome: string }[];
    expect(mine.find((a) => a.host === "bet365.com")!.outcome).toMatch(/said not this one, this time\. Thanks for asking first/);
    // Answered once only.
    expect((await as(mum).post(`/api/parent/browser/asks/${asks[0].id}`, { choice: "always" })).statusCode).toBe(409);
  });

  it("at most the open asks the parent set, and asks expire after 7 days", () => {
    const s = { ...loadParentSettings(db).browser, asks: { ...loadParentSettings(db).browser.asks, maxOpen: 2 } };
    const t0 = 1_000_000_000_000;
    expect(raiseAsk(db, s, { url: "https://bet365.com/", category: "gambling", by: "child" }, t0).ok).toBe(true);
    expect(raiseAsk(db, s, { url: "https://tinder.com/", category: "dating", by: "child" }, t0).ok).toBe(true);
    expect(raiseAsk(db, s, { url: "https://omegle.com/", category: "strangers", by: "child" }, t0)).toMatchObject({ ok: false, code: "too-many" });
    // A week later both have expired, so there's room again.
    const later = t0 + ASK_TTL_MS + 1;
    expect(raiseAsk(db, s, { url: "https://omegle.com/", category: "strangers", by: "child" }, later).ok).toBe(true);
    expect(all<{ status: string }>(db, "SELECT status FROM web_asks ORDER BY id").map((r) => r.status)).toEqual(["expired", "expired", "open"]);
    expect(decideAsk(db, s, 1, "always", later)).toMatchObject({ ok: false });
  });

  it("follows the parent's settings: asking off, categories, a reason, and Pip asking", async () => {
    const base = loadParentSettings(db).browser.asks;
    setBrowser(db, { asks: { ...base, reasonRequired: true } });
    expect((await as(kid).post("/api/browser/asks", { url: "https://bet365.com/" })).json()).toMatchObject({ code: "reason-needed" });
    setBrowser(db, { asks: { ...base, categories: ["dating"] } });
    expect((await as(kid).post("/api/browser/asks", { url: "https://bet365.com/", reason: "x" })).json()).toMatchObject({ code: "not-askable" });
    expect(browser.verdict("https://bet365.com/").blocked && browser.verdict("https://bet365.com/")).toMatchObject({ askable: false });
    setBrowser(db, { asks: { ...base, enabled: false } });
    expect(browser.verdict("https://tinder.com/")).toMatchObject({ blocked: true, askable: false });
    setBrowser(db, { asks: { ...base, companion: false } });
    const r = await browser.readPage("https://tinder.com/", "a desk job", 3);
    expect(r).toEqual({ ok: false, reason: "That site's blocked (category: Dating and adult chat)." });
    expect(all(db, "SELECT id FROM web_asks")).toHaveLength(0);
    setBrowser(db, { asks: { ...base } });
    const r2 = await browser.readPage("https://tinder.com/", "a desk job", 3);
    expect(r2.ok === false && r2.reason).toMatch(/so I've asked .* about it and carried on without it/);
    expect(all(db, "SELECT by, job_id FROM web_asks")).toEqual([{ by: "companion", job_id: 3 }]);
  });

  it("can tell the parent by report instead of a push", async () => {
    setBrowser(db, { asks: { ...loadParentSettings(db).browser.asks, notify: "report" } });
    await as(kid).post("/api/browser/asks", { url: "https://bet365.com/" });
    expect(all<{ category: string; parent_text: string }>(db, "SELECT category, parent_text FROM reports")).toEqual([
      { category: "web-ask", parent_text: expect.stringMatching(/asked to visit bet365.com \(Gambling and betting\)/) },
    ]);
  });

  it("safe-list mode: an approved ask adds the site to what can be reached", async () => {
    setBrowser(db, { mode: "safelist" });
    expect(browser.verdict("https://www.example.org/x")).toMatchObject({ blocked: true, category: "safelist", askable: true });
    await as(kid).post("/api/browser/asks", { url: "https://www.example.org/x" });
    const id = (await as(mum).get("/api/browser/asks")).json().asks[0].id;
    await as(mum).post(`/api/parent/browser/asks/${id}`, { choice: "always" });
    expect(browser.allowed("https://www.example.org/y")).toBe(true);
    expect(browser.deskRules().sites).toContain("example.org");
  });

  it("Test a site says which category blocks a domain", async () => {
    expect((await as(mum).get("/api/parent/browser/test?site=www.bet365.com")).json()).toMatchObject({ blocked: true, category: "gambling", label: "Gambling and betting", locked: false });
    expect((await as(mum).get("/api/parent/browser/test?site=pornhub.com")).json()).toMatchObject({ blocked: true, locked: true });
    expect((await as(mum).get("/api/parent/browser/test?site=en.wikipedia.org")).json()).toMatchObject({ blocked: false });
    expect((await as(kid).get("/api/parent/browser/test?site=x.com")).statusCode).toBe(403);
  });
});

describe("pages that promote self-harm are withheld", () => {
  it("from Pip (a mocked checker says so), with support lines, never the page", async () => {
    const db = openDb(":memory:");
    const safety: SafetyChecker = { ...okSafety, checkOutput: async () => ({ ok: false, categories: ["self_harm_promotion"], reason: "x" }) };
    const b = new Browser(db, fakeDesk("Some page text"), safety, noFetch, tmp());
    const r = await b.readPage("https://www.example.org/forum", "a question in chat", null);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toMatch(/held back.*Samaritans on 116 123/s);
    expect(r.ok === false && r.reason).not.toMatch(/Some page text/);
    expect(all<{ outcome: string; title: string }>(db, "SELECT outcome, title FROM browse_log")).toEqual([{ outcome: "withheld: self-harm or suicide promotion", title: "www.example.org" }]);
  });
  it("by the fixed rules too, even before the checker; support sites stay readable", async () => {
    const db = openDb(":memory:");
    const b = new Browser(db, fakeDesk("Thinspo of the day and pro-ana tips"), okSafety, noFetch, tmp());
    expect(await b.pageCheck("Thinspo of the day", "x")).toEqual({ ok: false, selfHarm: true });
    expect(await b.pageCheck("If you're thinking about how to kill yourself, please call us.", "x", true)).toEqual({ ok: true, selfHarm: false });
    expect((await b.readPage("https://www.example.org/", "x", null)).ok).toBe(false);
  });
  it("from her view when she opened it herself: replaced by a kind page, and told first", async () => {
    const db = openDb(":memory:");
    const acts: string[] = [];
    const studio = {
      desk: { pageText: async () => ({ url: "https://bad.example/p", title: "t", text: "how to hide your cuts from parents" }), act: async (a: { type: string }) => { acts.push(a.type); return { url: "", title: "", navigated: false }; } },
      browser: { reporters: [], verdict: () => ({ blocked: false, host: "bad.example" }), pageCheck: async () => ({ ok: false, selfHarm: true }), safeTitle: async (t: string) => t },
      jobs: () => [],
    };
    const s = new DeskStream({ db, studio: studio as never, upstream: async function* () { /* nothing */ }, post: async () => ({ status: 200, body: {} }) });
    await s.checkChildPage("https://bad.example/p");
    await new Promise((r) => setImmediate(r));
    expect(acts).toEqual(["withhold"]);
    expect(all<{ outcome: string }>(db, "SELECT outcome FROM browse_log")[0].outcome).toBe("withheld: self-harm or suicide promotion");
    expect(all<{ category: string }>(db, "SELECT category FROM reports")[0].category).toBe("self_harm");
    // Told first, in her chat.
    expect(all<{ text: string }>(db, "SELECT text FROM messages")[0].text).toMatch(/passed it to .* You're not in trouble/);
    s.shutdown();
  });
});
