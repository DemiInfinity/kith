// The Pip builder's look (version 2): the shared catalogue, the allow-lists built from it, the
// migration that keeps older saved looks working exactly as they were, and describe words for
// every part.

import { describe, expect, it } from "vitest";
import {
  ACCESSORIES, CATALOGUE, CLOTHES, DEFAULT_LOOK, EAR_IDS, HATS, Look, LookV2, matchLook, migrateLook, MOODS, NEW_CHARACTER, NOT_OK, syncLegacy, TAIL_IDS,
} from "../src/pip/look.js";
import { GESTURES } from "../src/pip/gesture.js";

/** Looks shaped like real ones saved before the builder (from My Pip and the OC workshop). */
const OLD_LOOKS: unknown[] = [
  { name: "Pip", kind: "blob", style: "glossy", palette: "pip", pattern: "plain", ears: "none", wear: [], hair: "dark", hairStyle: "long", ahoge: false, eyesC: "amber", skin: "light", outfit: "lilac", outfitStyle: "hoodie", mood: "listening", activity: "none", beanie: "#E3A91C" },
  { name: "Bean", kind: "blob", style: "plush", palette: "galaxy", pattern: "galaxy", ears: "fox", wear: ["beanie", "scarf"], hair: "dark", hairStyle: "long", ahoge: false, eyesC: "amber", skin: "light", outfit: "lilac", outfitStyle: "hoodie", mood: "happy", activity: "none", beanie: "#e25c6e" },
  { name: "Kit", kind: "chibi", style: "glossy", palette: "pip", pattern: "plain", ears: "wolf", wear: ["glasses", "headphones", "backpack"], hair: "silver", hairStyle: "twin", ahoge: true, eyesC: "violet", skin: "warm", outfit: "mint", outfitStyle: "dungarees", mood: "cheeky", activity: "study", beanie: "#6C8FE6",
    hairHex: "#a3488c", outfitPattern: "stripes", tune: { head: 1.05, eyes: 1.1, eyeShape: 0.4, hair: 1.2, ears: 0.9 } },
  { name: "", kind: "chibi", style: "toon", palette: "mint", pattern: "spots", ears: "bunny", wear: ["bow", "starclips", "wings"], hair: "pink", hairStyle: "buns", ahoge: false, eyesC: "green", skin: "deep", outfit: "peach", outfitStyle: "dress", mood: "loving", activity: "cocoa", beanie: "#7FD0C9",
    eyesHex: "#4FB27A", outfitHex: "#F7B288", decal: { stickers: [{ k: "star", x: 0.5, y: 0.5, s: 0.2, r: 0, c: "#F4C542" }], strokes: [], texts: [{ t: "hi", x: 0.4, y: 0.6, s: 0.1, c: "#FFFFFF" }] } },
  { name: "Moth", kind: "chibi", style: "clay", palette: "snow", pattern: "stripes", ears: "cat", wear: ["horns"], hair: "blue", hairStyle: "curly", ahoge: false, eyesC: "grey", skin: "porcelain", outfit: "charcoal", outfitStyle: "pyjamas", mood: "sleepy", activity: "sleepy", beanie: "#E3A91C" },
];

