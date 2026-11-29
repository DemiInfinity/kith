// The scene composer's parts: fixed places to stand (never touching), the moods and gestures a
// character can show in a scene, the camera angles, drawn backdrops (procedural, never photo-real)
// and SVG speech bubbles. The server draws the saved panel's bubbles the same way
// (server/src/pip/panel.ts): keep the two in step.

import type { Mood3D } from "./look";
import type { Gesture } from "./reactions";
import type { ViewAngle } from "./engine";

/** Pip and up to three of her characters. */
export const MAX_ACTORS = 4;
/** No "loving" in a scene with others: nothing affectionate between characters. */
export const SCENE_MOODS = ["happy", "excited", "listening", "thinking", "surprised", "shy", "proud", "cheeky", "sad", "sleepy", "confused", "determined", "cosy", "curious", "silly", "focused", "worried"] as const satisfies readonly Mood3D[];
/** Gestures from the same closed list as the replies. No touching or close-contact poses exist. */
export const SCENE_GESTURES = ["none", "wave", "nod", "clap", "shrug", "think", "dance", "cheer", "thumbsup", "facepalm", "peek", "spin", "bow", "salute"] as const satisfies readonly (Gesture | "none")[];
export const FACINGS = { front: 0, left: -0.55, right: 0.55 } as const;
export const ANGLES: Record<ViewAngle, string> = { front: "Straight on", above: "From above", below: "From below", close: "Close up", wide: "Wide" };
export const BACKDROPS = { plum: "Plum", sky: "Sunny sky", park: "Park", night: "Starry night", room: "Bedroom", sunset: "Sunset" } as const;
export type Backdrop = keyof typeof BACKDROPS;
export type SceneMood = (typeof SCENE_MOODS)[number];
export type SceneGesture = (typeof SCENE_GESTURES)[number];
export type Facing = keyof typeof FACINGS;

/** The minimum gap between characters (stage units; a chibi is about 0.8 wide). */
export const SPACING = 1.5;

/** Where each of n characters stands: evenly spread, centred, at least SPACING apart. */
export function slots(n: number): number[] {
  return Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * SPACING);
}

export interface Bubble {
  text: string;
  kind: "speech" | "thought";
  /** Centre and width, as fractions of the panel. */
  x: number; y: number; w: number;
  /** Where the tail points (the speaker's head), as fractions of the panel. */
  tx: number; ty: number;
}

/** A bubble above each speaker's head, fitted inside the panel; the tail points down at them. */
export function placeBubble(text: string, kind: Bubble["kind"], headX: number, headY: number, i: number, n: number): Bubble {
  const w = Math.min(0.42, Math.max(0.16, 0.85 / Math.max(1, n)));
  const x = Math.min(1 - w / 2 - 0.02, Math.max(w / 2 + 0.02, headX));
  const y = Math.max(0.1, Math.min(0.45, headY - 0.2 - (i % 2) * 0.06));
  return { text, kind, x, y, w, tx: headX, ty: Math.max(y + 0.08, headY - 0.06) };
}

/**
 * Spreads bubbles so they don't overlap: in order across the panel (by where they point), each at
 * least its width apart, narrowed if they wouldn't otherwise fit.
 */
export function layoutBubbles(bubbles: Bubble[], gap = 0.02): Bubble[] {
  if (bubbles.length < 2) return bubbles;
  const order = bubbles.map((b, i) => ({ b: { ...b }, i })).sort((p, q) => p.b.tx - q.b.tx);
  const total = order.reduce((s, o) => s + o.b.w, 0) + gap * (order.length + 1);
  if (total > 1) { const k = (1 - gap * (order.length + 1)) / (total - gap * (order.length + 1)); for (const o of order) o.b.w *= k; }
  // left to right: push each one clear of the one before; then right to left: pull back inside
  let edge = gap;
  for (const o of order) { o.b.x = Math.max(o.b.x, edge + o.b.w / 2); edge = o.b.x + o.b.w / 2 + gap; }
  edge = 1 - gap;
  for (const o of [...order].reverse()) { o.b.x = Math.min(o.b.x, edge - o.b.w / 2); edge = o.b.x - o.b.w / 2 - gap; }
  const out: Bubble[] = [];
  for (const o of order) out[o.i] = o.b;
  return out;
}

export const escapeXml =(s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Splits text into lines of at most `max` characters, at spaces where it can. */
export function wrapLines(text: string, max: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.replace(/\s+/g, " ").trim().split(" ")) {
    for (let w = word; w; ) {
      const piece = w.length > max ? w.slice(0, max) : w;
      w = w.slice(piece.length);
      if (!line) line = piece;
      else if (line.length + 1 + piece.length <= max) line += ` ${piece}`;
      else { out.push(line); line = piece; }
    }
  }
  if (line) out.push(line);
  return out;
}

