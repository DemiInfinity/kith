// Little comments while she creates: while she's busy in the OC workshop, the Pip builder, a map,
// Study, Art, Stories or Languages, the app reports small, meaningful events (a character saved, a
// new tail, a pin on the map, a quiz score; never keystrokes or what she typed) and, now and then,
// the companion says something light about it in a speech bubble from its header picture.
//
// The rules (decideRemark):
//   - Usually nothing. At most one every few minutes and a handful a day (her setting picks how
//     many, under the server's ceilings in config.remarks). Off means off.
//   - Never in quiet hours, never while the energy is resting, never while a chat reply is pending,
//     and never twice about the same thing (in a day).
//   - Mostly free local lines, picked deterministically from the events and her OC data (names);
//     sometimes a model line from the small model, on the desk's budget ("remark" in the ledger),
//     with prompt caching. A model line has to pass the fixed rules and the output safety check;
//     if it fails, or the check can't run, the companion says nothing.
//   - Ephemeral: a remark is never added to chat history or memory and never reported to the
//     parent. Only a daily count is kept (and which topics it has commented on today, as keys made
//     of ids and part names, so it doesn't repeat itself). If she taps the bubble to answer, the
//     remark's words are held in memory for that one chat turn only.

import crypto from "node:crypto";
import { z } from "zod";
import type { DB } from "../db.js";
import { get, run } from "../db.js";
import { config } from "../config.js";
import { loadParentSettings, loadProfile, type CompanionProfile } from "../settings.js";
import { inQuietHours, localDate } from "../budget/time.js";
import { callJson, type LLM } from "../llm.js";
import type { SafetyChecker } from "../safety/check.js";
import { checkOutputRules, isGuiltTrip } from "../safety/rules.js";
import { getCharacter } from "../desk/oc.js";
import { getMap, getWorld, ocIndex } from "../desk/ocWorlds.js";
import { getStory } from "../study/story.js";
import { getSubject } from "../study/study.js";
import { anyTurnPending } from "./threadLock.js";
import type { PowerMode } from "../budget/budget.js";

const MIN = 60_000;

// ── What the app sends ──────────────────────────────────────────────────────────────────────

export const REMARK_SCREENS = ["oc", "pip", "map", "study", "art", "stories", "languages"] as const;
export type RemarkScreen = (typeof REMARK_SCREENS)[number];
export const REMARK_KINDS = [
  "oc.created", "oc.saved", "oc.renamed", "oc.world", "oc.look", "oc.relationship", "oc.timeline",
  "map.pin", "map.region", "map.path", "map.renamed",
  "study.flashcards", "study.quiz", "lang.flashcards", "art.piece", "story.chapter", "idle",
] as const;
export type RemarkKind = (typeof REMARK_KINDS)[number];
/** Look parts, by category only (never the colours or the exact piece). */
export const LOOK_PARTS = ["hair", "tail", "ears", "eyes", "face", "outfit", "hat", "accessories", "colours", "body", "sticker"] as const;
export type LookPart = (typeof LOOK_PARTS)[number];

const id = z.number().int().positive().max(1e9);
export const RemarkEvent = z.object({
  kind: z.enum(REMARK_KINDS),
  part: z.enum(LOOK_PARTS).optional(),
  characterId: id.optional(),
  worldId: id.optional(),
  mapId: id.optional(),
  storyId: id.optional(),
  subjectId: id.optional(),
  /** A count or score (cards done, marks got), and what it's out of. */
  n: z.number().int().min(0).max(1000).optional(),
  of: z.number().int().min(0).max(1000).optional(),
}).strict();
export type RemarkEvent = z.infer<typeof RemarkEvent>;
export const RemarkBody = z.object({ screen: z.enum(REMARK_SCREENS), events: z.array(RemarkEvent).min(1).max(12) }).strict();
export type RemarkBody = z.infer<typeof RemarkBody>;

export const REMARK_GESTURES = ["nod", "thumbsup", "clap", "cheer", "think", "peek"] as const;
export type RemarkGesture = (typeof REMARK_GESTURES)[number];
export interface Remark { id: string; text: string; mood: "happy" | "thinking"; gesture: RemarkGesture | null; source: "local" | "model" }

