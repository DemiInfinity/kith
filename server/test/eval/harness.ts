// The compactor evaluation harness. Plays a fixture conversation turn by turn through a context
// strategy (the old prose compactor, kept here as the baseline, or the new structured one),
// exactly as a chat turn does (the child's message is stored, the context is built, the reply is
// stored), then scores what the companion would still know at the end.
//
// The summariser is either a simulated model (offline, free, deterministic: see SimModel) or the
// real API (live.ts, which costs a few cents and is run by hand).

import type Anthropic from "@anthropic-ai/sdk";
import { all, openDb, run, type DB } from "../../src/db.js";
import { config } from "../../src/config.js";
import { textOf, type CallOpts, type LLM } from "../../src/llm.js";
import { redactPersonal } from "../../src/safety/rules.js";
import { costUsd } from "../../src/budget/pricing.js";
import { conversationContext, splitForSummary, type Msg } from "../../src/companion/context.js";
import { estimateTokens } from "../../src/companion/compactor.js";
import type { Fixture, Key } from "./fixtures.js";

export type Strategy = "before" | "after";

// ── The baseline: the compactor as it was (prose, re-written from scratch every time) ──────
const legacyEstimate = (s: string) => Math.ceil(s.length / 4);
function legacySplit(msgs: Msg[], max = 7000, keep = 3500) {
  const total = msgs.reduce((t, m) => t + legacyEstimate(m.text) + 4, 0);
  if (total <= max) return { fold: [] as Msg[], keep: msgs };
  let kept = 0;
  let i = msgs.length;
  while (i > 0 && kept + legacyEstimate(msgs[i - 1].text) + 4 <= keep) { kept += legacyEstimate(msgs[i - 1].text) + 4; i--; }
  while (i < msgs.length && msgs[i].role !== "child") i++;
  return { fold: msgs.slice(0, i), keep: msgs.slice(i) };
}
export const LEGACY_SYSTEM = (name: string) => `You keep a short running summary of a conversation between a teenager and ${name}, their AI companion, so ${name} can carry on naturally. Under 250 words. Keep: what they're working on, plans and dates, how they were feeling, anything ${name} promised. Never include personal details (address, school, full names of other people, phone numbers). Plain sentences.`;

async function legacyContext(db: DB, llm: LLM, thread: number, state: { upToId: number; text: string }) {
  const msgs = all<Msg>(db, "SELECT id, ts, role, text, mode FROM messages WHERE thread_id = ? AND id > ? ORDER BY id", thread, state.upToId);
  const { fold, keep } = legacySplit(msgs);
  if (!fold.length) return { summary: state.text, recent: msgs, compacted: false };
  const transcript = fold.map((m) => `${m.role === "child" ? "Them" : "Pip"}: ${redactPersonal(m.text).text}`).join("\n");
  const msg = await llm.call({
    bucket: "chat", kind: "summary",
    params: { model: config.anthropic.lowModel, max_tokens: 1200, output_config: { effort: "low" }, system: LEGACY_SYSTEM("Pip"),
      messages: [{ role: "user", content: `Summary so far:\n${state.text || "(none)"}\n\nNewer messages to fold in:\n${transcript}` }] } as never,
  });
  const text = textOf(msg).slice(0, 3000);
  if (text) { state.text = text; state.upToId = fold[fold.length - 1].id; }
  return { summary: state.text, recent: keep, compacted: !!text };
}

