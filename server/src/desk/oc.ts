// The OC (original character) workshop: character sheets, relationships and a world (places and
// events for maps and timelines). Age-appropriate: friendships, rivalries and adventures yes;
// romance or anything sexual, no. Stories, comics, sketches and palettes starring the OCs are made
// by the Studio and kept in the gallery on the companion's desk.

import { z } from "zod";
import type { DB } from "../db.js";
import { all, get, run } from "../db.js";
import { checkInputRules, checkOutputRules } from "../safety/rules.js";
import { Look, pngDataUrl, THUMB_MAX_BYTES } from "../pip/look.js";

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Personality chips in the 3D maker's Story tab. */
export const OC_TRAITS = ["kind", "brave", "shy", "funny", "clever", "curious", "dreamy", "loyal", "calm", "chaotic", "stubborn", "grumpy", "creative", "sporty"] as const;

export const RELATIONSHIPS = ["friend", "best friend", "rival", "family", "mentor", "teammate", "nemesis", "pet", "sidekick"] as const;

/**
 * The written fields the guided interview asks about. For each, `pipText` keeps the last idea of
 * the companion's she took, so the sheet can credit every part (her words or the companion's) and
 * show how much she wrote herself.
 */
export const CREDIT_FIELDS = ["species", "look", "personality", "powers", "likes", "dislikes", "catchphrase", "backstory", "themeSong"] as const;
export type CreditField = (typeof CREDIT_FIELDS)[number];

export const Sheet = z.object({
  name: z.string().trim().min(1).max(40),
  icon: z.string().max(8).default("⭐"),
  look: z.string().max(400).default(""),
  personality: z.string().max(400).default(""),
  powers: z.string().max(400).default(""),
  backstory: z.string().max(1200).default(""),
  likes: z.string().max(300).default(""),
  dislikes: z.string().max(300).default(""),
  palette: z.array(z.string().regex(HEX)).max(6).default([]),
  themeSong: z.string().max(200).default(""),
  relationships: z
    // `withId` links to another of her OCs (optional: older sheets, and someone who isn't an OC, have only `with`).
    .array(z.object({ with: z.string().max(40), withId: z.number().int().positive().optional(), kind: z.enum(RELATIONSHIPS), note: z.string().max(200).default("") }))
    .max(12)
    .default([]),
  // Added with the 3D maker. All optional, so characters saved before still load as they were.
  pronouns: z.string().max(40).optional(),
  age: z.string().max(40).optional(),
  species: z.string().max(60).optional(),
  catchphrase: z.string().max(80).optional(),
  traits: z.array(z.enum(OC_TRAITS)).max(OC_TRAITS.length).transform((t) => [...new Set(t)]).optional(),
  /** The 3D look (the client draws it). */
  model: Look.optional(),
  /** A small round picture of them, made in the browser from the 3D look. */
  thumb: pngDataUrl(THUMB_MAX_BYTES).optional(),
  /** Per field: the companion's idea she accepted (what's left of it in the field is the companion's share). */
  pipText: z.partialRecord(z.enum(CREDIT_FIELDS), z.string().max(1200)).optional(),
  /** Story hooks on the sheet (the seeds she kept): a title and a line or two each. */
  hooks: z.array(z.object({ title: z.string().trim().min(1).max(60), pitch: z.string().max(300).default("") })).max(3).optional(),
});
export type Sheet = z.infer<typeof Sheet>;

/**
 * The fields a request changes: checked like a sheet, but only the ones it gave. (`Sheet.partial()`
 * alone fills every left-out field with its default, so saving just a picture would empty the
 * backstory, palette and relationships.)
 */
export function givenFields(body: unknown): Partial<Sheet> {
  const parsed = Sheet.partial().parse(body ?? {});
  const given = new Set(Object.keys((body ?? {}) as object));
  return Object.fromEntries(Object.entries(parsed).filter(([k]) => given.has(k))) as Partial<Sheet>;
}

