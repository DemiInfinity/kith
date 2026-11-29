// Structured desk items (src/lib/deskItems.ts): the rules of every kind, checked against the
// shared fixture that desktop/core/src/desk_items.rs runs too, so both apps show the same blocks
// after the same taps. UPDATE_FIXTURE=1 rewrites the expected blocks (then check the diff).

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { act, type Block, type Data, line, parseItem, start, ticking, view } from "../src/lib/deskItems";

const FIXTURE = fileURLToPath(new URL("../../desktop/core/fixtures/desk_items.json", import.meta.url));
const fx = JSON.parse(readFileSync(FIXTURE, "utf8")) as { items: Record<string, Data>; scripts: { item: string; actions: string[] }[]; expect: Block[][] };

/** The seeded generator both apps use in tests. */
function lcg(seed = 1) {
  let x = seed;
  return () => { x = (x * 16807) % 2147483647; return x / 2147483647; };
}
const T0 = 1_000_000;
function run(data: Data, actions: string[]): Block[] {
  const rand = lcg();
  let s = start(data, rand);
  actions.forEach((a, k) => { s = act(s, a, T0 + 1000 * k, rand); });
  return view(s, T0 + 1000 * actions.length);
}

describe("structured desk items", () => {
  const got = fx.scripts.map((sc) => run(fx.items[sc.item], sc.actions));
  if (process.env.UPDATE_FIXTURE) writeFileSync(FIXTURE, `${JSON.stringify({ ...fx, expect: got }, null, 1)}\n`);

  it.each(fx.scripts.map((sc, i) => [`${sc.item} after [${sc.actions.join(", ")}]`, i] as const))("%s matches the shared fixture", (_name, i) => {
    expect(got[i]).toEqual(fx.expect[i]);
  });

  it("only draws the kinds it knows, from valid JSON", () => {
    expect(parseItem(JSON.stringify(fx.items.quiz))?.type).toBe("quiz");
    expect(parseItem('{"type":"html"}')).toBeNull();
    expect(parseItem("<html>")).toBeNull();
  });

  it("marks a quiz once per question and scores it", () => {
    const blocks = run(fx.items.quiz, ["pick:1", "pick:0", "next", "pick:1", "next"]);
    expect(blocks[0]).toEqual({ t: "big", text: "1 / 2" });
  });

  it("counts a timer down, moves through phases and rounds, and needs the clock only while running", () => {
    let s = start(fx.items.timer);
    expect(ticking(s)).toBe(false);
    s = act(s, "start", 0);
    expect(ticking(s)).toBe(true);
    expect(view(s, 30_500).find((b) => b.t === "big")).toEqual({ t: "big", text: "00:30" });
    s = act(s, "tick", 60_000);
    expect(s).toMatchObject({ phase: 1, round: 1, running: true, endsAt: 120_000 });
    s = act(act(s, "tick", 120_000), "tick", 180_000);
    s = act(s, "tick", 240_000);
    expect(s.finished).toBe(true);
    expect(ticking({ ...s, running: false })).toBe(false);
  });

  it("finds word search words in any straight line, forwards or backwards", () => {
    const g = fx.items.wordsearch.grid as string[];
    expect(line(g, [0, 0], [0, 3])?.text).toBe("MARS");
    expect(line(g, [0, 3], [0, 0])?.text).toBe("SRAM");
    expect(line(g, [0, 0], [2, 1])).toBeNull();
    const after = run(fx.items.wordsearch, ["cell:2:4", "cell:0:4"]);
    expect(after.find((b) => b.t === "muted" && b.text.startsWith("Found"))).toEqual({ t: "muted", text: "Found 1 of 2" });
  });
});
