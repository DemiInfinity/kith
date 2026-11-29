// The Pip builder's parts, read from the one shared catalogue (server/src/pip/catalogue.json),
// which the server checks looks against and the Rust desktop app reads too. Nothing here is
// hard-coded: add a part there (with its drawing parameters) and every app picks it up.
// docs/pip-builder.md describes each field.

import RAW from "../../../server/src/pip/catalogue.json";

export type Slot = "top" | "bottom" | "outer" | "shoes" | "socks";
export const SLOTS: readonly Slot[] = ["top", "bottom", "outer", "shoes", "socks"];

/** One part: an id that's saved, a name that's shown, words for "Describe", and how to draw it. */
export interface Part {
  id: string;
  name: string;
  words?: string[];
  tags?: string[];
  /** Its own default colour (else the look's outfit, hair or skin colour). */
  c?: string;
  /** The nearest version 1 value (outfitStyle, ears or wear), kept in step for older apps. */
  legacy?: string;
  /** Accessories: where it goes (hair, face, head, neck, back, held). */
  slot?: string;
  group?: string;
  /** Ears: the tail that matches. */
  tail?: string;
  /** Tails: the tip colour ("dark" darkens the base). */
  tip?: string;
  draw?: Record<string, unknown>;
  [k: string]: unknown;
}
export interface Preset { id: string; name: string; look: Record<string, unknown> }
export interface Build extends Part { defaults: Record<string, unknown> }
export interface Catalogue {
  version: number;
  limits: { acc: number; held: number; face: number; idles: number; tailCount: [number, number]; name: number };
  ranges: { body: Record<"height" | "round", [number, number]>; ear: Record<"size" | "angle" | "droop", [number, number]>; tail: Record<"len" | "thick" | "curl" | "fluff" | "angle", [number, number]> };
  patterns: (Part & { code: number })[];
  builds: Build[];
  pronouns: string[];
  eyes: { shapes: Part[]; pupils: Part[]; irises: Part[]; shines: Part[]; lashes: Part[]; glows: Part[] };
  hairStyles: Part[];
  hairOptions: { part: string[]; highlight: string[] };
  brows: Part[];
  faceMarks: Part[];
  clothes: Record<Slot, Part[]>;
  hats: Part[];
  accessories: Part[];
  ears: Part[];
  tails: Part[];
  moods: Part[];
  idles: (Part & { secs: number })[];
  gestures: (Part & { secs: number })[];
  presets: Preset[];
  activities: { id: string; name: string; status: string; hobby?: string }[];
  hobbies: { id: string; name: string }[];
  wardrobe: { max: number; nameMax: number; suggestions: string[]; uniform: Record<"top" | "bottom" | "outer" | "shoes" | "socks", string[]>; seasons: { summer: number[]; winter: number[] } };
}

export const CAT = RAW as unknown as Catalogue;

const index = (list: Part[]) => new Map(list.map((p) => [p.id, p]));
const IDX = {
  top: index(CAT.clothes.top), bottom: index(CAT.clothes.bottom), outer: index(CAT.clothes.outer), shoes: index(CAT.clothes.shoes), socks: index(CAT.clothes.socks),
  hat: index(CAT.hats), acc: index(CAT.accessories), ear: index(CAT.ears), tail: index(CAT.tails),
};
export type Kind = keyof typeof IDX;
/** A part by kind and id (or undefined). */
export const part = (kind: Kind, id: string | undefined): Part | undefined => (id ? IDX[kind].get(id) : undefined);
export const has = (list: { id: string }[], id: unknown): id is string => typeof id === "string" && list.some((x) => x.id === id);
export const ids = (list: { id: string }[]) => list.map((x) => x.id);
/** A part's drawing parameter, with a default. */
export const draw = <T,>(p: Part | undefined, key: string, d: T): T => ((p?.draw?.[key] as T | undefined) ?? d);
export const patternCode = (id: string | undefined) => CAT.patterns.find((p) => p.id === id)?.code ?? 0;
export const HELD = new Set(CAT.accessories.filter((a) => a.slot === "held").map((a) => a.id));
