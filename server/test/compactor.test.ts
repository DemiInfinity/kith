import { describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { all, migrate, openDb, run } from "../src/db.js";
import { config } from "../src/config.js";
import type { CallOpts, LLM } from "../src/llm.js";
import {
  applyOps, capSummary, emptySummary, estimateTokens, parseOps, renderSummary, SUMMARY_MAX_TOKENS, type Ops, type Summary,
} from "../src/companion/compactor.js";
import { clearCompactorBackoff, conversationContext, loadRolling, loadSummary, purgeSummaries, saveSummary } from "../src/companion/context.js";
import { retention } from "../src/scheduler.js";

const ops = (o: Partial<Ops>): Ops => ({ add: [], update: [], close: [], mood: "", gist: "", chapter: "", ...o });
const at = { upToId: 10, ts: 1000, childText: "" };

describe("folding notes into the summary", () => {
  it("adds, de-duplicates, updates and closes", () => {
    let s = applyOps(emptySummary(), ops({ add: [
      { section: "promises", text: "Pip will quiz them on times tables.", short: "Times tables quiz", tentative: false },
      { section: "work", text: "Revising fractions for Friday.", short: "Fractions", tentative: false },
    ] }), at).next;
    expect(s.items.map((i) => i.id)).toEqual(["n1", "n2"]);
    s = applyOps(s, ops({ add: [{ section: "work", text: "Revising fractions for Friday!", short: "", tentative: false }] }), at).next;
    expect(s.items).toHaveLength(2);
    s = applyOps(s, ops({ update: [{ id: "n2", text: "Fractions revision nearly done.", short: "Fractions nearly done", tentative: false }], close: [{ id: "n1", quote: "" }] }), at).next;
    expect(s.items.map((i) => i.text)).toEqual(["Fractions revision nearly done."]);
  });
  it("lifts a boundary only on their own words", () => {
    let s = applyOps(emptySummary(), ops({ add: [{ section: "avoid", text: "Doesn't want to talk about the football team.", short: "No football", tentative: false }] }), at).next;
    s = applyOps(s, ops({ close: [{ id: "n1", quote: "they seem fine with football now" }] }), { ...at, childText: "i scored a goal at lunch" }).next;
    expect(s.items).toHaveLength(1);
    s = applyOps(s, ops({ close: [{ id: "n1", quote: "you can ask about football again" }] }), { ...at, childText: "ok you can ask about football again, we won!" }).next;
    expect(s.items).toHaveLength(0);
  });
  it("never removes a safety note, and won't let its words be edited", () => {
    let s = applyOps(emptySummary(), ops({ add: [{ section: "safety", text: "Feels scared at the bus stop; Pip said it would tell their grown-up.", short: "Bus stop worry", tentative: false }] }), at).next;
    s = applyOps(s, ops({ update: [{ id: "n1", text: "Nothing to worry about.", short: "", tentative: false }], close: [{ id: "n1", quote: "" }] }), at).next;
    expect(s.items).toHaveLength(1);
    expect(s.items[0].text).toMatch(/bus stop/);
    expect(s.items[0].done).toBe(true);
    expect(renderSummary(s)).toMatch(/bus stop.*talked through/);
  });
  it("removes personal details even if the model copies them", () => {
    const { next, changed } = applyOps(emptySummary(), ops({ add: [{ section: "facts", text: "Lives at 12 Wren Road, phone 07700 900123.", short: "", tentative: false }], gist: "Email is sam@example.com" }), at);
    const text = renderSummary(next);
    expect(text).not.toMatch(/Wren Road|07700|example\.com/);
    expect(text).toContain("[home address removed]");
    expect(changed.join(" ")).not.toMatch(/Wren Road/);
  });
  it("ignores unknown ids and sections", () => {
    const s = applyOps(emptySummary(), ops({ update: [{ id: "n99", text: "x", short: "", tentative: false }], add: [{ section: "gossip" as never, text: "x", short: "", tentative: false }] }), at).next;
    expect(s.items).toEqual([]);
  });
});

describe("the rendered summary", () => {
  it("is the same bytes every time, and older notes get terse", () => {
    let s = applyOps(emptySummary(), ops({ add: [{ section: "topics", text: "Planning a long trip to the science museum next Thursday with the class.", short: "Science museum trip", tentative: false }] }), at).next;
    expect(renderSummary(s)).toContain("next Thursday with the class");
    s = applyOps(s, ops({}), at).next;
    s = applyOps(s, ops({}), at).next;
    expect(renderSummary(s)).toContain("- Science museum trip");
    expect(renderSummary(s)).toBe(renderSummary(structuredClone(s)));
  });
  it("puts boundaries first, and keeps tentative facts marked", () => {
    const s = applyOps(emptySummary(), ops({ add: [
      { section: "facts", text: "Might join drama club.", short: "", tentative: true },
      { section: "avoid", text: "No talk about their dad's job.", short: "", tentative: false },
    ], mood: "Cheerful, a bit tired." }), at).next;
    const text = renderSummary(s);
    expect(text.startsWith("They asked not to talk about")).toBe(true);
    expect(text).toContain("Might join drama club. (not sure yet)");
    expect(text).toContain("not a diagnosis");
  });
  it("stays under its cap, dropping chit first and never boundaries or worries", () => {
    let s: Summary = emptySummary();
    s = applyOps(s, ops({ add: [
      { section: "avoid", text: "Doesn't want to talk about the football team.", short: "", tentative: false },
      { section: "safety", text: "Worried about the bus stop.", short: "", tentative: false },
    ] }), at).next;
    for (let i = 0; i < 40; i++) {
      s = applyOps(s, ops({ add: [
        { section: "topics", text: `Topic number ${i} about something quite long and detailed ${"blah ".repeat(20)}`, short: `topic ${i}`, tentative: false },
        { section: "facts", text: `Unsure thing ${i} ${"words ".repeat(15)}`, short: "", tentative: true },
      ], gist: "g ".repeat(500) }), at).next;
    }
    expect(estimateTokens(renderSummary(s))).toBeLessThanOrEqual(SUMMARY_MAX_TOKENS);
    expect(s.items.filter((i) => i.sec === "avoid" || i.sec === "safety")).toHaveLength(2);
    expect(capSummary(structuredClone(s))).toEqual(s);
  });
});

describe("parsing the reply", () => {
  it("reads JSON, treats prose as the gist, and rejects broken JSON", () => {
    expect(parseOps('{"add":[],"update":[],"close":[],"mood":"ok","gist":"g","chapter":"c"}')?.mood).toBe("ok");
    expect(parseOps("They revised fractions.")?.gist).toBe("They revised fractions.");
    expect(parseOps('{"add":[')).toBeNull();
    expect(parseOps("")).toBeNull();
  });
});

describe("token estimates", () => {
  it("count Japanese and emoji by their real weight", () => {
    expect(estimateTokens("x".repeat(400))).toBe(100);
    const jp = "あめの日はおうちでゆっくりするのがいいですね。";
    expect(estimateTokens(jp)).toBeGreaterThan(jp.length * 0.9);
    expect(estimateTokens("🙂🙂🙂🙂")).toBeGreaterThanOrEqual(8);
  });
});

// ── With the database ───────────────────────────────────────────────────────────────────────
class Fake implements LLM {
  available = true;
  calls: CallOpts[] = [];
  constructor(private reply: (opts: CallOpts) => string | Error) {}
  async call(opts: CallOpts): Promise<Anthropic.Message> {
    this.calls.push(opts);
    const r = this.reply(opts);
    if (r instanceof Error) throw r;
    return { id: "m", type: "message", role: "assistant", model: opts.params.model, stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 5000, output_tokens: 300 }, content: [{ type: "text", text: r, citations: null }] } as unknown as Anthropic.Message;
  }
}
function longThread(db: ReturnType<typeof openDb>, thread = 1, from = 0) {
  for (let i = 0; i < 60; i++) run(db, "INSERT INTO messages(ts, role, text, mode, thread_id) VALUES (?,?,?,?,?)", from + i, i % 2 ? "companion" : "child", `message ${i} ${"word ".repeat(150)}`, "chat", thread);
}
const opsJson = (o: Partial<Ops>) => JSON.stringify(ops(o));

