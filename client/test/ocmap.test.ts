// The OC world maps' pure parts: painting the terrain grid, outlines, snapping, styles and pins.

import { describe, expect, it } from "vitest";
import { MAP_LIMITS, MAP_STYLES, PIN_ICONS } from "../src/api";
import { blankTerrain, centre, defaultDoc, docBytes, fullDoc, outline, paint, paintStroke, painted, PIN_GLYPHS, PIN_NAMES, snap, STYLES, terrainRuns } from "../src/lib/ocmap";

describe("terrain", () => {
  it("starts blank, inside the caps", () => {
    const t = blankTerrain();
    expect(t.cells).toHaveLength(t.cols * t.rows);
    expect(painted(t)).toBe(false);
    expect(blankTerrain(500, 500)).toMatchObject({ cols: MAP_LIMITS.cols, rows: MAP_LIMITS.rows });
  });

  it("a round brush paints the cells under it, and only those", () => {
    const t = paint(blankTerrain(10, 10), 50, 50, 1.5, "w");
    expect(painted(t)).toBe(true);
    expect(t.cells.length).toBe(100);
    expect([...t.cells].filter((c) => c === "w").length).toBe(4);
    expect(t.cells[0]).toBe(".");
    // Painting the same again changes nothing (the same grid comes back).
    expect(paint(t, 50, 50, 1.5, "w")).toBe(t);
    // The rubber is ".".
    expect(painted(paint(t, 50, 50, 3, "."))).toBe(false);
  });

  it("a stroke leaves no gaps, and runs merge along each row", () => {
    const t = paintStroke(blankTerrain(20, 10), [0, 50], [100, 50], 0.6, "r");
    const row = t.cells.slice(5 * 20, 6 * 20);
    expect(row).toBe("r".repeat(20));
    const runs = terrainRuns(t, "r");
    expect(runs).toHaveLength(2); // the brush sits on the line between two rows
    for (const r of runs) expect(r).toMatchObject({ x: 0, w: 1000 });
  });
});

describe("outlines and snapping", () => {
  it("straight or smooth, open or closed", () => {
    expect(outline([[0, 0], [10, 10]], false, true)).toBe("M0 0 L100 70");
    const smooth = outline([[0, 0], [50, 0], [50, 50]], true, true);
    expect(smooth.startsWith("M0 0 C")).toBe(true);
    expect(smooth.endsWith("Z")).toBe(true);
    expect(outline([], true, true)).toBe("");
    expect(centre([[0, 0], [10, 0], [10, 10], [0, 10]])).toEqual([5, 5]);
  });
  it("snaps to the 2.5 grid when on, keeps one decimal when off, and stays on the map", () => {
    expect(snap(12.34, true)).toBe(12.5);
    expect(snap(12.34, false)).toBe(12.3);
    expect(snap(140, false)).toBe(100);
    expect(snap(-3, true)).toBe(0);
  });
});

describe("styles, pins and the map document", () => {
  it("every style has a look, and every pin a name and a glyph", () => {
    for (const s of MAP_STYLES) expect(STYLES[s].bg).toMatch(/^#[0-9A-F]{6}$/i);
    for (const p of PIN_ICONS) { expect(PIN_NAMES[p]).toBeTruthy(); expect(PIN_GLYPHS[p]).toMatch(/^M/); }
    expect(PIN_ICONS).toHaveLength(16);
  });
  it("a map from the server is filled in; a full one stays under the size cap", () => {
    const d = fullDoc({ style: "space", layers: { terrain: false } as never });
    expect(d).toMatchObject({ style: "space", smooth: true, layers: { terrain: false, pins: true }, decor: { compass: true } });
    const big = { ...defaultDoc(), terrain: blankTerrain(MAP_LIMITS.cols, MAP_LIMITS.rows),
      regions: Array.from({ length: MAP_LIMITS.regions }, (_, i) => ({ id: `r${i}`, name: "A long region name here", color: "#AABBCC", points: Array.from({ length: 12 }, () => [55.5, 44.4] as [number, number]) })),
      labels: Array.from({ length: MAP_LIMITS.labels }, (_, i) => ({ id: `l${i}`, text: "A label of a fair length", x: 1, y: 1, size: 2, color: "#000000" })) };
    expect(docBytes(big)).toBeLessThan(MAP_LIMITS.bytes);
  });
});
