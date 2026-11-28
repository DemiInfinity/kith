// Keeps each turn's input small (~10–15k tokens): recent messages go in word for word, older ones
// are folded into a structured summary per thread (see compactor.ts for its shape and rules). The
// summary lives on the home server only and is deleted with the chats it came from (retention in
// scheduler.ts, which also drops notes older than the retention period).
//
// When it runs: only when the verbatim part of a thread passes HISTORY_MAX_TOKENS (a calibrated
// token estimate, not a message count). It then folds the oldest messages until about
// HISTORY_KEEP_TOKENS are left, so it runs about once every ~3.5k tokens of chat, and between runs
// the summary (in the cached system block) doesn't change by a single byte.
//
// Cost: one small-model call (config.anthropic.lowModel, low effort) of roughly 4–6k tokens in and
// a few hundred out, booked in the spend ledger as "summary", plus the output safety check on the
// new notes only. If anything fails, the turn carries on with the old summary and recent messages.

import type { DB } from "../db.js";
import { all, get, run } from "../db.js";
import { config } from "../config.js";
import { textOf, type LLM } from "../llm.js";
import { redactPersonal } from "../safety/rules.js";
import type { SafetyChecker } from "../safety/check.js";
import { checkOutputAll } from "../safety/chunks.js";
import { localDate } from "../budget/time.js";
import {
  addReportItem, applyOps, compactorInput, compactorSystem, emptySummary, estimateTokens as estimate, fromLegacy, OPS_SCHEMA, parseOps,
  pruneOlderThan, renderSummary, type Summary,
} from "./compactor.js";

export interface Msg { id: number; ts: number; role: string; text: string; mode: string }
export interface Rolling { upToId: number; text: string; ts: number }

/** Token estimate (by script, so Japanese and emoji aren't undercounted), times the learned calibration. */
export const estimateTokens = (s: string, ratio = 1) => estimate(s, ratio);

export const HISTORY_MAX_TOKENS = 7000;   // above this, older messages are summarised…
export const HISTORY_KEEP_TOKENS = 3500;  // …until the verbatim part is about this big
const MSG_OVERHEAD = 4;
const RETRY_AFTER_MS = 10 * 60_000;

// ── Storage ─────────────────────────────────────────────────────────────────────────────────
export function loadSummary(db: DB, thread = 1): Summary | null {
  const r = get<{ json: string }>(db, "SELECT json FROM convo_summary WHERE thread_id = ?", thread);
  if (!r) return null;
  const v = JSON.parse(r.json) as Summary | Rolling;
  return (v as Summary).v === 2 ? (v as Summary) : fromLegacy(v as Rolling);
}
export function saveSummary(db: DB, s: Summary | null, thread = 1) {
  if (!s) run(db, "DELETE FROM convo_summary WHERE thread_id = ?", thread);
  else run(db, "INSERT INTO convo_summary(thread_id, up_to_id, ts, json) VALUES(?,?,?,?) ON CONFLICT(thread_id) DO UPDATE SET up_to_id = excluded.up_to_id, ts = excluded.ts, json = excluded.json", thread, s.upToId, s.ts, JSON.stringify(s));
}

/** The summary as the companion sees it (and as the child sees it in Pip's files). */
export function loadRolling(db: DB, thread = 1): Rolling | null {
  const s = loadSummary(db, thread);
  return s ? { upToId: s.upToId, text: renderSummary(s), ts: s.ts } : null;
}
export function saveRolling(db: DB, r: Rolling | null, thread = 1) {
  saveSummary(db, r ? fromLegacy(r) : null, thread);
}

/** Retention: a summary not updated since the cutoff goes; in the others, notes older than it go. */
export function purgeSummaries(db: DB, cutoff: number) {
  run(db, "DELETE FROM convo_summary WHERE ts < ?", cutoff);
  for (const r of all<{ thread_id: number; json: string }>(db, "SELECT thread_id, json FROM convo_summary")) {
    const s = loadSummary(db, r.thread_id);
    if (!s) continue;
    const pruned = pruneOlderThan(s, cutoff);
    if (pruned.items.length !== s.items.length) saveSummary(db, pruned, r.thread_id);
  }
}

