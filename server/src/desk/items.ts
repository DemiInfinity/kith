// Structured desk items (docs/desk-items.md): the interactive things Pip makes (quizzes,
// flashcards, timers, timelines, slides, adventures, comics, posters, cards, palettes and the
// small games) are stored as JSON content, not pages with scripts. The rules live in the apps
// (client/src/lib/deskItems.ts, desktop/core/src/desk_items.rs); the item is only the content.
// Each kind has one schema, built once here as both the JSON schema Pip fills (structured
// outputs) and the zod parser that checks it and applies the caps.

import { z } from "zod";
import { visibleText } from "../safety/chunks.js";

/** The version of the stored shape, `{"type": kind, "v": 1, …}`. */
export const ITEM_VERSION = 1;

interface F { json: Record<string, unknown>; zod: z.ZodType }
const str = (max: number): F => ({ json: { type: "string" }, zod: z.string().transform((s) => s.trim().slice(0, max)) });
const int = (min: number, max: number): F => ({ json: { type: "integer" }, zod: z.number().transform((n) => Math.max(min, Math.min(max, Math.round(n)))) });
const bool: F = { json: { type: "boolean" }, zod: z.boolean() };
const oneOf = (vals: readonly [string, ...string[]]): F => ({ json: { type: "string", enum: [...vals] }, zod: z.enum(vals) });
const arr = (item: F, max: number): F => ({ json: { type: "array", items: item.json }, zod: z.array(item.zod).transform((a) => a.slice(0, max)) });
const obj = (fields: Record<string, F>): F => ({
  json: { type: "object", additionalProperties: false, required: Object.keys(fields), properties: Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.json])) },
  zod: z.object(Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.zod]))),
});

/** Caps: longer text is cut, extra entries dropped. */
export const CAPS = { svg: 20_000, md: 4_000, questions: 30, cards: 60, events: 40, slides: 30, nodes: 40, panels: 12, swatches: 16, words: 12, pairs: 10, statements: 20 } as const;
const SVG = str(CAPS.svg);
const MD = str(CAPS.md);

export const GAMES = ["memory", "wordsearch", "wordguess", "sort", "truefalse"] as const;
export type GameTemplate = (typeof GAMES)[number];

const gameFields = {
  template: oneOf(GAMES), intro: str(400),
  pairs: arr(obj({ a: str(80), b: str(80) }), CAPS.pairs),
  words: arr(obj({ word: str(14), hint: str(200) }), CAPS.words),
  buckets: arr(obj({ name: str(60), items: arr(str(80), 8) }), 4),
  statements: arr(obj({ text: str(300), answer: bool, explain: str(500) }), CAPS.statements),
};

const DATA = {
  quiz: obj({ intro: str(400), questions: arr(obj({ q: str(300), choices: arr(str(160), 6), answer: int(0, 5), explain: str(500) }), CAPS.questions) }),
  flashcards: obj({ cards: arr(obj({ front: str(300), back: str(600) }), CAPS.cards) }),
  timer: obj({ phases: arr(obj({ label: str(60), minutes: int(1, 90), kind: oneOf(["focus", "break"]) }), 8), rounds: int(1, 8), tip: str(300) }),
  timeline: obj({ events: arr(obj({ when: str(60), what: str(200), detail: str(600) }), CAPS.events) }),
  slides: obj({ slides: arr(obj({ title: str(120), body: MD, svg: SVG }), CAPS.slides) }),
  adventure: obj({ start: str(40), nodes: arr(obj({ id: str(40), text: MD, choices: arr(obj({ label: str(160), to: str(40) }), 4) }), CAPS.nodes) }),
  comic: obj({ panels: arr(obj({ svg: SVG, caption: str(300), bubbles: arr(obj({ who: str(40), text: str(240) }), 4) }), CAPS.panels) }),
  poster: obj({ headline: str(120), tagline: str(200), body: MD, points: arr(str(200), 8), svg: SVG }),
  card: obj({ front: str(160), svg: SVG, message: MD, from: str(80) }),
  palette: obj({ swatches: arr(obj({ name: str(60), hex: str(9), note: str(200) }), CAPS.swatches) }),
  game: obj(gameFields),
} as const;
export type StructuredKind = keyof typeof DATA;
export const STRUCTURED_KINDS = Object.keys(DATA) as StructuredKind[];
export const isStructured = (kind: string): kind is StructuredKind => Object.hasOwn(DATA, kind);

