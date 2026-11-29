// Pip's browser: a real Chromium (Playwright) with tabs and its own saved storage (cookies, site
// data), kept in the desk's volume so sites remember their settings. The parent can clear it.
// - All traffic goes through the egress proxy, which applies the family's block list (with the big
//   public list on top). The same rules are checked here for every request.
// - JavaScript is on, so sites work properly. Pip itself only reads: it never types, never sends
//   forms, and stops at robot checks (CAPTCHAs, "are you human?") without trying to get past them.
// - People can take over: they click, scroll, type and use tabs. Signing in isn't allowed: password
//   fields can't be typed into and anything sent with a password in it is blocked.
// - No downloads, no uploads, no notifications, camera, microphone or location.
// - What Pip reads is returned as data for the Kith server to check; nothing on a page can tell
//   the desk to do anything. It reads the main text (see read.ts: reader-style extraction, cookie
//   pop-ups hidden but never answered, a few screens scrolled for lazy-loaded text) and the links
//   the family's rules allow, so it can follow them as new visits.

import fs from "node:fs";
import path from "node:path";
import type { BrowserContext, Page, Request, Route } from "playwright-core";
import { looksLikeRobotCheck, pageAllowed, resourceAllowed, type BrowseRules } from "./rules.js";
import { homePage } from "./home.js";
import { clearBrowserCaches } from "./disk.js";
import { friendlyError, HIDE_OVERLAYS, keepLinks, looksLikeConsentWall, READER_SCRIPT, readableType, statusMessage, tidyText, type PageLink } from "./read.js";
import { CHROMIUM_ARGS, maxTabs } from "./chromium.js";
import { cast, changed } from "./events.js";

export interface Visit { url: string; title: string; text: string; links: PageLink[]; reader: boolean; why: string; jobId: number | null; ts: number }
/** How many screens Pip scrolls through while reading (so lazy-loaded text appears). */
const READ_SCREENS = 6;
/** A standard 16:9 desktop. */
export const VIEW = { width: 1280, height: 720 };
const MAX_TABS = maxTabs(); // as many as fit the container's memory (see chromium.ts)
const IDLE_MINUTES = Math.max(1, Number(process.env.DESK_BROWSER_IDLE_MINUTES ?? 2));
const PROFILE = path.join(process.env.DESK_DIR ?? "./desk-data", "browser");

export interface TabInfo { title: string; url: string }
export interface Live {
  busy: boolean; url: string; title: string; why: string; jobId: number | null; ts: number; frame: string;
  cursor: { x: number; y: number }; robotCheck?: boolean; signIn?: boolean; tabs: TabInfo[]; active: number;
  /** The last page navigation the rules (here or at the egress proxy) refused, for the blocked page. */
  blocked?: { url: string; ts: number } | null;
  /** The page on show was held back by the server's page check (a kind support page is shown instead). */
  withheld?: boolean;
}

let live: Live = { busy: false, url: "", title: "", why: "", jobId: null, ts: 0, frame: "", cursor: { x: VIEW.width / 2, y: VIEW.height / 2 }, tabs: [], active: 0 };
export const liveView = () => live;

type PW = typeof import("playwright-core");
let pw: Promise<PW> | null = null;
const load = () => (pw ??= import("playwright-core"));

// ── One browser, kept between visits ────────────────────────────────────────────────────────

let ctx: BrowserContext | null = null;
let starting: Promise<BrowserContext> | null = null;
let rules: BrowseRules = { mode: "blocklist", sites: [], assetHosts: [] };
let driver: string | null = null; // who has taken over, if anyone
let companion = "Pip";

/** Shows the homepage in a tab. */
async function goHome(p: Page) {
  await p.setContent(homePage({ name: companion, sites: rules.sites, mode: rules.mode }), { waitUntil: "domcontentloaded" }).catch(() => undefined);
  await p.focus("input[name=q]").catch(() => undefined); // ready to type a search
}
let tabs: Page[] = [];
let active = 0;
let closeTimer: ReturnType<typeof setTimeout> | null = null;

