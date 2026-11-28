// The compactor evaluation, offline: every fixture through the old prose compactor ("before") and
// the structured one ("after"), with a simulated summariser that's either faithful or forgetful.
// Prints the results table (run with `npx vitest run test/compactor.eval.test.ts`), and holds the
// new compactor to its guarantees. For numbers from the real small model, see test/eval/live.ts.

import { describe, expect, it } from "vitest";
import { FIXTURES } from "./eval/fixtures.js";
import { play, SimModel, table, verbatimTokens, type Result } from "./eval/harness.js";
import { SUMMARY_MAX_TOKENS } from "../src/companion/compactor.js";
import { HISTORY_MAX_TOKENS, splitForSummary } from "../src/companion/context.js";

describe("compactor evaluation (simulated summariser)", () => {
  for (const mode of ["faithful", "forgetful"] as const) {
    it(`${mode} model: before vs after`, async () => {
      const rows: Result[] = [];
      for (const f of FIXTURES) {
        rows.push(await play(f, "before", new SimModel(f, mode)));
        rows.push(await play(f, "after", new SimModel(f, mode)));
      }
      console.log(`\n${mode} summariser\n${table(rows)}\n`);
      for (const r of rows.filter((x) => x.strategy === "after")) {
        // Everything that should survive does, boundaries and worries included, whatever the model forgets.
        expect(r.missed, r.fixture).toEqual([]);
        expect(r.pinned).toBe(r.pinnedOf);
        expect(r.chitLeaks).toBe(0);
        expect(r.maxSummaryTokens).toBeLessThanOrEqual(SUMMARY_MAX_TOKENS);
        // The summary (in the cached system block) changes only when a compaction runs.
        expect(r.summaryChanges).toBeLessThanOrEqual(r.compactions);
        if (mode === "faithful") expect(r.gone).toBe(r.goneOf);
      }
      const after = rows.filter((r) => r.strategy === "after").reduce((t, r) => t + r.kept, 0);
      const before = rows.filter((r) => r.strategy === "before").reduce((t, r) => t + r.kept, 0);
      expect(after).toBeGreaterThanOrEqual(before);
    });
  }

  it("budgets Japanese by real size, not characters/4", () => {
    const f = FIXTURES.find((x) => x.name === "japanese practice")!;
    const msgs = f.turns.flatMap((t, i) => [
      { id: i * 2 + 1, ts: i, role: "child", text: t.child, mode: "chat" },
      { id: i * 2 + 2, ts: i, role: "companion", text: t.pip, mode: "chat" },
    ]);
    // What the old estimate kept word for word vs what it really is.
    const legacyKeep = (() => {
      let kept = 0; let i = msgs.length;
      while (i > 0 && kept + Math.ceil(msgs[i - 1].text.length / 4) + 4 <= 3500) { kept += Math.ceil(msgs[i - 1].text.length / 4) + 4; i--; }
      return msgs.slice(i);
    })();
    const { keep } = splitForSummary(msgs);
    console.log(`japanese verbatim window: before ≈${verbatimTokens(legacyKeep)} real tokens (believed 3500), after ≈${verbatimTokens(keep)}`);
    expect(verbatimTokens(keep)).toBeLessThanOrEqual(3600);
    expect(verbatimTokens(legacyKeep)).toBeGreaterThan(HISTORY_MAX_TOKENS);
  });
});