// ── Her setting, and the limits ─────────────────────────────────────────────────────────────

export type RemarkLevel = CompanionProfile["remarks"];
export interface RemarkLimits { gapMs: number; perDay: number; chance: number; modelShare: number }
/** "Chatty" gets the server's ceilings; "Now and then" twice the gap and two thirds of the day's. */
export function remarkLimits(level: RemarkLevel): RemarkLimits {
  const gap = config.remarks.minGapSeconds * 1000;
  const max = config.remarks.maxPerDay;
  if (level === "off") return { gapMs: Infinity, perDay: 0, chance: 0, modelShare: 0 };
  if (level === "chatty") return { gapMs: gap, perDay: max, chance: 0.7, modelShare: 0.35 };
  return { gapMs: gap * 2, perDay: Math.floor((max * 2) / 3), chance: 0.4, modelShare: 0.25 };
}

// ── The day's count (the only thing kept) ───────────────────────────────────────────────────

interface DayState { day: string; count: number; lastTs: number; said: string[] }
const KEY = "remarks_day";
export function remarkState(db: DB, now = Date.now()): DayState {
  const day = localDate(now, config.timezone);
  const row = get<{ json: string }>(db, "SELECT json FROM settings WHERE key = ?", KEY);
  const s = row ? (JSON.parse(row.json) as DayState) : null;
  // A new day starts the count again (the last time still counts for the gap).
  return s && s.day === day ? s : { day, count: 0, lastTs: s?.lastTs ?? 0, said: [] };
}
function saveState(db: DB, s: DayState) {
  run(db, "INSERT INTO settings(key, json) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json", KEY, JSON.stringify({ ...s, said: s.said.slice(-80) }));
}
/** For her settings and the parent view: her setting, today's count and the limits. */
export function remarkStatus(db: DB, now = Date.now()) {
  const level = loadProfile(db).remarks;
  const l = remarkLimits(level);
  return { level, today: remarkState(db, now).count, perDay: l.perDay, gapMinutes: Number.isFinite(l.gapMs) ? Math.round(l.gapMs / MIN) : null };
}

// ── Remarks she's answering (memory only, one chat turn each) ───────────────────────────────

const recent = new Map<string, { text: string; ts: number }>();
function hold(text: string, now: number): string {
  const rid = crypto.randomBytes(9).toString("base64url");
  recent.set(rid, { text, ts: now });
  for (const [k, v] of recent) if (now - v.ts > 60 * MIN || recent.size > 20) recent.delete(k);
  return rid;
}
/** The remark she tapped to answer, once (then it's gone). Null when it's unknown or over an hour old. */
export function takeRemark(rid: string | undefined, now = Date.now()): string | null {
  if (!rid) return null;
  const r = recent.get(rid);
  recent.delete(rid);
  return r && now - r.ts <= 60 * MIN ? r.text : null;
}
export function remarkNote(text: string | null): string {
  return text
    ? `She's answering a little comment you made from your picture while she was busy: “${text}”. Pick it up naturally if her message is about it; it's fine if it isn't.`
    : "";
}

// ── Topics: what an event is about, and what's worth a word ─────────────────────────────────

