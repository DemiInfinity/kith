// Stickers and drawing on a chibi's hoodie or the blob's tummy: fixed vector stickers, a freehand
// brush and short text stamps, kept as small vector data on the look (never an uploaded picture),
// capped in size, and saved only on the home server. Text stamps are checked there like chat.
// The server checks the same shape and caps (server/src/pip/look.ts Decal).

export const STICKERS = ["star", "moon", "flower", "paw", "bolt", "note", "smile", "cloud"] as const;
export type StickerKind = (typeof STICKERS)[number];
export const STICKER_NAMES: Record<StickerKind, string> = { star: "Star", moon: "Moon", flower: "Flower", paw: "Paw print", bolt: "Lightning", note: "Music note", smile: "Smiley", cloud: "Cloud" };
export const DECAL_COLOURS = ["#FFFFFF", "#2A1C27", "#F4C542", "#E25C6E", "#6C8FE6", "#4FB27A", "#F2A2C4", "#9B6BE0"] as const;

export const DECAL_CAPS = { stickers: 24, strokes: 24, points: 120, texts: 3, text: 20, bytes: 12_000 } as const;

export interface Sticker { k: StickerKind; x: number; y: number; s: number; r: number; c: string }
export interface Stroke { c: string; w: number; p: number[] }
export interface TextStamp { t: string; x: number; y: number; s: number; c: string }
export interface Decal { stickers: Sticker[]; strokes: Stroke[]; texts: TextStamp[] }

export const EMPTY_DECAL: Decal = { stickers: [], strokes: [], texts: [] };
export const isEmptyDecal = (d?: Decal | null) => !d || (!d.stickers.length && !d.strokes.length && !d.texts.length);

const HEX = /^#[0-9A-F]{6}$/;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const clamp = (v: unknown, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
const colour = (v: unknown) => (typeof v === "string" && HEX.test(v.toUpperCase()) ? v.toUpperCase() : "#FFFFFF");

/** Anything saved or received, made into a decal within the caps (or null when there's nothing). */
export function normaliseDecal(raw: unknown): Decal | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const arr = (v: unknown) => (Array.isArray(v) ? v : []) as Record<string, unknown>[];
  const stickers = arr(r.stickers).filter((s) => (STICKERS as readonly string[]).includes(s?.k as string)).slice(0, DECAL_CAPS.stickers)
    .map((s) => ({ k: s.k as StickerKind, x: r3(clamp(s.x, 0, 1, .5)), y: r3(clamp(s.y, 0, 1, .5)), s: r3(clamp(s.s, .05, .4, .15)), r: r3(clamp(s.r, -3.2, 3.2, 0)), c: colour(s.c) }));
  const strokes = arr(r.strokes).slice(0, DECAL_CAPS.strokes).map((s) => {
    const p = (Array.isArray(s.p) ? s.p : []).slice(0, DECAL_CAPS.points * 2).map((v) => r3(clamp(v, 0, 1, 0)));
    return { c: colour(s.c), w: Math.round(clamp(s.w, 1, 12, 4)), p: p.length % 2 ? p.slice(0, -1) : p };
  }).filter((s) => s.p.length >= 2);
  const texts = arr(r.texts).slice(0, DECAL_CAPS.texts).map((t) => ({ t: String(t.t ?? "").replace(/\s+/g, " ").trim().slice(0, DECAL_CAPS.text).trim(), x: r3(clamp(t.x, 0, 1, .5)), y: r3(clamp(t.y, 0, 1, .5)), s: r3(clamp(t.s, .06, .3, .12)), c: colour(t.c) }))
    .filter((t) => t.t);
  const d = { stickers, strokes, texts };
  // over the size cap: the last lines go first, then the last stickers (the server refuses more)
  while (JSON.stringify(d).length > DECAL_CAPS.bytes && (d.strokes.length || d.stickers.length)) (d.strokes.length ? d.strokes : d.stickers).pop();
  return isEmptyDecal(d) ? null : d;
}

/** The words in a decal (for the server's check). */
export const decalWords = (d?: Decal | null) => (d?.texts ?? []).map((t) => t.t);

