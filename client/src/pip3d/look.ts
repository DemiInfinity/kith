// What a 3D Pip (or one of her characters) looks like, as plain data. The server checks the same
// lists (server/src/pip/look.ts): anything not on them is refused, so keep the two in step.

import { type Decal, normaliseDecal } from "./decalData";
import { CAT, HELD, has, part, SLOTS, type Slot } from "./catalogue";

export const KINDS = ["blob", "chibi"] as const;

export const STYLES = ["glossy", "clay", "plush", "toon"] as const;
export const PATTERNS = ["plain", "galaxy", "spots", "stripes"] as const;
export const EARS = ["none", "wolf", "fox", "bunny", "bear", "cat"] as const;
export const WEAR = ["beanie", "scarf", "glasses", "headphones", "bow", "hairclip", "starclips", "horns", "wings", "backpack"] as const;
/** Patterns on a chibi's outfit (drawn on it, like the blob's fur). */
export const OUTFIT_PATTERNS = ["plain", "spots", "stripes", "stars"] as const;
/**
 * Sliders, each clamped to a small range. Proportions stay chibi: head size moves a little, and
 * there's nothing for body shape at all.
 */
export const TUNE = {
  head: { min: 0.9, max: 1.12, label: "Head size" },
  eyes: { min: 0.85, max: 1.2, label: "Eye size" },
  eyeShape: { min: 0, max: 1, label: "Eye shape (round to almond)" },
  hair: { min: 0.8, max: 1.25, label: "Hair length" },
  ears: { min: 0.75, max: 1.3, label: "Ear size" },
  // overall size only (catalogue.json ranges.body): never chest, hip or waist shaping
  height: { min: CAT.ranges.body.height[0], max: CAT.ranges.body.height[1], label: "Height (short to tall)" },
  round: { min: CAT.ranges.body.round[0], max: CAT.ranges.body.round[1], label: "Build (slim to round)" },
} as const;
export type Tune = { [K in keyof typeof TUNE]: number };
export const DEFAULT_TUNE: Tune = { head: 1, eyes: 1, eyeShape: 0, hair: 1, ears: 1, height: 1, round: 1 };
/** A free colour (from the colour wheel), as #RRGGBB. */
export const HEX = /^#[0-9A-F]{6}$/;
/** Every hairstyle, from the catalogue (the first eight are version 1's, so old looks keep their hair). */
export const HAIR_STYLES = CAT.hairStyles.map((h) => h.id);
export const OUTFIT_STYLES = ["hoodie", "dress", "dungarees", "tracksuit", "pyjamas"] as const;
/** The moods: version 1's eleven, then the builder's (the same list as catalogue.json; a test keeps them in step). */
export const MOODS = ["listening", "happy", "excited", "thinking", "surprised", "shy", "proud", "loving", "cheeky", "sad", "sleepy",
  "confused", "determined", "cosy", "curious", "silly", "focused", "worried"] as const;
/** What each mood is called on screen and in the expression sheet. */
export const MOOD_NAMES = Object.fromEntries(CAT.moods.map((m) => [m.id, m.name])) as Record<(typeof MOODS)[number], string>;
/** What it's doing: version 1's six, then the rest (the same as catalogue.json; a test keeps them in step). */
export const ACTIVITIES = ["none", "study", "art", "writing", "cocoa", "sleepy", "reading", "laptop", "tablet", "sketchpad", "notebook", "flashcards", "handheld", "music", "guitar", "ukulele", "keyboard", "singing", "dancing", "baking", "gardening", "yoga", "skipping", "football", "blocks", "knitting", "stargazing", "napping", "waking", "idea", "potion", "spell", "map", "packing"] as const;
/** What each activity says under Pip's name ("reading", "baking something"). */
export const ACTIVITY_STATUS = Object.fromEntries(CAT.activities.map((a) => [a.id, a.status])) as Record<(typeof ACTIVITIES)[number], string>;
export const BEANIES = ["#E3A91C", "#E25C6E", "#6C8FE6", "#7FD0C9"] as const;

