// The desk's live desktop, from the server's side: one stream from the desk, shared by everyone
// watching (the child, the parent, on any device), over one WebSocket each. See docs/desk.md for the
// protocol, which any client (the web app, the native desktop app in desktop/) can speak.
//
// What it keeps true:
// - Everyone sees the same thing. The companion's own browsing, and whoever is driving, are shown to
//   every watcher live: pictures, the pointer, the tabs and the page title.
// - Page titles pass the output check before anyone sees them (else only the hostname), the same
//   as the polled view. Pictures come straight from the desk's browser, which is behind the block
//   list and the egress proxy.
// - Only the person who took over can send input, and it goes through the same desk checks (no
//   password boxes, the listed keys only, blocked pages refused). Pages a person opens are logged.
// - Input is rate-limited per connection and pointer moves are merged, so the desk is never flooded.
// - Pictures only flow while someone is watching. Each watcher acknowledges what it has drawn;
//   a slow watcher gets fewer pictures (always the latest), never a queue. Quality and size adapt.

import type { DB } from "../db.js";
import { all, get, run } from "../db.js";
import { config } from "../config.js";
import { loadParentSettings, loadProfile } from "../settings.js";
import { logActivity } from "./activity.js";
import type { Studio } from "./studio.js";
import { childName } from "../auth.js";
import { reportOutsideChat } from "../reporting/outside.js";
import { supportLine } from "./browse.js";

/**
 * What the blocked page shows (docs/desk.md, "Blocked pages and asks"): the site, its category in
 * plain words, why, whether it can be asked about (never a primary priority category), and the
 * open ask for it, if there is one.
 */
export interface BlockedInfo {
  url: string; host: string; category: string; label: string; why: string; locked: boolean;
  canAsk: boolean; reasonRequired: boolean; ask: { id: number; status: string } | null;
}

export const PROTOCOL_VERSION = 1;
/** Pictures a watcher may have unacknowledged before it's skipped (it gets the latest when it catches up). */
export const WINDOW = 2;
/** Input allowance per connection: events per second, with a burst. */
export const INPUT_RATE = 120, INPUT_BURST = 240;
const HIGH_WATER = 1_000_000; // bytes waiting in a socket before pictures are skipped for it
const QUALITY = [85, 75, 65, 50, 40, 30];

export type Role = "child" | "parent";
export interface Peer { send(data: string | Buffer): void; readonly bufferedAmount: number; close(code?: number, reason?: string): void }
export interface CastQuery { maxW: number; maxH: number; quality: number; everyNth: number }

export interface StreamDeps {
  db: DB;
  studio: Pick<Studio, "desk" | "browser" | "jobs">;
  /** The desk's stream, as payloads (see readFramed). */
  upstream?: (q: CastQuery, signal: AbortSignal) => AsyncIterable<Buffer>;
  /** POST to the desk (input, tune). */
  post?: (path: string, body: unknown) => Promise<{ status: number; body: { error?: string } }>;
  now?: () => number;
  /** How often job changes are looked for (ms). */
  jobsEvery?: number;
}

interface DeskState {
  t: "state"; running: boolean; busy: boolean; url: string; title: string; why: string; jobId: number | null;
  tabs: { title: string; url: string }[]; active: number; driver: string | null; robotCheck: boolean; signIn: boolean;
  cursor: { x: number; y: number }; streaming: boolean;
  blocked?: { url: string; ts: number } | null; withheld?: boolean;
}

class Viewer {
  watching = false;
  maxW = 1280; maxH = 720;
  pref: "auto" | "high" | "saver" = "auto";
  inflight = 0;
  owed = false; // skipped a picture: send the latest as soon as there's room
  sent = 0; dropped = 0;
  tokens = INPUT_BURST; refilled = Date.now();
  constructor(readonly peer: Peer, readonly role: Role, readonly who: string) {}
  json(m: unknown) { try { this.peer.send(JSON.stringify(m)); } catch { /* gone */ } }
}