/** The words in a sheet (everything she or the companion wrote), without the picture's data. */
export function sheetWords(sheet: Partial<Sheet> | Record<string, unknown>): Record<string, unknown> {
  const { thumb: _t, model, ...rest } = sheet as Record<string, unknown>;
  const name = (model as { name?: unknown } | undefined)?.name;
  return typeof name === "string" && name ? { ...rest, modelName: name } : rest;
}

/** `worldIds`: the worlds she put them in (none: Unsorted); `homeWorldId`: the one they're from. */
export interface Character { id: number; ts: number; updated: number; sheet: Sheet; worldIds: number[]; homeWorldId: number | null }

export const PIN_ICONS = ["castle", "house", "school", "tower", "cave", "shop", "forest", "mountain", "lighthouse", "ship", "portal", "star", "ruin", "tree", "temple", "cafe"] as const;

export const WorldEntry = z.object({
  kind: z.enum(["place", "event", "group"]),
  name: z.string().trim().min(1).max(60),
  note: z.string().max(400).default(""),
  /** For events: when it happens, in her words ("Year 1", "the night of the storm"). The timeline's order. */
  when: z.string().max(40).default(""),
  /** For places: the pin on the world map, 0–100 from the left and from the top. */
  x: z.number().min(0).max(100).optional(),
  y: z.number().min(0).max(100).optional(),
  /** For places: how the pin looks, and which of the world's maps it's on (left out: the first). */
  pin: z.object({ icon: z.enum(PIN_ICONS).default("star"), color: z.string().regex(HEX).default("#F7A055"), size: z.number().int().min(1).max(3).default(2) }).optional(),
  mapId: z.number().int().positive().optional(),
  /** For events: the place it happens at. */
  placeId: z.number().int().positive().optional(),
  /** Her characters who are part of it. */
  characterIds: z.array(z.number().int().positive()).max(12).transform((ids) => [...new Set(ids)]).optional(),
});
export type WorldEntry = z.infer<typeof WorldEntry>;

/** Where a place without a pin goes on the map: the same spot for the same name, away from the edges. */
export function pinFor(name: string): { x: number; y: number } {
  let h = 2166136261;
  for (const ch of name.toLowerCase()) { h ^= ch.codePointAt(0)!; h = Math.imul(h, 16777619) >>> 0; }
  return { x: 10 + (h % 8000) / 100, y: 12 + (Math.floor(h / 8000) % 7600) / 100 };
}

/** Sheets are checked like messages: no romance, nothing sexual, no personal details. */
export function sheetProblems(sheet: Partial<Sheet>): string[] {
  const text = JSON.stringify(sheetWords(sheet));
  const inCats = checkInputRules(text).categories;
  const outCats = checkOutputRules(text);
  const bad = new Set<string>();
  if (inCats.includes("sexual") || outCats.includes("sexual")) bad.add("nothing sexual");
  if (inCats.includes("romance") || outCats.includes("romance") || /\b(girlfriend|boyfriend|crush|dating|in love)\b/i.test(text)) bad.add("no romance");
  if (inCats.includes("personal_info") || outCats.includes("shares_personal_info")) bad.add("no real personal details");
  return [...bad];
}

type CharRow = { id: number; ts: number; updated: number; sheet: string; home_world_id: number | null };
function memberships(db: DB): Map<number, number[]> {
  const m = new Map<number, number[]>();
  for (const r of all<{ world_id: number; character_id: number }>(db, "SELECT world_id, character_id FROM oc_world_members ORDER BY world_id")) {
    m.set(r.character_id, [...(m.get(r.character_id) ?? []), r.world_id]);
  }
  return m;
}
const toCharacter = (r: CharRow, worldIds: number[]): Character =>
  ({ id: r.id, ts: r.ts, updated: r.updated, sheet: Sheet.parse(JSON.parse(r.sheet)), worldIds, homeWorldId: r.home_world_id && worldIds.includes(r.home_world_id) ? r.home_world_id : worldIds[0] ?? null });

