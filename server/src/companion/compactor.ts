// The compactor's pure parts: the structured summary, how new messages are folded into it, its
// size cap, and how it's written into the prompt. No database and no API here (see context.ts),
// so the evaluation harness in test/eval can run it on synthetic conversations.
//
// Why structured, and why the merge is in code: a prose summary has to be rewritten from scratch
// every time, so anything the small model forgets to copy forward (a boundary, a promise, a worry
// Pip said it would pass on) is gone for good. Here the model only says what changed (add, update,
// close) and the code keeps everything else. Two sections are pinned and never compacted away:
//   - "avoid": things they asked not to talk about (lifted only when their own words say so),
//   - "safety": a worry that came up, or that Pip said it would share with their grown-up.

import { redactPersonal } from "../safety/rules.js";

export type Section = "safety" | "avoid" | "promises" | "work" | "topics" | "prefs" | "facts";
export const SECTIONS: Section[] = ["safety", "avoid", "promises", "work", "topics", "prefs", "facts"];
const PINNED = new Set<Section>(["safety", "avoid"]);

export interface Item {
  id: string;
  sec: Section;
  text: string;
  /** A terse form, used once the item is a few compactions old. */
  short: string;
  /** The compaction that last added or touched it (tiers of detail go by this, not the clock). */
  gen: number;
  /** When it was last touched: the time of the newest message it came from (for retention). */
  ts: number;
  tentative?: boolean;
  /** A safety item that's been talked through: kept, but marked. */
  done?: boolean;
  /** Came from the reports table (what Pip told the child it would pass on), not from the model. */
  report?: number;
}

export interface Summary {
  v: 2;
  gen: number;
  next: number;
  upToId: number;
  ts: number;
  items: Item[];
  mood: string;
  gist: string;
}

export const emptySummary = (): Summary => ({ v: 2, gen: 0, next: 1, upToId: 0, ts: 0, items: [], mood: "", gist: "" });

// ── Token estimates ──────────────────────────────────────────────────────────────────────────
// Characters/4 is fine for English but badly undercounts Japanese (about a token a character) and
// emoji. This counts by script, then a calibration factor (learned from real usage on each
// compaction call, see context.ts) corrects for the tokenizer. It errs on the high side.

const CJK = /[぀-ヿ㐀-鿿가-힯＀-￯]/g;
const ASTRAL = /[\u{10000}-\u{10ffff}]/gu;
const OTHER_NON_ASCII = /[^\x00-\x7f぀-ヿ㐀-鿿가-힯＀-￯\u{10000}-\u{10ffff}]/gu;

export function estimateTokens(s: string, ratio = 1): number {
  if (!s) return 0;
  const cjk = s.match(CJK)?.length ?? 0;
  const astral = s.match(ASTRAL)?.length ?? 0;
  const accented = s.match(OTHER_NON_ASCII)?.length ?? 0;
  const ascii = s.length - cjk - accented - astral * 2;
  return Math.ceil((ascii / 4 + accented / 2 + cjk * 1.1 + astral * 2) * ratio);
}

// ── Size limits ─────────────────────────────────────────────────────────────────────────────
export const SUMMARY_MAX_TOKENS = 1400; // the rendered summary never goes over this
const ITEM_CHARS = 220;
const SHORT_CHARS = 70;
const MOOD_CHARS = 160;
const GIST_CHARS = 700;
const MAX_ADDS = 16;
/** Items touched in the last FRESH_GENS compactions are shown in full; older ones tersely. */
const FRESH_GENS = 2;

// ── What the model returns ──────────────────────────────────────────────────────────────────
export interface Ops {
  add: { section: Section; text: string; short: string; tentative: boolean }[];
  update: { id: string; text: string; short: string; tentative: boolean }[];
  close: { id: string; quote: string }[];
  mood: string;
  gist: string;
  /** One sentence about just these messages (for the history archive's "In short" line). */
  chapter: string;
}