describe("the shared catalogue", () => {
  it("has unique ids in every list, and names and words on every part", () => {
    const lists = { ...Object.fromEntries(Object.entries(CATALOGUE.clothes).map(([k, v]) => [`clothes.${k}`, v])), hats: CATALOGUE.hats, accessories: CATALOGUE.accessories, ears: CATALOGUE.ears, tails: CATALOGUE.tails,
      moods: CATALOGUE.moods, idles: CATALOGUE.idles, gestures: CATALOGUE.gestures, builds: CATALOGUE.builds, brows: CATALOGUE.brows, faceMarks: CATALOGUE.faceMarks, presets: CATALOGUE.presets };
    for (const [name, list] of Object.entries(lists)) {
      const ids = (list as { id: string; name: string }[]).map((x) => x.id);
      expect(new Set(ids).size, name).toBe(ids.length);
      for (const x of list as { id: string; name: string }[]) { expect(x.name, `${name}.${x.id}`).toBeTruthy(); expect(x.id).toMatch(/^[a-z][a-z0-9-]*$/); }
    }
  });
  it("has plenty of everything the builder offers", () => {
    expect(CLOTHES.top.length).toBeGreaterThanOrEqual(25);
    expect(CLOTHES.bottom.length + CLOTHES.outer.length + CLOTHES.shoes.length + CLOTHES.socks.length).toBeGreaterThanOrEqual(35);
    expect(HATS.length).toBeGreaterThanOrEqual(15);
    expect(ACCESSORIES.length).toBeGreaterThanOrEqual(30);
    expect(EAR_IDS.length).toBeGreaterThanOrEqual(30);
    expect(TAIL_IDS.length).toBeGreaterThanOrEqual(30);
  });
  it("points only at parts that exist (ear → tail pairs, legacy names, presets)", () => {
    for (const e of CATALOGUE.ears) if ("tail" in e && e.tail) expect(TAIL_IDS, e.id).toContain(e.tail);
    for (const p of CATALOGUE.presets) expect(() => Look.parse({ ...NEW_CHARACTER, ...p.look }), p.id).not.toThrow();
    for (const b of CATALOGUE.builds) expect(() => Look.parse({ ...NEW_CHARACTER, ...b.defaults }), b.id).not.toThrow();
  });
  it("keeps everything modest and cosy: no body shapes, no romance, no real weapons", () => {
    const text = JSON.stringify(CATALOGUE).toLowerCase();
    for (const bad of ["bikini", "lingerie", "crop top", "corset", "fishnet", "cleavage", "busty", "curvy", "chest", "hips", "waist size", "bust", "gun", "pistol", "rifle", "knife", "dagger", "heart pupil", "kiss", "hug", "romance"]) {
      expect(new RegExp(`\\b${bad}\\b`).test(text.replace(/"about":\s?"[^"]*"/, "")), bad).toBe(false);
    }
    expect(CATALOGUE.eyes.pupils.map((p) => p.id)).not.toContain("heart");
    expect(Object.keys(LookV2.shape)).not.toEqual(expect.arrayContaining(["body", "chest", "hips", "bust", "height", "weight"]));
  });
});

describe("old looks still load (version 1 → 2)", () => {
  it("every real-shaped old look parses, gains v: 2, and keeps every field exactly", () => {
    for (const raw of OLD_LOOKS) {
      const l = Look.parse(raw);
      expect(l.v).toBe(2);
      const { v: _v, ...rest } = l;
      const want = { ...(raw as Record<string, unknown>) };
      if (typeof want.beanie === "string") want.beanie = want.beanie.toUpperCase();
      if (typeof want.hairHex === "string") want.hairHex = want.hairHex.toUpperCase();
      expect(rest).toEqual(want);
      // no builder parts appear: each falls back to the old fields, so it draws as it did
      for (const k of ["clothes", "ear", "tail", "acc", "hat", "eyes", "face", "brows", "build", "idles"]) expect(l).not.toHaveProperty(k);
    }
  });
  it("migration is idempotent and refuses a version from the future", () => {
    const once = migrateLook(OLD_LOOKS[2]);
    expect(migrateLook(once)).toEqual(once);
    expect(Look.safeParse({ ...(OLD_LOOKS[0] as object), v: 3 }).success).toBe(false);
    expect(migrateLook("nope")).toBe("nope");
    expect(Look.safeParse(null).success).toBe(false);
  });
  it("a saved v2 look round-trips through JSON (for the desktop app)", () => {
    const l = Look.parse({ ...NEW_CHARACTER, build: "boy", eyes: { shape: "sharp", pupil: "star", left: "#4a8fe0", right: "#E0A030", glow: "left" },
      clothes: { top: { id: "wizard", c: "#4e3a8c", p: "stars" }, bottom: { id: "bare" }, shoes: { id: "curly" } }, hat: { id: "wizard" },
      acc: [{ id: "staff" }, { id: "book" }], ear: { id: "elflong", size: 1.1 }, tail: { id: "kitsune", n: 9, fluff: 1 }, face: ["freckles"], idles: ["stretch", "read"] });
    expect(Look.parse(JSON.parse(JSON.stringify(l)))).toEqual(l);
    expect(l.eyes?.left).toBe("#4A8FE0");
  });
});

describe("the allow-lists", () => {
  const ok = (patch: object) => Look.safeParse({ ...NEW_CHARACTER, ...patch }).success;
  it("refuse anything not in the catalogue", () => {
    expect(ok({ clothes: { top: { id: "bikini" } } })).toBe(false);
    expect(ok({ clothes: { shoes: { id: "stilettos" } } })).toBe(false);
    expect(ok({ clothes: { top: { id: "hoodie", p: "leopard" } } })).toBe(false);
    expect(ok({ clothes: { cape: { id: "cape" } } })).toBe(false);
    expect(ok({ hat: { id: "helmet-of-doom" } })).toBe(false);
    expect(ok({ acc: [{ id: "gun" }] })).toBe(false);
    expect(ok({ ear: { id: "unicorn" } })).toBe(false);
    expect(ok({ tail: { id: "devil" } })).toBe(false);
    expect(ok({ eyes: { pupil: "heart" } })).toBe(false);
    expect(ok({ mood: "flirty" })).toBe(false);
    expect(ok({ body: "curvy" })).toBe(false);
  });
  it("clamp the numbers and limits", () => {
    expect(ok({ ear: { id: "cat", size: 2 } })).toBe(false);
    expect(ok({ ear: { id: "cat", size: 1.3, droop: 1 } })).toBe(true);
    expect(ok({ tail: { id: "kitsune", n: 10 } })).toBe(false);
    expect(ok({ tail: { id: "kitsune", n: 9, fluff: 1, len: 1.5, curl: 0 } })).toBe(true);
    expect(ok({ tail: { id: "fox", fluff: 1.5 } })).toBe(false);
    expect(ok({ acc: [{ id: "staff" }, { id: "wand" }, { id: "book" }] })).toBe(false); // two hands
    expect(ok({ acc: [{ id: "staff" }, { id: "book" }, { id: "scarf" }] })).toBe(true);
    expect(ok({ face: ["freckles", "blush", "whiskers", "plaster", "bolt"] })).toBe(false);
    expect(ok({ eyes: { left: "red" } })).toBe(false);
  });
  it("drops repeats", () => {
    const l = Look.parse({ ...NEW_CHARACTER, acc: [{ id: "scarf" }, { id: "scarf" }], face: ["freckles", "freckles"] });
    expect(l.acc).toEqual([{ id: "scarf" }]);
    expect(l.face).toEqual(["freckles"]);
  });
});

describe("moods and gestures", () => {
  it("keep version 1's moods and add the builder's, as a closed list", () => {
    expect(MOODS.slice(0, 11)).toEqual(["listening", "happy", "excited", "thinking", "surprised", "shy", "proud", "loving", "cheeky", "sad", "sleepy"]);
    expect(MOODS).toEqual(expect.arrayContaining(["confused", "determined", "cosy", "curious", "silly", "focused", "worried"]));
    expect(MOODS.length).toBe(18);
  });
  it("gestures are the catalogue's, none of them close-contact", () => {
    expect(GESTURES).toEqual(CATALOGUE.gestures.map((g) => g.id));
    for (const g of GESTURES) expect(g).not.toMatch(/hug|kiss|cuddle|hold|heart|pat|lean/);
  });
});

describe("describe words for every part", () => {
  const word = (w: string) => matchLook(`a chibi with ${w}`, NEW_CHARACTER, "oc").look;
  it("each clothing piece, hat, extra, ear and tail answers to its own words", () => {
    const slots = Object.keys(CATALOGUE.clothes) as (keyof typeof CATALOGUE.clothes)[];
    for (const slot of slots) for (const it of CATALOGUE.clothes[slot]) for (const w of it.words) expect(word(w).clothes?.[slot]?.id, `${slot} "${w}"`).toBe(it.id);
    for (const it of CATALOGUE.hats) for (const w of it.words) expect(word(w).hat?.id, `hat "${w}"`).toBe(it.id);
    for (const it of CATALOGUE.accessories) for (const w of it.words) expect(word(w).acc?.map((a) => a.id), `extra "${w}"`).toContain(it.id);
    for (const it of CATALOGUE.ears) for (const w of it.words) expect(word(w).ear?.id, `ear "${w}"`).toBe(it.id);
    for (const it of CATALOGUE.tails) for (const w of it.words) if (it.id !== "none") expect(word(w).tail?.id, `tail "${w}"`).toBe(it.id);
  });
  it("eyes, faces and moods too", () => {
    for (const it of CATALOGUE.eyes.shapes) for (const w of it.words) expect(word(w).eyes?.shape, w).toBe(it.id);
    for (const it of CATALOGUE.eyes.pupils) for (const w of it.words) expect(word(w).eyes?.pupil, w).toBe(it.id);
    for (const it of CATALOGUE.faceMarks) for (const w of it.words) expect(word(w).face, w).toContain(it.id);
    for (const it of CATALOGUE.moods.slice(11)) for (const w of it.words) expect(word(w).mood, w).toBe(it.id);
  });
  it("pairs a matching tail with the ears, takes the longest phrase, and counts kitsune tails", () => {
    expect(word("fox ears").tail?.id).toBe("fox");
    expect(word("red panda ears").ear?.id).toBe("redpanda");
    expect(word("a kitsune with nine tails").tail).toEqual({ id: "kitsune", n: 9 });
    expect(word("fairy wings").acc?.map((a) => a.id)).toEqual(["fairywings"]);
    expect(word("odd eyes").eyes?.left).toBeTruthy();
  });
  it("keeps the old fields in step for the blob and older apps", () => {
    const l = matchLook("a dog girl with a scarf and a crown", NEW_CHARACTER, "oc").look;
    expect(l.build).toBe("girl");
    expect(l.ears).toBe("bear"); // floppy dog ears are drawn as bear ears by older apps
    expect(l.wear).toContain("scarf");
    const s = syncLegacy({ ...DEFAULT_LOOK, hat: { id: "beanie", c: "#6C8FE6" }, acc: [{ id: "glasses" }, { id: "staff" }], clothes: { top: { id: "wizard" } } });
    expect(s).toMatchObject({ wear: ["beanie", "glasses"], beanie: "#6C8FE6", outfitStyle: "dress" });
  });
  it("refuses revealing or grown-up styles, and offers toy props instead of weapons", () => {
    for (const t of ["a crop top and mini skirt", "a french maid outfit", "fishnets and a corset", "something revealing", "a choker and leash"]) expect(NOT_OK.test(t), t).toBe(true);
    for (const t of ["a cosy jumper", "a wizard robe", "a hot chocolate", "a mermaid"]) expect(NOT_OK.test(t), t).toBe(false);
    const r = matchLook("a knight with a gun", NEW_CHARACTER, "oc");
    expect(r.notYet).toContain("real weapons (toy ones only)");
    expect(r.look.acc ?? []).toEqual([]);
  });
});