/** Every character, newest edit first; with `worldId`, only those in that world (0: the Unsorted ones). */
export function listCharacters(db: DB, worldId?: number): Character[] {
  const m = memberships(db);
  return all<CharRow>(db, "SELECT id, ts, updated, sheet, home_world_id FROM characters ORDER BY updated DESC, id DESC")
    .map((r) => toCharacter(r, m.get(r.id) ?? []))
    .filter((c) => worldId === undefined || (worldId === 0 ? c.worldIds.length === 0 : c.worldIds.includes(worldId)));
}

export function getCharacter(db: DB, id: number): Character | null {
  const r = get<CharRow>(db, "SELECT id, ts, updated, sheet, home_world_id FROM characters WHERE id = ?", id);
  return r ? toCharacter(r, all<{ world_id: number }>(db, "SELECT world_id FROM oc_world_members WHERE character_id = ? ORDER BY world_id", id).map((x) => x.world_id)) : null;
}

/** Create or merge fields into a sheet. Returns problems instead of saving if it isn't okay. */
export function saveCharacter(db: DB, input: { id?: number; fields: Partial<Sheet> }, dryRun = false): { ok: true; character: Character } | { ok: false; problems: string[] } {
  const existing = input.id ? getCharacter(db, input.id) : null;
  if (input.id && !existing) return { ok: false, problems: ["no character with that id"] };
  const merged = { ...(existing?.sheet ?? {}), ...input.fields };
  const parsed = Sheet.safeParse(merged);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  parsed.data.relationships = linkRelationships(db, parsed.data.relationships, existing?.id);
  const problems = sheetProblems(parsed.data);
  if (problems.length) return { ok: false, problems };
  const now = Date.now();
  if (dryRun) return { ok: true, character: { id: existing?.id ?? 0, ts: existing?.ts ?? now, updated: now, sheet: parsed.data, worldIds: existing?.worldIds ?? [], homeWorldId: existing?.homeWorldId ?? null } };
  if (existing) {
    run(db, "UPDATE characters SET sheet = ?, updated = ? WHERE id = ?", JSON.stringify(parsed.data), now, existing.id);
    keepVersion(db, existing.id, parsed.data, now);
    touchWorlds(db, existing.worldIds, now);
    return { ok: true, character: { ...existing, updated: now, sheet: parsed.data } };
  }
  const res = run(db, "INSERT INTO characters(ts, updated, sheet) VALUES (?,?,?)", now, now, JSON.stringify(parsed.data));
  const id = Number(res.lastInsertRowid);
  keepVersion(db, id, parsed.data, now);
  return { ok: true, character: { id, ts: now, updated: now, sheet: parsed.data, worldIds: [], homeWorldId: null } };
}

// ── Version history ──────────────────────────────────────────────────────────────────────
// Every save keeps a copy of the sheet as saved (without its picture, which is made again from the
// 3D look), the last VERSIONS_KEPT of them per character. They follow the character's own
// retention: kept as long as the character is, and deleted with it.

export const VERSIONS_KEPT = 20;
export interface CharacterVersion { id: number; ts: number; sheet: Sheet }

function keepVersion(db: DB, characterId: number, sheet: Sheet, ts: number) {
  const { thumb: _t, ...words } = sheet;
  run(db, "INSERT INTO character_versions(character_id, ts, sheet) VALUES (?,?,?)", characterId, ts, JSON.stringify(words));
  pruneVersions(db, characterId);
}

/** Only the newest VERSIONS_KEPT stay. Returns how many went. */
export function pruneVersions(db: DB, characterId: number, keep = VERSIONS_KEPT): number {
  return Number(run(
    db,
    "DELETE FROM character_versions WHERE character_id = ? AND id NOT IN (SELECT id FROM character_versions WHERE character_id = ? ORDER BY id DESC LIMIT ?)",
    characterId, characterId, keep,
  ).changes);
}

/** Newest first. A version that no longer reads as a sheet is skipped. */
export function listVersions(db: DB, characterId: number): CharacterVersion[] {
  return all<{ id: number; ts: number; sheet: string }>(db, "SELECT id, ts, sheet FROM character_versions WHERE character_id = ? ORDER BY id DESC", characterId)
    .flatMap((r) => { const p = Sheet.safeParse(JSON.parse(r.sheet)); return p.success ? [{ id: r.id, ts: r.ts, sheet: p.data }] : []; });
}