/** What Pip is asked to fill in, per kind (the schema says the shape; this says what goes where). */
export const GUIDE: Record<StructuredKind, string> = {
  quiz: "questions: each with q, 2–6 choices, answer (the index of the right choice, from 0) and a short, kind explain line. intro: one line before it starts.",
  flashcards: "cards: front (a prompt or word) and back (the answer). Short.",
  timer: "phases: a focus/break cycle, e.g. Focus 25 (kind focus) then Break 5 (kind break); rounds: how many times the cycle repeats; tip: one encouraging line.",
  timeline: "events in order: when (a date or label), what (a short headline), detail (a sentence or two).",
  slides: "slides: title and body (Markdown: short bullet points). svg: an optional simple picture for the slide (or \"\").",
  adventure: "nodes: id (short, like \"start\" or \"cave\"), text (Markdown, a short scene) and 1–3 choices (label and to: another node's id). A node with no choices is an ending; have at least two endings, all gentle. start: the first node's id.",
  comic: "panels: svg (the panel's picture, no words in it), caption (narration, or \"\") and bubbles (who speaks and what they say).",
  poster: "headline, tagline, body (Markdown), up to 8 short points, svg (a simple picture, or \"\").",
  card: "front (the words on the front), svg (a simple picture for the front, or \"\"), message (the inside, Markdown) and from (who it's from).",
  palette: "swatches: 2–16, each with a name, hex (#RRGGBB) and a short note on how to use it.",
  game: `template: one of ${GAMES.join(", ")}. Fill only that template's list and leave the others empty:
memory: pairs (a and b match, e.g. a word and its meaning; 3–10 pairs);
wordsearch: words (single words, letters only, 3–12 letters, up to 12; hint is a clue or "");
wordguess: words to guess letter by letter (letters and spaces), each with a hint;
sort: 2–4 buckets, each with a name and the items that belong in it;
truefalse: statements, each with answer (true or false) and explain.
intro: one line saying how to play.`,
};

export const JSON_RULES = `This item is drawn by the Kith apps themselves, so you only write its content, as data:
no HTML, no CSS and no scripts. Text fields are plain words; fields called body, text or message may use Markdown.
For an svg field: one <svg> element with a viewBox, flat friendly shapes, no text-heavy labels, no scripts,
no event handlers, no <image>, no <foreignObject> and no external references; or "" for none.
Return JSON: title (short), summary (one short line for the desk, e.g. "10 questions"), and data (the content).`;

/** The JSON schema for Pip's answer: title, summary and the kind's data. */
export function outSchema(kind: StructuredKind) {
  return { type: "object", additionalProperties: false, required: ["title", "summary", "data"], properties: { title: { type: "string" }, summary: { type: "string" }, data: DATA[kind].json } };
}

export class ItemError extends Error {}

export interface Made { title: string; summary: string; data: Record<string, unknown> & { type: StructuredKind; v: number } }

/** Checks and caps Pip's answer, drops what can't work, and throws if nothing usable is left. */
export function parseOut(kind: StructuredKind, x: unknown, rand = Math.random): Made {
  const o = z.object({ title: z.string(), summary: z.string(), data: z.unknown() }).parse(x);
  return { title: o.title.trim().slice(0, 80), summary: o.summary.trim().slice(0, 120), data: normalise(kind, DATA[kind].zod.parse(o.data) as Record<string, unknown>, rand) };
}

/** Reads a stored item back (an edit starts from it). */
export function parseStored(content: string): Made["data"] | null {
  try {
    const j = JSON.parse(content) as { type?: string };
    if (!j || typeof j.type !== "string" || !isStructured(j.type)) return null;
    return j as Made["data"];
  } catch {
    return null;
  }
}