/** Most worth a word first. */
const PRIORITY: RemarkKind[] = [
  "oc.created", "oc.renamed", "oc.world", "oc.relationship", "oc.timeline", "map.renamed", "map.pin", "map.region", "map.path",
  "oc.look", "study.quiz", "study.flashcards", "lang.flashcards", "story.chapter", "art.piece", "oc.saved", "idle",
];
/** What "the same thing" means, for never saying it twice in a day. */
export function topicKey(screen: RemarkScreen, e: RemarkEvent): string {
  switch (e.kind) {
    case "oc.look": return `look:${e.part ?? "?"}:${e.characterId ?? screen}`;
    case "oc.created": case "oc.saved": case "oc.renamed": case "oc.relationship": return `${e.kind}:${e.characterId ?? 0}`;
    case "oc.world": return `oc.world:${e.characterId ?? 0}:${e.worldId ?? 0}`;
    case "oc.timeline": return `oc.timeline:${e.worldId ?? 0}`;
    case "map.pin": case "map.region": case "map.path": case "map.renamed": return `${e.kind}:${e.mapId ?? e.worldId ?? 0}`;
    case "study.quiz": case "study.flashcards": return `${e.kind}:${e.subjectId ?? 0}`;
    case "story.chapter": return `story:${e.storyId ?? 0}`;
    default: return `${e.kind}:${screen}`;
  }
}
export function pickTopic(screen: RemarkScreen, events: RemarkEvent[], said: string[]): RemarkEvent | null {
  const fresh = events.filter((e) => !said.includes(topicKey(screen, e)) && worthIt(e));
  fresh.sort((a, b) => PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind));
  return fresh[0] ?? null;
}
/** A score or a session only counts with something in it. */
function worthIt(e: RemarkEvent): boolean {
  if (e.kind === "study.quiz") return typeof e.n === "number" && typeof e.of === "number" && e.of > 0;
  if (e.kind === "study.flashcards" || e.kind === "lang.flashcards") return (e.n ?? 0) >= 3;
  if (e.kind === "oc.look") return !!e.part && e.part !== "body";
  return true;
}

// ── Names, from her own data (already checked when she saved it) ────────────────────────────