/** One sticker's shape, drawn centred on 0,0 with radius 1. */
function stickerPath(g: CanvasRenderingContext2D, k: StickerKind) {
  g.beginPath();
  if (k === "star") { for (let i = 0; i < 10; i++) { const r = i % 2 ? .45 : 1, a = i * Math.PI / 5 - Math.PI / 2; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); }
  else if (k === "moon") { g.arc(0, 0, 1, Math.PI * .35, Math.PI * 1.65); g.arc(.45, -.1, .78, Math.PI * 1.55, Math.PI * .45, true); g.closePath(); }
  else if (k === "flower") { for (let i = 0; i < 5; i++) { const a = i * Math.PI * 2 / 5; g.moveTo(Math.cos(a) * .55 + .42, Math.sin(a) * .55); g.arc(Math.cos(a) * .55, Math.sin(a) * .55, .42, 0, Math.PI * 2); } }
  else if (k === "paw") { g.ellipse(0, .35, .55, .45, 0, 0, Math.PI * 2); for (const [x, y] of [[-.62, -.25], [-.22, -.72], [.22, -.72], [.62, -.25]]) { g.moveTo(x + .22, y); g.arc(x, y, .22, 0, Math.PI * 2); } }
  else if (k === "bolt") { g.moveTo(.2, -1); g.lineTo(-.55, .12); g.lineTo(-.05, .12); g.lineTo(-.25, 1); g.lineTo(.55, -.2); g.lineTo(.05, -.2); g.closePath(); }
  else if (k === "note") { g.ellipse(-.35, .6, .38, .28, -.4, 0, Math.PI * 2); g.rect(-.05, -.95, .16, 1.55); g.moveTo(.11, -.95); g.quadraticCurveTo(.7, -.75, .6, -.2); g.quadraticCurveTo(.5, -.55, .11, -.55); g.closePath(); }
  else if (k === "smile") { g.arc(0, 0, 1, 0, Math.PI * 2); }
  else { g.arc(-.45, .1, .45, 0, Math.PI * 2); g.moveTo(.4, -.15); g.arc(0, -.15, .55, 0, Math.PI * 2); g.moveTo(1, .15); g.arc(.5, .15, .5, 0, Math.PI * 2); }
}

/** Draws a decal on a square canvas of `size` (see-through where there's nothing). */
export function drawDecal(g: CanvasRenderingContext2D, d: Decal | null | undefined, size: number) {
  g.clearRect(0, 0, size, size);
  if (!d) return;
  g.lineCap = "round"; g.lineJoin = "round";
  for (const s of d.strokes) {
    g.strokeStyle = s.c; g.lineWidth = s.w * size / 256; g.beginPath();
    for (let i = 0; i < s.p.length; i += 2) g[i ? "lineTo" : "moveTo"](s.p[i] * size, s.p[i + 1] * size);
    if (s.p.length === 2) g.lineTo(s.p[0] * size + .1, s.p[1] * size);
    g.stroke();
  }
  for (const s of d.stickers) {
    g.save(); g.translate(s.x * size, s.y * size); g.rotate(s.r); g.scale(s.s * size / 2, s.s * size / 2);
    stickerPath(g, s.k); g.fillStyle = s.c; g.fill("nonzero");
    g.lineWidth = .12; g.strokeStyle = s.c === "#2A1C27" ? "#FFFFFF" : "#2A1C27"; g.stroke();
    if (s.k === "smile") { g.fillStyle = g.strokeStyle; for (const x of [-.35, .35]) { g.beginPath(); g.arc(x, -.25, .12, 0, Math.PI * 2); g.fill(); } g.beginPath(); g.arc(0, .05, .5, .2 * Math.PI, .8 * Math.PI); g.lineWidth = .14; g.stroke(); }
    g.restore();
  }
  for (const t of d.texts) {
    g.font = `900 ${Math.round(t.s * size)}px 'Nunito Variable', Nunito, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    g.lineWidth = t.s * size * .16; g.strokeStyle = t.c === "#2A1C27" ? "#FFFFFF" : "#2A1C27"; g.strokeText(t.t, t.x * size, t.y * size, size * .95);
    g.fillStyle = t.c; g.fillText(t.t, t.x * size, t.y * size, size * .95);
  }
}

/** The decal's JSON size, for the cap. */
export const decalBytes = (d: Decal | null | undefined) => (d ? JSON.stringify(d).length : 0);
