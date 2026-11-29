// The OC world maps' pure parts: the default map, painting the terrain grid, smooth outlines for
// regions and paths, snapping, the look of each background style and the pin glyphs. All of it
// is plain data in, plain data out, so the desktop app can port it one to one (see
// docs/oc-workshop.md). Coordinates are 0–100 from the left and from the top; the map is drawn
// 1000 × 700.

import type { MapDoc, MapPoint, MapStyle, PinIcon, TerrainLetter } from "../api";
import { MAP_LIMITS } from "../api";

export const MAP_W = 1000;
export const MAP_H = 700;
/** 0–100 to the drawing's units. */
export const sx = (x: number) => (x / 100) * MAP_W;
export const sy = (y: number) => (y / 100) * MAP_H;

export const DEFAULT_TERRAIN = { cols: 50, rows: 35 } as const;

export function defaultDoc(style: MapStyle = "parchment"): MapDoc {
  return {
    style, smooth: true, regions: [], paths: [], labels: [], snap: false,
    decor: { compass: true, scale: false, cartouche: true, title: "", scaleText: "" },
    layers: { terrain: true, regions: true, paths: true, pins: true, labels: true },
  };
}
/** A map from the server, with anything missing filled in. */
export function fullDoc(d: Partial<MapDoc> | undefined): MapDoc {
  const base = defaultDoc(d?.style);
  return { ...base, ...d, decor: { ...base.decor, ...d?.decor }, layers: { ...base.layers, ...d?.layers }, regions: d?.regions ?? [], paths: d?.paths ?? [], labels: d?.labels ?? [] };
}

let counter = 0;
/** A short id for a region, path or label (letters and digits, up to 12). */
export function newId(): string {
  counter = (counter + 1) % 1296;
  return (Date.now().toString(36).slice(-6) + counter.toString(36).padStart(2, "0")).slice(0, 12);
}

/** 0–100, one decimal place; on the snap grid (every 2.5) when snapping. */
export function snap(v: number, on: boolean, step = 2.5): number {
  const c = Math.min(100, Math.max(0, v));
  return on ? Math.round(c / step) * step : Math.round(c * 10) / 10;
}

// ── Terrain: a small grid of letters ──────────────────────────────────────────────────────

export function blankTerrain(cols: number = DEFAULT_TERRAIN.cols, rows: number = DEFAULT_TERRAIN.rows) {
  return { cols: Math.min(cols, MAP_LIMITS.cols), rows: Math.min(rows, MAP_LIMITS.rows), cells: ".".repeat(Math.min(cols, MAP_LIMITS.cols) * Math.min(rows, MAP_LIMITS.rows)) };
}

/** Paints a round brush (radius in cells) at x, y (0–100). The same grid back when nothing changes. */
export function paint(t: { cols: number; rows: number; cells: string }, x: number, y: number, radius: number, letter: TerrainLetter) {
  const cx = (x / 100) * t.cols, cy = (y / 100) * t.rows;
  const cells = t.cells.split("");
  let changed = false;
  const r = Math.max(0.5, radius);
  for (let row = Math.floor(cy - r); row <= Math.ceil(cy + r); row++) {
    if (row < 0 || row >= t.rows) continue;
    for (let col = Math.floor(cx - r); col <= Math.ceil(cx + r); col++) {
      if (col < 0 || col >= t.cols) continue;
      const dx = col + 0.5 - cx, dy = row + 0.5 - cy;
      if (dx * dx + dy * dy > r * r) continue;
      const i = row * t.cols + col;
      if (cells[i] !== letter) { cells[i] = letter; changed = true; }
    }
  }
  return changed ? { ...t, cells: cells.join("") } : t;
}

/** Paints along a stroke, so a quick drag leaves no gaps. */
export function paintStroke(t: { cols: number; rows: number; cells: string }, from: MapPoint, to: MapPoint, radius: number, letter: TerrainLetter) {
  const cellW = 100 / t.cols;
  const steps = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / (cellW * 0.5)));
  let out = t;
  for (let i = 0; i <= steps; i++) out = paint(out, from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps, radius, letter);
  return out;
}

/** The painted cells of one letter, as rectangles (runs along each row), in drawing units. */
export function terrainRuns(t: { cols: number; rows: number; cells: string }, letter: string) {
  const w = MAP_W / t.cols, h = MAP_H / t.rows;
  const out: { x: number; y: number; w: number; h: number }[] = [];
  for (let row = 0; row < t.rows; row++) {
    let start = -1;
    for (let col = 0; col <= t.cols; col++) {
      const on = col < t.cols && t.cells[row * t.cols + col] === letter;
      if (on && start < 0) start = col;
      if (!on && start >= 0) { out.push({ x: start * w, y: row * h, w: (col - start) * w, h }); start = -1; }
    }
  }
  return out;
}
export const painted = (t: MapDoc["terrain"]) => !!t && /[^.]/.test(t.cells);

