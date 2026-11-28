// A comic panel from the scene composer: the picture the app drew (procedural 3D characters on a
// drawn backdrop, never photo-real) and the speech bubbles, saved on the desk as one SVG. The
// bubbles are drawn here from the checked text (routes-pip.ts checks every word first), so what's
// saved is exactly what passed. Keep the bubble look in step with client/src/pip3d/comic.ts.

import { z } from "zod";

export const PANEL_MAX_IMAGE = 360_000; // characters of the data URL (a JPEG of about 1200 × 800)
export const MAX_BUBBLES = 4; // Pip and up to three characters
export const BUBBLE_MAX = 140;

const frac = z.number().min(0).max(1);
export const Bubble = z.object({
  text: z.string().trim().min(1).max(BUBBLE_MAX),
  kind: z.enum(["speech", "thought"]).default("speech"),
  /** The bubble's centre and width, as fractions of the panel. */
  x: frac, y: frac, w: z.number().min(0.12).max(0.6),
  /** Where its tail points (the speaker's head), as fractions of the panel. */
  tx: frac, ty: frac,
});
export type Bubble = z.infer<typeof Bubble>;

export const PanelBody = z.object({
  title: z.string().trim().min(1).max(60),
  width: z.number().int().min(320).max(1600),
  height: z.number().int().min(240).max(1600),
  image: z.string().max(PANEL_MAX_IMAGE).regex(/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+=*$/),
  bubbles: z.array(Bubble).max(MAX_BUBBLES).default([]),
  characterIds: z.array(z.number().int().positive()).max(3).default([]),
});
export type PanelBody = z.infer<typeof PanelBody>;

export const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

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

/** One bubble as SVG, in a W × H panel. The same shapes as the app draws. */
export function bubbleSvg(b: Bubble, W: number, H: number): string {
  const fs = Math.round(Math.max(16, W * 0.026)), lh = Math.round(fs * 1.22);
  const bw = b.w * W, maxChars = Math.max(8, Math.floor((bw - fs) / (fs * 0.56)));
  const lines = wrapLines(b.text, maxChars).slice(0, 5);
  const bh = lines.length * lh + fs * 1.1, cx = b.x * W, cy = b.y * H, x0 = cx - bw / 2, y0 = cy - bh / 2;
  const tx = b.tx * W, ty = b.ty * H, ink = "#2A1C27", paper = "#FFFDF7";
  const shape = b.kind === "thought"
    ? `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${(bw / 2 + fs * 0.4).toFixed(1)}" ry="${(bh / 2 + fs * 0.4).toFixed(1)}" fill="${paper}" stroke="${ink}" stroke-width="3"/>` +
      [0.45, 0.72].map((k, i) => `<circle cx="${(cx + (tx - cx) * k).toFixed(1)}" cy="${(cy + bh / 2 + (ty - cy - bh / 2) * k).toFixed(1)}" r="${(fs * (0.45 - i * 0.15)).toFixed(1)}" fill="${paper}" stroke="${ink}" stroke-width="3"/>`).join("")
    : (() => {
      const bx = Math.max(x0 + fs, Math.min(x0 + bw - fs * 2, tx - fs * 0.6)), by = ty > cy ? y0 + bh : y0;
      return `<path d="M${bx.toFixed(1)} ${by.toFixed(1)} L${tx.toFixed(1)} ${ty.toFixed(1)} L${(bx + fs * 1.2).toFixed(1)} ${by.toFixed(1)} Z" fill="${paper}" stroke="${ink}" stroke-width="3" stroke-linejoin="round"/>` +
        `<rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="${(fs * 0.9).toFixed(1)}" fill="${paper}" stroke="${ink}" stroke-width="3"/>` +
        `<path d="M${(bx + 3).toFixed(1)} ${by.toFixed(1)} L${(bx + fs * 1.2 - 3).toFixed(1)} ${by.toFixed(1)}" stroke="${paper}" stroke-width="5"/>`;
    })();
  const text = lines.map((l, i) => `<text x="${cx.toFixed(1)}" y="${(y0 + fs * 0.55 + lh * (i + 0.8)).toFixed(1)}" text-anchor="middle" font-family="'Nunito', 'Trebuchet MS', sans-serif" font-weight="800" font-size="${fs}" fill="${ink}">${escapeXml(l)}</text>`).join("");
  return `<g>${shape}${text}</g>`;
}

/** The whole panel as one SVG: the picture, a frame, the bubbles and the small "made in Kith" mark. */
export function panelSvg(p: PanelBody): string {
  const { width: W, height: H } = p;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">` +
    `<title>${escapeXml(p.title)}</title>` +
    `<image href="${p.image}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>` +
    p.bubbles.map((b) => bubbleSvg(b, W, H)).join("") +
    `<rect x="3" y="3" width="${W - 6}" height="${H - 6}" fill="none" stroke="#2A1C27" stroke-width="6" rx="10"/>` +
    `<text x="${W - 18}" y="${H - 16}" text-anchor="end" font-family="'Nunito', sans-serif" font-weight="800" font-size="14" fill="#FBEAF6" fill-opacity=".7">made in Kith</text>` +
    `</svg>`;
}
