// The look's newer parts, kept in step with the client (client/src/pip3d/look.ts).

import { describe, expect, it } from "vitest";
import { DEFAULT_LOOK, Look, matchLook, NEW_CHARACTER, NOT_OK, STYLES, WEAR } from "../src/pip/look.js";
import { Sheet } from "../src/desk/oc.js";

const tune = { head: 1, eyes: 1, eyeShape: 0, hair: 1, ears: 1 };

describe("the toon finish", () => {
  it("is a finish both kinds can have, and words find it", () => {
    expect(STYLES).toContain("toon");
    expect(Look.parse({ ...DEFAULT_LOOK, style: "toon" }).style).toBe("toon");
    expect(matchLook("a cel-shaded fox blob").look.style).toBe("toon");
    expect(matchLook("a cartoon bunny").look.style).toBe("toon");
  });
});

describe("free colours, sliders, patterns and extras", () => {
  it("takes a free colour only as #RRGGBB", () => {
    expect(Look.parse({ ...NEW_CHARACTER, hairHex: "#3fb8a6" }).hairHex).toBe("#3FB8A6");
    for (const bad of ["red", "#12345", "#1234567", "url(x)", "#GGGGGG", "javascript:"]) expect(Look.safeParse({ ...NEW_CHARACTER, outfitHex: bad }).success, bad).toBe(false);
  });
  it("keeps every slider inside its range, and has no body-shape sliders (overall height and build only)", () => {
    expect(Look.safeParse({ ...NEW_CHARACTER, tune }).success).toBe(true);
    expect(Look.safeParse({ ...NEW_CHARACTER, tune: { ...tune, head: 1.13 } }).success).toBe(false);
    expect(Look.safeParse({ ...NEW_CHARACTER, tune: { ...tune, head: 0.89 } }).success).toBe(false);
    expect(Look.safeParse({ ...NEW_CHARACTER, tune: { ...tune, eyes: 1.21 } }).success).toBe(false);
    expect(Look.safeParse({ ...NEW_CHARACTER, tune: { ...tune, hair: 2 } }).success).toBe(false);
    expect(Look.safeParse({ ...NEW_CHARACTER, tune: { ...tune, ears: 0.5 } }).success).toBe(false);
    for (const body of ["body", "hips", "chest", "waist", "bust", "legs"]) expect(Look.safeParse({ ...NEW_CHARACTER, tune: { ...tune, [body]: 1 } }).success, body).toBe(false);
  });
  it("knows the extras and outfit patterns, on looks and on character sheets", () => {
    expect(WEAR).toEqual(expect.arrayContaining(["bow", "hairclip", "starclips", "horns", "wings", "backpack"]));
    const model = { ...NEW_CHARACTER, name: "Luna", wear: ["wings", "bow"], outfitPattern: "stars", outfitHex: "#2E7D5B", tune: { ...tune, eyes: 1.1 } };
    expect(Sheet.safeParse({ name: "Luna", model }).success).toBe(true);
    expect(Look.safeParse({ ...NEW_CHARACTER, outfitPattern: "leopard" }).success).toBe(false);
  });
  it("finds them in words, and still refuses grown-up looks", () => {
    const r = matchLook("a girl with a bow, star clips, little horns, wings and a stripy hoodie", NEW_CHARACTER, "oc");
    expect(r.look.wear).toEqual(expect.arrayContaining(["bow", "starclips", "horns", "wings"]));
    expect(r.look.outfitPattern).toBe("stripes");
    expect(r.notYet).toEqual([]);
    expect(NOT_OK.test("a sexy devil with horns")).toBe(true);
    expect(matchLook("a sexy devil with horns", NEW_CHARACTER, "oc").refused).toBe(true);
  });
  it("keeps the free colours and sliders when words change the rest", () => {
    const base = Look.parse({ ...NEW_CHARACTER, hairHex: "#ABCDEF", tune: { ...tune, eyes: 1.1 } });
    expect(matchLook("fox ears", base, "oc").look).toMatchObject({ hairHex: "#ABCDEF", tune: { eyes: 1.1 }, ears: "fox" });
  });
});