// ── Outlines ───────────────────────────────────────────────────────────────────────────────

const r1 = (n: number) => Math.round(n * 10) / 10;
/** An SVG path through the points (in 0–100), straight or smooth (Catmull-Rom), open or closed. */
export function outline(points: MapPoint[], closed: boolean, smooth: boolean): string {
  const p = points.map(([x, y]) => [sx(x), sy(y)] as const);
  if (!p.length) return "";
  if (p.length < 3 || !smooth) return `M${p.map(([x, y]) => `${r1(x)} ${r1(y)}`).join(" L")}${closed ? " Z" : ""}`;
  const at = (i: number) => (closed ? p[(i + p.length) % p.length] : p[Math.max(0, Math.min(p.length - 1, i))]);
  let d = `M${r1(p[0][0])} ${r1(p[0][1])}`;
  const n = closed ? p.length : p.length - 1;
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${r1(c1[0])} ${r1(c1[1])} ${r1(c2[0])} ${r1(c2[1])} ${r1(p2[0])} ${r1(p2[1])}`;
  }
  return closed ? `${d} Z` : d;
}
/** The middle of a shape's points (for its name). */
export function centre(points: MapPoint[]): MapPoint {
  const n = points.length || 1;
  return [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n];
}

// ── Styles ─────────────────────────────────────────────────────────────────────────────────

export interface StyleLook { name: string; bg: string; ink: string; edge: string; terrain: Record<Exclude<TerrainLetter, ".">, string> }
const T = { l: "#A9C47F", w: "#6FA8D6", f: "#4F7F4A", m: "#9C8A78", s: "#E8D49A", n: "#F4F7FB", v: "#E2552D", r: "#C9B08A" };
export const STYLES: Record<MapStyle, StyleLook> = {
  parchment: { name: "Parchment", bg: "#EAD9B5", ink: "#4A3626", edge: "#B89A6A", terrain: { ...T, l: "#C9B98A", w: "#9CB7C0", f: "#7F8F5A", m: "#9A8064" } },
  island: { name: "Island", bg: "#20283A", ink: "#F3EAD9", edge: "#3A4A66", terrain: { ...T, l: "#3B5A45", w: "#2B3B5A", f: "#2F4B36", m: "#6D7F6A", s: "#B9A774" } },
  space: { name: "Space", bg: "#0E0B24", ink: "#E9E3FF", edge: "#2C2560", terrain: { ...T, l: "#5B4B8A", w: "#25407A", f: "#3F7A6B", m: "#8A7BB0", s: "#B79B6A", n: "#D9E4FF", r: "#7C6FB0" } },
  city: { name: "City", bg: "#D9D6CF", ink: "#2C2C34", edge: "#A9A59C", terrain: { ...T, l: "#C3D3A8", f: "#7FA36B", r: "#F7F5EF", m: "#9A9590" } },
  forest: { name: "Forest", bg: "#34513A", ink: "#F1EBD9", edge: "#22382A", terrain: { ...T, l: "#5E7F4F", f: "#203C28", w: "#5A8FA8", r: "#A68A5E" } },
  snow: { name: "Snow", bg: "#EEF3F8", ink: "#2A3446", edge: "#B9C8D9", terrain: { ...T, l: "#DCE6EF", w: "#8DB6DA", f: "#4C6E62", m: "#A9B4C2", n: "#FFFFFF" } },
  desert: { name: "Desert", bg: "#E8C98E", ink: "#4A2F18", edge: "#C79A5C", terrain: { ...T, l: "#D7AE6E", s: "#F1DBA8", m: "#A9774A", f: "#7A8F4A", w: "#5FA3B8" } },
  sky: { name: "Sky", bg: "#A9D2F3", ink: "#1E3550", edge: "#7FB2DC", terrain: { ...T, l: "#F7FBFF", w: "#7FB8E6", f: "#9FD49A", m: "#D5DDE8", s: "#FFE9B0" } },
  underground: { name: "Underground", bg: "#2A211C", ink: "#F0E2CF", edge: "#120D0A", terrain: { ...T, l: "#5A4636", w: "#24505F", f: "#3D5E3A", m: "#77675A", s: "#8E7550", r: "#A3896A" } },
  grid: { name: "Blank grid", bg: "#F6F4EE", ink: "#2A2A33", edge: "#D8D4C8", terrain: T },
};
export const TERRAIN_NAMES: Record<Exclude<TerrainLetter, ".">, string> = { l: "Land", w: "Water", f: "Forest", m: "Mountains", s: "Sand", n: "Snow", v: "Lava", r: "Roads" };
/** The order they're painted in (water under land under the rest). */
export const TERRAIN_ORDER: Exclude<TerrainLetter, ".">[] = ["w", "l", "s", "n", "f", "m", "v", "r"];

/** A small seeded generator, so a style's stars, trees or rocks are the same every time. */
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

// ── Pins ───────────────────────────────────────────────────────────────────────────────────

export const PIN_NAMES: Record<PinIcon, string> = {
  castle: "Castle", house: "House", school: "School", tower: "Tower", cave: "Cave", shop: "Shop", forest: "Forest", mountain: "Mountain",
  lighthouse: "Lighthouse", ship: "Ship", portal: "Portal", star: "Star", ruin: "Ruin", tree: "Tree", temple: "Temple", cafe: "Café",
};
/** Each pin's glyph, drawn in a 24 × 24 box. */
export const PIN_GLYPHS: Record<PinIcon, string> = {
  castle: "M4 21V9h3v3h2V9h2v3h2V9h2v3h2V9h3v12h-6v-4a2 2 0 0 0-4 0v4z",
  house: "M3 11l9-7 9 7v10h-6v-6H9v6H3z",
  school: "M12 3l10 5-10 5L2 8zM6 11v4c0 2 3 4 6 4s6-2 6-4v-4l-6 3z",
  tower: "M8 21V9H6V3h3v2h2V3h2v2h2V3h3v6h-2v12z",
  cave: "M2 20c1-8 5-14 10-14s9 6 10 14h-6c0-3-2-6-4-6s-4 3-4 6z",
  shop: "M3 9l2-5h14l2 5c0 2-1 3-3 3s-3-1-3-3c0 2-1 3-3 3s-3-1-3-3c0 2-1 3-3 3S3 11 3 9zM5 13h14v8h-5v-5h-4v5H5z",
  forest: "M7 2l5 8H9.5l3.5 5H8v5H6v-5H1l3.5-5H2zM17 6l4 6h-2l3 4h-4v4h-2v-4h-4l3-4h-2z",
  mountain: "M1 20L9 6l4 6 2-3 8 11z",
  lighthouse: "M10 2h4l1 4H9zM9 7h6l2 14H7zM4 4l4 2M20 4l-4 2",
  ship: "M2 15h20l-3 6H5zM11 2v11H4zM13 5l6 8h-6z",
  portal: "M12 2c4 0 7 4.5 7 10s-3 10-7 10-7-4.5-7-10 3-10 7-10zm0 4c-2 0-3.5 2.7-3.5 6s1.5 6 3.5 6 3.5-2.7 3.5-6-1.5-6-3.5-6z",
  star: "M12 2l3 7 7.5.6-5.7 4.8 1.8 7.3L12 17.8l-6.6 3.9 1.8-7.3L1.5 9.6 9 9z",
  ruin: "M2 22v-2h20v2zM4 19V8h3v11zM10.5 19V4h3v15zM17 19v-8h3v8z",
  tree: "M12 2a6 6 0 0 1 6 6 5 5 0 0 1-4 5v9h-4v-9a5 5 0 0 1-4-5 6 6 0 0 1 6-6z",
  temple: "M12 2l10 6H2zM4 9h16v2H4zM5 12h2.5v7H5zM10.75 12h2.5v7h-2.5zM16.5 12H19v7h-2.5zM3 20h18v2H3z",
  cafe: "M3 8h13v5a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5zM16 9h1.5a3 3 0 0 1 0 6H16v-2h1.5a1 1 0 0 0 0-2H16zM2 20h16v2H2z",
};
export const PIN_COLOURS = ["#F7A055", "#E2557A", "#9C6ADE", "#4F8FE0", "#3FAE8C", "#E8C547", "#8A6A4F", "#5A5A6E"];
export const AREA_COLOURS = ["#E7B4EE", "#9CC2E8", "#A9D79B", "#F5C38A", "#F29C9C", "#CDB8F2", "#F2E28A", "#B9C4CC"];
export const PIN_SIZE = { 1: 22, 2: 30, 3: 40 } as const;

/** A pin's look: the place's own, or a star in Kith's orange. */
export function pinLook(p: { pin?: { icon: PinIcon; color: string; size: 1 | 2 | 3 } }) {
  return p.pin ?? { icon: "star" as PinIcon, color: "#F7A055", size: 2 as const };
}

/** Rough size of a map's data, to warn before the server's cap. */
export const docBytes = (d: MapDoc) => JSON.stringify(d).length;