// ── Framing from the desk: [u32 length][payload] ───────────────────────────────────────────
/** Splits a byte stream into payloads. Pure (state in the closure), so it's tested with odd chunking. */
export function framer() {
  let buf = Buffer.alloc(0);
  return (chunk: Uint8Array): Buffer[] => {
    buf = buf.length ? Buffer.concat([buf, Buffer.from(chunk)]) : Buffer.from(chunk);
    const out: Buffer[] = [];
    while (buf.length >= 4) {
      const n = buf.readUInt32BE(0);
      if (n > 8_000_000) throw new Error("desk stream: message too big");
      if (buf.length < 4 + n) break;
      out.push(Buffer.from(buf.subarray(4, 4 + n)));
      buf = buf.subarray(4 + n);
    }
    return out;
  };
}

async function* deskUpstream(q: CastQuery, signal: AbortSignal): AsyncIterable<Buffer> {
  const qs = new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)]));
  const res = await fetch(`${config.desk.url}/browser/stream?${qs}`, { headers: { Authorization: `Bearer ${config.desk.token}` }, signal });
  if (!res.ok || !res.body) throw new Error(`desk stream answered ${res.status}`);
  const split = framer();
  for await (const chunk of res.body) for (const p of split(chunk)) yield p;
}

async function deskPost(path: string, body: unknown) {
  const res = await fetch(config.desk.url + path, {
    method: "POST", headers: { Authorization: `Bearer ${config.desk.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as { error?: string } };
}

// ── Input checks (the desk checks again) ───────────────────────────────────────────────────
const KEYS = new Set(["Enter", "Backspace", "Delete", "Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Space"]);
type InEvent = Record<string, unknown> & { k: string };
/** Keeps only well-formed events; merges runs of pointer moves into the last one. */
export function tidyInput(raw: unknown, max = 64): InEvent[] {
  if (!Array.isArray(raw)) return [];
  const isNum = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  const out: InEvent[] = [];
  for (const e of raw.slice(0, max)) {
    if (!e || typeof e !== "object") continue;
    const r = e as Record<string, unknown>;
    let ev: InEvent | null = null;
    if ((r.k === "move" || r.k === "down" || r.k === "up") && isNum(r.x) && isNum(r.y)) ev = { k: r.k, x: r.x, y: r.y, ...(r.k !== "move" ? { b: isNum(r.b) ? r.b : 0, n: isNum(r.n) ? r.n : 1 } : {}) };
    else if (r.k === "wheel" && isNum(r.x) && isNum(r.y)) ev = { k: "wheel", x: r.x, y: r.y, dx: isNum(r.dx) ? r.dx : 0, dy: isNum(r.dy) ? r.dy : 0 };
    else if (r.k === "key" && typeof r.key === "string" && KEYS.has(r.key)) ev = { k: "key", key: r.key, shift: r.shift === true };
    else if (r.k === "text" && typeof r.text === "string" && r.text.length) ev = { k: "text", text: r.text.slice(0, 500) };
    if (!ev) continue;
    const last = out[out.length - 1];
    if (ev.k === "move" && last?.k === "move") out[out.length - 1] = ev;
    else out.push(ev);
  }
  return out;
}

/** Merges queued input: consecutive moves collapse, and the queue never grows past `max`. */
export function mergeQueue(queue: InEvent[], add: InEvent[], max = 64): InEvent[] {
  const q = [...queue];
  for (const e of add) {
    if (e.k === "move" && q[q.length - 1]?.k === "move") q[q.length - 1] = e;
    else q.push(e);
  }
  return q.length > max ? q.slice(q.length - max) : q;
}

export class DeskStream {
  private viewers = new Set<Viewer>();
  private abort: AbortController | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private lastFrame: Buffer | null = null;
  private desk: DeskState | null = null;
  private safe: Record<string, unknown> | null = null;
  private safeKey = "";
  private cast: CastQuery = { maxW: 1280, maxH: 720, quality: 75, everyNth: 1 };
  private qi = 1; // index into QUALITY
  private calm = 0;
  private tuneTimer: ReturnType<typeof setInterval> | null = null;
  private jobsTimer: ReturnType<typeof setInterval> | null = null;
  private jobsSeen: Map<number, string> | null = null;
  private queue: InEvent[] = [];
  private posting = false;
  private queueOwner: Viewer | null = null;
  private readonly upstream: NonNullable<StreamDeps["upstream"]>;
  private readonly post: NonNullable<StreamDeps["post"]>;
  private readonly now: () => number;

  constructor(private d: StreamDeps) {
    this.upstream = d.upstream ?? deskUpstream;
    this.post = d.post ?? deskPost;
    this.now = d.now ?? Date.now;
  }

  get size() { return this.viewers.size; }

  /** A new connection. Returns what to call with each message, and when it closes. */
  join(peer: Peer, role: Role, who: string) {
    const v = new Viewer(peer, role, who);
    this.viewers.add(v);
    if (this.stopTimer) { clearTimeout(this.stopTimer); this.stopTimer = null; }
    const b = loadParentSettings(this.d.db).browser;
    v.json({
      t: "hello", v: PROTOCOL_VERSION, you: who, role, name: loadProfile(this.d.db).name,
      view: { w: 1280, h: 720 }, limits: { eventsPerSec: INPUT_RATE, burst: INPUT_BURST, textMax: 500, window: WINDOW },
      canEdit: role === "child", browsing: { enabled: b.enabled, mode: b.mode },
    });
    if (this.safe) v.json(this.safe);
    v.json({ t: "jobs", jobs: this.d.studio.jobs(10) });
    this.presence();
    this.ensureUpstream();
    this.ensureTimers();
    return {
      message: (raw: string | Buffer) => { void this.onMessage(v, raw).catch((e) => v.json({ t: "error", code: "failed", message: (e as Error).message })); },
      close: () => this.leave(v),
    };
  }

  private leave(v: Viewer) {
    this.viewers.delete(v);
    this.presence();
    if (this.queueOwner === v) { this.queue = []; this.queueOwner = null; }
    if (this.viewers.size) { this.retune(); return; }
    // Nobody's watching: stop the desk's stream a little later (a reload reconnects straight away).
    this.stopTimer = setTimeout(() => this.shutdown(), 5_000);
    this.stopTimer.unref?.();
  }

  /** Closes everything (server stopping, or the last watcher left). */
  shutdown() {
    this.abort?.abort();
    this.abort = null;
    if (this.tuneTimer) clearInterval(this.tuneTimer);
    if (this.jobsTimer) clearInterval(this.jobsTimer);
    this.tuneTimer = this.jobsTimer = null;
    this.jobsSeen = null;
    this.lastFrame = null;
  }

  private presence() {
    const who = [...new Set([...this.viewers].map((v) => v.who))];
    for (const v of this.viewers) v.json({ t: "presence", watching: who });
  }

  // ── From the desk ──────────────────────────────────────────────────────────────────────
  private ensureUpstream() {
    if (this.abort) return;
    const ctrl = new AbortController();
    this.abort = ctrl;
    void (async () => {
      let wait = 500;
      while (!ctrl.signal.aborted) {
        try {
          for await (const p of this.upstream(this.cast, ctrl.signal)) { wait = 500; this.onDesk(p); }
        } catch { /* desk restarting or unreachable: try again shortly */ }
        if (ctrl.signal.aborted) break;
        this.onDeskGone();
        await new Promise((r) => setTimeout(r, wait));
        wait = Math.min(5000, wait * 2);
      }
    })();
  }

  private onDeskGone() {
    if (!this.desk) return;
    this.desk = { ...this.desk, running: false, streaming: false };
    void this.publishState();
  }

  /** One payload from the desk: a picture (1) or JSON (2). */
  onDesk(p: Buffer) {
    if (p[0] === 1) return this.onFrame(p);
    if (p[0] !== 2) return;
    let m: { t?: string } & Record<string, unknown>;
    try { m = JSON.parse(p.subarray(1).toString("utf8")); } catch { return; }
    if (m.t === "state") {
      const prev = this.desk;
      this.desk = m as unknown as DeskState;
      const c = this.desk.cursor;
      if (c && (!prev || prev.cursor?.x !== c.x || prev.cursor?.y !== c.y)) this.broadcast({ t: "cursor", x: c.x, y: c.y, by: this.desk.driver ? "person" : "companion", who: this.desk.driver ?? loadProfile(this.d.db).name });
      void this.publishState();
    } else if (m.t === "nav" && typeof m.url === "string") {
      void this.logNav(m.url, String(m.title ?? ""), String(m.by ?? ""));
    }
  }

  private onFrame(p: Buffer) {
    try {
      const hl = p.readUInt16BE(1);
      // A frame whose header doesn't parse is dropped.
      JSON.parse(p.subarray(3, 3 + hl).toString("utf8"));
    } catch { return; }
    this.lastFrame = p;
    for (const v of this.viewers) if (v.watching) this.sendFrame(v);
  }

  private sendFrame(v: Viewer) {
    if (!this.lastFrame) return;
    if (v.inflight >= WINDOW || v.peer.bufferedAmount > HIGH_WATER) { v.owed = true; v.dropped++; return; }
    v.owed = false;
    v.inflight++;
    v.sent++;
    try { v.peer.send(this.lastFrame); } catch { /* gone */ }
  }

  /** The desk's state, with page titles checked, to everyone (only when something changed). */
  private async publishState() {
    const s = this.desk;
    if (!s) return;
    const br = this.d.studio.browser;
    const title = s.title ? await br.safeTitle(s.title, s.url) : "";
    const tabs = await Promise.all((s.tabs ?? []).map(async (t) => ({ title: t.title ? await br.safeTitle(t.title, t.url) : "", url: t.url })));
    if (this.desk !== s) return; // a newer state arrived meanwhile
    const b = loadParentSettings(this.d.db).browser;
    const out = {
      t: "state", running: !!s.running, streaming: !!s.streaming, busy: !!s.busy, url: s.url, title, why: s.why, jobId: s.jobId,
      tabs, active: s.active, driver: s.driver, robotCheck: !!s.robotCheck, signIn: !!s.signIn,
      browsing: { enabled: b.enabled, mode: b.mode },
      blocked: s.blocked && s.blocked.ts > this.now() - 10 * 60_000 ? this.blockedInfo(s.blocked.url) : null,
      withheld: !!s.withheld,
    };
    const key = JSON.stringify(out);
    if (key === this.safeKey) return;
    this.safeKey = key;
    this.safe = out;
    this.broadcast(out);
  }

  /** Why a page is blocked, for the blocked page (null: it isn't, after all). */
  blockedInfo(url: string): BlockedInfo | null {
    const b = loadParentSettings(this.d.db).browser;
    const v = this.d.studio.browser.verdict(url, b);
    if (!v.blocked) return null;
    const open = get<{ id: number; status: string }>(this.d.db, "SELECT id, status FROM web_asks WHERE host = ? ORDER BY (status = 'open') DESC, ts DESC LIMIT 1", v.host);
    return {
      url: url.slice(0, 500), host: v.host, category: v.category, label: v.label, why: v.why, locked: v.locked,
      canAsk: v.askable, reasonRequired: b.asks.reasonRequired, ask: open ?? null,
    };
  }

  /** Republishes the state (an ask changed, so the blocked page should show it). */
  refresh() { this.safeKey = ""; void this.publishState(); }

  private checked = new Map<string, number>();
  /**
   * A page the child opened herself is checked like the pages Pip reads. One that promotes
   * self-harm, suicide or disordered eating is replaced by a kind page with support lines, and
   * reported the tell-first way (she's told in her chat first). Each page is checked once an hour.
   */
  async checkChildPage(url: string) {
    const t = this.now();
    if ((this.checked.get(url) ?? 0) > t - 3_600_000) return;
    this.checked.set(url, t);
    if (this.checked.size > 300) this.checked.clear();
    const br = this.d.studio.browser;
    let page: { url: string; title: string; text: string };
    try { page = await this.d.studio.desk.pageText(); } catch { return; }
    if (!page.url || page.url !== url || !page.text.trim()) return;
    const verdict = await br.pageCheck(`${page.title}\n${page.text}`, "a page she opened", br.verdict(url).why === "support").catch(() => ({ ok: true, selfHarm: false }));
    if (!verdict.selfHarm) return;
    const db = this.d.db;
    const s = loadParentSettings(db);
    const host = (() => { try { return new URL(url).hostname; } catch { return url; } })();
    await this.d.studio.desk.act({ type: "withhold", text: supportLine(s.helplines) }).catch(() => undefined);
    run(db, "INSERT INTO browse_log(ts, url, title, why, job_id, outcome) VALUES (?,?,?,?,NULL,?)", t, url.slice(0, 500), host, "a page she opened", "withheld: self-harm or suicide promotion");
    const child = childName(db) || "your child";
    reportOutsideChat({ db, reporters: br.reporters, childName: childName(db) }, {
      level: "today", categories: ["self_harm"], steer: "", source: "rules",
      parentSummary: `The desk browser held back a page that promotes self-harm, suicide or disordered eating (${host}), which ${child} opened. It may be worth a gentle check-in.`,
    }, "the desk browser");
  }

  private broadcast(m: unknown) {
    const s = JSON.stringify(m);
    for (const v of this.viewers) { try { v.peer.send(s); } catch { /* gone */ } }
  }

  private lastNav = new Map<string, number>();
  private async logNav(url: string, title: string, by: string) {
    // The same page from the stream and from a button (or a reload) within a few seconds is one visit.
    const t = this.now();
    if ((this.lastNav.get(url) ?? 0) > t - 5000) return;
    this.lastNav.set(url, t);
    if (this.lastNav.size > 200) this.lastNav.clear();
    const shown = await this.d.studio.browser.safeTitle(title, url);
    const recent = all<{ n: number }>(this.d.db, "SELECT COUNT(*) AS n FROM browse_log WHERE url = ? AND ts > ?", url.slice(0, 500), t - 5000)[0]?.n ?? 0;
    if (recent) return;
    run(this.d.db, "INSERT INTO browse_log(ts, url, title, why, job_id, outcome) VALUES (?,?,?,?,NULL,'read')", t, url.slice(0, 500), shown.slice(0, 200), `taken over by ${by}`.slice(0, 200));
    logActivity(this.d.db, "🧭", `${by} browsed “${shown || url}”`);
    if (by !== config.people.parentLabel) void this.checkChildPage(url).catch(() => undefined);
  }

  // ── Adapting the picture to the watchers ─────────────────────────────────────────────────
  private ensureTimers() {
    if (!this.tuneTimer) { this.tuneTimer = setInterval(() => this.retune(), 2000); this.tuneTimer.unref?.(); }
    if (!this.jobsTimer) { this.jobsTimer = setInterval(() => this.checkJobs(), this.d.jobsEvery ?? 3000); this.jobsTimer.unref?.(); this.checkJobs(); }
  }

  /** Picks size and quality for everyone watching; tells the desk only when it changes. */
  retune() {
    const w = [...this.viewers].filter((v) => v.watching);
    if (!w.length) return;
    const worst = Math.max(...w.map((v) => (v.sent + v.dropped ? v.dropped / (v.sent + v.dropped) : 0)));
    for (const v of w) { v.sent = 0; v.dropped = 0; }
    const cap = w.some((v) => v.pref === "high") ? 0 : w.every((v) => v.pref === "saver") ? 4 : 1;
    if (worst > 0.3) { this.qi = Math.min(QUALITY.length - 1, this.qi + 1); this.calm = 0; }
    else if (worst < 0.05 && ++this.calm >= 3 && this.qi > cap) { this.qi--; this.calm = 0; }
    if (this.qi < cap) this.qi = cap;
    if (w.every((v) => v.pref === "saver")) this.qi = Math.max(this.qi, 4);
    const next: CastQuery = {
      maxW: Math.max(...w.map((v) => v.maxW)), maxH: Math.max(...w.map((v) => v.maxH)), quality: QUALITY[this.qi],
      everyNth: this.qi >= QUALITY.length - 1 ? 2 : 1,
    };
    if (JSON.stringify(next) === JSON.stringify(this.cast)) return;
    this.cast = next;
    void this.post("/browser/stream/tune", next).catch(() => undefined);
  }
  get castOptions() { return this.cast; }

  // ── The companion's jobs, as notifications ───────────────────────────────────────────────
  checkJobs() {
    if (!this.viewers.size) return;
    let jobs;
    try { jobs = this.d.studio.jobs(10); } catch { return; }
    const first = this.jobsSeen === null;
    const seen = this.jobsSeen ?? new Map<number, string>();
    let changed = first;
    const name = loadProfile(this.d.db).name;
    for (const j of jobs) {
      const before = seen.get(j.id);
      if (before === j.status) continue;
      changed = true;
      seen.set(j.id, j.status);
      if (first) continue;
      const n = j.status === "done" ? { icon: "✨", title: `${j.title} is ready`, body: `${name} finished it. It's in Files.` }
        : j.status === "failed" ? { icon: "⚠️", title: `Couldn't finish ${j.title}`, body: j.error ?? "" }
        : j.status === "working" ? { icon: "✏️", title: `${name} is making ${j.title}`, body: "You can watch on the desk." }
        : null;
      if (n) this.broadcast({ t: "notify", id: `job-${j.id}-${j.status}`, kind: "job", jobId: j.id, fileId: j.file_id, ts: this.now(), ...n });
      if (j.status === "done") this.broadcast({ t: "files" });
    }
    this.jobsSeen = seen;
    if (changed) this.broadcast({ t: "jobs", jobs });
  }

  // ── From a watcher ───────────────────────────────────────────────────────────────────────
  private async onMessage(v: Viewer, raw: string | Buffer) {
    if (typeof raw !== "string" && !Buffer.isBuffer(raw)) return;
    const text = raw.toString();
    if (text.length > 16_384) return v.json({ t: "error", code: "bad", message: "That message is too big." });
    let m: Record<string, unknown>;
    try { m = JSON.parse(text); } catch { return v.json({ t: "error", code: "bad", message: "Not JSON." }); }
    switch (m.t) {
      case "ping": return v.json({ t: "pong", ts: m.ts ?? null });
      case "watch": {
        v.watching = m.on !== false;
        const n = (x: unknown, lo: number, hi: number, d: number) => (typeof x === "number" && Number.isFinite(x) ? Math.max(lo, Math.min(hi, Math.round(x))) : d);
        v.maxW = n(m.maxW, 160, 1280, v.maxW);
        v.maxH = n(m.maxH, 90, 720, v.maxH);
        if (m.quality === "high" || m.quality === "saver" || m.quality === "auto") v.pref = m.quality;
        v.inflight = 0;
        this.retune();
        if (v.watching && this.lastFrame) this.sendFrame(v);
        return;
      }
      case "ack": {
        v.inflight = Math.max(0, v.inflight - 1);
        if (v.owed) this.sendFrame(v);
        return;
      }
      case "in": return this.input(v, m.e);
      case "takeover": return this.takeOver(v);
      case "release": return this.release(v);
      case "nav": return this.nav(v, m);
      case "sleep": {
        if (this.desk?.driver) return;
        await this.d.studio.desk.sleepBrowser().catch(() => undefined);
        return;
      }
      default: return v.json({ t: "error", code: "bad", message: "Unknown message." });
    }
  }

  private driving(v: Viewer) { return !!this.desk?.driver && this.desk.driver === v.who; }

  private input(v: Viewer, raw: unknown) {
    if (!this.driving(v)) return v.json({ t: "error", code: "not-driving", message: "Take over first to use the page." });
    const events = tidyInput(raw);
    if (!events.length) return;
    // A token bucket: about 120 events a second, with room for a burst.
    const t = this.now();
    v.tokens = Math.min(INPUT_BURST, v.tokens + ((t - v.refilled) / 1000) * INPUT_RATE);
    v.refilled = t;
    if (v.tokens < events.length) return v.json({ t: "error", code: "rate", message: "That's a lot of clicking! Slow down a little." });
    v.tokens -= events.length;
    this.queue = mergeQueue(this.queue, events);
    this.queueOwner = v;
    void this.flush();
  }

  /** One request to the desk at a time; what arrives meanwhile is merged and sent next. */
  private async flush() {
    if (this.posting) return;
    this.posting = true;
    try {
      while (this.queue.length) {
        const batch = this.queue;
        const owner = this.queueOwner;
        this.queue = [];
        const r = await this.post("/browser/input", { events: batch }).catch(() => ({ status: 502, body: { error: "The desk isn't reachable right now." } }));
        if (r.status !== 200) owner?.json({ t: "error", code: r.status === 422 ? "refused" : "desk", message: r.body.error ?? "The desk didn't take that." });
      }
    } finally { this.posting = false; }
  }

  private async takeOver(v: Viewer) {
    const b = loadParentSettings(this.d.db).browser;
    if (!b.enabled) return v.json({ t: "error", code: "off", message: "Browsing is switched off." });
    try {
      const l = await this.d.studio.desk.takeOver(v.who, this.d.studio.browser.deskRules(b), undefined, loadProfile(this.d.db).name);
      if (l.url) await this.logNav(l.url, l.title, v.who);
      logActivity(this.d.db, "🕹️", `${v.who} took over ${loadProfile(this.d.db).name}'s browser`);
      v.json({ t: "driving", you: true });
    } catch (err) {
      v.json({ t: "error", code: "takeover", message: (err as Error).message });
    }
  }

  private async release(v: Viewer) {
    if (!this.driving(v)) return;
    await this.d.studio.desk.release().catch(() => undefined);
    logActivity(this.d.db, "🤝", `${v.who} gave the browser back to ${loadProfile(this.d.db).name}`);
  }

  private async nav(v: Viewer, m: Record<string, unknown>) {
    if (!this.driving(v)) return v.json({ t: "error", code: "not-driving", message: "Take over first to use the page." });
    const a = String(m.a ?? "");
    const index = typeof m.index === "number" && Number.isInteger(m.index) && m.index >= 0 && m.index < 20 ? m.index : undefined;
    let type: "go" | "back" | "forward" | "reload" | "home" | "newtab" | "tab" | "closetab";
    if (a === "go") {
      const url = typeof m.url === "string" ? m.url.slice(0, 500) : "";
      // The server checks first (the desk and the egress proxy check again).
      if (!this.d.studio.browser.allowed(url)) {
        const blocked = this.blockedInfo(url);
        return v.json({ t: "error", code: "blocked", message: blocked ? `That site's blocked (category: ${blocked.label}).` : "That site is blocked.", blocked });
      }
      type = "go";
      try { const l = await this.d.studio.desk.act({ type, url }); if (l.navigated) await this.logNav(l.url, l.title, v.who); }
      catch (err) { v.json({ t: "error", code: "refused", message: (err as Error).message }); }
      return;
    }
    if (a === "switch") type = "tab";
    else if (a === "close") type = "closetab";
    else if (["back", "forward", "reload", "home", "newtab"].includes(a)) type = a as typeof type;
    else return v.json({ t: "error", code: "bad", message: "Unknown navigation." });
    try {
      const l = await this.d.studio.desk.act({ type, index });
      if (l.navigated) await this.logNav(l.url, l.title, v.who);
    } catch (err) {
      v.json({ t: "error", code: "refused", message: (err as Error).message });
    }
  }
}

/** Whether a WebSocket's Origin may connect: none (not a browser) or this server's own address. */
export function originAllowed(origin: string | undefined, host: string | undefined, publicUrl = config.publicUrl): boolean {
  if (!origin) return true;
  let o: URL;
  try { o = new URL(origin); } catch { return false; }
  try { if (o.origin === new URL(publicUrl).origin) return true; } catch { /* bad config */ }
  return !!host && (o.host === host) && (o.protocol === "https:" || o.protocol === "http:");
}
