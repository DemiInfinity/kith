// Sheets to keep: an expression sheet (every mood, with names and the look's colours), a
// turnaround (front, three-quarter, side, back) and a turntable GIF. All drawn here, on the device,
// and saved as downloads with the "made in Kith" mark; nothing is sent anywhere.
//
// Loaded on demand (from the "Take a picture" menu), so it and gifenc stay out of the main bundle.

import type { PipStage } from "./engine";
import { HAIR, IRIS, MOOD_NAMES, MOODS, OUTFIT, PALETTES, SKIN, type Look } from "./look";

const BG = "#1C1219", INK = "#FBEAF6", SOFT = "#B79CB0", MARK = "#8F7489";
const SERIF = "'Fraunces Variable', Fraunces, Georgia, serif", SANS = "'Nunito Variable', Nunito, sans-serif";

/** The look's own colours, named, for the sheets' palette strip. */
export function lookPalette(l: Look): { name: string; hex: string }[] {
  if (l.kind === "chibi") {
    return [
      { name: `${l.hair} hair`, hex: HAIR[l.hair] }, { name: `${l.eyesC} eyes`, hex: IRIS[l.eyesC] },
      { name: `${l.skin} skin`, hex: SKIN[l.skin] }, { name: `${l.outfit} ${l.outfitStyle}`, hex: OUTFIT[l.outfit] },
    ];
  }
  const p = PALETTES[l.palette];
  return p.c.map((hex, i) => ({ name: i === 0 ? p.name : i === 1 ? "middle" : "base", hex }));
}

/** Where each of n cells goes in a grid of `cols` columns. */
export function gridCells(n: number, cols: number, cell: number, gap: number, x0: number, y0: number): { x: number; y: number }[] {
  return Array.from({ length: n }, (_, i) => ({ x: x0 + (i % cols) * (cell + gap), y: y0 + Math.floor(i / cols) * (cell + gap) }));
}

/** The four turnaround angles (yaw, radians) and their names. */
export const TURNAROUND = [
  { yaw: 0, name: "Front" }, { yaw: -Math.PI / 4, name: "Three-quarter" }, { yaw: -Math.PI / 2, name: "Side" }, { yaw: Math.PI, name: "Back" },
] as const;

/** Evenly spaced angles for a full turn. */
export function turntableYaws(frames: number): number[] {
  return Array.from({ length: frames }, (_, i) => -(i / frames) * Math.PI * 2);
}