export const PALETTES = {
  pip: { name: "Pip pink", c: ["#EDBDF2", "#EFA6B8", "#F7A055"] },
  mint: { name: "Mint", c: ["#B6F0DA", "#8FD8CC", "#6CB4E6"] },
  sunset: { name: "Sunset", c: ["#FFD27A", "#F7A055", "#E0705A"] },
  sky: { name: "Sky", c: ["#BFD9FF", "#93B8F5", "#7B8FE8"] },
  lemon: { name: "Lemon", c: ["#FFF2A8", "#F6D86B", "#EDB24A"] },
  snow: { name: "Snowy", c: ["#FFFFFF", "#E6DFF0", "#C4B6DE"] },
  galaxy: { name: "Galaxy", c: ["#2B2066", "#4E2E8C", "#A3488C"] },
} as const;
export const HAIR = { dark: "#3B3150", brown: "#6B4430", blonde: "#E9C46A", orange: "#E9823A", silver: "#D9D6E6", pink: "#F2A2C4", blue: "#6C8FE6", purple: "#8E6CC9", red: "#C2473F" } as const;
export const IRIS = { amber: "#E0A030", blue: "#4A8FE0", green: "#4FB27A", violet: "#9B6BE0", red: "#D9465A", brown: "#7A4A2A", grey: "#8A8FA0" } as const;
export const SKIN = { porcelain: "#FBE3D6", light: "#F3CDB4", warm: "#E3AE8A", tan: "#C68B63", brown: "#8D5A3C", deep: "#5E3A26" } as const;
export const OUTFIT = { lilac: "#CDA4E8", mint: "#8FD8CC", peach: "#F7B288", navy: "#3E4A7A", cream: "#F4E9D8", charcoal: "#3A3340" } as const;

export type Kind = (typeof KINDS)[number];
export type Mood3D = (typeof MOODS)[number];
export type Activity = (typeof ACTIVITIES)[number];

export interface Look {
  name: string;
  kind: Kind;
  style: (typeof STYLES)[number];
  palette: keyof typeof PALETTES;
  pattern: (typeof PATTERNS)[number];
  ears: (typeof EARS)[number];
  wear: (typeof WEAR)[number][];
  hair: keyof typeof HAIR;
  hairStyle: string;
  ahoge: boolean;
  eyesC: keyof typeof IRIS;
  skin: keyof typeof SKIN;
  outfit: keyof typeof OUTFIT;
  outfitStyle: (typeof OUTFIT_STYLES)[number];
  mood: Mood3D;
  activity: Activity;
  beanie: (typeof BEANIES)[number];
  /** Free colours from the colour wheel, used instead of the named ones when set. */
  hairHex?: string;
  outfitHex?: string;
  eyesHex?: string;
  outfitPattern?: (typeof OUTFIT_PATTERNS)[number];
  tune?: Tune;
  /** Stickers and drawing on the hoodie (chibi) or the tummy (blob): vector data only (decal.ts). */
  decal?: Decal;
  // ── version 2: the builder (catalogue.json). Each one left out falls back to the fields above (resolveLook). ──
  v?: 2;
  /** The style preset it started from: face and outfit defaults only, never a lock or a body shape. */
  build?: string;
  eyes?: EyeOpts;
  brows?: string;
  face?: string[];
  clothes?: Partial<Record<Slot, Piece>>;
  hat?: { id: string; c?: string };
  acc?: { id: string; c?: string }[];
  ear?: EarOpts;
  tail?: TailOpts;
  /** The idle animations it plays now and then while it's awake. */
  idles?: string[];
  /** Hair options: fringe on or off, the parting, and a second colour (streak, tips or ombre). */
  hairOpts?: HairOpts;
  /** Pip's hobbies: when it's free, now and then it does one of these. */
  hobbies?: string[];
}
export interface HairOpts { fringe?: boolean; part?: string; hl?: string; hlMode?: string }
/** A piece of clothing: which, its colour and its pattern. */
export interface Piece { id: string; c?: string; p?: string }
export interface EyeOpts { shape?: string; pupil?: string; iris?: string; shine?: string; lashes?: string; glow?: string; left?: string; right?: string }
export interface EarOpts { id: string; c?: string; inner?: string; tip?: string; size?: number; angle?: number; droop?: number }
export interface TailOpts { id: string; c?: string; tip?: string; n?: number; len?: number; thick?: number; curl?: number; fluff?: number; angle?: number }

/** The colours actually drawn: a free colour when there is one, else the named one. */
export const hairColour = (l: Pick<Look, "hair" | "hairHex">) => l.hairHex ?? HAIR[l.hair];
export const outfitColour = (l: Pick<Look, "outfit" | "outfitHex">) => l.outfitHex ?? OUTFIT[l.outfit];
export const eyeColour = (l: Pick<Look, "eyesC" | "eyesHex">) => l.eyesHex ?? IRIS[l.eyesC];
export const tuneOf = (l: Pick<Look, "tune">): Tune => ({ ...DEFAULT_TUNE, ...l.tune });