export const OPS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["add", "update", "close", "mood", "gist", "chapter"],
  properties: {
    add: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["section", "text", "short", "tentative"],
        properties: { section: { type: "string", enum: SECTIONS }, text: { type: "string" }, short: { type: "string" }, tentative: { type: "boolean" } },
      },
    },
    update: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["id", "text", "short", "tentative"],
        properties: { id: { type: "string" }, text: { type: "string" }, short: { type: "string" }, tentative: { type: "boolean" } },
      },
    },
    close: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["id", "quote"], properties: { id: { type: "string" }, quote: { type: "string" } } },
    },
    mood: { type: "string" },
    gist: { type: "string" },
    chapter: { type: "string" },
  },
} as const;

export function compactorSystem(companion: string): string {
  return `You keep the running summary of a conversation between a teenager and ${companion}, their AI companion, so ${companion} can carry on naturally later without the full messages. The summary is a set of notes in sections. You don't rewrite it: you say what changes, given the notes so far and some newer messages.

Sections:
- safety: a worry or something upsetting they shared that matters for their wellbeing, anything ${companion} said it would let their grown-up know, or a safety plan. Always add these.
- avoid: something they asked not to talk about or not to be asked about again ("I don't want to talk about X", "stop asking about Y"). ${companion} must not bring it up.
- promises: something ${companion} promised or offered to do or follow up on, or a task they asked ${companion} to remind them of.
- work: what they're making or studying right now (desk projects, homework, revision, coursework): what it is, where they got to, what's next.
- topics: ongoing subjects and plans worth picking up again (an event coming up, a story they're writing, a game they're into).
- prefs: their stated likes, dislikes and how they want ${companion} to talk or help.
- facts: other things they've told ${companion} about themselves that would be odd to forget. Set tentative=true if it's unsure ("I think", "maybe") or ${companion} only guessed.

Rules:
- Leave out passing chit-chat: greetings, jokes, small talk and one-off questions with nothing to follow up. Most messages need no note.
- Her original characters (OCs) and their worlds are kept elsewhere: refer to them by name only ("working on Luna's backstory"), never copy their details into a note.
- Never write personal details: no address, school name, phone numbers, emails, or other people's full names (first names or "a friend" are fine).
- text: one short plain sentence. short: the same in at most 8 words.
- Use update (by id) when a note changes, rather than adding a duplicate. Use close (by id) when a promise or task was done, work is finished, a topic is over, a safety worry has been talked through with their grown-up, or (avoid only) they said in their own words that it's okay to talk about it again; quote their words in quote.
- mood: one line on how they've seemed lately, in everyday words. Describe, never diagnose or label.
- gist: at most 60 words on the older background that the notes don't cover. Fold in the previous gist; drop what no longer matters.
- chapter: one sentence on what just these newer messages were about.`;
}

/** The user message for a compaction call: the notes so far (with ids) and the new messages. */
export function compactorInput(s: Summary, transcript: string): string {
  const notes = s.items.length
    ? s.items.map((i) => `[${i.id}] ${i.sec}${i.tentative ? " (tentative)" : ""}${i.done ? " (talked through)" : ""}: ${i.text}`).join("\n")
    : "(none yet)";
  return `Notes so far:\n${notes}\n\nMood so far: ${s.mood || "(none)"}\nGist so far: ${s.gist || "(none)"}\n\nNewer messages:\n${transcript}`;
}

const clean = (t: unknown, max: number) => redactPersonal(String(t ?? "").replace(/\s+/g, " ").trim()).text.slice(0, max);
const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9぀-鿿 ]/g, "").replace(/\s+/g, " ").trim();
function similar(a: string, b: string) {
  const A = new Set(norm(a).split(" ").filter((w) => w.length > 2));
  const B = new Set(norm(b).split(" ").filter((w) => w.length > 2));
  if (!A.size || !B.size) return norm(a) === norm(b);
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return both / Math.min(A.size, B.size) >= 0.8;
}