describe("compacting a thread", () => {
  it("uses the small model, structured output and the summary ledger kind", async () => {
    const db = openDb(":memory:");
    longThread(db);
    const llm = new Fake(() => opsJson({ add: [{ section: "work", text: "Writing a dragon story.", short: "Dragon story", tentative: false }], gist: "They chat about stories." }));
    const out = await conversationContext(db, llm, "Pip", 1);
    expect(llm.calls).toHaveLength(1);
    const c = llm.calls[0];
    expect(c).toMatchObject({ bucket: "chat", kind: "summary" });
    expect(c.params.model).toBe(config.anthropic.lowModel);
    expect((c.params as { output_config?: { format?: { type: string } } }).output_config?.format?.type).toBe("json_schema");
    expect(out.summary).toContain("Writing a dragon story.");
    expect(out.recent.length).toBeLessThan(60);
    // Next turn, nothing new to fold: no call, same bytes (the cached prefix holds).
    run(db, "INSERT INTO messages(ts, role, text, mode, thread_id) VALUES (?,?,?,?,1)", 100, "child", "hi", "chat");
    const again = await conversationContext(db, llm, "Pip", 1);
    expect(llm.calls).toHaveLength(1);
    expect(again.summary).toBe(out.summary);
  });
  it("adds what Pip said it would pass on, from the reports table, even if the model leaves it out", async () => {
    const db = openDb(":memory:");
    longThread(db);
    run(db, "INSERT INTO reports(ts, level, category, child_notice, parent_text, status) VALUES (?,?,?,?,?,?)", 3, "today", "bullying", "", "They said someone at the bus stop takes their snacks.", "delivered");
    const llm = new Fake(() => opsJson({}));
    const out = await conversationContext(db, llm, "Pip", 1);
    expect(out.summary).toMatch(/Keep in mind[\s\S]*you'd let .* know: "They said someone at the bus stop takes their snacks\."/);
    // ...and it isn't added twice.
    expect(loadSummary(db)!.items.filter((i) => i.report)).toHaveLength(1);
  });
  it("falls back to the old summary and recent messages, and doesn't retry every turn", async () => {
    const db = openDb(":memory:");
    saveSummary(db, { ...emptySummary(), gist: "Older stuff.", gen: 1 });
    longThread(db);
    const llm = new Fake(() => new Error("overloaded"));
    const out = await conversationContext(db, llm, "Pip", 1);
    expect(out.summary).toBe("Older stuff.");
    expect(out.recent.length).toBeLessThan(60);
    await conversationContext(db, llm, "Pip", 1);
    expect(llm.calls).toHaveLength(1);
    clearCompactorBackoff(db);
    const broken = new Fake(() => '{"add": [');
    expect((await conversationContext(db, broken, "Pip", 1)).summary).toBe("Older stuff.");
  });
  it("still pins a worry Pip said it would pass on when compaction fails", async () => {
    const db = openDb(":memory:");
    longThread(db);
    run(db, "INSERT INTO reports(ts, level, category, child_notice, parent_text, status) VALUES (?,?,?,?,?,?)", 3, "today", "worry", "", "They feel scared at the bus stop.", "pending");
    const out = await conversationContext(db, new Fake(() => new Error("overloaded")), "Pip", 1);
    expect(out.summary).toContain("They feel scared at the bus stop.");
    expect(loadSummary(db)!.upToId).toBe(0);
  });
  it("keeps a summary per side chat", async () => {
    const db = openDb(":memory:");
    run(db, "INSERT INTO threads(id, ts, title, updated) VALUES (2, 0, 'Side', 0)");
    longThread(db, 1);
    longThread(db, 2, 1000);
    const llm = new Fake((o) => opsJson({ gist: String((o.params.messages[0] as { content: string }).content).includes("message 0") ? "thread note" : "x" }));
    await conversationContext(db, llm, "Pip", 1);
    await conversationContext(db, llm, "Pip", 2);
    expect(loadSummary(db, 1)!.upToId).toBeLessThan(loadSummary(db, 2)!.upToId);
    expect(all(db, "SELECT thread_id FROM convo_summary ORDER BY thread_id")).toEqual([{ thread_id: 1 }, { thread_id: 2 }]);
  });
  it("retention drops old notes and old summaries", () => {
    const db = openDb(":memory:");
    const day = 86_400_000;
    const now = Date.now();
    const s = applyOps(emptySummary(), ops({ add: [{ section: "facts", text: "Old fact.", short: "", tentative: false }] }), { upToId: 1, ts: now - 400 * day, childText: "" }).next;
    const fresh = applyOps(s, ops({ add: [{ section: "facts", text: "New fact.", short: "", tentative: false }] }), { upToId: 2, ts: now, childText: "" }).next;
    saveSummary(db, fresh, 1);
    saveSummary(db, { ...s, ts: now - 400 * day }, 2);
    retention(db, now);
    expect(loadSummary(db, 1)!.items.map((i) => i.text)).toEqual(["New fact."]);
    expect(loadSummary(db, 2)).toBeNull();
    purgeSummaries(db, now + day);
    expect(loadSummary(db, 1)).toBeNull();
  });
});

describe("migration 5", () => {
  it("moves the older prose summaries into the new table", () => {
    const db = openDb(":memory:");
    db.exec("DROP TABLE convo_summary; PRAGMA user_version = 4");
    run(db, "INSERT INTO settings(key, json) VALUES ('rolling_summary', ?), ('rolling_summary:3', ?)",
      JSON.stringify({ upToId: 7, text: "They talked about the dragon story.", ts: 5 }), JSON.stringify({ upToId: 9, text: "Spanish practice.", ts: 6 }));
    migrate(db);
    expect(loadRolling(db, 1)).toEqual({ upToId: 7, text: "They talked about the dragon story.", ts: 5 });
    expect(loadRolling(db, 3)?.text).toBe("Spanish practice.");
    expect(all(db, "SELECT key FROM settings WHERE key LIKE 'rolling_summary%'")).toEqual([]);
  });
});
