// The Pip builder on the client: the shared catalogue, old looks resolving to exactly what they
// drew, the randomiser keeping its locks, and the draw budget with a full outfit and nine tails.

import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CAT, SLOTS } from "../src/pip3d/catalogue";
import {
  applyBuild, applyPreset, DEFAULT_LOOK, legacyClothes, MOODS, NEW_CHARACTER, normaliseLook, RANDOM_GROUPS, type Look, randomise, resolveLook, syncLegacy, toBuilder,
} from "../src/pip3d/look";
import { GESTURES } from "../src/pip3d/reactions";
import { SCENE_GESTURES, SCENE_MOODS } from "../src/pip3d/comic";
// @ts-expect-error plain JavaScript, no types
import { buildAccessories, buildClothes, buildEars, buildHat, buildTail } from "../src/pip3d/parts.js";
// @ts-expect-error plain JavaScript, no types
import { buildHair } from "../src/pip3d/hair.js";
// @ts-expect-error plain JavaScript, no types
import { mergeRigid, mergedOutlineMaterial, mergeWag } from "../src/pip3d/merge.js";
// @ts-expect-error plain JavaScript, no types
import { makeRamp, SKIN_STEPS, TOON_STEPS, toonMat, wagOutlineMaterial, wagUniforms } from "../src/pip3d/toon.js";

const OLD: Look[] = [
  { name: "Kit", kind: "chibi", style: "glossy", palette: "pip", pattern: "plain", ears: "wolf", wear: ["glasses", "headphones", "backpack", "beanie"], hair: "silver", hairStyle: "twin", ahoge: true, eyesC: "violet", skin: "warm", outfit: "mint", outfitStyle: "dungarees", mood: "cheeky", activity: "none", beanie: "#6C8FE6", outfitPattern: "stripes" },
  { name: "Bun", kind: "chibi", style: "toon", palette: "mint", pattern: "spots", ears: "bunny", wear: ["bow", "wings"], hair: "pink", hairStyle: "buns", ahoge: false, eyesC: "green", skin: "deep", outfit: "peach", outfitStyle: "dress", mood: "happy", activity: "none", beanie: "#7FD0C9", eyesHex: "#4FB27A" },
  { name: "Moth", kind: "chibi", style: "clay", palette: "snow", pattern: "stripes", ears: "cat", wear: [], hair: "blue", hairStyle: "curly", ahoge: false, eyesC: "grey", skin: "porcelain", outfit: "charcoal", outfitStyle: "tracksuit", mood: "sleepy", activity: "none", beanie: "#E3A91C" },
];

describe("the shared catalogue on the client", () => {
  it("has the same moods and gestures as the code's closed lists", () => {
    expect([...MOODS]).toEqual(CAT.moods.map((m) => m.id));
    expect([...GESTURES]).toEqual(CAT.gestures.map((g) => g.id));
    expect([...SCENE_GESTURES.slice(1)].sort()).toEqual([...GESTURES].sort());
    expect(SCENE_MOODS).not.toContain("loving");
  });
  it("draws every part it lists (each has draw parameters the builders know)", () => {
    for (const s of SLOTS) for (const p of CAT.clothes[s]) expect(p.draw, `${s}.${p.id}`).toBeTruthy();
    for (const list of [CAT.hats, CAT.accessories, CAT.ears, CAT.tails]) for (const p of list) expect(p.draw, p.id).toBeTruthy();
    expect(CAT.eyes.pupils.map((p) => p.id)).not.toContain("heart");
  });
});

