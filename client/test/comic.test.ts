import { describe, expect, it } from "vitest";
import { bubbleSvg, bubblesSvg, layoutBubbles, MAX_ACTORS, placeBubble, SCENE_GESTURES, SCENE_MOODS, slots, SPACING, wrapLines } from "../src/pip3d/comic";

describe("the scene composer", () => {
  it("stands everyone in their own spot, never touching", () => {
    for (let n = 1; n <= MAX_ACTORS; n++) {
      const xs = slots(n);
      expect(xs).toHaveLength(n);
      expect(xs.reduce((a, b) => a + b, 0)).toBeCloseTo(0);
      for (let i = 1; i < n; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(SPACING);
    }
  });
  it("has no affectionate moods or close-contact gestures", () => {
    expect(SCENE_MOODS).not.toContain("loving");
    expect(SCENE_GESTURES).toEqual(["none", "wave", "nod", "clap", "shrug", "think", "dance", "cheer", "thumbsup", "facepalm", "peek", "spin", "bow", "salute"]);
  });
  it("keeps bubbles inside the panel and apart from each other", () => {
    const heads = [0.3, 0.42, 0.55, 0.62];
    const bs = layoutBubbles(heads.map((x, i) => placeBubble("A fairly long thing to say out loud", "speech", x, 0.4, i, heads.length)));
    const sorted = [...bs].sort((a, b) => a.x - b.x);
    for (const b of sorted) { expect(b.x - b.w / 2).toBeGreaterThanOrEqual(0); expect(b.x + b.w / 2).toBeLessThanOrEqual(1); }
    for (let i = 1; i < sorted.length; i++) expect(sorted[i].x - sorted[i].w / 2).toBeGreaterThanOrEqual(sorted[i - 1].x + sorted[i - 1].w / 2 - 1e-9);
    // each tail still points at its own speaker
    bs.forEach((b, i) => expect(b.tx).toBe(heads[i]));
  });
  it("draws bubble text escaped, never as markup", () => {
    const b = placeBubble("<img src=x onerror=alert(1)> & hi", "speech", 0.5, 0.5, 0, 1);
    const svg = bubblesSvg([b], 1200, 800);
    expect(svg).not.toContain("<img");
    expect(svg).toContain("&lt;img");
    expect(bubbleSvg({ ...b, text: "  " }, 1200, 800)).toBe("");
    expect(bubbleSvg({ ...b, kind: "thought" }, 1200, 800)).toContain("<ellipse");
    expect(wrapLines("one two three four", 9)).toEqual(["one two", "three", "four"]);
  });
});