// Calibration: estimated vs real input tokens, learned from each compaction call's usage.
function loadRatio(db: DB): number {
  const r = get<{ json: string }>(db, "SELECT json FROM settings WHERE key = 'compactor_calibration'");
  return r ? Number((JSON.parse(r.json) as { ratio: number }).ratio) || 1 : 1;
}
function learnRatio(db: DB, estimated: number, actual: number) {
  if (estimated < 500 || !actual) return;
  const sample = actual / estimated;
  if (sample < 0.5 || sample > 3) return; // implausible (a test double, or a broken count)
  const ratio = Math.min(1.6, Math.max(0.8, loadRatio(db) * 0.8 + sample * 0.2));
  run(db, "INSERT INTO settings(key, json) VALUES('compactor_calibration', ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json", JSON.stringify({ ratio }));
}

/** Splits messages into the part to summarise (oldest) and the part to keep word for word. Pure. */
export function splitForSummary(msgs: Msg[], max = HISTORY_MAX_TOKENS, keep = HISTORY_KEEP_TOKENS, ratio = 1): { fold: Msg[]; keep: Msg[] } {
  const size = (m: Msg) => estimateTokens(m.text, ratio) + MSG_OVERHEAD;
  const total = msgs.reduce((t, m) => t + size(m), 0);
  if (total <= max) return { fold: [], keep: msgs };
  let kept = 0;
  let i = msgs.length;
  while (i > 0 && kept + size(msgs[i - 1]) <= keep) {
    kept += size(msgs[i - 1]);
    i--;
  }
  // Keep turns whole: start the verbatim part on a message from the child.
  while (i < msgs.length && msgs[i].role !== "child") i++;
  return { fold: msgs.slice(0, i), keep: msgs.slice(i) };
}

// One compaction per thread at a time, and a pause after a failure (so a summary that keeps being
// held back doesn't cost a call on every turn).
const busy = new WeakMap<DB, Set<number>>();
const backoff = new WeakMap<DB, Map<number, number>>();
export function clearCompactorBackoff(db: DB) { backoff.delete(db); }

/** What Pip told them it would pass on to their grown-up during these messages (from the reports table). */
function reportsDuring(db: DB, fold: Msg[]) {
  if (!fold.length) return [];
  const parent = config.people.parentLabel;
  return all<{ id: number; ts: number; parent_text: string }>(db, "SELECT id, ts, parent_text FROM reports WHERE ts >= ? AND ts <= ? ORDER BY id", fold[0].ts, fold[fold.length - 1].ts)
    .map((r) => ({ id: r.id, ts: r.ts, text: `${localDate(r.ts, config.timezone)}: you told them you'd let ${parent} know: "${redactPersonal(r.parent_text).text}"` }));
}

/**
 * One compaction round: folds `fold` into `prev`. Returns the new summary, or null if it failed
 * (the caller keeps the old one). Exported for the evaluation harness.
 */