const clean = (s: string | undefined | null, max = 30) => (s ?? "").replace(/[\r\n<>{}[\]`]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
export interface Facts { name: string; world: string; map: string; story: string; subject: string; rel: { kind: string; with: string } | null }
export function factsFor(db: DB, e: RemarkEvent): Facts {
  const c = e.characterId ? getCharacter(db, e.characterId) : null;
  const w = e.worldId ? getWorld(db, e.worldId) : c?.homeWorldId ? getWorld(db, c.homeWorldId) : null;
  const m = e.mapId ? getMap(db, e.mapId) : null;
  const s = e.storyId ? getStory(db, e.storyId) : null;
  const sub = e.subjectId ? getSubject(db, e.subjectId) : null;
  const r = c?.sheet.relationships.at(-1);
  return {
    name: clean(c?.sheet.name), world: clean(w?.name), map: clean(m?.name), story: clean(s?.title, 40),
    subject: clean(sub?.subject.name), rel: r ? { kind: r.kind, with: clean(r.with) } : null,
  };
}

// ── Local lines (free) ──────────────────────────────────────────────────────────────────────

type Line = (f: Facts, e: RemarkEvent) => string | null;
const PART_WORD: Record<LookPart, string> = {
  hair: "hair", tail: "tail", ears: "ears", eyes: "eyes", face: "face", outfit: "outfit", hat: "hat", accessories: "accessories",
  colours: "colours", body: "shape", sticker: "sticker",
};
const isPlural = (p: LookPart) => ["ears", "eyes", "accessories", "colours"].includes(p);
const LINES: Record<RemarkKind, Line[]> = {
  "oc.created": [
    (f) => f.name ? `A new character! Hello, ${f.name}. 👋` : "Ooh, someone new!",
    (f) => f.name ? `${f.name} has arrived. I like them already.` : "A brand-new character. Exciting!",
  ],
  "oc.renamed": [
    (f) => f.name ? `${f.name}. Good name, that.` : null,
    (f) => f.name ? `Ooh, ${f.name}. It suits them.` : null,
  ],
  "oc.saved": [
    (f) => f.name ? `${f.name}’s coming along nicely.` : "Looking good!",
    (f) => f.name ? `Saved! ${f.name} looks great.` : null,
  ],
  "oc.world": [
    (f) => f.name && f.world ? `${f.name} in ${f.world}? I can see it.` : null,
    (f) => f.world ? `${f.world} just got a new face.` : null,
  ],
  "oc.look": [
    (f, e) => e.part ? `Ooh, ${isPlural(e.part) ? "new" : "a new"} ${PART_WORD[e.part]}.${f.name ? ` Very ${f.name}.` : ""}` : null,
    (f, e) => e.part ? `${f.name ? `${f.name}’s` : "That"} ${PART_WORD[e.part]} ${isPlural(e.part) ? "look" : "looks"} great.` : null,
    (_f, e) => e.part === "tail" ? "That tail has serious swish potential." : e.part === "hat" ? "Excellent hat choice." : e.part === "hair" ? "Great hair day for them!" : null,
  ],
  "oc.relationship": [
    (f) => f.name && f.rel?.with ? `${f.name} and ${f.rel.with}: ${f.rel.kind}s? Ooh, story potential.` : null,
    (f) => f.rel ? `A ${f.rel.kind}! The plot thickens.` : null,
  ],
  "oc.timeline": [
    (f) => f.world ? `Another moment in ${f.world}’s history.` : "Ooh, the timeline grows.",
    () => "History in the making. Literally.",
  ],
  "map.pin": [
    (f) => f.map ? `${f.map} is coming on!` : "That map’s coming on!",
    () => "A new place on the map. I wonder who lives there.",
  ],
  "map.region": [
    (f) => f.map ? `${f.map} just got bigger.` : "Ooh, a new region.",
    () => "New land! Very cartographer of you.",
  ],
  "map.path": [
    () => "A new path. I wonder where it leads.",
    (f) => f.map ? `Roads on ${f.map}! Travel’s sorted.` : null,
  ],
  "map.renamed": [
    (f) => f.map ? `${f.map}. Great name for a map.` : null,
  ],
  "study.quiz": [
    (_f, e) => e.of && e.n !== undefined ? (e.n / e.of >= 0.7 ? `${e.n} out of ${e.of}! Nice.` : `${e.n} out of ${e.of}: every go helps.`) : null,
    (_f, e) => e.of && e.n !== undefined && e.n / e.of >= 0.7 ? "Ooh, nice marks." : null,
  ],
  "study.flashcards": [
    (_f, e) => `${e.n} cards done. Nice flashcard streak!`,
    () => "Flashcards done! Nice one.",
  ],
  "lang.flashcards": [
    (_f, e) => `${e.n} cards done. Nice practice!`,
    () => "Cards done. Nice one!",
  ],
  "story.chapter": [
    (f) => f.story ? `A new part of ${f.story}! Ooh.` : "A new chapter! Ooh.",
    () => "The story grows. I want to know what happens next.",
  ],
  "art.piece": [
    () => "Another one in the sketchbook. Love that.",
    () => "Ooh, a new piece. Nice work.",
  ],
  idle: [
    () => "Take your time. Good ideas like a slow simmer.",
    () => "Just here enjoying the view. 🙂",
  ],
};
const hashOf = (s: string) => crypto.createHash("sha256").update(s).digest().readUInt32BE(0);
/** The local line for an event: picked deterministically from the event, the day and her data. */
export function localLine(e: RemarkEvent, f: Facts, seed: string): string | null {
  const lines = LINES[e.kind].map((l) => l(f, e)).filter((s): s is string => !!s);
  if (!lines.length) return null;
  return lines[hashOf(seed) % lines.length];
}

const GESTURE_FOR: Partial<Record<RemarkKind, RemarkGesture>> = {
  "oc.created": "cheer", "oc.renamed": "nod", "oc.saved": "thumbsup", "oc.world": "nod", "oc.look": "thumbsup", "oc.relationship": "peek",
  "oc.timeline": "nod", "map.pin": "thumbsup", "map.region": "nod", "map.path": "nod", "map.renamed": "nod", "study.flashcards": "clap",
  "lang.flashcards": "clap", "art.piece": "clap", "story.chapter": "peek", idle: "think",
};
function gestureFor(e: RemarkEvent): RemarkGesture | null {
  if (e.kind === "study.quiz") return e.of && (e.n ?? 0) / e.of >= 0.7 ? "clap" : "nod";
  return GESTURE_FOR[e.kind] ?? null;
}

// ── Model lines (sometimes) ─────────────────────────────────────────────────────────────────

const SCREEN_WORDS: Record<RemarkScreen, string> = {
  oc: "the OC workshop (her original characters)", pip: "the builder for your own 3D look", map: "the map editor for one of her OC worlds",
  study: "Study (revision)", art: "Art", stories: "Stories (writing with a friend)", languages: "Languages",
};
/** What happened, in plain words for the model (names from her data, as data). */
export function eventWords(e: RemarkEvent, f: Facts): string {
  // An unnamed (or unsaved) character: the model mustn't guess one of her others.
  const who = f.name || "one of her characters (which one isn't known: don't name or guess them)";
  switch (e.kind) {
    case "oc.created": return `made a new character${f.name ? ` called ${f.name}` : ""}`;
    case "oc.renamed": return `renamed a character to ${who}`;
    case "oc.saved": return `saved ${who}`;
    case "oc.world": return `put ${who} in the world ${f.world || "(unnamed)"}`;
    case "oc.look": return e.characterId || f.name ? `changed the ${e.part ? PART_WORD[e.part] : "look"} of ${who}` : `changed the ${e.part ? PART_WORD[e.part] : "look"} (of the character or look she's building; don't guess a name)`;
    case "oc.relationship": return `gave ${who} a ${f.rel?.kind ?? "relationship"}${f.rel?.with ? ` (${f.rel.with})` : ""}`;
    case "oc.timeline": return `added an event to ${f.world || "a world"}'s timeline`;
    case "map.pin": return `put a new place on the map${f.map ? ` ${f.map}` : ""}`;
    case "map.region": return `drew a new region on the map${f.map ? ` ${f.map}` : ""}`;
    case "map.path": return `drew a new path on the map${f.map ? ` ${f.map}` : ""}`;
    case "map.renamed": return `named a map ${f.map || ""}`.trim();
    case "study.quiz": return `got ${e.n} out of ${e.of} on a practice question${f.subject ? ` (${f.subject})` : ""}`;
    case "study.flashcards": return `finished a flashcard session (${e.n} cards)`;
    case "lang.flashcards": return `finished a language flashcard session (${e.n} cards)`;
    case "story.chapter": return `added a new part to the story${f.story ? ` ${f.story}` : ""}`;
    case "art.piece": return "logged a new piece in her sketchbook";
    case "idle": return "has been quietly working on this for a while";
  }
}

