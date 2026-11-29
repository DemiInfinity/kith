// The desk's live-desktop protocol, version 1 (docs/desk.md is the full description). Plain
// TypeScript with no DOM or React, so the React Native app can use this file as it is.
//
// One WebSocket: GET /api/desk/stream?v=1[&app=child|parent], signed in with the session cookie.
// - Text messages are JSON objects with a "t" field, both ways.
// - Binary messages (server → client only) are pictures:
//     byte 0      1 (a picture)
//     bytes 1–2   header length H (unsigned 16-bit, big-endian)
//     bytes 3…    H bytes of JSON: FrameHeader
//     the rest    the image (JPEG)
// Coordinates are the page's own CSS pixels (0…view.w, 0…view.h), whatever size the picture is.

export const PROTOCOL_VERSION = 1;

export interface FrameHeader { seq: number; ts: number; fmt: "jpeg"; vw: number; vh: number; tab: number }
export interface Frame { header: FrameHeader; image: Uint8Array }

export interface Tab { title: string; url: string }
export interface JobInfo { id: number; ts: number; kind: string; title: string; status: "queued" | "working" | "done" | "failed"; progress: number; file_id: string | null; error: string | null }

/**
 * Why a page is blocked, for the blocked page (docs/desk.md, "Blocked pages and asks"). `locked`:
 * a primary priority category (pornography; suicide, self-harm and eating-disorder promotion),
 * which no one can unblock. `canAsk`: the child may ask her grown-up (POST /api/browser/asks).
 */
export interface BlockedInfo {
  url: string; host: string; category: string; label: string; why: string; locked: boolean;
  canAsk: boolean; reasonRequired: boolean; ask: { id: number; status: "open" | "allowed" | "declined" | "expired" } | null;
}

export type ServerMsg =
  | { t: "hello"; v: number; you: string; role: "child" | "parent"; name: string; view: { w: number; h: number }; limits: { eventsPerSec: number; burst: number; textMax: number; window: number }; canEdit: boolean; browsing: { enabled: boolean; mode: "blocklist" | "safelist" } }
  | { t: "state"; running: boolean; streaming: boolean; busy: boolean; url: string; title: string; why: string; jobId: number | null; tabs: Tab[]; active: number; driver: string | null; robotCheck: boolean; signIn: boolean; browsing: { enabled: boolean; mode: "blocklist" | "safelist" }; blocked?: BlockedInfo | null; withheld?: boolean }
  | { t: "cursor"; x: number; y: number; by: "companion" | "person"; who: string }
  | { t: "presence"; watching: string[] }
  | { t: "jobs"; jobs: JobInfo[] }
  | { t: "notify"; id: string; kind: "job"; icon: string; title: string; body: string; ts: number; jobId?: number; fileId?: string | null }
  | { t: "files" }
  | { t: "driving"; you: boolean }
  | { t: "error"; code: string; message: string; blocked?: BlockedInfo | null }
  | { t: "pong"; ts: number | null };

export type StateMsg = Extract<ServerMsg, { t: "state" }>;
export type NotifyMsg = Extract<ServerMsg, { t: "notify" }>;

export type InputEvent =
  | { k: "move"; x: number; y: number }
  | { k: "down" | "up"; x: number; y: number; b: 0 | 1 | 2; n: 1 | 2 | 3 }
  | { k: "wheel"; x: number; y: number; dx: number; dy: number }
  | { k: "key"; key: SpecialKey; shift?: boolean }
  | { k: "text"; text: string };

export const SPECIAL_KEYS = ["Enter", "Backspace", "Delete", "Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"] as const;
export type SpecialKey = (typeof SPECIAL_KEYS)[number] | "Space";

export type ClientMsg =
  | { t: "watch"; on?: boolean; maxW?: number; maxH?: number; quality?: "auto" | "high" | "saver" }
  | { t: "ack"; seq: number }
  | { t: "in"; e: InputEvent[] }
  | { t: "takeover" } | { t: "release" } | { t: "sleep" }
  | { t: "nav"; a: "go"; url: string } | { t: "nav"; a: "back" | "forward" | "reload" | "home" | "newtab" } | { t: "nav"; a: "switch" | "close"; index: number }
  | { t: "ping"; ts?: number };

/** Reads a binary picture message. Returns null for anything else. */
export function decodeFrame(data: ArrayBuffer | Uint8Array): Frame | null {
  const b = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (b.length < 3 || b[0] !== 1) return null;
  const hl = (b[1] << 8) | b[2];
  if (b.length < 3 + hl) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(b.subarray(3, 3 + hl))) as FrameHeader;
    if (typeof header.seq !== "number") return null;
    return { header, image: b.subarray(3 + hl) };
  } catch {
    return null;
  }
}

/** The stream's address, from the page's own address or the API base the app was built with. */
export function streamUrl(base: string, loc: { protocol: string; host: string }, app: string | null): string {
  const root = base ? new URL(base) : new URL(`${loc.protocol}//${loc.host}`);
  const ws = root.protocol === "https:" ? "wss:" : "ws:";
  return `${ws}//${root.host}/api/desk/stream?v=${PROTOCOL_VERSION}${app ? `&app=${app}` : ""}`;
}

/** Where a point on the picture lands on the page. `rect` is where the picture is drawn on screen. */
export function toPage(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }, view: { w: number; h: number }) {
  const x = ((clientX - rect.left) / Math.max(1, rect.width)) * view.w;
  const y = ((clientY - rect.top) / Math.max(1, rect.height)) * view.h;
  return { x: Math.max(0, Math.min(view.w - 1, Math.round(x))), y: Math.max(0, Math.min(view.h - 1, Math.round(y))) };
}

/** The largest 16:9 (or `view`-shaped) box that fits in `box`, centred. */
export function fitRect(box: { width: number; height: number }, view: { w: number; h: number }) {
  const s = Math.min(box.width / view.w, box.height / view.h);
  const width = view.w * s, height = view.h * s;
  return { left: (box.width - width) / 2, top: (box.height - height) / 2, width, height };
}

/**
 * Input waiting to go: pointer moves merge into the latest, text runs join up, and everything goes
 * in order. Pure, so it's tested.
 */
export function queueInput(q: InputEvent[], e: InputEvent): InputEvent[] {
  const last = q[q.length - 1];
  if (e.k === "move" && last?.k === "move") return [...q.slice(0, -1), e];
  if (e.k === "wheel" && last?.k === "wheel") return [...q.slice(0, -1), { ...e, dx: last.dx + e.dx, dy: last.dy + e.dy }];
  if (e.k === "text" && last?.k === "text" && last.text.length + e.text.length <= 500) return [...q.slice(0, -1), { k: "text", text: last.text + e.text }];
  return [...q, e];
}

/** Turns a typed address into one the browser can open: a URL, a bare domain, or a safe search. */
export function addressFor(typed: string): string {
  const u = typed.trim();
  if (/^https?:\/\//i.test(u)) return u;
  if (/^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(u)) return `https://${u}`;
  return `https://www.bing.com/search?adlt=strict&setlang=en-GB&q=${encodeURIComponent(u)}`;
}