describe("old looks keep working exactly", () => {
  it("normalise with v: 2 and nothing else new", () => {
    for (const o of OLD) {
      const l = normaliseLook(o);
      expect(l.v).toBe(2);
      for (const k of ["clothes", "acc", "hat", "ear", "tail", "eyes", "face", "brows", "build", "idles"]) expect(l).not.toHaveProperty(k);
    }
  });
  it("resolve to the version 1 outfit, extras, ears and tail", () => {
    const kit = resolveLook(normaliseLook(OLD[0]));
    expect(kit.clothes.top).toEqual({ id: "tee", c: "#FFF6EE", p: "plain" });
    expect(kit.clothes.bottom).toEqual({ id: "dungarees", c: "#8FD8CC", p: "stripes" });
    expect(kit.clothes.socks.id).toBe("ankle");
    expect(kit.clothes.shoes).toEqual({ id: "trainers", c: "#FBF4EA", p: "plain" });
    expect(kit.hat).toEqual({ id: "beanie", c: "#6C8FE6" });
    expect(kit.acc.map((a) => a.id)).toEqual(["glasses", "headphones", "backpack"]);
    expect(kit.acc.every((a) => a.c === null)).toBe(true); // the old colours (and their rules) stay
    expect(kit.ear?.id).toBe("wolf");
    expect(kit.tail).toMatchObject({ id: "wolf", custom: false });
    expect(kit.eyes).toMatchObject({ shape: "round", pupil: "round", lashes: "classic", shine: "classic", glow: "none" });
    const bun = resolveLook(normaliseLook(OLD[1]));
    expect(bun.clothes.top.id).toBe("pinafore");
    expect(bun.clothes.socks.id).toBe("knee");
    expect(bun.eyes.left).toBe("#4FB27A");
    expect(bun.eyes.right).toBe("#4FB27A");
    expect(resolveLook(normaliseLook(OLD[2])).clothes.bottom.id).toBe("joggers");
    // bedtime still means pyjamas
    expect(legacyClothes({ ...OLD[2], activity: "sleepy" }).top.id).toBe("pyjama");
  });
  it("making the builder's fields explicit changes nothing that's drawn", () => {
    for (const o of OLD) {
      const l = normaliseLook(o), b = toBuilder(l);
      const r1 = resolveLook(l), r2 = resolveLook(b);
      expect(r2.clothes).toEqual(r1.clothes);
      expect(r2.hat).toEqual(r1.hat);
      expect(r2.acc.map((a) => a.id)).toEqual(r1.acc.map((a) => a.id));
      expect(r2.ear?.id).toBe(r1.ear?.id);
      expect(syncLegacy(b).wear.sort()).toEqual([...l.wear].sort());
    }
  });
  it("drops anything not in the catalogue, and clamps numbers", () => {
    const l = normaliseLook({ ...NEW_CHARACTER, clothes: { top: { id: "bikini" }, shoes: { id: "boots", c: "#123abc", p: "leopard" } }, acc: [{ id: "gun" }, { id: "staff" }, { id: "wand" }, { id: "book" }],
      ear: { id: "cat", size: 9, droop: -3 }, tail: { id: "kitsune", n: 40, fluff: 7 }, eyes: { pupil: "heart", left: "nope", shape: "sharp" }, face: ["freckles", "tattoo"] });
    expect(l.clothes).toEqual({ shoes: { id: "boots", c: "#123ABC" } });
    expect(l.acc).toEqual([{ id: "staff" }, { id: "wand" }]);
    expect(l.ear).toEqual({ id: "cat", size: CAT.ranges.ear.size[1], droop: 0 });
    expect(l.tail).toEqual({ id: "kitsune", n: 9, fluff: 1 });
    expect(l.eyes).toEqual({ shape: "sharp" });
    expect(l.face).toEqual(["freckles"]);
  });
});

describe("styles, presets and the randomiser", () => {
  it("a style is a preset, not a lock: any part still goes with it, and the body never changes", () => {
    const boy = applyBuild(NEW_CHARACTER, "boy");
    expect(boy.build).toBe("boy");
    expect(boy.clothes?.top?.id).toBe("hoodie");
    const dressed = normaliseLook({ ...boy, clothes: { ...boy.clothes, top: { id: "fairy" } } });
    expect(dressed.clothes?.top?.id).toBe("fairy");
    for (const b of CAT.builds) expect(Object.keys(b.defaults)).not.toEqual(expect.arrayContaining(["tune"]));
  });
  it("every preset applies cleanly", () => {
    for (const p of CAT.presets) { const l = applyPreset(DEFAULT_LOOK, p.id); expect(l.kind).toBe("chibi"); expect(normaliseLook(l)).toEqual(l); }
  });
  it("randomise only changes unlocked groups, and always gives a valid look", () => {
    let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const base = applyPreset(NEW_CHARACTER, "wizard");
    const all = new Set(RANDOM_GROUPS);
    expect(randomise(base, all, rnd)).toEqual(syncLegacy(normaliseLook(toBuilder(base), base)));
    for (let i = 0; i < 40; i++) {
      const locked = new Set(RANDOM_GROUPS.filter((g) => g !== "hair"));
      const r = randomise(base, locked, rnd);
      expect(r.clothes).toEqual(toBuilder(base).clothes);
      expect(r.acc).toEqual(toBuilder(base).acc);
      expect(r.hat).toEqual(toBuilder(base).hat);
      expect(r.mood).toBe(base.mood);
      expect(r.hair).toBe(base.hair);
    }
    for (let i = 0; i < 60; i++) { const r = randomise(base, new Set(), rnd); expect(normaliseLook(r)).toEqual(r); expect(r.mood).not.toBe("loving"); }
  });
});

