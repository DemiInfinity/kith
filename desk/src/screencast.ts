// The desk browser's live picture, pushed instead of polled. Chromium's own screencast
// (CDP Page.startScreencast) sends a JPEG only when the page actually changes, already scaled down
// and compressed by the compositor. Each picture is acknowledged only once the Kith server has taken
// it (backpressure: a slow link means fewer pictures, never a growing queue), and nothing runs
// while nobody is watching or the browser is asleep.
//
// The stream to the Kith server is one long HTTP response made of messages:
//   [u32 length][payload], where payload[0] is 1 for a picture ([u16 header length][header JSON][JPEG])
//   or 2 for JSON (state, navigation, ping). See docs/desk.md.
//
// Watching changes nothing on the page and starts nothing: it only shows what's already there.

import type { CDPSession, Page } from "playwright-core";
import { pageAllowed } from "./rules.js";
import { cast, deskEvents } from "./events.js";
import { internals, liveView, refreshLive, takenOver, VIEW } from "./browser.js";

export interface CastOptions { maxW: number; maxH: number; quality: number; everyNth: number }
export const DEFAULTS: CastOptions = { maxW: VIEW.width, maxH: VIEW.height, quality: 70, everyNth: 1 };

/** Keeps options inside what's sensible: 160×90 to the page's own size, quality 20–90, every 1st to 4th frame. */
export function clampOptions(o: Partial<Record<keyof CastOptions, unknown>>, base: CastOptions = DEFAULTS): CastOptions {
  const n = (v: unknown, lo: number, hi: number, d: number) => { const x = Math.round(Number(v)); return Number.isFinite(x) && v !== null && v !== "" ? Math.max(lo, Math.min(hi, x)) : d; };
  return {
    maxW: n(o.maxW, 160, VIEW.width, base.maxW), maxH: n(o.maxH, 90, VIEW.height, base.maxH),
    quality: n(o.quality, 20, 90, base.quality), everyNth: n(o.everyNth, 1, 4, base.everyNth),
  };
}

// ── Message framing ─────────────────────────────────────────────────────────────────────────
export function packJson(msg: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(msg), "utf8");
  const out = Buffer.alloc(5 + body.length);
  out.writeUInt32BE(1 + body.length, 0);
  out[4] = 2;
  body.copy(out, 5);
  return out;
}
export interface FrameHeader { seq: number; ts: number; fmt: "jpeg"; vw: number; vh: number; tab: number }
export function packFrame(h: FrameHeader, image: Buffer): Buffer {
  const head = Buffer.from(JSON.stringify(h), "utf8");
  const out = Buffer.alloc(4 + 3 + head.length + image.length);
  out.writeUInt32BE(3 + head.length + image.length, 0);
  out[4] = 1;
  out.writeUInt16BE(head.length, 5);
  head.copy(out, 7);
  image.copy(out, 7 + head.length);
  return out;
}

// ── Who's watching ──────────────────────────────────────────────────────────────────────────
export interface Sub { write(b: Buffer): boolean; once(ev: "drain", fn: () => void): void; readonly writableLength?: number; readonly destroyed?: boolean }
const subs = new Set<Sub>();
let opts: CastOptions = { ...DEFAULTS };
let lastFrame: Buffer | null = null;
let lastState = "";
let seq = 0;

export function subscribe(s: Sub, o?: Partial<Record<keyof CastOptions, unknown>>) {
  subs.add(s);
  if (o) opts = clampOptions(o, opts);
  // A new watcher gets the current state and the latest picture straight away.
  s.write(packJson(stateMessage()));
  if (lastFrame && cast.on) s.write(lastFrame);
  schedule();
  return () => { subs.delete(s); schedule(); };
}
export const watching = () => subs.size;
export function tune(o: Partial<Record<keyof CastOptions, unknown>>) {
  const next = clampOptions(o, opts);
  const same = JSON.stringify(next) === JSON.stringify(opts);
  opts = next;
  if (!same && attached) void restart();
  return opts;
}
export const options = () => opts;

function broadcast(b: Buffer): boolean {
  let ok = true;
  for (const s of subs) {
    if (s.destroyed) { subs.delete(s); continue; }
    ok = s.write(b) && ok;
  }
  return ok;
}

/** A connection with this much still unsent is behind: it skips pictures until it catches up. */
const BEHIND = 1_000_000;
/** Sends a picture to everyone who has room. False if nobody had room. */
function sendPicture(b: Buffer): boolean {
  let any = false;
  for (const s of subs) {
    if (s.destroyed) { subs.delete(s); continue; }
    if ((s.writableLength ?? 0) > BEHIND) continue;
    s.write(b);
    any = true;
  }
  return any;
}