/** A drawing inside an item: kept only if it's a plain <svg> with nothing that could run or reach out. */
export function cleanSvg(svg: string): string {
  const s = svg.trim();
  if (!s) return "";
  if (!/^(<\?xml[^>]*>\s*)?<svg\b/i.test(s) || !/<\/svg>\s*$/i.test(s)) return "";
  if (/<\s*(script|foreignObject|image|iframe|object|embed|use\b[^>]*href\s*=\s*["']?(?!#))|\bon[a-z]+\s*=|javascript:|@import|<!ENTITY/i.test(s)) return "";
  if (/\b(?:href|src)\s*=\s*["']?\s*(?!#)[^"'\s>]/i.test(s)) return "";
  if (/url\(\s*["']?\s*(?!#)/i.test(s)) return "";
  return s;
}

const need = (ok: boolean, what: string) => {
  if (!ok) throw new ItemError(`It came back without ${what}.`);
};
const LETTERS = /^[A-Z]+$/;

function normalise(kind: StructuredKind, d: Record<string, unknown>, rand: () => number): Made["data"] {
  // biome-ignore lint/suspicious/noExplicitAny: the shapes were checked by zod just above.
  const x = d as any;
  switch (kind) {
    case "quiz":
      x.questions = x.questions.filter((q: { q: string; choices: string[]; answer: number }) => q.q && q.choices.length >= 2 && q.choices.every(Boolean) && q.answer < q.choices.length);
      need(x.questions.length > 0, "any questions");
      break;
    case "flashcards":
      x.cards = x.cards.filter((c: { front: string; back: string }) => c.front && c.back);
      need(x.cards.length > 0, "any cards");
      break;
    case "timer":
      x.phases = x.phases.filter((p: { label: string }) => p.label);
      if (!x.phases.length) x.phases = [{ label: "Focus", minutes: 25, kind: "focus" }, { label: "Break", minutes: 5, kind: "break" }];
      break;
    case "timeline":
      x.events = x.events.filter((e: { what: string }) => e.what);
      need(x.events.length > 0, "any events");
      break;
    case "slides":
      for (const s of x.slides) s.svg = cleanSvg(s.svg);
      x.slides = x.slides.filter((s: { title: string; body: string }) => s.title || s.body);
      need(x.slides.length > 0, "any slides");
      break;
    case "adventure": {
      const seen = new Set<string>();
      x.nodes = x.nodes.filter((n: { id: string; text: string }) => n.id && n.text && !seen.has(n.id) && seen.add(n.id));
      for (const n of x.nodes) n.choices = n.choices.filter((c: { label: string; to: string }) => c.label && seen.has(c.to) && c.to !== n.id);
      need(x.nodes.length >= 2, "enough of the story");
      if (!seen.has(x.start)) x.start = x.nodes[0].id;
      break;
    }
    case "comic":
      for (const p of x.panels) p.svg = cleanSvg(p.svg);
      x.panels = x.panels.filter((p: { svg: string; caption: string; bubbles: unknown[] }) => p.svg || p.caption || p.bubbles.length);
      need(x.panels.length > 0, "any panels");
      break;
    case "poster":
      x.svg = cleanSvg(x.svg);
      x.points = x.points.filter(Boolean);
      need(Boolean(x.headline), "a headline");
      break;
    case "card":
      x.svg = cleanSvg(x.svg);
      need(Boolean(x.front || x.message), "any words");
      break;
    case "palette":
      x.swatches = x.swatches.map((s: { hex: string }) => ({ ...s, hex: hex(s.hex) })).filter((s: { hex: string; name: string }) => s.hex && s.name);
      need(x.swatches.length >= 2, "enough colours");
      break;
    case "game": {
      const t = x.template as GameTemplate;
      const keep = { memory: "pairs", wordsearch: "words", wordguess: "words", sort: "buckets", truefalse: "statements" }[t];
      for (const k of ["pairs", "words", "buckets", "statements"]) if (k !== keep) x[k] = [];
      x.grid = [];
      if (t === "memory") {
        x.pairs = x.pairs.filter((p: { a: string; b: string }) => p.a && p.b);
        need(x.pairs.length >= 3, "enough pairs");
      } else if (t === "wordsearch") {
        x.words = x.words.map((w: { word: string; hint: string }) => ({ ...w, word: w.word.toUpperCase().replace(/[^A-Z]/g, "") })).filter((w: { word: string }) => w.word.length >= 3 && w.word.length <= 12 && LETTERS.test(w.word));
        const { grid, placed } = wordSearch(x.words.map((w: { word: string }) => w.word), rand);
        x.words = x.words.filter((w: { word: string }) => placed.has(w.word));
        x.grid = grid;
        need(x.words.length >= 3, "enough words");
      } else if (t === "wordguess") {
        x.words = x.words.map((w: { word: string; hint: string }) => ({ ...w, word: w.word.toUpperCase().replace(/[^A-Z ]/g, "").replace(/\s+/g, " ").trim() })).filter((w: { word: string }) => /[A-Z]/.test(w.word));
        need(x.words.length > 0, "any words");
      } else if (t === "sort") {
        x.buckets = x.buckets.map((b: { name: string; items: string[] }) => ({ ...b, items: b.items.filter(Boolean) })).filter((b: { name: string; items: string[] }) => b.name && b.items.length);
        need(x.buckets.length >= 2, "enough groups");
      } else {
        x.statements = x.statements.filter((s: { text: string }) => s.text);
        need(x.statements.length > 0, "any statements");
      }
      break;
    }
  }
  return { type: kind, v: ITEM_VERSION, ...x };
}

function hex(s: string): string {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s.trim());
  if (!m) return "";
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return `#${h.toUpperCase()}`;
}

/**
 * A word search grid, made here (not by the model): each word goes right, down or diagonally
 * down-right where it fits; the rest is random letters. Words that don't fit are left out.
 */
export function wordSearch(words: string[], rand = Math.random): { grid: string[]; placed: Set<string> } {
  const size = Math.min(14, Math.max(8, ...words.map((w) => w.length + 2)));
  const g: string[][] = Array.from({ length: size }, () => Array(size).fill(""));
  const dirs = [[0, 1], [1, 0], [1, 1]];
  const placed = new Set<string>();
  for (const w of [...words].sort((a, b) => b.length - a.length)) {
    for (let tries = 0; tries < 300 && !placed.has(w); tries++) {
      const [dr, dc] = dirs[Math.floor(rand() * dirs.length)];
      const r0 = Math.floor(rand() * (size - dr * (w.length - 1)));
      const c0 = Math.floor(rand() * (size - dc * (w.length - 1)));
      if ([...w].every((ch, i) => [ch, ""].includes(g[r0 + dr * i][c0 + dc * i]))) {
        [...w].forEach((ch, i) => { g[r0 + dr * i][c0 + dc * i] = ch; });
        placed.add(w);
      }
    }
  }
  const A = "ABCDEFGHIJKLMNOPRSTUWY";
  return { grid: g.map((row) => row.map((ch) => ch || A[Math.floor(rand() * A.length)]).join("")), placed };
}

const SKIP = new Set(["type", "v", "template", "id", "to", "start", "hex", "grid", "minutes", "kind", "answer", "rounds"]);
/** Every piece of text the item shows, for the safety check (drawings through visibleText). */
export function itemTexts(data: unknown): string[] {
  const out: string[] = [];
  const walk = (x: unknown, key = "") => {
    if (SKIP.has(key)) return;
    if (typeof x === "string") { if (x.trim()) out.push(key === "svg" ? visibleText(x, "svg") : x); }
    else if (Array.isArray(x)) for (const y of x) walk(y, key);
    else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) walk(v, k);
  };
  walk(data);
  return out.filter((t) => t.trim());
}

/** Rows and slides for the Google copy (a Sheet for cards, quizzes and timelines; Slides for decks). */
export function rowsOf(d: Made["data"]): string[][] {
  // biome-ignore lint/suspicious/noExplicitAny: read-only views of the checked shapes.
  const x = d as any;
  if (d.type === "flashcards") return x.cards.map((c: { front: string; back: string }) => [c.front, c.back]);
  if (d.type === "quiz") return x.questions.map((q: { q: string; choices: string[]; answer: number }) => [q.q, q.choices[q.answer]]);
  if (d.type === "timeline") return x.events.map((e: { when: string; what: string }) => [e.when, e.what]);
  return [];
}
export function slidesOf(d: Made["data"]): { title: string; body: string }[] {
  return d.type === "slides" ? (d as unknown as { slides: { title: string; body: string }[] }).slides.map((s) => ({ title: s.title, body: s.body })) : [];
}