describe("the draw budget with a full outfit", () => {
  /** Builds a chibi's body, head, clothes, extras, ears and tails as engine.js does, merges it, and counts the meshes (one draw each). */
  function draws(look: Look): number {
    const toonRamp = makeRamp(TOON_STEPS), skinRamp = makeRamp(SKIN_STEPS);
    const toon = (c: string) => toonMat({ color: c, gradientMap: toonRamp });
    const toonV = (c: string) => toonMat({ color: c, gradientMap: toonRamp, vertexColors: true });
    const skinToon = (c: string) => toonMat({ color: c, gradientMap: skinRamp });
    const lighten = (h: string, k: number) => new THREE.Color(h).lerp(new THREE.Color("#ffffff"), k);
    const darken = (h: string, k: number) => new THREE.Color(h).lerp(new THREE.Color("#140a12"), k);
    const withOutline = (m: THREE.Mesh, kind = "mid", color?: string) => { const o = new THREE.Mesh(m.geometry, new THREE.MeshBasicMaterial()); o.userData.isOutline = { w: { thick: .035, mid: .022, thin: .012 }[kind as "mid"], color: color ?? "#2A1C27" }; m.add(o); return m; };
    const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1], ol: string | null = "mid", olc?: string) => { const m = new THREE.Mesh(geo, mat); m.position.set(pos[0], pos[1], pos[2]); m.rotation.set(rot[0], rot[1], rot[2]); m.scale.set(scale[0], scale[1], scale[2]); if (ol) withOutline(m, ol, olc); parent.add(m); return m; };
    const R = resolveLook(look);
    const root = new THREE.Group(), actor = new THREE.Group(), body = new THREE.Group(), head = new THREE.Group();
    root.add(actor); actor.add(body, head); actor.userData.anim = body.userData.anim = head.userData.anim = true;
    add(head, new THREE.SphereGeometry(1, 24, 16), skinToon("#F3CDB4")); // the head (the face decal is its own draw, counted below)
    const M = { skin: skinToon("#F3CDB4"), hair: toon("#3B3150"), white: toon("#FFF6EE"), inner: toon("#F7C9DD") };
    const ctx = { add, toon, toonV, skinToon, lighten, darken, M, R, state: look, body, head, skinShade: skinToon("#E3AE8A"), hairHex: "#3B3150", skinHex: "#F3CDB4", hairOutline: "#20182A", withOutline, decalPatch: null };
    const arms = buildClothes(ctx);
    buildEars(ctx); buildHat(ctx); buildAccessories(ctx, arms);
    buildHair({ head, style: CAT.hairStyles.find((h) => h.id === look.hairStyle), opts: R.hair, hairHex: "#3B3150", toon, toonMat, toonRamp, darken, lighten, withOutline, hairOutline: "#20182A", ahoge: look.ahoge });
    const tail = new THREE.Group(); tail.userData.anim = true; body.add(tail);
    const u = wagUniforms(), reach = buildTail(ctx, tail);
    if (R.tail) mergeWag(tail, toonMat({ vertexColors: true, gradientMap: toonRamp }, { wag: u }), wagOutlineMaterial(u), Math.max(.2, reach * .45));
    const byRamp = new Map();
    mergeRigid(root, { outline: mergedOutlineMaterial(), keep: new Set(), byRamp, toon: (r: THREE.Texture) => { if (!byRamp.has(r)) byRamp.set(r, toonMat({ vertexColors: true, gradientMap: r }, { pattern: true })); return byRamp.get(r); } });
    let n = 0; root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.visible) n++; });
    // the
    // face decal, the floor shadow and a hoodie's sticker patch are drawn on top of these
    return n + 2 + (R.clothes.top.id === "hoodie" ? 1 : 0);
  }
  const FULL: Look = normaliseLook({ ...NEW_CHARACTER, hairStyle: "twin", mood: "happy",
    clothes: { top: { id: "steampunk", p: "plaid" }, bottom: { id: "cargo", p: "checks" }, outer: { id: "pirate", p: "stripes" }, shoes: { id: "boots" }, socks: { id: "stripy" } },
    hat: { id: "tophat" }, acc: [{ id: "staff" }, { id: "book" }, { id: "scarf" }, { id: "glasses" }, { id: "fairywings" }, { id: "bow" }, { id: "antlers" }, { id: "necklace" }],
    ear: { id: "kitsune" }, tail: { id: "kitsune", n: 9, fluff: 1 } });
  it("stays under about 45 draws with everything on and nine kitsune tails", () => {
    const n = draws(FULL);
    expect(n).toBeLessThanOrEqual(45);
  });
  it("nine tails cost the same as one (one wagging mesh and its outline)", () => {
    const one = draws({ ...FULL, tail: { id: "kitsune", n: 1 } }), nine = draws(FULL);
    expect(nine).toBe(one);
  });
  it("every hairstyle, with the fullest outfit, nine tails, a highlight and the biggest size, stays at or under 45", () => {
    let most = 0, which = "";
    for (const h of CAT.hairStyles) {
      const n = draws(normaliseLook({ ...FULL, hairStyle: h.id, ahoge: true, hairOpts: { hl: "#F2A2C4", hlMode: "tips" }, tune: { head: 1, eyes: 1, eyeShape: 0, hair: 1.25, ears: 1, height: 1.2, round: 1.3 } }));
      if (n > most) { most = n; which = h.id; }
      expect(n, h.id).toBeLessThanOrEqual(45);
    }
    expect(which).toBeTruthy();
  }, 30_000);
  it("height and build are scaling only: the same draws at every size", () => {
    const at = (height: number, round: number) => draws(normaliseLook({ ...FULL, tune: { head: 1, eyes: 1, eyeShape: 0, hair: 1, ears: 1, height, round } }));
    expect(at(0.85, 0.85)).toBe(at(1, 1));
    expect(at(1.2, 1.3)).toBe(at(1, 1));
  });
  it("a plain version 1 chibi stays small", () => {
    expect(draws(normaliseLook(OLD[0]))).toBeLessThanOrEqual(40);
  });
});