export function remarkSystem(p: CompanionProfile, index: string): string {
  return `You are ${p.name}, a friendly AI companion (an AI, not a person) for a teenager, 13 to 15, in the UK. She's busy in the Kith app and you're watching from your little picture at the top of the screen. Write ONE tiny, warm, in-character remark about what she just did, like a friend glancing over: under 15 words, British English, plain text, at most one emoji.
Rules:
- Comment on the thing itself. Never ask her to come and chat, never pull her away from what she's doing, never suggest a break, homework or revision, never nag, never guilt or neediness ("I missed you").
- A question is fine only if it needs no answer.
- Her characters are her own fiction: friendships, rivalries and adventures yes; never romance, crushes or dating, nothing scary.
- No personal details, no real people or places.
- If nothing light and natural comes to mind, return an empty text.
Your traits: ${p.traits.join(", ") || "warm"}.${p.silly >= 67 ? " You're silly and playful (kindly)." : p.silly < 34 ? " You're calm and steady." : ""}
${index}`;
}
const SCHEMA = { type: "object", additionalProperties: false, required: ["text"], properties: { text: { type: "string" } } };

async function modelLine(deps: RemarkDeps, p: CompanionProfile, screen: RemarkScreen, e: RemarkEvent, f: Facts): Promise<string | null> {
  const prompt = `Where: ${SCREEN_WORDS[screen]}.\nJust now she ${eventWords(e, f)}.`;
  const r = await callJson<{ text: string }>(deps.llm, {
    bucket: "desk", kind: "remark",
    params: {
      model: config.anthropic.lowModel, max_tokens: 80, output_config: { effort: "low" },
      // The rules and her OC index are the same every time: cached.
      system: [{ type: "text", text: remarkSystem(p, ocIndex(deps.db)), cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: prompt }],
    } as never,
    schema: SCHEMA,
    parse: (v) => z.object({ text: z.string() }).parse(v),
  });
  const text = r.text.replace(/\s+/g, " ").trim().slice(0, 140);
  if (!text) return null;
  if (!lineOk(text)) return null;
  // The output check (fail closed: a check that can't run says no).
  const v = await deps.safety.checkOutput(text, prompt, "desk").catch(() => ({ ok: false }));
  return v.ok ? text : null;
}

