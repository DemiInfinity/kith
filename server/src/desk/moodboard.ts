// A character's moodboard: one SVG drawn from their sheet (name, icon, palette, personality
// traits and theme-song line) with flat shapes only. The same sheet always gives the same picture:
// the "random" shapes come from a seed made from the sheet, never from Math.random. No pictures,
// no photos, no scripts and nothing from outside: just shapes and her words.

import type { Sheet } from "./oc.js";

export const MOODBOARD_W = 800;
export const MOODBOARD_H = 600;

/** Colours for a character with no palette yet (Kith's own). */
const FALLBACK = ["#D9A3E0", "#F59646", "#9CC2E8", "#7FD8A4"];

// "=" too, so nothing she typed can even look like an attribute (the desk's own scan reads it all).
const esc = (s: string) => s.replace(/[&<>"'=]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "=": "&#61;" })[c]!);

/** A small seeded generator (mulberry32), so the same seed always draws the same shapes. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashText(s: string): number {
  let h = 2166136261;
  for (const ch of s) { h ^= ch.codePointAt(0)!; h = Math.imul(h, 16777619) >>> 0; }
  return h;
}

/** Splits text into at most `lines` lines of about `width` characters (the last one ends in "…" if cut). */
export function wrap(text: string, width: number, lines: number): string[] {
  const out: string[] = [];
  let cur = "";
  const ws = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i].length > width ? `${ws[i].slice(0, width - 1)}…` : ws[i];
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= width) cur += ` ${w}`;
    else {
      out.push(cur);
      cur = w;
      if (out.length === lines) { out[lines - 1] = `${out[lines - 1].replace(/[.,;:!?…]*$/, "")}…`; return out; }
    }
  }
  if (cur) out.push(cur);
  return out.slice(0, lines);
}

/** Black or white text, whichever reads better on the colour. */
function inkOn(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#1C1219" : "#FBEAF6";
}

type Board = Pick<Sheet, "name" | "icon" | "palette" | "themeSong"> & Partial<Pick<Sheet, "traits" | "species">>;

export function moodboardSvg(sheet: Board): string {
  const palette = (sheet.palette.length ? sheet.palette : FALLBACK).map((c) => c.toUpperCase());
  const traits = (sheet.traits ?? []).slice(0, 6);
  const rand = seeded(hashText(JSON.stringify([sheet.name, sheet.icon, palette, traits, sheet.themeSong])));
  const pick = () => palette[Math.floor(rand() * palette.length)];
  const f = (n: number) => Math.round(n * 10) / 10;
  const parts: string[] = [];

  parts.push(`<rect width="${MOODBOARD_W}" height="${MOODBOARD_H}" fill="#1C1219"/>`);
  // Soft background shapes in her colours: circles, rounded squares and four-point stars.
  for (let i = 0; i < 16; i++) {
    const x = f(rand() * MOODBOARD_W), y = f(rand() * MOODBOARD_H), r = f(18 + rand() * 70), o = f(0.12 + rand() * 0.22);
    const kind = Math.floor(rand() * 3);
    if (kind === 0) parts.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${pick()}" opacity="${o}"/>`);
    else if (kind === 1) parts.push(`<rect x="${f(x - r)}" y="${f(y - r)}" width="${f(r * 2)}" height="${f(r * 2)}" rx="${f(r / 3)}" fill="${pick()}" opacity="${o}" transform="rotate(${Math.round(rand() * 90)} ${x} ${y})"/>`);
    else { const s = r * 0.6; parts.push(`<path d="M${x} ${f(y - s)} Q${x} ${y} ${f(x + s)} ${y} Q${x} ${y} ${x} ${f(y + s)} Q${x} ${y} ${f(x - s)} ${y} Q${x} ${y} ${x} ${f(y - s)}Z" fill="${pick()}" opacity="${f(o + 0.2)}"/>`); }
  }

  // The swatches, along the top.
  const sw = Math.min(110, (MOODBOARD_W - 80 - (palette.length - 1) * 14) / palette.length);
  const sx = (MOODBOARD_W - (sw * palette.length + 14 * (palette.length - 1))) / 2;
  palette.forEach((c, i) => {
    const x = f(sx + i * (sw + 14));
    parts.push(`<rect x="${x}" y="36" width="${f(sw)}" height="${f(sw)}" rx="20" fill="${c}" stroke="#FBEAF6" stroke-opacity="0.18" stroke-width="2"/>`);
    parts.push(`<text x="${f(x + sw / 2)}" y="${f(36 + sw - 12)}" text-anchor="middle" font-size="14" font-weight="700" fill="${inkOn(c)}">${c}</text>`);
  });

  // The icon in a ring, and their name.
  const cy = 300;
  parts.push(`<circle cx="400" cy="${cy}" r="86" fill="#2A1C27" stroke="${palette[0]}" stroke-width="8"/>`);
  parts.push(`<text x="400" y="${cy + 30}" text-anchor="middle" font-size="84">${esc(sheet.icon || "⭐")}</text>`);
  parts.push(`<text x="400" y="${cy + 136}" text-anchor="middle" font-size="44" font-weight="700" font-family="Georgia, 'Times New Roman', serif" fill="#FBEAF6">${esc(sheet.name.slice(0, 40))}</text>`);
  if (sheet.species) parts.push(`<text x="400" y="${cy + 166}" text-anchor="middle" font-size="18" font-weight="700" fill="#C9A9D1">${esc(sheet.species.slice(0, 60))}</text>`);

  // Personality traits as tags, either side of the ring.
  traits.forEach((t, i) => {
    const left = i % 2 === 0, row = Math.floor(i / 2);
    const w = 22 + t.length * 11, x = left ? 255 - w : 545, y = cy - 70 + row * 56;
    const c = palette[(i + 1) % palette.length];
    parts.push(`<rect x="${f(x)}" y="${y}" width="${f(w)}" height="40" rx="20" fill="${c}"/>`);
    parts.push(`<text x="${f(x + w / 2)}" y="${y + 26}" text-anchor="middle" font-size="18" font-weight="700" fill="${inkOn(c)}">${esc(t)}</text>`);
  });

  // The theme-song line, on a card with a note.
  if (sheet.themeSong.trim()) {
    const lines = wrap(sheet.themeSong, 46, 2);
    const h = 30 + lines.length * 24;
    const y = MOODBOARD_H - 24 - h;
    parts.push(`<rect x="120" y="${y}" width="560" height="${h}" rx="18" fill="#2A1C27" stroke="#4A3046" stroke-width="2"/>`);
    parts.push(`<path d="M150 ${y + h / 2 + 8} a8 6 0 1 1 0.1 0 M157 ${y + h / 2 + 8} v-26 l14 5 v6 l-14 -5" fill="none" stroke="${palette[0]}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`);
    lines.forEach((l, i) => parts.push(`<text x="190" y="${y + 36 + i * 24}" font-size="19" font-style="italic" fill="#F2D9F0">${esc(l)}</text>`));
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MOODBOARD_W} ${MOODBOARD_H}" width="${MOODBOARD_W}" height="${MOODBOARD_H}" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif" role="img" aria-label="${esc(`${sheet.name}’s moodboard`)}">${parts.join("")}</svg>`;
}

/** The words on a moodboard (for the output check before it goes on the desk). */
export function moodboardWords(sheet: Board): string {
  return [sheet.name, sheet.species ?? "", ...(sheet.traits ?? []), sheet.themeSong].filter(Boolean).join("\n");
}