// ── State: what's open, who's driving, where the pointer is ───────────────────────────────
export function stateMessage() {
  const l = liveView();
  const i = internals();
  return {
    t: "state", running: i.running, busy: l.busy, url: l.url, title: l.title, why: l.why, jobId: l.jobId,
    tabs: l.tabs, active: l.active, driver: takenOver(), robotCheck: !!l.robotCheck, signIn: !!l.signIn, cursor: l.cursor,
    streaming: cast.on, blocked: l.blocked ?? null, withheld: !!l.withheld,
  };
}
let stateTimer: ReturnType<typeof setTimeout> | null = null;
function sendState() {
  if (stateTimer) return;
  // Gathered for one frame (16 ms), so a burst of pointer moves sends one message.
  stateTimer = setTimeout(() => {
    stateTimer = null;
    if (!subs.size) return;
    const m = JSON.stringify(stateMessage());
    if (m === lastState) return;
    lastState = m;
    broadcast(packJson(JSON.parse(m)));
  }, 16);
}

// ── The screencast itself ───────────────────────────────────────────────────────────────────
let attached: { page: Page; cdp: CDPSession } | null = null;
let syncing: Promise<void> = Promise.resolve();
let pendingAck: number | null = null;

function schedule() {
  sendState();
  syncing = syncing.then(sync, sync);
}

async function sync() {
  const { page, running } = internals();
  const want = subs.size > 0 && running && page && !page.isClosed() ? page : null;
  if (attached?.page === want) return;
  await stop();
  if (want) await start(want);
}

async function start(page: Page) {
  try {
    const cdp = await page.context().newCDPSession(page);
    attached = { page, cdp };
    watchNavigation(page);
    cdp.on("Page.screencastFrame", (f: { data: string; sessionId: number; metadata: { deviceWidth?: number; deviceHeight?: number } }) => onFrame(cdp, f));
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: opts.quality, maxWidth: opts.maxW, maxHeight: opts.maxH, everyNthFrame: opts.everyNth });
    cast.on = true;
    sendState();
  } catch {
    attached = null;
    cast.on = false;
  }
}

async function stop() {
  const a = attached;
  attached = null;
  pendingAck = null;
  cast.on = false;
  if (!a) return;
  await a.cdp.send("Page.stopScreencast").catch(() => undefined);
  await a.cdp.detach().catch(() => undefined);
  sendState();
}

async function restart() {
  const a = attached;
  if (!a) return;
  await a.cdp.send("Page.stopScreencast").catch(() => undefined);
  await a.cdp.send("Page.startScreencast", { format: "jpeg", quality: opts.quality, maxWidth: opts.maxW, maxHeight: opts.maxH, everyNthFrame: opts.everyNth }).catch(() => undefined);
}

function onFrame(cdp: CDPSession, f: { data: string; sessionId: number; metadata: { deviceWidth?: number; deviceHeight?: number } }) {
  if (attached?.cdp !== cdp) return;
  cast.frame = f.data;
  const header: FrameHeader = {
    seq: ++seq, ts: Date.now(), fmt: "jpeg",
    vw: Math.round(f.metadata.deviceWidth ?? VIEW.width), vh: Math.round(f.metadata.deviceHeight ?? VIEW.height), tab: internals().active,
  };
  lastFrame = packFrame(header, Buffer.from(f.data, "base64"));
  const ack = () => { if (attached?.cdp === cdp) void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => undefined); };
  // Backpressure: Chromium sends the next picture only after this one is acknowledged. A connection
  // that's behind skips pictures (the next one is a whole picture anyway); only when every
  // connection is behind does the acknowledgement wait for one of them to catch up.
  if (sendPicture(lastFrame)) { ack(); return; }
  pendingAck = f.sessionId;
  const done = () => { if (pendingAck === f.sessionId) { pendingAck = null; ack(); } };
  for (const s of subs) s.once("drain", done);
  setTimeout(done, 1000).unref();
}

// ── Where a person's clicks lead ──────────────────────────────────────────────────────────
// Blocked pages can't load (the request is refused here and by the egress proxy). If a page still
// ends up somewhere not allowed while a person drives, it goes back to the last allowed page.
// Each page a person opens is announced, so the Kith server can check its title and log it.
const watched = new WeakSet<Page>();
const lastGood = new WeakMap<Page, string>();
export function watchNavigation(page: Page) {
  if (watched.has(page)) return;
  watched.add(page);
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) return;
    const url = frame.url();
    const { driver, rules } = internals();
    if (url === "about:blank" || pageAllowed(url, rules)) { if (url !== "about:blank") lastGood.set(page, url); return; }
    if (!driver) return; // the companion's own visits check this themselves
    const back = lastGood.get(page);
    void page.goto(back ?? "about:blank", { waitUntil: "domcontentloaded", timeout: 8000 }).catch(() => undefined);
  });
  page.on("domcontentloaded", () => {
    const driver = takenOver();
    if (!driver || page !== internals().page) return;
    void (async () => {
      const url = page.url();
      if (url === "about:blank" || !pageAllowed(url, internals().rules)) return;
      const title = (await page.title().catch(() => "")).slice(0, 200);
      broadcast(packJson({ t: "nav", url, title, by: driver }));
      await refreshLive().catch(() => undefined);
    })();
  });
}

deskEvents.on("change", schedule);

// Keeps idle connections honest (a dead one is noticed and dropped).
setInterval(() => { if (subs.size) broadcast(packJson({ t: "ping", ts: Date.now() })); }, 15_000).unref();