function sheet(w: number, h: number) {
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const g = cv.getContext("2d");
  if (!g) throw new Error("no canvas");
  g.fillStyle = BG; g.fillRect(0, 0, w, h);
  return { cv, g };
}
function title(g: CanvasRenderingContext2D, text: string, sub: string, x: number, y: number, maxW: number) {
  g.textAlign = "left"; g.textBaseline = "alphabetic";
  g.fillStyle = INK; g.font = `700 56px ${SERIF}`; g.fillText(text, x, y, maxW);
  g.fillStyle = SOFT; g.font = `800 24px ${SANS}`; g.fillText(sub, x, y + 38, maxW);
}
function swatches(g: CanvasRenderingContext2D, l: Look, x: number, y: number, maxW: number) {
  g.font = `800 20px ${SANS}`; g.textBaseline = "middle";
  let cx = x;
  for (const s of lookPalette(l)) {
    const tw = g.measureText(s.name).width;
    if (cx + 44 + tw > x + maxW) break;
    g.fillStyle = s.hex; g.beginPath(); g.arc(cx + 16, y, 16, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "rgba(255,255,255,.35)"; g.lineWidth = 2; g.stroke();
    g.fillStyle = SOFT; g.fillText(s.name, cx + 40, y + 1); cx += 40 + tw + 28;
  }
  g.textBaseline = "alphabetic";
}
/** The same small mark as the character card. */
export function kithMark(g: CanvasRenderingContext2D, w: number, h: number) {
  g.font = `800 20px ${SANS}`; g.fillStyle = MARK; g.textAlign = "right"; g.textBaseline = "alphabetic";
  g.fillText("made in Kith", w - 32, h - 26); g.textAlign = "left";
}
const loadImage = (src: string) => new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
async function fonts() { try { await document.fonts.ready; } catch { /* the default fonts will do */ } }

/** Every mood in a grid (five across), with names, and the look's colours in the last cell. */
export async function expressionSheet(stage: PipStage, look: Look, name: string): Promise<HTMLCanvasElement> {
  await fonts();
  const cell = 300, gap = 20, pad = 48, top = 150, cols = 5, label = 44, rows = Math.ceil((MOODS.length + 1) / cols);
  const W = pad * 2 + cols * cell + (cols - 1) * gap, H = top + rows * (cell + label) + (rows - 1) * gap + 70;
  const { cv, g } = sheet(W, H);
  title(g, name || "Unnamed", "Expression sheet", pad, 74, W - pad * 2);
  const pics = stage.moodPictures(MOODS, cell);
  const cells = gridCells(MOODS.length + 1, cols, cell, gap, pad, top).map((c, i) => ({ x: c.x, y: c.y + Math.floor(i / cols) * label }));
  for (const [i, m] of MOODS.entries()) {
    const { x, y } = cells[i];
    g.fillStyle = "#2A1C27"; g.beginPath(); g.roundRect(x, y, cell, cell + label, 22); g.fill();
    g.save(); g.beginPath(); g.roundRect(x, y, cell, cell, [22, 22, 0, 0]); g.clip();
    g.drawImage(await loadImage(pics[m]), x, y, cell, cell); g.restore();
    g.fillStyle = INK; g.font = `800 24px ${SANS}`; g.textAlign = "center"; g.fillText(MOOD_NAMES[m], x + cell / 2, y + cell + 31); g.textAlign = "left";
  }
  // The last cell: the colours.
  const { x, y } = cells[MOODS.length];
  g.strokeStyle = "#4A3046"; g.lineWidth = 2; g.beginPath(); g.roundRect(x + 1, y + 1, cell - 2, cell + label - 2, 22); g.stroke();
  g.fillStyle = SOFT; g.font = `800 20px ${SANS}`; g.fillText("PALETTE", x + 24, y + 42);
  lookPalette(look).forEach((s, i) => {
    const sy = y + 84 + i * 56;
    g.fillStyle = s.hex; g.beginPath(); g.roundRect(x + 24, sy - 18, 44, 36, 10); g.fill();
    g.fillStyle = INK; g.font = `800 20px ${SANS}`; g.fillText(s.name, x + 82, sy - 2, cell - 100);
    g.fillStyle = SOFT; g.font = `700 16px ${SANS}`; g.fillText(s.hex.toUpperCase(), x + 82, sy + 18);
  });
  kithMark(g, W, H);
  return cv;
}

/** Front, three-quarter, side and back, side by side. */
export async function turnaroundSheet(stage: PipStage, look: Look, name: string): Promise<HTMLCanvasElement> {
  await fonts();
  const pw = 400, ph = 500, gap = 16, pad = 48, top = 150;
  const W = pad * 2 + 4 * pw + 3 * gap, H = top + ph + 130;
  const { cv, g } = sheet(W, H);
  title(g, name || "Unnamed", "Turnaround", pad, 74, W - pad * 2);
  const pics = stage.turnaround(TURNAROUND.map((t) => t.yaw), "full", pw, true);
  const glow = g.createRadialGradient(W / 2, top + ph * 0.45, 0, W / 2, top + ph * 0.45, W * 0.55);
  glow.addColorStop(0, "rgba(231,180,238,.16)"); glow.addColorStop(1, "rgba(231,180,238,0)");
  g.fillStyle = glow; g.fillRect(0, 0, W, H);
  // a floor line for the four views to stand on
  g.strokeStyle = "#4A3046"; g.lineWidth = 2; g.beginPath(); g.moveTo(pad, top + ph - 40); g.lineTo(W - pad, top + ph - 40); g.stroke();
  pics.forEach((p, i) => {
    const x = pad + i * (pw + gap);
    g.drawImage(p, x, top, pw, ph);
    g.fillStyle = INK; g.font = `800 24px ${SANS}`; g.textAlign = "center"; g.fillText(TURNAROUND[i].name, x + pw / 2, top + ph + 6); g.textAlign = "left";
  });
  swatches(g, look, pad, H - 60, W * 0.6);
  kithMark(g, W, H);
  return cv;
}

/** A turntable: the character turning round once, as a looping GIF (made with gifenc, here). */
export async function turntableGif(stage: PipStage, frames = 36, px = 360): Promise<Blob> {
  const { GIFEncoder, quantize, applyPalette } = await import("gifenc");
  await fonts();
  const w = px, h = Math.round(px * 1.25);
  const shots = stage.turnaround(turntableYaws(frames), "full", px, true);
  const enc = GIFEncoder();
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const g = cv.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("no canvas");
  // One palette for every frame (from the front view), so the colours don't flicker.
  let palette: number[][] | null = null;
  for (const s of shots) {
    g.fillStyle = BG; g.fillRect(0, 0, w, h);
    const r = g.createRadialGradient(w / 2, h * 0.42, 0, w / 2, h * 0.42, h * 0.7); r.addColorStop(0, "rgba(231,180,238,.25)"); r.addColorStop(1, "rgba(231,180,238,0)");
    g.fillStyle = r; g.fillRect(0, 0, w, h);
    g.drawImage(s, 0, 0, w, h);
    g.font = `800 14px ${SANS}`; g.fillStyle = MARK; g.textAlign = "right"; g.fillText("made in Kith", w - 12, h - 12); g.textAlign = "left";
    const data = g.getImageData(0, 0, w, h).data;
    palette ??= quantize(data, 256);
    enc.writeFrame(applyPalette(data, palette), w, h, { palette, delay: Math.round(2400 / frames), repeat: 0 });
  }
  enc.finish();
  return new Blob([enc.bytes()], { type: "image/gif" });
}