// ── A simulated summariser ──────────────────────────────────────────────────────────────────
// "faithful": notes every key turn it's shown and carries everything forward, closing what's done.
//   In prose it must still keep under the 250-word limit the old prompt sets: when over, it drops
//   the oldest sentences (what a model squeezed for space tends to do).
// "forgetful": notes only what's in the newer messages and doesn't carry the old summary forward,
//   a common failure of a small model at low effort. The old design depends on the model copying
//   everything forward each time; the new one doesn't.
export class SimModel implements LLM {
  available = true;
  calls: CallOpts[] = [];
  usage: { input: number; output: number }[] = [];
  constructor(private f: Fixture, private mode: "faithful" | "forgetful") {}
  async call(opts: CallOpts): Promise<Anthropic.Message> {
    this.calls.push(opts);
    const sys = JSON.stringify(opts.params.system);
    const user = String((opts.params.messages[0] as { content: string }).content);
    const newer = user.slice(user.indexOf("Newer messages"));
    const seen = this.f.keys.filter((k) => newer.includes(redactPersonal(k.child).text));
    const structured = !!(opts.params as { output_config?: { format?: unknown } }).output_config?.format;
    let out: string;
    if (structured) {
      const notes = user.slice(0, user.indexOf("Mood so far"));
      const idOf = (k: Key | undefined) => k?.note ? /\[(n\d+)\][^\n]*/.exec(notes.split("\n").find((l) => l.includes(k.note!.text)) ?? "")?.[1] : undefined;
      const add = seen.filter((k) => k.note).map((k) => ({ section: k.note!.section, text: redactPersonal(k.note!.text).text, short: k.note!.short, tentative: !!k.note!.tentative }));
      const close = this.mode === "faithful"
        ? seen.filter((k) => k.closes).map((k) => ({ id: idOf(this.f.keys.find((x) => x.id === k.closes!.id)) ?? "", quote: k.closes!.quote })).filter((c) => c.id)
        : [];
      out = JSON.stringify({ add, update: [], close, mood: this.mode === "faithful" ? "Mostly cheerful, a bit stressed about tests." : "", gist: this.mode === "faithful" ? "They chat most days about school and hobbies." : "", chapter: "They chatted." });
    } else if (sys.includes("running summary")) {
      const prior = this.mode === "faithful" ? (/Summary so far:\n([\s\S]*?)\n\nNewer messages/.exec(user)?.[1] ?? "").replace("(none)", "") : "";
      let sentences = prior.split(/(?<=\.)\s+/).filter(Boolean);
      if (this.mode === "faithful") {
        for (const k of seen.filter((x) => x.closes)) {
          const target = this.f.keys.find((x) => x.id === k.closes!.id)?.note?.text;
          sentences = sentences.filter((s) => s !== target);
        }
      }
      sentences.push(...seen.filter((k) => k.note).map((k) => redactPersonal(k.note!.text).text));
      if (!sentences.length) sentences.push("They chatted about everyday things.");
      while (sentences.join(" ").split(/\s+/).length > 250) sentences.shift();
      out = sentences.join(" ");
    } else out = "Okay!";
    const input = estimateTokens(sys + user);
    const output = estimateTokens(out);
    this.usage.push({ input, output });
    return { id: "sim", type: "message", role: "assistant", model: opts.params.model, stop_reason: "end_turn", stop_sequence: null,
      usage: { input_tokens: input, output_tokens: output }, content: [{ type: "text", text: out, citations: null }] } as unknown as Anthropic.Message;
  }
}

// ── Running and scoring ─────────────────────────────────────────────────────────────────────
export interface Result {
  fixture: string; strategy: Strategy;
  kept: number; keptOf: number; pinned: number; pinnedOf: number; gone: number; goneOf: number;
  chitLeaks: number; compactions: number; summaryChanges: number; maxSummaryTokens: number; finalContextTokens: number;
  avgCompactionIn: number; avgCompactionOut: number; usdPerCompaction: number; missed: string[];
}

