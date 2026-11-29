import { describe, expect, it } from "vitest";
import { DEFAULT_TUNE, hairColour, HAIR, hexHsl, hslHex, NEW_CHARACTER, normaliseLook, OUTFIT_PATTERNS, surpriseLook, TUNE, tuneOf, WEAR } from "../src/pip3d/look";

describe("free colours, patterns, sliders and extras", () => {
  it("keeps a free colour only when it's #RRGGBB, upper-cased", () => {
    expect(normaliseLook({ ...NEW_CHARACTER, hairHex: "#3fb8a6" }).hairHex).toBe("#3FB8A6");
    expect(normaliseLook({ ...NEW_CHARACTER, hairHex: "red" }).hairHex).toBeUndefined();
    expect(normaliseLook({ ...NEW_CHARACTER, outfitHex: "#12345" }).outfitHex).toBeUndefined();
    expect(normaliseLook({ ...NEW_CHARACTER, eyesHex: "url(x)" }).eyesHex).toBeUndefined();
    expect(hairColour({ hair: "blue" })).toBe(HAIR.blue);
    expect(hairColour({ hair: "blue", hairHex: "#123456" })).toBe("#123456");
  });
  it("clamps every slider to its range and drops them when they're all default", () => {
    const l = normaliseLook({ ...NEW_CHARACTER, tune: { head: 5, eyes: 0, eyeShape: 0.5, hair: 1.1, ears: "x", body: 3 } });
    expect(l.tune).toEqual({ head: TUNE.head.max, eyes: TUNE.eyes.min, eyeShape: 0.5, hair: 1.1, ears: 1 });
    expect(Object.keys(l.tune ?? {})).not.toContain("body");
    expect(normaliseLook({ ...NEW_CHARACTER, tune: DEFAULT_TUNE }).tune).toBeUndefined();
    expect(tuneOf({})).toEqual(DEFAULT_TUNE);
    // no body-shape sliders at all
    // overall size only (height, build): never chest, hip or waist shaping
    expect(Object.keys(TUNE).sort()).toEqual(["ears", "eyeShape", "eyes", "hair", "head", "height", "round"]);
    for (const k of Object.keys(TUNE)) expect(k).not.toMatch(/chest|bust|hip|waist|curv/);
    expect(TUNE.head.max - TUNE.head.min).toBeLessThan(0.25);
  });
  it("knows the new extras and outfit patterns", () => {
    expect(WEAR).toEqual(expect.arrayContaining(["bow", "hairclip", "starclips", "horns", "wings", "backpack"]));
    expect(normaliseLook({ ...NEW_CHARACTER, wear: ["wings", "crown"], outfitPattern: "stars" })).toMatchObject({ wear: ["wings"], outfitPattern: "stars" });
    expect(normaliseLook({ ...NEW_CHARACTER, outfitPattern: "plain" }).outfitPattern).toBeUndefined();
    expect(OUTFIT_PATTERNS).toContain("stripes");
  });
  it("turns HSL into hex and back", () => {
    expect(hslHex(0, 1, 0.5)).toBe("#FF0000");
    expect(hslHex(120, 1, 0.25)).toBe("#008000");
    const [h, s, l] = hexHsl("#3FB8A6");
    expect(hslHex(h, s, l)).toBe("#3FB8A6");
  });
  it("a valid look with extras stays as it is, and surprise drops the free colours", () => {
    const l = normaliseLook({ ...NEW_CHARACTER, name: "Luna", hairHex: "#ABCDEF", outfitPattern: "spots", tune: { ...DEFAULT_TUNE, eyes: 1.1 }, wear: ["bow"] });
    expect(normaliseLook(l)).toEqual(l);
    const s = surpriseLook(l, () => 0.4);
    expect(s.hairHex).toBeUndefined();
    expect(normaliseLook(s)).toEqual(s);
  });
});