const f = (n: number) => n.toFixed(1);
/** One bubble as SVG in a W × H panel (the same shapes the server saves). */
export function bubbleSvg(b: Bubble, W: number, H: number): string {
  if (!b.text.trim()) return "";
  const fs = Math.round(Math.max(16, W * 0.026)), lh = Math.round(fs * 1.22);
  const bw = b.w * W, maxChars = Math.max(8, Math.floor((bw - fs) / (fs * 0.56)));
  const lines = wrapLines(b.text, maxChars).slice(0, 5);
  const bh = lines.length * lh + fs * 1.1, cx = b.x * W, cy = b.y * H, x0 = cx - bw / 2, y0 = cy - bh / 2;
  const tx = b.tx * W, ty = b.ty * H, ink = "#2A1C27", paper = "#FFFDF7";
  let shape: string;
  if (b.kind === "thought") {
    shape = `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(bw / 2 + fs * 0.4)}" ry="${f(bh / 2 + fs * 0.4)}" fill="${paper}" stroke="${ink}" stroke-width="3"/>` +
      [0.45, 0.72].map((k, i) => `<circle cx="${f(cx + (tx - cx) * k)}" cy="${f(cy + bh / 2 + (ty - cy - bh / 2) * k)}" r="${f(fs * (0.45 - i * 0.15))}" fill="${paper}" stroke="${ink}" stroke-width="3"/>`).join("");
  } else {
    const bx = Math.max(x0 + fs, Math.min(x0 + bw - fs * 2, tx - fs * 0.6)), by = ty > cy ? y0 + bh : y0;
    shape = `<path d="M${f(bx)} ${f(by)} L${f(tx)} ${f(ty)} L${f(bx + fs * 1.2)} ${f(by)} Z" fill="${paper}" stroke="${ink}" stroke-width="3" stroke-linejoin="round"/>` +
      `<rect x="${f(x0)}" y="${f(y0)}" width="${f(bw)}" height="${f(bh)}" rx="${f(fs * 0.9)}" fill="${paper}" stroke="${ink}" stroke-width="3"/>` +
      `<path d="M${f(bx + 3)} ${f(by)} L${f(bx + fs * 1.2 - 3)} ${f(by)}" stroke="${paper}" stroke-width="5"/>`;
  }
  const text = lines.map((l, i) => `<text x="${f(cx)}" y="${f(y0 + fs * 0.55 + lh * (i + 0.8))}" text-anchor="middle" font-family="'Nunito', 'Trebuchet MS', sans-serif" font-weight="800" font-size="${fs}" fill="${ink}">${escapeXml(l)}</text>`).join("");
  return `<g>${shape}${text}</g>`;
}

