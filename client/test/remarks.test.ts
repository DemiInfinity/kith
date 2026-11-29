// The little-comments hub: events are batched and debounced, the same thing counts once, nothing is
// sent when it's off or while a reply is pending, and a remark reaches the bubble.

import { describe, expect, it } from "vitest";
import { DEBOUNCE_MS, lookParts, MAX_EVENTS, MAX_WAIT_MS, MIN_ASK_MS, RemarkHub, type Remark, type RemarkBatch } from "../src/lib/remarks";

/** A hub on a fake clock: `tick(ms)` moves time on and runs any timers that are due. */
function rig(reply: Remark | null = null) {
  let t = 1_000_000;
  let timers: { at: number; fn: () => void; id: number }[] = [];
  let next = 1;
  const sent: RemarkBatch[] = [];
  const hub = new RemarkHub({
    send: async (b) => { sent.push(b); return reply; },
    now: () => t,
    setTimer: (fn, ms) => { const id = next++; timers.push({ at: t + ms, fn, id }); return id; },
    clearTimer: (id) => { timers = timers.filter((x) => x.id !== id); },
  });
  const tick = async (ms: number) => {
    const end = t + ms;
    for (;;) {
      const due = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers = timers.filter((x) => x !== due);
      t = due.at;
      due.fn();
      await Promise.resolve(); await Promise.resolve();
    }
    t = end;
  };
  return { hub, sent, tick };
}

describe("the remarks hub", () => {
  it("waits for a quiet moment, then sends the batch once", async () => {
    const { hub, sent, tick } = rig();
    hub.report("oc", { kind: "oc.look", part: "tail", characterId: 1 });
    await tick(DEBOUNCE_MS - 100);
    hub.report("oc", { kind: "oc.look", part: "hair", characterId: 1 });
    await tick(DEBOUNCE_MS - 100);
    expect(sent).toHaveLength(0);
    await tick(200);
    expect(sent).toEqual([{ screen: "oc", events: [{ kind: "oc.look", part: "tail", characterId: 1 }, { kind: "oc.look", part: "hair", characterId: 1 }] }]);
    expect(hub.pending()).toBe(0);
  });
  it("doesn't wait for ever while she keeps going", async () => {
    const { hub, sent, tick } = rig();
    for (let i = 0; i < 20; i++) { hub.report("map", { kind: "map.region", mapId: i }); await tick(1000); }
    expect(sent.length).toBeGreaterThanOrEqual(1);
    expect(sent[0].events.length).toBeLessThanOrEqual(MAX_EVENTS);
    // The first batch went at the latest MAX_WAIT_MS after the first event.
    expect(sent[0].events[0].mapId).toBeLessThanOrEqual(Math.ceil(MAX_WAIT_MS / 1000));
  });
  it("the same thing again counts once (the newest)", async () => {
    const { hub, sent, tick } = rig();
    for (let i = 0; i < 5; i++) hub.report("oc", { kind: "oc.look", part: "tail", characterId: 2 });
    hub.report("oc", { kind: "oc.saved", characterId: 2 });
    hub.report("oc", { kind: "oc.look", part: "tail", characterId: 2 });
    await tick(DEBOUNCE_MS);
    expect(sent[0].events).toEqual([{ kind: "oc.saved", characterId: 2 }, { kind: "oc.look", part: "tail", characterId: 2 }]);
  });
  it("asks at most every MIN_ASK_MS, keeping what came in meanwhile", async () => {
    const { hub, sent, tick } = rig();
    hub.report("study", { kind: "study.quiz", n: 3, of: 4 });
    await tick(DEBOUNCE_MS);
    hub.report("study", { kind: "study.flashcards", n: 10 });
    await tick(DEBOUNCE_MS);
    expect(sent).toHaveLength(1);
    await tick(MIN_ASK_MS);
    expect(sent).toHaveLength(2);
    expect(sent[1].events).toEqual([{ kind: "study.flashcards", n: 10 }]);
  });
  it("a new screen starts a new batch", async () => {
    const { hub, sent, tick } = rig();
    hub.report("oc", { kind: "oc.saved", characterId: 1 });
    hub.report("art", { kind: "art.piece" });
    await tick(DEBOUNCE_MS);
    expect(sent).toEqual([{ screen: "art", events: [{ kind: "art.piece" }] }]);
  });
  it("sends nothing when she's switched it off", async () => {
    const { hub, sent, tick } = rig();
    hub.report("oc", { kind: "oc.saved", characterId: 1 });
    hub.setLevel("off");
    hub.report("oc", { kind: "oc.saved", characterId: 1 });
    await tick(MAX_WAIT_MS * 2);
    expect(sent).toHaveLength(0);
  });
  it("holds off while a chat reply is pending", async () => {
    const { hub, sent, tick } = rig();
    hub.setBusy(true);
    hub.report("oc", { kind: "oc.saved", characterId: 1 });
    await tick(DEBOUNCE_MS * 3);
    expect(sent).toHaveLength(0);
    hub.setBusy(false);
    await tick(MIN_ASK_MS);
    expect(sent).toHaveLength(1);
  });
  it("hands a remark to the bubble, and keeps it for the reply chip", async () => {
    const r = { id: "abcdefgh12", text: "Ooh, a dragon tail. Very Luna.", mood: "happy" as const, gesture: "thumbsup" };
    const { hub, tick } = rig(r);
    const seen: Remark[] = [];
    hub.subscribe((x) => seen.push(x));
    hub.report("oc", { kind: "oc.look", part: "tail", characterId: 1 });
    await tick(DEBOUNCE_MS);
    expect(seen).toEqual([r]);
    expect(hub.get(r.id)?.text).toBe(r.text);
  });
  it("reads look changes by category only", () => {
    expect(lookParts({ hair: "dark", tail: { id: "fox" }, mood: "happy" }, { hair: "dark", tail: { id: "dragon" }, mood: "sleepy" })).toEqual(["tail"]);
    expect(lookParts({ hairStyle: "short", outfitHex: "#111111" }, { hairStyle: "long", outfitHex: "#222222", name: "Luna" }).sort()).toEqual(["hair", "outfit"]);
    expect(lookParts(null, { hair: "x" })).toEqual([]);
  });
});