/** HSL (h 0–360, s and l 0–1) as #RRGGBB, upper case. */
export function hslHex(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return `#${[f(0), f(8), f(4)].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}
/** #RRGGBB as HSL (h 0–360, s and l 0–1). */
export function hexHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

/**
 * What's worn while music plays on her Mac: headphones on top of the look's own things. A new set,
 * for showing only: the look itself (and what's saved) never changes.
 */
export function musicWear(wear: Iterable<Look["wear"][number]>, playing: boolean): Set<Look["wear"][number]> {
  const out = new Set(wear);
  if (playing) out.add("headphones");
  return out;
}

export const DEFAULT_LOOK: Look = {
  v: 2, name: "Pip", kind: "blob", style: "glossy", palette: "pip", pattern: "plain", ears: "none", wear: [], hair: "dark", hairStyle: "long",
  ahoge: false, eyesC: "amber", skin: "light", outfit: "lilac", outfitStyle: "hoodie", mood: "listening", activity: "none", beanie: "#E3A91C",
};
/** A new character starts as an anime chibi with no name. */
export const NEW_CHARACTER: Look = { ...DEFAULT_LOOK, name: "", kind: "chibi", mood: "happy" };

const pick = <T extends string>(list: readonly T[], v: unknown, d: T): T => (list.includes(v as T) ? (v as T) : d);
const pickKey = <T extends object>(map: T, v: unknown, d: keyof T): keyof T => (typeof v === "string" && v in map ? (v as keyof T) : d);

/** Anything saved or received, made into a whole Look (unknown values fall back to the default). */
export function normaliseLook(raw: unknown, base: Look = DEFAULT_LOOK): Look {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    name: typeof r.name === "string" ? r.name.slice(0, 20) : base.name,
    kind: pick(KINDS, r.kind, base.kind),
    style: pick(STYLES, r.style, base.style),
    palette: pickKey(PALETTES, r.palette, base.palette),
    pattern: pick(PATTERNS, r.pattern, base.pattern),
    ears: pick(EARS, r.ears, base.ears),
    wear: Array.isArray(r.wear) ? [...new Set(r.wear.filter((w): w is Look["wear"][number] => (WEAR as readonly string[]).includes(w as string)))] : base.wear,
    hair: pickKey(HAIR, r.hair, base.hair),
    hairStyle: pick(HAIR_STYLES, r.hairStyle, base.hairStyle),
    ahoge: typeof r.ahoge === "boolean" ? r.ahoge : base.ahoge,
    eyesC: pickKey(IRIS, r.eyesC, base.eyesC),
    skin: pickKey(SKIN, r.skin, base.skin),
    outfit: pickKey(OUTFIT, r.outfit, base.outfit),
    outfitStyle: pick(OUTFIT_STYLES, r.outfitStyle, base.outfitStyle),
    mood: pick(MOODS, r.mood, base.mood),
    activity: pick(ACTIVITIES, r.activity, base.activity),
    beanie: pick(BEANIES, typeof r.beanie === "string" ? r.beanie.toUpperCase() : r.beanie, base.beanie),
    ...optionalExtras(r, base),
  };
}
const hexOr = (v: unknown, d: string | undefined) => (typeof v === "string" && HEX.test(v.toUpperCase()) ? v.toUpperCase() : d);
/** The free colours, outfit pattern and sliders: left out when unset, clamped when set. */
function optionalExtras(r: Record<string, unknown>, base: Look): Partial<Look> {
  const out: Partial<Look> = {};
  const hairHex = hexOr(r.hairHex, base.hairHex), outfitHex = hexOr(r.outfitHex, base.outfitHex), eyesHex = hexOr(r.eyesHex, base.eyesHex);
  if (hairHex) out.hairHex = hairHex;
  if (outfitHex) out.outfitHex = outfitHex;
  if (eyesHex) out.eyesHex = eyesHex;
  const pat = (OUTFIT_PATTERNS as readonly string[]).includes(r.outfitPattern as string) ? (r.outfitPattern as Look["outfitPattern"]) : base.outfitPattern;
  if (pat && pat !== "plain") out.outfitPattern = pat;
  const t = r.tune && typeof r.tune === "object" ? (r.tune as Record<string, unknown>) : base.tune;
  if (t) {
    const tune = { ...DEFAULT_TUNE };
    for (const k of Object.keys(TUNE) as (keyof Tune)[]) { const v = Number(t[k]); if (Number.isFinite(v)) tune[k] = Math.round(Math.max(TUNE[k].min, Math.min(TUNE[k].max, v)) * 100) / 100; }
    // height and build are left out at the middle, so an older look's sliders stay exactly as they were saved
    if ((Object.keys(TUNE) as (keyof Tune)[]).some((k) => tune[k] !== DEFAULT_TUNE[k])) { const { height, round, ...rest } = tune; out.tune = { ...rest, ...(height !== 1 ? { height } : {}), ...(round !== 1 ? { round } : {}) } as Tune; }
  }
  const decal = r.decal !== undefined ? normaliseDecal(r.decal) : base.decal;
  if (decal) out.decal = decal;
  return { ...out, ...builderExtras(r, base) };
}

// ── version 2: the builder's fields, checked against the catalogue (unknown ones are left out) ──
const hexIn = (v: unknown) => (typeof v === "string" && HEX.test(v.toUpperCase()) ? v.toUpperCase() : undefined);
const clampIn = (v: unknown, [lo, hi]: [number, number]) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.max(lo, Math.min(hi, v)) * 100) / 100 : undefined);
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** Drops the keys whose value is undefined (so a look stays small and compares cleanly). */
const tidy = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
function builderExtras(r: Record<string, unknown>, base: Look): Partial<Look> {
  const out: Partial<Look> = { v: 2 };
  const pick = <K extends keyof Look>(k: K, fn: (v: unknown) => Look[K] | undefined) => { const v = k in r ? fn(r[k]) : base[k]; if (v !== undefined) out[k] = v as Look[K]; };
  pick("build", (v) => (has(CAT.builds, v) ? v : undefined));
  pick("brows", (v) => (has(CAT.brows, v) ? v : undefined));
  pick("eyes", (v) => { const e = obj(v); if (!e) return undefined; const E = CAT.eyes;
    const o = tidy({ shape: has(E.shapes, e.shape) ? e.shape : undefined, pupil: has(E.pupils, e.pupil) ? e.pupil : undefined, iris: has(E.irises, e.iris) ? e.iris : undefined,
      shine: has(E.shines, e.shine) ? e.shine : undefined, lashes: has(E.lashes, e.lashes) ? e.lashes : undefined, glow: has(E.glows, e.glow) ? e.glow : undefined, left: hexIn(e.left), right: hexIn(e.right) });
    return Object.keys(o).length ? o : undefined; });
  pick("face", (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => has(CAT.faceMarks, x)))].slice(0, CAT.limits.face) as string[] : undefined));
  pick("clothes", (v) => { const c = obj(v); if (!c) return undefined; const o: Partial<Record<Slot, Piece>> = {};
    for (const s of SLOTS) { const p = obj(c[s]); if (p && has(CAT.clothes[s], p.id)) o[s] = tidy({ id: p.id, c: hexIn(p.c), p: has(CAT.patterns, p.p) ? p.p : undefined }); }
    return Object.keys(o).length ? o : undefined; });
  pick("hat", (v) => { const h = obj(v); return h && has(CAT.hats, h.id) ? tidy({ id: h.id, c: hexIn(h.c) }) : undefined; });
  pick("acc", (v) => { if (!Array.isArray(v)) return undefined; const seen = new Set<string>(); let held = 0; const o: { id: string; c?: string }[] = [];
    for (const a of v) { const x = obj(a); if (!x || !has(CAT.accessories, x.id) || seen.has(x.id)) continue; if (HELD.has(x.id) && ++held > CAT.limits.held) continue; seen.add(x.id); o.push(tidy({ id: x.id, c: hexIn(x.c) })); }
    return o.slice(0, CAT.limits.acc); });
  pick("ear", (v) => { const e = obj(v); if (!e || !has(CAT.ears, e.id)) return undefined; const R = CAT.ranges.ear;
    return tidy({ id: e.id, c: hexIn(e.c), inner: hexIn(e.inner), tip: hexIn(e.tip), size: clampIn(e.size, R.size), angle: clampIn(e.angle, R.angle), droop: clampIn(e.droop, R.droop) }); });
  pick("tail", (v) => { const t = obj(v); if (!t || !has(CAT.tails, t.id)) return undefined; const R = CAT.ranges.tail, [lo, hi] = CAT.limits.tailCount;
    const n = typeof t.n === "number" && Number.isFinite(t.n) ? Math.round(Math.max(lo, Math.min(hi, t.n))) : undefined;
    return tidy({ id: t.id, c: hexIn(t.c), tip: hexIn(t.tip), n, len: clampIn(t.len, R.len), thick: clampIn(t.thick, R.thick), curl: clampIn(t.curl, R.curl), fluff: clampIn(t.fluff, R.fluff), angle: clampIn(t.angle, R.angle) }); });
  pick("idles", (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => has(CAT.idles, x)))].slice(0, CAT.limits.idles) as string[] : undefined));
  pick("hobbies", (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => has(CAT.hobbies, x)))] as string[] : undefined));
  pick("hairOpts", (v) => { const h = obj(v); if (!h) return undefined;
    const o = tidy({ fringe: typeof h.fringe === "boolean" ? h.fringe : undefined, part: CAT.hairOptions.part.includes(h.part as string) ? h.part as string : undefined,
      hl: hexIn(h.hl), hlMode: CAT.hairOptions.highlight.includes(h.hlMode as string) ? h.hlMode as string : undefined });
    return Object.keys(o).length ? o : undefined; });
  return out;
}

// ── resolving a look: every builder part, from the builder's fields or the version 1 ones ─────────

export interface ResolvedPiece { id: string; c: string; p: string }
export interface Resolved {
  build: string;
  eyes: { shape: string; pupil: string; iris: string; shine: string; lashes: string; glow: string; left: string; right: string };
  brows: string;
  face: string[];
  clothes: Record<Slot, ResolvedPiece>;
  hat: { id: string; c: string } | null;
  acc: { id: string; c: string | null }[];
  ear: (Required<Pick<EarOpts, "id">> & { c: string | null; inner: string | null; tip: string | null; size: number; angle: number; droop: number }) | null;
  tail: { id: string; c: string | null; tip: string | null; n: number; len: number; thick: number; curl: number; fluff: number | null; angle: number; custom: boolean } | null;
  idles: string[];
  hair: { fringe?: boolean; part?: string; hl?: string; hlMode: string };
}
/** The clothes a version 1 outfit style stands for (drawn exactly as it was). */
export function legacyClothes(l: Pick<Look, "outfitStyle" | "outfit" | "outfitHex" | "outfitPattern" | "activity">): Record<Slot, Piece> {
  const c = outfitColour(l), p = l.outfitPattern ?? "plain";
  const style = l.activity === "sleepy" ? "pyjamas" : l.outfitStyle;
  const shoes = { id: "trainers" }, none = { id: "none" };
  switch (style) {
    case "dress": return { top: { id: "pinafore", c, p }, bottom: { id: "bare" }, outer: none, socks: { id: "knee" }, shoes };
    case "dungarees": return { top: { id: "tee", c: l.outfit === "cream" ? "#CDA4E8" : "#FFF6EE" }, bottom: { id: "dungarees", c, p }, outer: none, socks: { id: "ankle" }, shoes };
    case "tracksuit": return { top: { id: "track", c, p }, bottom: { id: "joggers", c, p }, outer: none, socks: none, shoes };
    case "pyjamas": return { top: { id: "pyjama", c, p }, bottom: { id: "pyjama", c, p }, outer: none, socks: none, shoes };
    default: return { top: { id: "hoodie", c, p }, bottom: { id: "bare" }, outer: none, socks: { id: "ankle" }, shoes };
  }
}
const LEGACY_ACC: Record<string, string> = { bow: "bow", hairclip: "hairclip", starclips: "starclips", glasses: "glasses", headphones: "headphones", horns: "horns", scarf: "scarf", backpack: "backpack", wings: "wings" };

/**
 * Every builder part of a look, filled in: the builder's own choice where there is one, else what
 * the version 1 fields stand for. A look with no builder fields resolves to exactly what was drawn
 * before (the engine draws from this; the desktop app does the same, see docs/pip-builder.md).
 */
export function resolveLook(l: Look): Resolved {
  const eyeC = eyeColour(l);
  const legacy = legacyClothes(l);
  const sleepyPj = l.activity === "sleepy";
  const clothes = {} as Record<Slot, ResolvedPiece>;
  for (const s of SLOTS) {
    const own = sleepyPj && (s === "top" || s === "bottom") ? undefined : l.clothes?.[s];
    const pc = own ?? legacy[s];
    const item = part(s, pc.id);
    clothes[s] = { id: pc.id, c: pc.c ?? (own ? item?.c : undefined) ?? (s === "top" || s === "bottom" || s === "outer" ? (item?.c ?? outfitColour(l)) : (item?.c ?? "#FFF6EE")), p: pc.p ?? "plain" };
  }
  // a full dress, robe or suit covers the bottom
  if (part("top", clothes.top.id)?.draw?.full) clothes.bottom = { id: "bare", c: clothes.bottom.c, p: "plain" };
  const hat = l.hat ? (l.hat.id === "none" ? null : { id: l.hat.id, c: l.hat.c ?? part("hat", l.hat.id)?.c ?? "#E3A91C" })
    : l.wear.includes("beanie") ? { id: "beanie", c: l.beanie } : null;
  const acc = l.acc ? l.acc.map((a) => ({ id: a.id, c: a.c ?? null }))
    : l.wear.filter((w) => LEGACY_ACC[w]).map((w) => ({ id: LEGACY_ACC[w], c: null }));
  const earId = l.ear?.id ?? (l.ears === "none" ? "human" : l.ears);
  const earItem = part("ear", earId);
  const ear = earItem && earItem.draw?.place !== "none"
    ? { id: earId, c: l.ear?.c ?? null, inner: l.ear?.inner ?? null, tip: l.ear?.tip ?? null, size: l.ear?.size ?? tuneOf(l).ears, angle: l.ear?.angle ?? 0, droop: l.ear?.droop ?? 0 } : null;
  const tailId = l.tail?.id ?? (l.ear ? (earItem?.tail ?? "none") : l.ears === "none" ? "none" : l.ears);
  const t = l.tail;
  const tail = tailId === "none" || !part("tail", tailId) ? null : {
    id: tailId, c: t?.c ?? null, tip: t?.tip ?? null, n: tailId === "kitsune" ? (t?.n ?? 3) : 1, len: t?.len ?? 1, thick: t?.thick ?? 1, curl: t?.curl ?? -1, fluff: t?.fluff ?? null, angle: t?.angle ?? 0,
    // a version 1 tail (fox, wolf, cat, bunny, bear with nothing changed) is drawn the old way
    custom: !!t && Object.keys(t).some((k) => k !== "id") || !["fox", "wolf", "cat", "bunny", "bear"].includes(tailId),
  };
  return {
    build: l.build ?? "any",
    eyes: { shape: l.eyes?.shape ?? "round", pupil: l.eyes?.pupil ?? "round", iris: l.eyes?.iris ?? "gradient", shine: l.eyes?.shine ?? "classic", lashes: l.eyes?.lashes ?? "classic",
      glow: l.eyes?.glow ?? "none", left: l.eyes?.left ?? eyeC, right: l.eyes?.right ?? eyeC },
    brows: l.brows ?? "soft", face: l.face ?? [], clothes, hat, acc, ear, tail, idles: l.idles ?? [],
    hair: { ...l.hairOpts, hlMode: l.hairOpts?.hlMode ?? "streak" },
  };
}

/**
 * Keeps the version 1 fields in step with the builder's (the same as syncLegacy on the server):
 * the blob, older apps and the words under the name use them. The builder's own fields still win.
 */
export function syncLegacy(l: Look): Look {
  const out: Look = { ...l, wear: [...l.wear] };
  const top = part("top", l.clothes?.top?.id);
  if (top?.legacy && l.clothes?.top) { out.outfitStyle = top.legacy as Look["outfitStyle"]; if (l.clothes.top.c) out.outfitHex = l.clothes.top.c; }
  const ear = part("ear", l.ear?.id);
  if (ear?.legacy) out.ears = ear.legacy as Look["ears"];
  if (l.acc || l.hat) {
    const w: Look["wear"] = [];
    if (l.hat ? l.hat.id === "beanie" : l.wear.includes("beanie")) w.push("beanie");
    for (const a of l.acc ?? l.wear.filter((x) => x !== "beanie").map((id) => ({ id }))) { const lg = part("acc", a.id)?.legacy; if (lg && (WEAR as readonly string[]).includes(lg)) w.push(lg as Look["wear"][number]); }
    out.wear = [...new Set(w)];
    if (l.hat?.id === "beanie" && l.hat.c && (BEANIES as readonly string[]).includes(l.hat.c)) out.beanie = l.hat.c as Look["beanie"];
  }
  return out;
}

/** Makes the builder's fields explicit (from the version 1 ones) before the builder changes one, so nothing else moves. */
export function toBuilder(l: Look): Look {
  if (l.clothes && l.acc && l.ear !== undefined) return l;
  const r = resolveLook(l);
  const clothes = Object.fromEntries(SLOTS.map((s) => [s, tidyPiece(l.clothes?.[s] ?? { id: r.clothes[s].id, c: r.clothes[s].c, p: r.clothes[s].p })])) as Record<Slot, Piece>;
  return { ...l, v: 2, clothes, acc: l.acc ?? r.acc.map((a) => ({ id: a.id })), hat: l.hat ?? (r.hat ? { id: r.hat.id, c: r.hat.c } : { id: "none" }),
    ear: l.ear ?? { id: r.ear?.id ?? "human" }, tail: l.tail ?? (r.tail ? { id: r.tail.id } : { id: "none" }) };
}
const tidyPiece = (p: Piece): Piece => tidy({ id: p.id, c: p.c, p: p.p && p.p !== "plain" ? p.p : undefined });

/** A style preset (girl, boy, any): its face and outfit defaults. Nothing is locked: any part still goes with any style. */
export function applyBuild(l: Look, id: string): Look {
  const b = CAT.builds.find((x) => x.id === id);
  if (!b) return l;
  const d = b.defaults as Partial<Look>;
  const base = toBuilder(l);
  return syncLegacy(normaliseLook({ ...base, kind: "chibi", build: id, brows: d.brows, hairStyle: d.hairStyle ?? base.hairStyle, eyes: { ...base.eyes, ...d.eyes },
    clothes: { ...base.clothes, ...d.clothes } }, base));
}
/** One of the catalogue's presets, laid over the look (its name, colours and sliders stay). */
export function applyPreset(l: Look, id: string): Look {
  const p = CAT.presets.find((x) => x.id === id);
  if (!p) return l;
  const base = toBuilder(l);
  const pl = p.look as Partial<Look>;
  return syncLegacy(normaliseLook({ ...base, kind: "chibi", ...pl, clothes: { ...base.clothes, outer: { id: "none" }, ...pl.clothes }, hat: pl.hat ?? { id: "none" }, acc: pl.acc ?? [],
    ear: pl.ear ?? base.ear, tail: pl.tail ?? (pl.ear ? undefined : base.tail), eyes: { ...base.eyes, ...pl.eyes } }, base));
}

/** What the randomiser can change, each with its own lock. */
export const RANDOM_GROUPS = ["style", "face", "hair", "clothes", "accessories", "ears", "colours", "mood"] as const;
export type RandomGroup = (typeof RANDOM_GROUPS)[number];
/**
 * A random chibi for "Randomise", changing only the unlocked groups (a locked group stays exactly
 * as it is). Only ever picks from the catalogue, so a random look is always a valid one.
 */
export function randomise(base: Look, locked: ReadonlySet<RandomGroup>, rnd: () => number = Math.random): Look {
  const any = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length) % a.length];
  const some = <T,>(a: readonly T[], n: number): T[] => { const pool = [...a], out: T[] = []; while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rnd() * pool.length) % pool.length, 1)[0]); return out; };
  const l: Look = toBuilder({ ...base, kind: "chibi" });
  const on = (g: RandomGroup) => !locked.has(g);
  if (on("style")) l.build = any(CAT.builds).id;
  if (on("face")) {
    const E = CAT.eyes;
    l.eyes = { ...l.eyes, shape: any(E.shapes).id, pupil: any(["round", "round", ...E.pupils.map((p) => p.id)]), iris: any(E.irises).id, shine: any(E.shines.slice(0, 4)).id, lashes: any(E.lashes).id, glow: rnd() < .12 ? any(["left", "right", "both"]) : "none" };
    l.brows = any(CAT.brows).id;
    l.face = rnd() < .5 ? some(CAT.faceMarks.map((f) => f.id), 1 + Math.floor(rnd() * 2)) : [];
  }
  if (on("hair")) { l.hairStyle = any(HAIR_STYLES); l.ahoge = rnd() < .25; }
  if (on("clothes")) {
    const top = any(CAT.clothes.top);
    l.clothes = { top: { id: top.id }, bottom: { id: top.draw?.full ? "bare" : any(CAT.clothes.bottom.filter((b) => b.id !== "bare")).id },
      outer: { id: rnd() < .3 ? any(CAT.clothes.outer.slice(1)).id : "none" }, shoes: { id: any(CAT.clothes.shoes).id }, socks: { id: any(CAT.clothes.socks).id } };
  }
  if (on("accessories")) {
    const nonHeld = CAT.accessories.filter((a) => !HELD.has(a.id)).map((a) => a.id), held = [...HELD];
    l.acc = [...some(nonHeld, Math.floor(rnd() * 3)), ...some(held, rnd() < .4 ? 1 : 0)].map((id) => ({ id }));
    l.hat = { id: rnd() < .45 ? any(CAT.hats.slice(1)).id : "none" };
  }
  if (on("ears")) {
    const ear = any(CAT.ears);
    l.ear = { id: ear.id };
    l.tail = { id: ear.tail ?? "none", ...(ear.tail === "kitsune" ? { n: 1 + Math.floor(rnd() * 9) } : {}) };
  }
  if (on("colours")) {
    const rh = () => hslHex(rnd() * 360, .35 + rnd() * .45, .45 + rnd() * .3);
    l.hair = any(Object.keys(HAIR) as Look["hair"][]); delete l.hairHex;
    l.eyesC = any(Object.keys(IRIS) as Look["eyesC"][]); delete l.eyesHex;
    l.skin = any(Object.keys(SKIN) as Look["skin"][]);
    if (l.eyes) { delete l.eyes.left; delete l.eyes.right; if (rnd() < .15) { l.eyes.left = rh(); l.eyes.right = rh(); } }
    if (l.clothes) for (const s of SLOTS) { const pc = l.clothes[s]; if (pc) l.clothes[s] = tidyPiece({ id: pc.id, c: rnd() < .6 ? rh() : undefined, p: rnd() < .2 ? any(CAT.patterns).id : undefined }); }
  }
  if (on("mood")) { l.mood = any(MOODS.filter((m) => m !== "loving")); l.idles = some(CAT.idles.map((i) => i.id), 1 + Math.floor(rnd() * 3)); }
  return syncLegacy(normaliseLook(l, base));
}


/** A short line under the name, like "Anime chibi · dark long hair · wolf ears and tail". */
export function describeLook(l: Look): string {
  const wear = l.wear.length ? ` · ${l.wear.join(", ")}` : "";
  if (l.kind === "chibi") {
    const hair = l.hairStyle === "twin" ? "twin tails" : l.hairStyle === "curly" ? "curly hair" : `${l.hairStyle} hair`;
    if (l.clothes || l.ear || l.acc || l.hat) { // the builder's parts, by name
      const r = resolveLook(l), nm = (k: Parameters<typeof part>[0], id?: string) => (part(k, id)?.name ?? "").replace(/ \(.*\)$/, "").toLowerCase();
      const ears = r.ear ? `${nm("ear", r.ear.id)} ears${r.tail ? (r.tail.n > 1 ? ` and ${r.tail.n} tails` : " and tail") : ""}` : "human";
      const extra = [r.hat && nm("hat", r.hat.id), ...r.acc.map((a) => nm("acc", a.id))].filter(Boolean).slice(0, 3);
      return `Anime chibi · ${l.hairHex ? "" : `${l.hair} `}${hair} · ${ears} · ${nm("top", r.clothes.top.id)}${extra.length ? ` · ${extra.join(", ")}` : ""}`;
    }
    return `Anime chibi · ${l.hair} ${hair} · ${l.ears === "none" ? "human" : `${l.ears} ears and tail`} · ${l.eyesC} eyes${wear}`;
  }
  const finish = { glossy: "Glossy toy", clay: "Soft clay", plush: "Plush", toon: "Toon" }[l.style];
  const colour = l.pattern === "galaxy" ? "galaxy" : PALETTES[l.palette].name.toLowerCase() + (l.pattern === "plain" ? "" : ` ${l.pattern}`);
  return `${finish} · ${colour} · ${l.ears === "none" ? "no ears" : `${l.ears} ears`}${wear}`;
}

/** A guess at the species line for a character sheet, from the look. */
export function speciesGuess(l: Look): string {
  if (l.kind === "chibi" && l.ear) {
    const e = part("ear", l.ear.id);
    if (!e || e.draw?.place === "none") return "human";
    const n = e.name.replace(/ \(.*\)$/, "").toLowerCase();
    return e.group === "fantasy" ? n : `${n} ${["bear", "panda"].includes(e.id) ? "cub" : "kemonomimi"}`;
  }
  if (l.kind === "chibi") return l.ears === "none" ? "human" : `${l.ears} ${l.ears === "bear" ? "cub" : "kemonomimi"}`;
  return `${l.ears === "none" ? "" : `${l.ears}-eared `}blob creature`;
}

/** Mixes a random look, for "Surprise me". */
export function surpriseLook(base: Look, rnd: () => number = Math.random): Look {
  const any = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
  const wear = any([...WEAR, null]);
  // the free colours go (the named ones are picked again); the sliders stay as they were
  const { hairHex: _h, outfitHex: _o, eyesHex: _e, ...keep } = base;
  return {
    ...keep,
    kind: any(KINDS), style: any(STYLES), palette: any(Object.keys(PALETTES) as Look["palette"][]), pattern: any(["plain", "plain", "galaxy", "spots", "stripes"] as const),
    ears: any(EARS), hair: any(Object.keys(HAIR) as Look["hair"][]), hairStyle: any(HAIR_STYLES), activity: any(["none", "none", "study", "art", "writing", "cocoa"] as const),
    ahoge: rnd() < 0.3, eyesC: any(Object.keys(IRIS) as Look["eyesC"][]), outfit: any(Object.keys(OUTFIT) as Look["outfit"][]), outfitStyle: any(OUTFIT_STYLES),
    skin: any(Object.keys(SKIN) as Look["skin"][]), wear: wear ? [wear] : [], mood: "happy", beanie: any(BEANIES),
  };
}

// ── outfits (the wardrobe): only clothes, a hat and accessories, never who the character is ──────

export interface Outfit { clothes: Partial<Record<Slot, Piece>>; hat?: { id: string; c?: string }; acc?: { id: string; c?: string }[] }
export interface SavedOutfit { id: string; name: string; outfit: Outfit; thumb?: string; uniform?: boolean }
export interface CurrentOutfit { id: string; name: string; outfit: Outfit; reason: string; holiday?: string }
/** What a look is wearing now, as an outfit (the builder's fields made explicit). */
export function outfitOf(l: Look): Outfit {
  const b = toBuilder(l);
  return { clothes: b.clothes ?? {}, ...(b.hat ? { hat: b.hat } : {}), acc: b.acc ?? [] };
}
/** The look wearing an outfit: its clothes, hat and accessories change; nothing else does. */
export function wearOutfit(l: Look, o: Outfit | null | undefined): Look {
  if (!o) return l;
  const b = toBuilder(l);
  return syncLegacy(normaliseLook({ ...b, clothes: { ...b.clothes, ...o.clothes }, hat: o.hat ?? { id: "none" }, acc: o.acc ?? [] }, b));
}