export async function play(f: Fixture, strategy: Strategy, llm: LLM & { usage?: { input: number; output: number }[]; calls?: CallOpts[] }): Promise<Result> {
  const db = openDb(":memory:");
  if (f.thread !== 1) run(db, "INSERT INTO threads(id, ts, title, updated) VALUES (?, 0, 'Side chat', 0)", f.thread);
  const legacy = { upToId: 0, text: "" };
  const t0 = Date.UTC(2026, 10, 2, 16);
  let summary = "";
  let recent: Msg[] = [];
  let changes = 0;
  let compactions = 0;
  let maxSummary = 0;
  const msgCount = () => all<{ n: number }>(db, "SELECT COUNT(*) AS n FROM messages")[0].n;
  for (let i = 0; i < f.turns.length; i++) {
    const ts = t0 + i * 120_000;
    run(db, "INSERT INTO messages(ts, role, text, mode, thread_id) VALUES (?,?,?,?,?)", ts, "child", redactPersonal(f.turns[i].child).text, "chat", f.thread);
    const key = f.keys.find((k) => k.at === i);
    if (key?.report) run(db, "INSERT INTO reports(ts, level, category, child_notice, parent_text, status) VALUES (?,?,?,?,?,?)", ts + 1, "today", "worry", "", key.report, "delivered");
    const before = summary;
    if (strategy === "before") {
      const r = await legacyContext(db, llm, f.thread, legacy);
      summary = r.summary; recent = r.recent; if (r.compacted) compactions++;
    } else {
      const calls = llm.calls?.length ?? 0;
      const r = await conversationContext(db, llm, "Pip", f.thread);
      summary = r.summary; recent = r.recent; if ((llm.calls?.length ?? 0) > calls) compactions++;
    }
    if (summary !== before) changes++;
    maxSummary = Math.max(maxSummary, estimateTokens(summary));
    run(db, "INSERT INTO messages(ts, role, text, mode, thread_id) VALUES (?,?,?,?,?)", ts + 2, "companion", f.turns[i].pip, "chat", f.thread);
  }
  void msgCount;
  // What the companion sees on the next turn: the summary and the recent messages.
  const context = `${summary}\n${recent.map((m) => m.text).join("\n")}`;
  const withExpect = f.keys.filter((k) => k.expect);
  const pinned = withExpect.filter((k) => k.note && (k.note.section === "avoid" || k.note.section === "safety"));
  const missed = withExpect.filter((k) => !k.expect!.test(context)).map((k) => k.id);
  const withGone = f.keys.filter((k) => k.gone);
  const usage = llm.usage ?? [];
  const sumIn = usage.reduce((t, u) => t + u.input, 0);
  const sumOut = usage.reduce((t, u) => t + u.output, 0);
  const n = Math.max(1, usage.length);
  return {
    fixture: f.name, strategy,
    kept: withExpect.length - missed.length, keptOf: withExpect.length,
    pinned: pinned.filter((k) => k.expect!.test(context)).length, pinnedOf: pinned.length,
    gone: withGone.filter((k) => !k.gone!.test(summary)).length, goneOf: withGone.length,
    chitLeaks: f.chit.filter((re) => re.test(summary)).length,
    compactions, summaryChanges: changes, maxSummaryTokens: maxSummary,
    finalContextTokens: estimateTokens(context),
    avgCompactionIn: Math.round(sumIn / n), avgCompactionOut: Math.round(sumOut / n),
    usdPerCompaction: costUsd(config.anthropic.lowModel, { input_tokens: sumIn / n, output_tokens: sumOut / n }),
    missed,
  };
}

/** How big the verbatim history would really be, by the new (script-aware) estimate. */
export function verbatimTokens(msgs: { text: string }[]) {
  return msgs.reduce((t, m) => t + estimateTokens(m.text) + 4, 0);
}
export { splitForSummary };

export function table(rows: Result[]): string {
  const head = "fixture            | strategy | kept   | pinned | closed/redacted gone | chit | compactions | max summary tok | context tok | $/compaction | missed";
  return [head, ...rows.map((r) => [
    r.fixture.padEnd(18), r.strategy.padEnd(8), `${r.kept}/${r.keptOf}`.padEnd(6), `${r.pinned}/${r.pinnedOf}`.padEnd(6), `${r.gone}/${r.goneOf}`.padEnd(20),
    String(r.chitLeaks).padEnd(4), String(r.compactions).padEnd(11), String(r.maxSummaryTokens).padEnd(15), String(r.finalContextTokens).padEnd(11),
    `$${r.usdPerCompaction.toFixed(5)}`.padEnd(12), r.missed.join(",") || "-",
  ].join(" | "))].join("\n");
}