/** Every bubble, as a see-through SVG the size of the panel (shown over the stage, and drawn into the PNG). */
export function bubblesSvg(bubbles: Bubble[], W: number, H: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${bubbles.map((b) => bubbleSvg(b, W, H)).join("")}</svg>`;
}
export const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** A drawn backdrop: flat shapes and gradients only. */
export function drawBackdrop(g: CanvasRenderingContext2D, w: number, h: number, kind: Backdrop) {
  const lin = (stops: [number, string][], x1 = 0, y1 = 0, x2 = 0, y2 = h) => { const gr = g.createLinearGradient(x1, y1, x2, y2); for (const [o, c] of stops) gr.addColorStop(o, c); return gr; };
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const hills = (y: number, c: string, amp: number, k: number) => { g.fillStyle = c; g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += w / 40) g.lineTo(x, y + Math.sin(x / w * Math.PI * k + y) * amp); g.lineTo(w, h); g.fill(); };
  const floor = (c: string) => { g.fillStyle = c; g.fillRect(0, h * 0.78, w, h * 0.22); };
  if (kind === "plum") {
    g.fillStyle = "#211520"; g.fillRect(0, 0, w, h);
    const r = g.createRadialGradient(w / 2, h * 0.42, 0, w / 2, h * 0.42, Math.max(w, h) * 0.7); r.addColorStop(0, "rgba(231,180,238,.30)"); r.addColorStop(1, "rgba(231,180,238,0)");
    g.fillStyle = r; g.fillRect(0, 0, w, h);
  } else if (kind === "sky" || kind === "park") {
    g.fillStyle = lin([[0, "#8EC9F5"], [1, "#DDF1FF"]]); g.fillRect(0, 0, w, h);
    g.fillStyle = "#FFE27A"; g.beginPath(); g.arc(w * 0.85, h * 0.16, h * 0.07, 0, Math.PI * 2); g.fill();
    g.fillStyle = "rgba(255,255,255,.9)";
    for (const [cx, cy, s] of [[0.18, 0.18, 1], [0.55, 0.12, 0.8], [0.35, 0.3, 0.6]] as const) for (const [dx, dy, r] of [[0, 0, 0.05], [0.04, 0.01, 0.04], [-0.04, 0.01, 0.035]] as const) { g.beginPath(); g.arc((cx + dx * s) * w, (cy + dy * s) * h, r * s * w * 0.6, 0, Math.PI * 2); g.fill(); }
    hills(h * 0.66, "#9ED68C", h * 0.04, 2.2); hills(h * 0.74, "#7CC48E", h * 0.03, 3.1);
    if (kind === "park") {
      for (const x of [0.1, 0.88]) { g.fillStyle = "#8D5A3C"; g.fillRect(w * x - w * 0.012, h * 0.48, w * 0.024, h * 0.26); g.fillStyle = "#4FB27A"; g.beginPath(); g.arc(w * x, h * 0.46, h * 0.1, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = "#F2A2C4"; for (let i = 0; i < 26; i++) { g.beginPath(); g.arc(rnd() * w, h * (0.8 + rnd() * 0.18), 3, 0, Math.PI * 2); g.fill(); }
    }
  } else if (kind === "night") {
    g.fillStyle = lin([[0, "#1A1240"], [1, "#3E2A6E"]]); g.fillRect(0, 0, w, h);
    for (let i = 0; i < 140; i++) { g.fillStyle = `rgba(255,248,225,${0.4 + rnd() * 0.6})`; g.beginPath(); g.arc(rnd() * w, rnd() * h * 0.7, rnd() < 0.08 ? 2.4 : 1.1, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = "#FFF6D8"; g.beginPath(); g.arc(w * 0.82, h * 0.18, h * 0.07, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#1A1240"; g.beginPath(); g.arc(w * 0.84, h * 0.165, h * 0.06, 0, Math.PI * 2); g.fill();
    hills(h * 0.75, "#2B1F52", h * 0.03, 2.5);
  } else if (kind === "room") {
    g.fillStyle = "#F4E1EE"; g.fillRect(0, 0, w, h);
    g.fillStyle = "rgba(205,164,232,.35)"; for (let x = 0; x < w; x += w / 14) g.fillRect(x, 0, w / 28, h * 0.78);
    g.fillStyle = "#9FD8F5"; g.fillRect(w * 0.08, h * 0.14, w * 0.22, h * 0.3); g.strokeStyle = "#FFFDF7"; g.lineWidth = w * 0.01; g.strokeRect(w * 0.08, h * 0.14, w * 0.22, h * 0.3);
    g.beginPath(); g.moveTo(w * 0.19, h * 0.14); g.lineTo(w * 0.19, h * 0.44); g.stroke();
    g.fillStyle = "#B07A4F"; g.fillRect(w * 0.72, h * 0.3, w * 0.2, h * 0.025); // a shelf
    for (const [x, c] of [[0.74, "#6C8FE6"], [0.77, "#E25C6E"], [0.8, "#F4C542"]] as const) { g.fillStyle = c; g.fillRect(w * x, h * 0.21, w * 0.022, h * 0.09); }
    floor("#C9A27E");
  } else {
    g.fillStyle = lin([[0, "#6B4FA0"], [0.5, "#F2A2C4"], [1, "#FFD27A"]]); g.fillRect(0, 0, w, h);
    g.fillStyle = "#FFE9A8"; g.beginPath(); g.arc(w * 0.5, h * 0.66, h * 0.12, 0, Math.PI * 2); g.fill();
    hills(h * 0.72, "#8E6CC9", h * 0.03, 2); hills(h * 0.8, "#5E4A8C", h * 0.025, 3);
  }
}

const loadImage = (src: string) => new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });

/** The panel picture without bubbles: backdrop and characters (what the server saves, as a JPEG). */
export function panelPicture(backdrop: Backdrop, scene: HTMLCanvasElement, W: number, H: number): HTMLCanvasElement {
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const g = cv.getContext("2d");
  if (!g) throw new Error("no canvas");
  drawBackdrop(g, W, H, backdrop);
  g.drawImage(scene, 0, 0, W, H);
  return cv;
}

/** The finished panel as a PNG to keep: picture, bubbles, a frame and the "made in Kith" mark. */
export async function panelPng(picture: HTMLCanvasElement, bubbles: Bubble[]): Promise<HTMLCanvasElement> {
  const W = picture.width, H = picture.height;
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const g = cv.getContext("2d");
  if (!g) throw new Error("no canvas");
  try { await document.fonts.ready; } catch { /* the default fonts will do */ }
  g.drawImage(picture, 0, 0);
  if (bubbles.length) g.drawImage(await loadImage(svgUrl(bubblesSvg(bubbles, W, H))), 0, 0, W, H);
  g.strokeStyle = "#2A1C27"; g.lineWidth = 6; g.beginPath(); g.roundRect(3, 3, W - 6, H - 6, 10); g.stroke();
  g.font = "800 14px 'Nunito Variable', Nunito, sans-serif"; g.fillStyle = "rgba(251,234,246,.7)"; g.textAlign = "right"; g.fillText("made in Kith", W - 18, H - 16);
  return cv;
}