/**
 * Puts a character back as it was in one of its versions: an ordinary save (so it's checked again
 * and becomes the newest version). Every field comes from the version; the picture stays only if
 * the 3D look is the same, otherwise the app makes a new one.
 */
export function restoreVersion(db: DB, characterId: number, versionId: number) {
  const current = getCharacter(db, characterId);
  const v = listVersions(db, characterId).find((x) => x.id === versionId);
  if (!current || !v) return { ok: false as const, problems: ["no such version"], missing: true };
  const cleared = Object.fromEntries(Object.keys(current.sheet).map((k) => [k, undefined]));
  const sameLook = JSON.stringify(current.sheet.model ?? null) === JSON.stringify(v.sheet.model ?? null);
  return saveCharacter(db, { id: characterId, fields: { ...cleared, ...v.sheet, thumb: sameLook ? current.sheet.thumb : undefined } });
}

/**
 * A relationship's link to another OC is kept only if that OC exists (and isn't this one); its
 * name is kept in `with` too, so the sheet still reads well if the link goes.
 */
export function linkRelationships(db: DB, rels: Sheet["relationships"], selfId?: number): Sheet["relationships"] {
  return rels.map((r) => {
    if (r.withId === undefined) return r;
    const other = r.withId !== selfId ? get<{ sheet: string }>(db, "SELECT sheet FROM characters WHERE id = ?", r.withId) : undefined;
    if (!other) { const { withId: _w, ...rest } = r; return rest; }
    const name = String((JSON.parse(other.sheet) as { name?: unknown }).name ?? "").slice(0, 40);
    return { ...r, with: name || r.with };
  });
}

/** Deleting a character unlinks it from the others (their sheets keep its name as words). */
export function deleteCharacter(db: DB, id: number) {
  const worlds = all<{ world_id: number }>(db, "SELECT world_id FROM oc_world_members WHERE character_id = ?", id).map((r) => r.world_id);
  const gone = run(db, "DELETE FROM characters WHERE id = ?", id).changes > 0;
  run(db, "DELETE FROM character_versions WHERE character_id = ?", id);
  run(db, "DELETE FROM oc_world_members WHERE character_id = ?", id);
  if (gone) touchWorlds(db, worlds);
  if (gone) {
    for (const r of all<{ id: number; sheet: string }>(db, "SELECT id, sheet FROM characters")) {
      const sheet = JSON.parse(r.sheet) as { relationships?: { withId?: number }[] };
      if (!sheet.relationships?.some((x) => x.withId === id)) continue;
      sheet.relationships = sheet.relationships.map((x) => { if (x.withId !== id) return x; const { withId: _w, ...rest } = x; return rest; });
      run(db, "UPDATE characters SET sheet = ? WHERE id = ?", JSON.stringify(sheet), r.id);
    }
  }
  return gone;
}

/** A world was changed (for "last edited" on its card). */
export function touchWorlds(db: DB, ids: (number | null | undefined)[], ts = Date.now()) {
  for (const id of new Set(ids)) if (id) run(db, "UPDATE oc_worlds SET updated = ? WHERE id = ?", ts, id);
}

