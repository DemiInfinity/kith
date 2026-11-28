// The compactor evaluation against the real small model (config.anthropic.lowModel).
// Costs real money, though not much: about 40 compaction calls in all, roughly $0.02 on Haiku 5.5.
// Run by hand, never in CI:
//   KITH_EVAL_LIVE=1 ANTHROPIC_API_KEY=... npx tsx test/eval/live.ts
// Prints the same table as the offline evaluation, with the real cost per compaction.

import type Anthropic from "@anthropic-ai/sdk";
import { openDb } from "../../src/db.js";
import { AnthropicLLM, type CallOpts, type LLM } from "../../src/llm.js";
import { FIXTURES } from "./fixtures.js";
import { play, table, type Result } from "./harness.js";

if (process.env.KITH_EVAL_LIVE !== "1" || !process.env.ANTHROPIC_API_KEY) {
  console.error("Set KITH_EVAL_LIVE=1 and ANTHROPIC_API_KEY to run the live evaluation (it costs about $0.02).");
  process.exit(1);
}

class Recording implements LLM {
  available = true;
  calls: CallOpts[] = [];
  usage: { input: number; output: number }[] = [];
  constructor(private inner: LLM) {}
  async call(opts: CallOpts): Promise<Anthropic.Message> {
    this.calls.push(opts);
    const msg = await this.inner.call(opts);
    this.usage.push({ input: msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0), output: msg.usage.output_tokens });
    return msg;
  }
}

const ledger = openDb(":memory:");
const rows: Result[] = [];
for (const f of FIXTURES) {
  for (const strategy of ["before", "after"] as const) {
    rows.push(await play(f, strategy, new Recording(new AnthropicLLM(ledger, process.env.ANTHROPIC_API_KEY!))));
  }
}
console.log(table(rows));
const spent = (ledger.prepare("SELECT SUM(usd) AS usd, COUNT(*) AS n FROM spend").get() as { usd: number; n: number });
console.log(`\n${spent.n} calls, $${(spent.usd ?? 0).toFixed(4)} in all.`);