/** Anything sent with a password in it (a sign-in) is blocked. */
export function looksLikeSignIn(body: string | null): boolean {
  return !!body && /(^|[&"{,\s])"?(pass(word|wd)?|pwd|passcode|pin)"?\s*[=:]/i.test(body);
}

/** A page navigation was refused: remembered (the server says why, and offers to ask). */
function noteBlocked(url: string) {
  if (!/^https?:/.test(url)) return;
  live = { ...live, blocked: { url: url.slice(0, 500), ts: Date.now() } };
  changed();
}
function isPageNav(r: Request) {
  try { return r.resourceType() === "document" && r.isNavigationRequest() && r.frame() === r.frame().page().mainFrame(); } catch { return false; }
}

function onRequest(route: Route, r: Request) {
  const method = r.method();
  if (!resourceAllowed(r.url(), r.resourceType(), method, rules)) {
    if (isPageNav(r)) noteBlocked(r.url());
    return route.abort("blockedbyclient");
  }
  if (isPageNav(r) && (live.blocked || live.withheld)) { live = { ...live, blocked: null, withheld: false }; changed(); }
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    // Pip never sends anything. People who take over can use search boxes and site buttons, but not sign in.
    if (!driver) return route.abort("blockedbyclient");
    if (looksLikeSignIn(r.postData())) return route.abort("blockedbyclient");
  }
  return route.continue();
}

async function context(): Promise<BrowserContext> {
  if (ctx) return ctx;
  if (starting) return starting;
  starting = (async () => {
    const { chromium } = await load();
    fs.mkdirSync(PROFILE, { recursive: true });
    const c = await chromium.launchPersistentContext(PROFILE, {
      headless: true,
      proxy: { server: process.env.DESK_EGRESS_PROXY ?? "http://egress:3128" },
      args: CHROMIUM_ARGS,
      javaScriptEnabled: true, acceptDownloads: false, serviceWorkers: "block", viewport: VIEW, locale: "en-GB",
      permissions: [],
    });
    await c.route("**/*", onRequest);
    // The egress proxy refuses what's on the big public lists: the tunnel fails, and that's a block too.
    c.on("requestfailed", (r) => { if (isPageNav(r) && /ERR_TUNNEL_CONNECTION_FAILED|ERR_PROXY/.test(r.failure()?.errorText ?? "")) noteBlocked(r.url()); });
    // SafeSearch strict on Bing, for every search, even if a page drops the setting from the link.
    await c.addCookies([{ name: "SRCHHPGUSR", value: "ADLT=STRICT", domain: ".bing.com", path: "/", secure: true }]).catch(() => undefined);
    c.on("page", (p) => adopt(p));
    for (const p of c.pages()) await p.close().catch(() => undefined);
    tabs = [];
    ctx = c;
    c.on("close", () => { ctx = null; tabs = []; changed(); });
    return c;
  })();
  try { return await starting; } finally { starting = null; }
}

/** New tabs (including ones a page opens) join the strip and become the active tab. */
function adopt(p: Page) {
  if (tabs.includes(p)) return;
  p.on("filechooser", () => undefined); // never pick or upload files
  p.on("dialog", (d) => void d.dismiss().catch(() => undefined));
  p.on("close", () => {
    const i = tabs.indexOf(p);
    if (i >= 0) { tabs.splice(i, 1); if (active >= tabs.length) active = Math.max(0, tabs.length - 1); }
    changed();
  });
  tabs.push(p);
  // Too many tabs: the oldest go. They're taken off the strip straight away (their close events
  // arrive later, and find nothing left to remove).
  for (const old of capTabs(tabs)) void old.close().catch(() => undefined);
  active = tabs.length - 1;
  changed();
}

/** Takes the oldest tabs off `list` (in place) so at most `max` stay, and returns the ones removed. */
export function capTabs<T>(list: T[], max = MAX_TABS): T[] {
  return list.length > max ? list.splice(0, list.length - max) : [];
}

async function newTab(): Promise<Page> {
  const c = await context();
  const p = await c.newPage();
  adopt(p);
  return p;
}

function keepAlive() {
  if (closeTimer) clearTimeout(closeTimer);
  // Chromium only runs while it's needed: it shuts after 2 quiet minutes (storage stays on disk, so
  // nothing is lost) and starts again the next time a desk job or a person uses it.
  closeTimer = setTimeout(() => void shutdown(), IDLE_MINUTES * 60_000);
  if (driver) idleRelease();
}
let releaseTimer: ReturnType<typeof setTimeout> | null = null;
function idleRelease() {
  if (releaseTimer) clearTimeout(releaseTimer);
  releaseTimer = setTimeout(() => void release(), 3 * 60_000);
}

async function shutdown() {
  const c = ctx;
  ctx = null; tabs = []; driver = null;
  live = { ...live, busy: false, tabs: [], active: 0 };
  changed();
  await c?.close().catch(() => undefined);
  // Free the disk: Chromium's caches go (cookies and site data stay).
  try { clearBrowserCaches(PROFILE); } catch { /* fine */ }
}

async function robotCheck(page: Page, status = 200) {
  const title = await page.title().catch(() => "");
  const text = (await page.evaluate("document.body ? document.body.innerText : ''").catch(() => "")) as string;
  return looksLikeRobotCheck(title, text, page.frames().map((f) => f.url()), status);
}
async function asksForPassword(page: Page) {
  return (await page.locator("input[type=password]:visible").count().catch(() => 0)) > 0;
}

async function snap(why: string, extra: Partial<Live> = {}) {
  const page = tabs[active];
  const infos = await Promise.all(tabs.map(async (t) => ({ title: (await t.title().catch(() => "")).slice(0, 80) || "New tab", url: t.url() === "about:blank" ? "" : t.url() })));
  if (!page) {
    live = { ...live, busy: false, url: "", title: "", why, ts: Date.now(), frame: "", tabs: infos, active: 0, ...extra };
    changed();
    return live;
  }
  // While the live stream is running, its latest picture is used (no extra screenshot).
  const shot = cast.on ? null : await page.screenshot({ type: "jpeg", quality: 55 }).catch(() => null);
  live = {
    ...live, busy: false, url: page.url() === "about:blank" ? "" : page.url(), title: (await page.title().catch(() => "")).slice(0, 200), why, ts: Date.now(),
    frame: shot ? `data:image/jpeg;base64,${shot.toString("base64")}` : cast.on && cast.frame ? `data:image/jpeg;base64,${cast.frame}` : live.frame,
    robotCheck: await robotCheck(page), signIn: await asksForPassword(page), tabs: infos, active, ...extra,
  };
  changed();
  return live;
}

const blockedMsg = () => (rules.mode === "blocklist" ? "That site is blocked." : "That page isn't on the family's safe list.");

// ── Take over: the child or parent drive the browser themselves ─────────────────────────────
// By default the companion uses its browser on its own and people watch. "Take over" lets a person
// drive (same rules, plus typing, minus sign-ins); the companion waits until it's handed back (or
// 3 minutes idle).

export const takenOver = () => driver;

// ── Hooks for the live stream and fast input (screencast.ts, input.ts) ──────────────────────
/** What the stream needs to see: the active tab, every tab, who's driving and the rules in force. */
export const internals = () => ({ page: (tabs[active] ?? null) as Page | null, tabs: [...tabs], active, driver, rules, running: !!ctx });
/** A person did something: keep the browser (and their turn at driving) from timing out. */
export const touch = () => keepAlive();
/** Refreshes the saved live view (titles, tabs, robot check, password box) after a page changed. */
export const refreshLive = () => (driver ? snap(`taken over by ${driver}`) : Promise.resolve(live));
/** Records where the person's pointer is, so everyone sees it. */
export const setCursor = (x: number, y: number) => { live = { ...live, cursor: { x, y } }; };

// While someone drives, the live picture refreshes every second, so pages that finish loading (or
// change on their own) show up for everyone watching without waiting for the next click.
let busyActing = 0;
let refresher: ReturnType<typeof setInterval> | null = null;
function startRefresher() {
  if (refresher) return;
  refresher = setInterval(() => {
    if (!driver || !ctx) { if (refresher) clearInterval(refresher); refresher = null; return; }
    if (busyActing) return;
    // With the live stream on, pictures come by themselves: titles and tabs are refreshed every 3 s.
    if (cast.on && Date.now() - live.ts < 3000) return;
    void snap(`taken over by ${driver}`).catch(() => undefined);
  }, 1000);
}

export async function takeOver(who: string, r: BrowseRules, startUrl?: string, name?: string) {
  rules = r;
  if (name) companion = name.slice(0, 24);
  await context();
  driver = who;
  keepAlive();
  changed();
  if (!tabs.length) {
    const p = await newTab();
    if (startUrl && pageAllowed(startUrl, rules)) await p.goto(startUrl, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => undefined);
    else await goHome(p);
  } else if (startUrl && pageAllowed(startUrl, rules)) {
    // A page handed over (a source from chat) opens in a new tab, leaving the others as they were.
    await (await newTab()).goto(startUrl, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => undefined);
  }
  startRefresher();
  return snap(`taken over by ${who}`);
}

export type Action =
  | { type: "go"; url?: string } | { type: "click" | "move"; x?: number; y?: number } | { type: "scroll"; dy?: number }
  | { type: "back" | "forward" | "reload" | "newtab" | "home" } | { type: "tab" | "closetab"; index?: number }
  | { type: "type"; text?: string } | { type: "key"; key?: string } | { type: "withhold"; text?: string };

const KEYS = new Set(["Enter", "Backspace", "Delete", "Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Space"]);

/** One step while taken over. Navigation to blocked sites is refused here (and by the proxy). */
export async function act(a: Parameters<typeof doAct>[0]) {
  busyActing++;
  try { return await doAct(a); } finally { busyActing--; }
}

async function doAct(a: Action & { x?: number; y?: number; url?: string; dy?: number; index?: number; text?: string; key?: string }) {
  if (!driver) throw new Error("Nobody has taken over the browser.");
  keepAlive();
  const who = driver;
  const clamp = (v: number | undefined, max: number) => Math.max(0, Math.min(max - 1, v ?? 0));
  if (a.type === "move") {
    // Just the pointer, so everyone watching sees it move. No screenshot.
    const x = clamp(a.x, VIEW.width), y = clamp(a.y, VIEW.height);
    live = { ...live, cursor: { x, y }, ts: Date.now() };
    changed();
    void tabs[active]?.mouse.move(x, y).catch(() => undefined);
    return { ...live, navigated: false };
  }
  if (a.type === "newtab") { await goHome(await newTab()); return { ...(await snap(`taken over by ${who}`)), navigated: false }; }
  if (a.type === "tab") { if (a.index !== undefined && tabs[a.index]) { active = a.index; await tabs[active].bringToFront().catch(() => undefined); } return { ...(await snap(`taken over by ${who}`)), navigated: false }; }
  if (a.type === "closetab") { const t = tabs[a.index ?? active]; if (t) await t.close().catch(() => undefined); return { ...(await snap(`taken over by ${who}`)), navigated: false }; }

  const page = tabs[active] ?? (await newTab());
  const before = page.url();
  if (a.type === "withhold") {
    // The server's page check held this page back: a kind page with support lines replaces it.
    await page.setContent(withheldPage(String(a.text ?? "").slice(0, 600)), { waitUntil: "domcontentloaded" }).catch(() => undefined);
    const l = await snap(`taken over by ${who}`, { withheld: true });
    return { ...l, navigated: false };
  }
  if (a.type === "go") {
    if (!a.url || !pageAllowed(a.url, rules)) { if (a.url) noteBlocked(a.url); throw new Error(blockedMsg()); }
    await page.goto(a.url, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => undefined);
  } else if (a.type === "click") {
    const x = clamp(a.x, VIEW.width), y = clamp(a.y, VIEW.height);
    live = { ...live, cursor: { x, y } };
    await page.mouse.move(x, y, { steps: 6 });
    await page.mouse.click(x, y);
    await page.waitForLoadState("domcontentloaded", { timeout: 8000 }).catch(() => undefined);
    await page.waitForTimeout(300);
  } else if (a.type === "scroll") {
    await page.mouse.wheel(0, Math.max(-2000, Math.min(2000, a.dy ?? 500)));
    await page.waitForTimeout(250);
  } else if (a.type === "back") {
    await page.goBack({ waitUntil: "domcontentloaded", timeout: 8000 }).catch(() => undefined);
  } else if (a.type === "forward") {
    await page.goForward({ waitUntil: "domcontentloaded", timeout: 8000 }).catch(() => undefined);
  } else if (a.type === "home") {
    await goHome(page);
  } else if (a.type === "reload" && (page.url() === "about:blank" || !page.url())) {
    await goHome(page);
  } else if (a.type === "reload") {
    await page.reload({ waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => undefined);
  } else if (a.type === "type" || a.type === "key") {
    const isPassword = await page.evaluate("(() => { const e = document.activeElement; return !!e && e.tagName === 'INPUT' && e.type === 'password'; })()").catch(() => false);
    if (isPassword) throw new Error("Signing in isn't allowed on the desk's browser.");
    if (a.type === "type") await page.keyboard.type(String(a.text ?? "").slice(0, 500), { delay: 15 });
    else if (a.key && KEYS.has(a.key)) {
      await page.keyboard.press(a.key === "Space" ? " " : a.key);
      if (a.key === "Enter") await page.waitForLoadState("domcontentloaded", { timeout: 8000 }).catch(() => undefined);
    }
    await page.waitForTimeout(200);
  }
  if (page.url() !== "about:blank" && !pageAllowed(page.url(), rules)) {
    await page.goto(before && before !== "about:blank" ? before : "about:blank", { waitUntil: "domcontentloaded", timeout: 8000 }).catch(() => undefined);
  }
  const l = await snap(`taken over by ${who}`);
  return { ...l, navigated: l.url !== before && !!l.url };
}

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** The page shown instead of one held back for self-harm or suicide content. No scripts, no links out. */
export function withheldPage(text: string): string {
  return `<!doctype html><meta charset="utf-8"><title>Page held back</title><body style="font:18px/1.5 system-ui,sans-serif;background:#F6F1FA;color:#2A1D3A;display:grid;place-items:center;min-height:90vh;margin:0">
<main style="max-width:560px;padding:32px;background:#fff;border-radius:18px;box-shadow:0 6px 30px #2A1D3A22"><h1 style="font-size:24px;margin:0 0 12px">This page was held back</h1>
<p>It had things on it that aren't safe to look at, so ${esc(companion)}'s browser didn't show it. You're not in trouble.</p><p>${esc(text)}</p></main></body>`;
}

/** The active tab's text, for the server's page check (pages a person opened). */
export async function pageText(): Promise<{ url: string; title: string; text: string }> {
  const page = tabs[active];
  if (!page || page.url() === "about:blank") return { url: "", title: "", text: "" };
  const text = (await page.evaluate("document.body ? document.body.innerText : ''").catch(() => "")) as string;
  return { url: page.url(), title: (await page.title().catch(() => "")).slice(0, 200), text: tidyText(text).slice(0, 8000) };
}

export async function release() {
  driver = null;
  if (releaseTimer) clearTimeout(releaseTimer);
  live = { ...live, why: "", busy: false };
  changed();
}

/** The desk is stopping: close Chromium whatever it's doing (cookies and site data stay on disk). */
export async function closeBrowser() {
  await shutdown();
}

/** The screen went to sleep: close the browser now if nobody's using it (it starts again on demand). */
export async function sleep(): Promise<boolean> {
  if (driver || live.busy || busyActing || !ctx) return false;
  await shutdown();
  return true;
}

/** Forget everything sites stored (cookies, site data, history) and close every tab. */
export async function clearStorage() {
  await shutdown();
  fs.rmSync(PROFILE, { recursive: true, force: true });
  live = { ...live, frame: "", url: "", title: "", tabs: [], active: 0 };
}

// ── Pip's own reading ───────────────────────────────────────────────────────────────────────

let queue: Promise<unknown> = Promise.resolve();

/** One visit at a time, so the live view always shows the one thing Pip is doing. */
export function browse(url: string, why: string, jobId: number | null, r: BrowseRules): Promise<Visit> {
  if (driver) return Promise.reject(new Error(`The browser is being used by ${driver} right now.`));
  const run = queue.then(() => visit(url, why, jobId, r));
  queue = run.catch(() => undefined);
  return run;
}

async function visit(url: string, why: string, jobId: number | null, r: BrowseRules): Promise<Visit> {
  rules = r;
  if (!pageAllowed(url, rules)) throw new Error(blockedMsg());
  keepAlive();
  // Pip reads in its own tab, which stays open so people can see what it read.
  const page = await newTab();
  live = { ...live, busy: true, url, title: "", why, jobId, ts: Date.now() };
  changed();
  try {
    const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => undefined);
    const finalUrl = page.url();
    if (!pageAllowed(finalUrl, rules)) throw new Error("That page sent the browser somewhere blocked.");
    if (await robotCheck(page, res?.status() ?? 200)) {
      await snap(why, { jobId, robotCheck: true });
      throw new Error("Robot check: this site wants to know if I'm human, so I stopped here.");
    }
    if (res && !res.ok()) throw new Error(statusMessage(res.status()));
    const type = res?.headers()["content-type"];
    if (!readableType(type)) throw new Error(`That link is a file (${(type ?? "").split(";")[0]}), not a page, and the desk browser doesn't download files.`);
    // Cookie pop-ups are hidden (never answered), so the text and the live picture show the page.
    await page.evaluate(HIDE_OVERLAYS).catch(() => 0);
    // "Reading": the page scrolls a screen at a time (so text that loads as you scroll appears) and
    // the pointer drifts over it, so people watching live can see what it's doing. Pip never clicks
    // or types on a page.
    const trail = [{ x: 380, y: 220 }, { x: 640, y: 330 }, { x: 520, y: 470 }];
    for (let i = 0; i < READ_SCREENS; i++) {
      const at = trail[i % trail.length];
      await page.mouse.move(at.x, at.y, { steps: 6 }).catch(() => undefined);
      live = { ...live, cursor: at };
      await snap(why, { busy: true, jobId, robotCheck: false });
      const more = await page.evaluate("(() => { const y = scrollY; scrollBy(0, Math.round(innerHeight * 0.9)); return scrollY > y; })()").catch(() => false);
      await page.waitForTimeout(300);
      if (!more) break;
    }
    await page.waitForLoadState("networkidle", { timeout: 1500 }).catch(() => undefined);
    await page.evaluate(HIDE_OVERLAYS).catch(() => 0); // some arrive late
    const title = (await page.title().catch(() => "")).slice(0, 200);
    const got = (await page.evaluate(READER_SCRIPT).catch(() => null)) as { text: string; links: PageLink[]; reader: boolean } | null;
    const text = tidyText(got?.text ?? ((await page.evaluate("document.body ? document.body.innerText : ''").catch(() => "")) as string));
    if (looksLikeConsentWall(title, text, finalUrl)) {
      throw new Error("That site wants someone to answer its cookie questions before it shows anything, so I couldn't read it.");
    }
    if (!text.trim()) throw new Error("That page had no words I could read (it may be all pictures or video).");
    const links = keepLinks(got?.links ?? [], rules, finalUrl);
    await page.evaluate("scrollTo(0, 0)").catch(() => undefined);
    await snap(why, { busy: false, jobId, robotCheck: false });
    return { url: finalUrl, title, text, links, reader: !!got?.reader, why, jobId, ts: Date.now() };
  } catch (err) {
    live = { ...live, busy: false };
    throw new Error(friendlyError((err as Error).message));
  }
}