export type WorldItem = WorldEntry & { id: number; worldId: number | null };
type WorldRow = { id: number; json: string; world_id: number | null };
const toItem = (r: WorldRow): WorldItem => ({ id: r.id, worldId: r.world_id, ...WorldEntry.parse(JSON.parse(r.json)) });
/** Places, events and groups, in the order added; with `worldId`, only that world's. */
export function listWorld(db: DB, worldId?: number): WorldItem[] {
  const rows = worldId === undefined
    ? all<WorldRow>(db, "SELECT id, json, world_id FROM world ORDER BY ts, id")
    : all<WorldRow>(db, "SELECT id, json, world_id FROM world WHERE world_id = ? ORDER BY ts, id", worldId);
  return rows.map(toItem);
}
export function getWorldItem(db: DB, id: number): WorldItem | null {
  const r = get<WorldRow>(db, "SELECT id, json, world_id FROM world WHERE id = ?", id);
  return r ? toItem(r) : null;
}
/** A world entry, checked like a sheet (and kept fictional). A place always gets a pin on the map. */
function worldEntry(db: DB, entry: unknown, worldId: number | null): { ok: true; entry: WorldEntry } | { ok: false; problems: string[] } {
  const p = WorldEntry.safeParse(entry);
  if (!p.success) return { ok: false, problems: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  const e = p.data;
  const words = `${e.name} ${e.note} ${e.when}`;
  const problems = [...new Set([...sheetProblems({ backstory: words }), ...fictionalProblems(words)])];
  if (problems.length) return { ok: false, problems };
  if (e.kind === "place") {
    const pin = pinFor(e.name);
    e.x ??= pin.x;
    e.y ??= pin.y;
    delete e.placeId;
  } else {
    delete e.x;
    delete e.y;
    delete e.pin;
    delete e.mapId;
  }
  // Links only to things that are there (a map or place of the same world, characters that exist).
  if (e.mapId !== undefined && !get(db, "SELECT 1 AS x FROM oc_maps WHERE id = ? AND world_id IS ?", e.mapId, worldId)) delete e.mapId;
  if (e.placeId !== undefined && !get(db, "SELECT 1 AS x FROM world WHERE id = ? AND kind = 'place' AND world_id IS ?", e.placeId, worldId)) delete e.placeId;
  if (e.characterIds) {
    e.characterIds = e.characterIds.filter((id) => !!get(db, "SELECT 1 AS x FROM characters WHERE id = ?", id));
    if (!e.characterIds.length) delete e.characterIds;
  }
  return { ok: true, entry: e };
}
export function addWorld(db: DB, entry: z.input<typeof WorldEntry>, dryRun = false, worldId: number | null = null) {
  const w = worldEntry(db, entry, worldId);
  if (!w.ok) return { ok: false as const, problems: w.problems };
  if (dryRun) return { ok: true as const, id: 0, entry: w.entry, worldId };
  const now = Date.now();
  const res = run(db, "INSERT INTO world(ts, kind, json, world_id) VALUES (?,?,?,?)", now, w.entry.kind, JSON.stringify(w.entry), worldId);
  touchWorlds(db, [worldId], now);
  return { ok: true as const, id: Number(res.lastInsertRowid), entry: w.entry, worldId };
}
/** Changing an entry: the fields given replace the old ones (the same checks as adding). A null removes a field. */
export function updateWorld(db: DB, id: number, fields: Record<string, unknown>) {
  const r = get<{ json: string; world_id: number | null }>(db, "SELECT json, world_id FROM world WHERE id = ?", id);
  if (!r) return { ok: false as const, problems: ["not found"], missing: true };
  const merged: Record<string, unknown> = { ...JSON.parse(r.json), ...fields };
  for (const k of Object.keys(merged)) if (merged[k] === undefined || merged[k] === null) delete merged[k];
  const w = worldEntry(db, merged, r.world_id);
  if (!w.ok) return { ok: false as const, problems: w.problems };
  run(db, "UPDATE world SET kind = ?, json = ? WHERE id = ?", w.entry.kind, JSON.stringify(w.entry), id);
  touchWorlds(db, [r.world_id]);
  return { ok: true as const, id, entry: w.entry, worldId: r.world_id };
}
export function deleteWorld(db: DB, id: number) {
  const r = get<{ world_id: number | null }>(db, "SELECT world_id FROM world WHERE id = ?", id);
  const gone = run(db, "DELETE FROM world WHERE id = ?", id).changes > 0;
  if (gone) {
    touchWorlds(db, [r?.world_id]);
    // Events that happened there keep their words, without the link.
    for (const e of all<WorldRow>(db, "SELECT id, json, world_id FROM world WHERE kind = 'event' AND world_id IS ?", r?.world_id ?? null)) {
      const j = JSON.parse(e.json) as { placeId?: number };
      if (j.placeId === id) { delete j.placeId; run(db, "UPDATE world SET json = ? WHERE id = ?", JSON.stringify(j), e.id); }
    }
  }
  return gone;
}

// ── Keeping every place fictional ──────────────────────────────────────────────────────────
// sheetProblems already turns down personal details (postcodes, phone numbers, "I go to X
// School"). Place names and map labels are short, so they get a closer look too: a street
// address, a flat or house number, a school named the way real ones are ("St Mary's C of E
// Primary School"), or "my house" / "where I live" can't go on a map. Made-up schools
// ("Moonlight Academy", "The school") are fine.
const STREET = /\b\d{1,4}[a-z]?,?\s+(?:[A-Z][\w'-]*\s+){1,3}(?:Road|Rd|Street|St|Avenue|Ave|Lane|Ln|Drive|Dr|Close|Crescent|Way|Grove|Gardens|Court|Place|Terrace|Mews|Row)\b/i;
const FLAT = /\b(?:flat|apartment|apt|unit|house\s+number)\s+(?:no\.?\s*)?\d{1,4}\b/i;
const REAL_SCHOOL = /\b(?:[A-Z][\w'.-]*\s+){1,5}(?:Primary|Secondary|High|Grammar|Junior|Infant|Infants|Middle|Comprehensive|Community|Prep|Preparatory|C\s+of\s+E|CofE|CE|Catholic|RC)\s+(?:School|Academy|College)\b|\b(?:[A-Z][\w'.-]*\s+){1,4}(?:Academy\s+Trust|Sixth\s+Form\s+College)\b/;
const MINE = /\b(?:my|our)\s+(?:real\s+)?(?:house|home|school|street|road|flat|address|town|village|postcode)\b|\bwhere\s+i\s+(?:really\s+)?live\b|\bnear\s+(?:me|my\s+house)\b/i;
export function fictionalProblems(text: string): string[] {
  return STREET.test(text) || FLAT.test(text) || REAL_SCHOOL.test(text) || MINE.test(text) ? ["places stay made up: no real addresses or schools"] : [];
}

export function charactersForPrompt(db: DB, ids: number[]): string {
  const chars = ids.length ? ids.map((id) => getCharacter(db, id)).filter((c): c is Character => !!c) : [];
  return chars
    .map((c) => {
      const s = c.sheet;
      return `- ${s.name} (id ${c.id}): ${[s.species && `species: ${s.species}`, s.pronouns && `pronouns: ${s.pronouns}`, s.age && `age: ${s.age}`, s.look && `looks: ${s.look}`, s.traits?.length ? `traits: ${s.traits.join(", ")}` : "", s.catchphrase && `catchphrase: ${s.catchphrase}`, s.personality && `personality: ${s.personality}`, s.powers && `powers: ${s.powers}`, s.backstory && `backstory: ${s.backstory}`, s.palette.length ? `palette: ${s.palette.join(" ")}` : "", s.relationships.length ? `relationships: ${s.relationships.map((r) => `${r.kind} of ${r.with}${r.withId ? ` (id ${r.withId})` : ""}`).join(", ")}` : ""].filter(Boolean).join("; ")}`;
    })
    .join("\n");
}

export function ocWorkshopNote(_db: DB): string {
  return `You're in the OC workshop. Help build original characters by asking one good, specific question at a time
(look, personality, powers, backstory, likes, palette, theme song, relationships, their world). Save answers as you go
with save_character (merge only the fields that changed; put how they look in look_description so their 3D model matches). Friendships, rivalries and adventures are great; romance and
anything sexual are not, so steer away kindly. Offer to make sketches, palettes, comics or scenes on the desk with
start_desk_project and character_ids. In role-play scenes, you can voice the characters, but you stay an AI and the
same rules apply.
Her characters and worlds are in the OC index in your notes; get_character, get_world and search_oc give the details.
Each world has its own characters, places, events, groups and maps. With save_character and add_to_world, say which world
(by name); when she has more than one and it isn't clear which she means, ask her first. Places go on that world's map
(give x and y) and events on its timeline (give a when).`;
}
