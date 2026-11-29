import { describe, expect, it } from "vitest";
import { SPRINGS, spring, squashStretch, stepSpring } from "../src/pip3d/springs";
import { GESTURES, isGesture, reactionFor, reactionTimeline, sentences } from "../src/pip3d/reactions";

describe("spring bones", () => {
  it("lag behind a head turn, then settle back to rest", () => {
    let s = spring();
    for (let i = 0; i < 30; i++) s = stepSpring(s, SPRINGS.back, 1 / 60, 0, 1.5, 0); // turning left for half a second
    expect(s.z).toBeGreaterThan(0.05);
    for (let i = 0; i < 300; i++) s = stepSpring(s, SPRINGS.back, 1 / 60, 0, 0, 0);
    expect(Math.abs(s.z)).toBeLessThan(0.005);
    expect(Math.abs(s.vz)).toBeLessThan(0.01);
  });
  it("swing back with an upward hop and never past their limit", () => {
    let s = spring();
    for (let i = 0; i < 20; i++) s = stepSpring(s, SPRINGS.front, 1 / 60, 0, 0, 25);
    expect(s.x).toBeLessThan(0);
    expect(Math.abs(s.x)).toBeLessThanOrEqual(SPRINGS.front.max);
  });
  it("stay stable at low frame rates (a long step is split up)", () => {
    let s = spring();
    for (let i = 0; i < 10; i++) s = stepSpring(s, SPRINGS.ear, 0.1, 3, -3, 10);
    for (let i = 0; i < 40; i++) s = stepSpring(s, SPRINGS.ear, 0.1, 0, 0, 0);
    expect(Number.isFinite(s.x) && Number.isFinite(s.z)).toBe(true);
    expect(Math.abs(s.x)).toBeLessThan(0.01);
  });
  it("ears are stiffer than hair, which is stiffer than the back hair", () => {
    expect(SPRINGS.ear.stiffness).toBeGreaterThan(SPRINGS.front.stiffness);
    expect(SPRINGS.front.stiffness).toBeGreaterThan(SPRINGS.back.stiffness);
  });
  it("squash and stretch stay within a gentle range", () => {
    expect(squashStretch(0, 0)).toBe(1);
    expect(squashStretch(3, 0)).toBeGreaterThan(1);
    expect(squashStretch(0, 0.1)).toBeLessThan(1);
    expect(squashStretch(100, 0)).toBeLessThanOrEqual(1.14);
    expect(squashStretch(0, 5)).toBeGreaterThanOrEqual(0.84);
  });
});

describe("reactions from the reply", () => {
  it("splits sentences and picks a reaction for each", () => {
    expect(sentences("Hi there! How was school? Fine.")).toEqual(["Hi there!", "How was school?", "Fine."]);
    expect(reactionFor("How was school?")).toBe("tilt");
    expect(reactionFor("That's brilliant!")).toBe("bounce");
    expect(reactionFor("Yes, I think so.")).toBe("nod");
    expect(reactionFor("Okay then.")).toBe("nod");
    expect(reactionFor("It rained today.")).toBeNull();
  });
  it("times them across the audio, at most one every 1.2 s", () => {
    const tl = reactionTimeline("Yes! That's amazing! Really? Tell me more.", 6);
    expect(tl[0]).toEqual({ at: 0, kind: "nod" });
    for (let i = 1; i < tl.length; i++) expect(tl[i].at - tl[i - 1].at).toBeGreaterThanOrEqual(1.2);
    expect(tl.every((r) => r.at <= 6)).toBe(true);
  });
  it("only knows the closed list of gestures, none of them close-contact", () => {
    expect(GESTURES).toEqual(["nod", "wave", "clap", "shrug", "think", "dance", "cheer", "thumbsup", "facepalm", "peek", "spin", "bow", "salute"]);
    expect(isGesture("wave")).toBe(true);
    expect(isGesture("hug")).toBe(false);
    expect(isGesture("kiss")).toBe(false);
    expect(isGesture(null)).toBe(false);
  });
});
