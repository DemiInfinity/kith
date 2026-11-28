import { describe, expect, it } from "vitest";
import { gridCells, lookPalette, TURNAROUND, turntableYaws } from "../src/pip3d/exports";
import { DEFAULT_LOOK, MOOD_NAMES, MOODS, NEW_CHARACTER } from "../src/pip3d/look";
import { fileName } from "../src/pip3d/Maker";

describe("sheets and turntables", () => {
  it("lays the 11 moods and the palette out 4 by 3", () => {
    const cells = gridCells(12, 4, 300, 20, 48, 150);
    expect(cells[0]).toEqual({ x: 48, y: 150 });
    expect(cells[3]).toEqual({ x: 48 + 3 * 320, y: 150 });
    expect(cells[11]).toEqual({ x: 48 + 3 * 320, y: 150 + 2 * 320 });
    expect(MOODS.every((m) => MOOD_NAMES[m])).toBe(true);
    expect(MOODS).toHaveLength(11);
  });
  it("names the look's own colours", () => {
    expect(lookPalette({ ...NEW_CHARACTER, hair: "pink", eyesC: "green" }).map((s) => s.name)).toEqual(["pink hair", "green eyes", "light skin", "lilac hoodie"]);
    expect(lookPalette(DEFAULT_LOOK)).toHaveLength(3);
  });
  it("turns once round, evenly, and the turnaround has front, three-quarter, side and back", () => {
    const y = turntableYaws(36);
    expect(y).toHaveLength(36);
    expect(y[0]).toBeCloseTo(0);
    expect(y[9]).toBeCloseTo(-Math.PI / 2);
    expect(TURNAROUND.map((t) => t.name)).toEqual(["Front", "Three-quarter", "Side", "Back"]);
  });
  it("names the downloads", () => {
    expect(fileName("Luna Moon", "character", "turntable", "gif")).toBe("luna-moon-turntable.gif");
    expect(fileName("", "pip", "expression-sheet")).toBe("pip-expression-sheet.png");
  });
});