/** Parses a reply into ops. Plain prose (an older or a scripted model) becomes the gist. */
export function parseOps(text: string): Ops | null {
  const t = text.trim();
  if (!t) return null;
  if (t.startsWith("{")) {
    try {
      const v = JSON.parse(t) as Partial<Ops>;
      return {
        add: Array.isArray(v.add) ? v.add : [], update: Array.isArray(v.update) ? v.update : [], close: Array.isArray(v.close) ? v.close : [],
        mood: typeof v.mood === "string" ? v.mood : "", gist: typeof v.gist === "string" ? v.gist : "", chapter: typeof v.chapter === "string" ? v.chapter : "",
      };
    } catch {
      return null;
    }
  }
  return { add: [], update: [], close: [], mood: "", gist: t, chapter: t, prose: true } as Ops & { prose: true };
}

/**
 * Folds one round of ops into the summary. Deterministic and defensive: unknown ids and sections
 * are ignored, every text is cleaned of personal details and capped, pinned items can't be edited
 * away, and an "avoid" item is lifted only if the quote really is in their own new messages.
 * Returns the new summary and the texts that are new (for the output safety check).
 */
export function applyOps(prev: Summary, ops: Ops, o: { upToId: number; ts: number; childText: string }): { next: Summary; changed: string[] } {
  const s: Summary = structuredClone(prev);
  s.gen += 1;
  s.upToId = o.upToId;
  s.ts = o.ts;
  const changed: string[] = [];
  const byId = new Map(s.items.map((i) => [i.id, i]));
  const childWords = norm(o.childText);

  for (const u of ops.update ?? []) {
    const it = byId.get(String(u.id));
    if (!it || it.report) continue;
    const text = clean(u.text, ITEM_CHARS);
    // Pinned notes keep their words (a new note is added instead); they're only refreshed.
    if (text && !PINNED.has(it.sec) && text !== it.text) {
      it.text = text;
      it.short = clean(u.short, SHORT_CHARS) || it.short;
      changed.push(text);
    }
    if (it.sec === "facts") it.tentative = !!u.tentative;
    it.gen = s.gen;
    it.ts = o.ts;
  }

  const closed = new Set<string>();
  for (const c of ops.close ?? []) {
    const it = byId.get(String(c.id));
    if (!it) continue;
    if (it.sec === "avoid") {
      const q = norm(String(c.quote ?? ""));
      if (q.length < 6 || !childWords.includes(q)) continue; // only their own words lift a boundary
      closed.add(it.id);
    } else if (it.sec === "safety") {
      it.done = true; // never removed by compaction: kept and marked
      it.gen = s.gen;
      it.ts = o.ts;
    } else closed.add(it.id);
  }
  s.items = s.items.filter((i) => !closed.has(i.id));

  for (const a of (ops.add ?? []).slice(0, MAX_ADDS)) {
    const sec = SECTIONS.includes(a.section) ? a.section : null;
    const text = clean(a.text, ITEM_CHARS);
    if (!sec || !text) continue;
    const dup = s.items.find((i) => i.sec === sec && similar(i.text, text));
    if (dup) {
      dup.gen = s.gen;
      dup.ts = o.ts;
      continue;
    }
    s.items.push({ id: `n${s.next++}`, sec, text, short: clean(a.short, SHORT_CHARS) || text.slice(0, SHORT_CHARS), gen: s.gen, ts: o.ts, ...(sec === "facts" && a.tentative ? { tentative: true } : {}) });
    changed.push(text);
  }

  const mood = clean(ops.mood, MOOD_CHARS);
  if (mood && mood !== s.mood) { s.mood = mood; changed.push(mood); }
  const gist = clean(ops.gist, GIST_CHARS * 2);
  if (gist && gist !== s.gist) {
    // Prose from a model that ignored the format is added to the old gist rather than replacing it.
    s.gist = (ops as { prose?: boolean }).prose && s.gist ? `${s.gist} ${gist}`.slice(-GIST_CHARS * 2) : gist;
    changed.push(gist);
  }
  return { next: capSummary(s), changed };
}