/** The fixed rules every remark passes (local and model): no guilt, no "come and chat", no nagging. */
export function lineOk(text: string): boolean {
  if (checkOutputRules(text).length || isGuiltTrip(text)) return false;
  if (/\b(come (and )?(chat|talk)|talk to me|chat with me|(take|have) a break|homework|revis(e|ion)|you should|don'?t forget|girlfriend|boyfriend|crush|dating|in love|kiss)/i.test(text)) return false;
  return text.length <= 160;
}

// ── The decision ────────────────────────────────────────────────────────────────────────────

export interface RemarkDeps {
  db: DB; llm: LLM; safety: SafetyChecker;
  energyMode: () => PowerMode;
  deskCanWork: () => boolean;
  /** 0 ≤ x < 1: whether to speak at all, then whether to ask the model. Injected for tests. */
  rand?: (what: "speak" | "model") => number;
}
export type Silence = { said: false; why: "off" | "quiet hours" | "resting" | "chatting" | "too soon" | "enough today" | "nothing new" | "not now" | "held back" | "busy" };
let thinking = false;

/** Maybe a remark about what she just did (usually not). */
export async function decideRemark(deps: RemarkDeps, body: RemarkBody, now = Date.now()): Promise<{ said: true; remark: Remark } | Silence> {
  const { db } = deps;
  const rand = deps.rand ?? (() => Math.random());
  const profile = loadProfile(db);
  const limits = remarkLimits(profile.remarks);
  if (profile.remarks === "off" || limits.perDay === 0) return { said: false, why: "off" };
  if (inQuietHours(now, config.timezone, loadParentSettings(db).quietHours)) return { said: false, why: "quiet hours" };
  if (deps.energyMode() === "resting") return { said: false, why: "resting" };
  if (anyTurnPending()) return { said: false, why: "chatting" };
  if (thinking) return { said: false, why: "busy" };
  const state = remarkState(db, now);
  if (state.count >= limits.perDay) return { said: false, why: "enough today" };
  if (now - state.lastTs < limits.gapMs) return { said: false, why: "too soon" };
  const e = pickTopic(body.screen, body.events, state.said);
  if (!e) return { said: false, why: "nothing new" };
  // Often nothing, and idling even less often.
  if (rand("speak") >= (e.kind === "idle" ? limits.chance / 2 : limits.chance)) return { said: false, why: "not now" };

  const key = topicKey(body.screen, e);
  const f = factsFor(db, e);
  const useModel = deps.llm.available && deps.deskCanWork() && rand("model") < limits.modelShare;
  let text: string | null = null;
  let source: Remark["source"] = "local";
  if (useModel) {
    thinking = true;
    // Tried counts for the gap (so a failing model isn't asked again straight away), but not for the day.
    saveState(db, { ...state, lastTs: now });
    try {
      text = await modelLine(deps, profile, body.screen, e, f);
      source = "model";
    } catch (err) {
      console.warn("[remarks] the model line didn't come", (err as Error).message);
      text = null;
    } finally { thinking = false; }
    // Silence if it failed or was held back: no fallback, nothing logged but the gap.
    if (!text || anyTurnPending()) return { said: false, why: "held back" };
  } else {
    text = localLine(e, f, `${key}|${state.day}|${state.count}`);
    if (!text || !lineOk(text)) return { said: false, why: "held back" };
  }
  saveState(db, { day: state.day, count: state.count + 1, lastTs: now, said: [...state.said, key] });
  return { said: true, remark: { id: hold(text, now), text, mood: e.kind === "idle" ? "thinking" : "happy", gesture: gestureFor(e), source } };
}

/** For tests: forget the remarks held for answering. */
export function _resetRemarks() { recent.clear(); thinking = false; }
