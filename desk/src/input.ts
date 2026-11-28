// Fast input for a person who has taken over the desk browser: pointer, wheel, keys and text go
// straight to Chromium (CDP Input.*), with no waiting and no screenshot afterwards; the live stream
// shows the result. The rules are the same as before:
// - Only the person driving can send input (nobody else, and never the companion).
// - Keys are a short list (Enter, Backspace, arrows, Tab…), optionally with Shift. No shortcuts.
// - Nothing can be typed into a password box (in the page or any frame inside it). Anything sent
//   with a password in it is also blocked by the browser's request check.
// - Blocked pages can't load; a page that ends up somewhere blocked goes back (see screencast.ts).

import type { CDPSession, Page } from "playwright-core";
import { internals, setCursor, touch, VIEW } from "./browser.js";
import { changed } from "./events.js";
import { watchNavigation } from "./screencast.js";

export const KEYS = new Set(["Enter", "Backspace", "Delete", "Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Space"]);
export const MAX_EVENTS = 64;
export const MAX_TEXT = 500;

export type InputEvent =
  | { k: "move"; x: number; y: number }
  | { k: "down" | "up"; x: number; y: number; b: 0 | 1 | 2; n: 1 | 2 | 3 }
  | { k: "wheel"; x: number; y: number; dx: number; dy: number }
  | { k: "key"; key: string; shift: boolean }
  | { k: "text"; text: string };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const clampTo = (v: unknown, max: number) => Math.max(0, Math.min(max - 1, Math.round(num(v))));

/** Checks and tidies a batch from the Kith server. Anything not understood is dropped. Pure, so it's tested. */
export function parseEvents(raw: unknown): InputEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: InputEvent[] = [];
  let text = 0;
  for (const e of raw.slice(0, MAX_EVENTS)) {
    if (!e || typeof e !== "object") continue;
    const r = e as Record<string, unknown>;
    const x = clampTo(r.x, VIEW.width), y = clampTo(r.y, VIEW.height);
    if (r.k === "move") out.push({ k: "move", x, y });
    else if (r.k === "down" || r.k === "up") {
      const b = num(r.b), n = num(r.n);
      out.push({ k: r.k, x, y, b: b === 1 || b === 2 ? b : 0, n: n === 2 || n === 3 ? n : 1 });
    } else if (r.k === "wheel") out.push({ k: "wheel", x, y, dx: Math.max(-2000, Math.min(2000, num(r.dx))), dy: Math.max(-2000, Math.min(2000, num(r.dy))) });
    else if (r.k === "key" && typeof r.key === "string" && KEYS.has(r.key)) out.push({ k: "key", key: r.key, shift: r.shift === true });
    else if (r.k === "text" && typeof r.text === "string") {
      // Printable text only (no control characters), and no more than 500 characters a batch.
      const t = r.text.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, Math.max(0, MAX_TEXT - text));
      text += t.length;
      if (t) out.push({ k: "text", text: t });
    }
  }
  return out;
}

/** Whether keyboard focus is in a password box: the page, its shadow roots and its frames. */
export const FOCUS_CHECK = `(() => {
  let e = document.activeElement;
  for (let i = 0; i < 12 && e; i++) {
    if (e.shadowRoot && e.shadowRoot.activeElement) { e = e.shadowRoot.activeElement; continue; }
    if (e.tagName === "IFRAME" || e.tagName === "FRAME") {
      try { const d = e.contentDocument; if (!d) return "frame"; e = d.activeElement; continue; } catch { return "frame"; }
    }
    break;
  }
  if (!e) return "ok";
  const ac = String(e.getAttribute && e.getAttribute("autocomplete") || "");
  return e.tagName === "INPUT" && (e.type === "password" || /current-password|new-password|one-time-code/.test(ac)) ? "password" : "ok";
})()`;

async function inPasswordBox(page: Page): Promise<boolean> {
  const top = await page.evaluate(FOCUS_CHECK).catch(() => "ok");
  if (top === "password") return true;
  if (top !== "frame") return false;
  // Focus is inside a frame from another site: ask each frame (rare, so the cost is fine).
  for (const f of page.frames()) {
    if (f === page.mainFrame()) continue;
    if ((await f.evaluate(FOCUS_CHECK).catch(() => "ok")) === "password") return true;
  }
  return false;
}

const sessions = new WeakMap<Page, Promise<CDPSession>>();
function cdpFor(page: Page): Promise<CDPSession> {
  let s = sessions.get(page);
  if (!s) { s = page.context().newCDPSession(page); sessions.set(page, s); s.catch(() => sessions.delete(page)); }
  return s;
}

const BUTTON = ["left", "middle", "right"] as const;
const BIT = [1, 4, 2];
let held = 0; // which buttons are down (for drags)

export class InputError extends Error {}

/** Sends a batch to the active tab. Throws InputError when it isn't allowed. */
export async function dispatch(events: InputEvent[]): Promise<{ ok: true; sent: number }> {
  const { driver, page } = internals();
  if (!driver) throw new InputError("Nobody has taken over the browser.");
  if (!page || page.isClosed()) throw new InputError("No tab is open.");
  touch();
  watchNavigation(page);
  const cdp = await cdpFor(page);
  let sent = 0;
  let checkedTyping = false;
  for (const e of events) {
    if (e.k === "move" || e.k === "down" || e.k === "up") {
      setCursor(e.x, e.y);
      if (e.k === "down") { held |= BIT[e.b]; checkedTyping = false; } // a click can move focus
      const type = e.k === "move" ? "mouseMoved" : e.k === "down" ? "mousePressed" : "mouseReleased";
      const button = e.k === "move" ? (held & 1 ? "left" : held & 2 ? "right" : held & 4 ? "middle" : "none") : BUTTON[e.b];
      await cdp.send("Input.dispatchMouseEvent", { type, x: e.x, y: e.y, button, buttons: held, clickCount: e.k === "move" ? 0 : e.n });
      if (e.k === "up") held &= ~BIT[e.b];
    } else if (e.k === "wheel") {
      setCursor(e.x, e.y);
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: e.x, y: e.y, deltaX: e.dx, deltaY: e.dy });
    } else {
      // Typing: never into a password box. Checked before the first key of a batch, and again
      // after anything that can move focus (a click, Tab).
      const ev = e as Extract<InputEvent, { k: "key" | "text" }>;
      if (!checkedTyping) {
        if (await inPasswordBox(page)) throw new InputError("Signing in isn't allowed on the desk's browser.");
        checkedTyping = true;
      }
      if (ev.k === "text") await cdp.send("Input.insertText", { text: ev.text });
      else {
        await page.keyboard.press(ev.key === "Space" ? " " : `${ev.shift ? "Shift+" : ""}${ev.key}`);
        if (ev.key === "Tab") checkedTyping = false;
      }
    }
    sent++;
  }
  changed();
  return { ok: true, sent };
}