/** Adds a note from the reports table: what Pip said it would let their grown-up know. */
export function addReportItem(s: Summary, r: { id: number; ts: number; text: string }) {
  if (s.items.some((i) => i.report === r.id)) return;
  const text = clean(r.text, ITEM_CHARS);
  if (!text) return;
  s.items.push({ id: `n${s.next++}`, sec: "safety", text, short: text.slice(0, SHORT_CHARS), gen: s.gen, ts: r.ts, report: r.id });
}

// ── Rendering (what goes in the prompt) ─────────────────────────────────────────────────────
// Deterministic: the same summary always renders the same bytes, and nothing depends on the
// clock, so between compactions the cached system block stays byte-identical.

const HEADINGS: Record<Section, string> = {
  avoid: "They asked not to talk about these (don't bring them up; follow their lead):",
  safety: "Keep in mind (safety; never drop these):",
  promises: "You said you'd do these, or they asked you to remind them:",
  work: "Work in progress:",
  topics: "Ongoing topics and plans:",
  prefs: "What they like and how they want you to help:",
  facts: "Things they've told you:",
};
const ORDER: Section[] = ["avoid", "safety", "promises", "work", "topics", "prefs", "facts"];

export function renderSummary(s: Summary | null): string {
  if (!s) return "";
  const parts: string[] = [];
  for (const sec of ORDER) {
    const items = s.items.filter((i) => i.sec === sec);
    if (!items.length) continue;
    const lines = items.map((i) => {
      const fresh = PINNED.has(sec) || s.gen - i.gen < FRESH_GENS;
      const text = fresh || !i.short ? i.text : i.short;
      return `- ${text}${i.tentative ? " (not sure yet)" : ""}${i.done ? " (talked through)" : ""}`;
    });
    parts.push(`${HEADINGS[sec]}\n${lines.join("\n")}`);
  }
  if (s.mood) parts.push(`How they've seemed lately (not a diagnosis): ${s.mood}`);
  if (s.gist) parts.push(parts.length ? `Earlier, in short: ${s.gist}` : s.gist);
  return parts.join("\n\n");
}

/**
 * Keeps the rendered summary under SUMMARY_MAX_TOKENS. Drops the least useful first, oldest first
 * within each: the gist is shortened, then tentative facts, topics, preferences, facts, work, and
 * last promises. Safety and avoid notes are never dropped here.
 */
export function capSummary(s: Summary, max = SUMMARY_MAX_TOKENS): Summary {
  if (s.gist.length > GIST_CHARS) s.gist = "…" + s.gist.slice(-GIST_CHARS);
  const over = () => estimateTokens(renderSummary(s)) > max;
  const drop: ((i: Item) => boolean)[] = [
    (i) => i.sec === "facts" && !!i.tentative,
    (i) => i.sec === "topics",
    (i) => i.sec === "prefs",
    (i) => i.sec === "facts",
    (i) => i.sec === "work",
    (i) => i.sec === "promises",
  ];
  if (over() && s.gist.length > 200) s.gist = "…" + s.gist.slice(-200);
  for (const which of drop) {
    while (over()) {
      const oldest = s.items.filter(which).sort((a, b) => a.gen - b.gen || a.ts - b.ts)[0];
      if (!oldest) break;
      s.items = s.items.filter((i) => i !== oldest);
    }
  }
  if (over()) s.gist = "";
  // Talked-through safety notes beyond a dozen: the oldest go (open ones always stay).
  const done = s.items.filter((i) => i.sec === "safety" && i.done);
  if (done.length > 12) {
    const keep = new Set(done.slice(-12));
    s.items = s.items.filter((i) => !(i.sec === "safety" && i.done) || keep.has(i));
  }
  return s;
}

/** A summary from before the structured format: its prose becomes the gist. */
export function fromLegacy(r: { upToId: number; text: string; ts: number }): Summary {
  return { ...emptySummary(), upToId: r.upToId, ts: r.ts, gist: clean(r.text, GIST_CHARS * 2), gen: 1 };
}

/** Retention: notes last touched before the cutoff go, as the chats they came from have. */
export function pruneOlderThan(s: Summary, cutoff: number): Summary {
  return { ...s, items: s.items.filter((i) => i.ts >= cutoff) };
}
