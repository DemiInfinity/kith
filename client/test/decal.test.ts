import { describe, expect, it } from "vitest";
import { DECAL_CAPS, decalBytes, decalWords, isEmptyDecal, normaliseDecal } from "../src/pip3d/decal";
import { NEW_CHARACTER, normaliseLook } from "../src/pip3d/look";

describe("stickers and drawing", () => {
  it("keeps only known stickers, in range, within the caps", () => {
    const d = normaliseDecal({
      stickers: [...Array(40)].map((_, i) => ({ k: i % 2 ? "star" : "heart-eyes", x: 2, y: -1, s: 9, r: 0, c: "#f4c542" })),
      strokes: [{ c: "#123456", w: 50, p: [...Array(600)].map(() => 0.5) }, { c: "nope", w: 3, p: [0.1] }],
      texts: [{ t: "  hello   there friend, how are you  ", x: 0.5, y: 0.5, s: 0.1, c: "#ffffff" }, { t: "", x: 0, y: 0, s: 0.1, c: "#fff" }],
    })!;
    expect(d.stickers.every((s) => s.k === "star" && s.x === 1 && s.y === 0 && s.s === 0.4 && s.c === "#F4C542")).toBe(true);
    expect(d.stickers.length).toBeLessThanOrEqual(DECAL_CAPS.stickers);
    expect(d.strokes).toHaveLength(1);
    expect(d.strokes[0].w).toBe(12);
    expect(d.strokes[0].p.length).toBe(DECAL_CAPS.points * 2);
    expect(d.texts).toEqual([{ t: "hello there friend,", x: 0.5, y: 0.5, s: 0.1, c: "#FFFFFF" }]);
    expect(decalWords(d)).toEqual(["hello there friend,"]);
  });
  it("is never a picture: anything that isn't the vector shapes is dropped", () => {
    expect(normaliseDecal({ image: "data:image/png;base64,AAAA" })).toBeNull();
    expect(normaliseDecal("data:image/png;base64,AAAA")).toBeNull();
    expect(isEmptyDecal(null)).toBe(true);
  });
  it("rides on the look, and a full decal stays under the size cap", () => {
    const big = { stickers: [...Array(24)].map(() => ({ k: "star", x: 0.123, y: 0.456, s: 0.2, r: 1.234, c: "#FFFFFF" })), strokes: [...Array(24)].map(() => ({ c: "#FFFFFF", w: 4, p: [...Array(240)].map((_, i) => (i % 7) / 7) })), texts: [...Array(3)].map(() => ({ t: "x".repeat(20), x: 0.5, y: 0.5, s: 0.1, c: "#FFFFFF" })) };
    const l = normaliseLook({ ...NEW_CHARACTER, decal: big });
    expect(l.decal).toBeTruthy();
    expect(decalBytes(l.decal)).toBeLessThanOrEqual(DECAL_CAPS.bytes);
    expect(normaliseLook({ ...NEW_CHARACTER, decal: { stickers: [], strokes: [], texts: [] } }).decal).toBeUndefined();
  });
});