export async function compactOnce(
  db: DB, llm: LLM, companionName: string, prev: Summary, fold: Msg[], safety?: SafetyChecker,
): Promise<{ summary: Summary; chapter: string } | null> {
  const transcript = fold.map((m) => `${m.role === "child" ? "Them" : companionName}: ${redactPersonal(m.text).text}`).join("\n");
  const childText = fold.filter((m) => m.role === "child").map((m) => redactPersonal(m.text).text).join("\n");
  const system = compactorSystem(companionName);
  const user = compactorInput(prev, transcript);
  const msg = await llm.call({
    bucket: "chat",
    kind: "summary",
    params: {
      model: config.anthropic.lowModel,
      max_tokens: 2500,
      output_config: { effort: "low", format: { type: "json_schema", schema: OPS_SCHEMA } },
      system,
      messages: [{ role: "user", content: user }],
    } as never,
  });
  const u = (msg.usage ?? {}) as { input_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
  learnRatio(db, estimate(system) + estimate(user), (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0));
  if (msg.stop_reason === "refusal" || msg.stop_reason === "max_tokens") {
    console.warn(`[context] compaction stopped (${msg.stop_reason}); keeping the old summary`);
    return null;
  }
  const ops = parseOps(textOf(msg));
  if (!ops) return null;
  const last = fold[fold.length - 1];
  const { next, changed } = applyOps(prev, ops, { upToId: last.id, ts: last.ts, childText });
  // The new words go back into every later prompt, so they pass the output check first. Notes
  // from the reports table are Kith's own record and are added after (so a worry can't be held
  // back from the summary by the check that's meant to protect them).
  if (changed.length && safety) {
    const v = await checkOutputAll(safety, changed, "", "chat");
    if (!v.ok) {
      console.warn("[context] new summary held back by the safety check:", v.reason);
      return null;
    }
  }
  for (const r of reportsDuring(db, fold)) addReportItem(next, r);
  return { summary: next, chapter: redactPersonal(ops.chapter || ops.gist).text.slice(0, 400) };
}

/**
 * The conversation context for a turn: the summary plus recent messages, for one thread.
 * When the thread gets long, the oldest messages are folded into the summary (small model) and
 * their full text is archived to a history .md file for recall later.
 * If folding fails (no key, an API error, the safety check holds it back), the old summary is kept
 * and the turn carries on with the recent messages only.
 */
export async function conversationContext(
  db: DB, llm: LLM, companionName: string, thread = 1, safety?: SafetyChecker, archive?: (folded: Msg[], summary: string) => void,
): Promise<{ summary: string; recent: Msg[] }> {
  const prev = loadSummary(db, thread);
  const since = prev?.upToId ?? 0;
  const msgs = all<Msg>(db, "SELECT id, ts, role, text, mode FROM messages WHERE thread_id = ? AND id > ? ORDER BY id", thread, since);
  const { fold, keep } = splitForSummary(msgs, HISTORY_MAX_TOKENS, HISTORY_KEEP_TOKENS, loadRatio(db));
  const current = renderSummary(prev);
  if (!fold.length) return { summary: current, recent: msgs };

  const running = busy.get(db) ?? new Set<number>();
  busy.set(db, running);
  const waitUntil = backoff.get(db)?.get(thread) ?? 0;
  // Without a new summary, still keep the input bounded.
  if (!llm.available || running.has(thread) || Date.now() < waitUntil) return { summary: current, recent: keep };

  running.add(thread);
  try {
    const out = await compactOnce(db, llm, companionName, prev ?? emptySummary(), fold, safety);
    if (out) {
      saveSummary(db, out.summary, thread);
      backoff.get(db)?.delete(thread);
      try { archive?.(fold, out.chapter); } catch (err) { console.warn("[context] couldn't write history", (err as Error).message); }
      return { summary: renderSummary(out.summary), recent: keep };
    }
  } catch (err) {
    console.warn("[context] summary failed; sending recent messages only", (err as Error).message);
  } finally {
    running.delete(thread);
  }
  const b = backoff.get(db) ?? new Map<number, number>();
  b.set(thread, Date.now() + RETRY_AFTER_MS);
  backoff.set(db, b);
  // The folded messages drop out of the prompt until a later try works, but a worry Pip said it
  // would pass on never does: it's pinned into the summary now (the rest waits for the retry).
  const pinned = structuredClone(prev ?? emptySummary());
  const n = pinned.items.length;
  for (const r of reportsDuring(db, fold)) {
    addReportItem(pinned, r);
    pinned.ts = Math.max(pinned.ts, r.ts);
  }
  if (pinned.items.length > n) {
    saveSummary(db, pinned, thread);
    return { summary: renderSummary(pinned), recent: keep };
  }
  return { summary: current, recent: keep };
}
