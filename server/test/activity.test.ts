// What Pip is doing: the mapping from what's really happening to an activity, the catalogue's list,
// and nothing affectionate or close-contact.

import { describe, expect, it } from "vitest";
import { activityFor, deskActivity, hobbyActivities } from "../src/pip/activity.js";
import { ACTIVITIES, CATALOGUE, Look, NEW_CHARACTER } from "../src/pip/look.js";

const HOBBY = hobbyActivities(CATALOGUE.activities);
const base = { hour: 14, minute: 0, day: 20000 };

describe("the activities", () => {
  it("keep version 1's six first, then the new ones, each with status words", () => {
    expect(ACTIVITIES.slice(0, 6)).toEqual(["none", "study", "art", "writing", "cocoa", "sleepy"]);
    expect(ACTIVITIES.length).toBeGreaterThanOrEqual(30);
    for (const a of CATALOGUE.activities) { expect(a.status, a.id).toBeTruthy(); expect(a.id).not.toMatch(/hug|kiss|cuddle|hold/); }
    expect(Look.safeParse({ ...NEW_CHARACTER, activity: "stargazing", hobbies: ["music", "stars"] }).success).toBe(true);
    expect(Look.safeParse({ ...NEW_CHARACTER, activity: "kissing" }).success).toBe(false);
    expect(Look.safeParse({ ...NEW_CHARACTER, hobbies: ["dating"] }).success).toBe(false);
  });
  it("every hobby has activities, and every activity it names exists", () => {
    for (const h of CATALOGUE.hobbies) expect(HOBBY[h.id]?.length ?? 0, h.id).toBeGreaterThan(0);
    for (const list of Object.values(HOBBY)) for (const a of list) expect(ACTIVITIES).toContain(a);
  });
});

describe("what Pip is doing", () => {
  it("follows the desk job's kind, deterministically", () => {
    expect(deskActivity("story", "The lost kitten")).toBe("notebook");
    expect(deskActivity("comic", "Bramble's day")).toBe("sketchpad");
    expect(deskActivity("sketch", "A fox")).toBe("sketchpad");
    expect(deskActivity("quiz", "Fractions")).toBe("laptop");
    expect(deskActivity("slides", "Volcanoes")).toBe("laptop");
    expect(deskActivity("game", "Catch the stars")).toBe("laptop");
    expect(deskActivity("map", "The island")).toBe("map");
    const magic = deskActivity("story", "The wizard's potion");
    expect(["potion", "spell"]).toContain(magic);
    expect(deskActivity("story", "The wizard's potion")).toBe(magic);
    expect(activityFor({ ...base, deskJob: { kind: "quiz", title: "Fractions" } })).toEqual({ activity: "laptop", why: "desk job" });
  });
  it("puts quiet hours, resting and Low power first, then browsing, music, study, languages and art", () => {
    expect(activityFor({ ...base, quiet: true, deskJob: { kind: "quiz", title: "x" } }).activity).toBe("sleepy");
    expect(activityFor({ ...base, resting: true }).activity).toBe("napping");
    expect(activityFor({ ...base, browsing: true }).activity).toBe("tablet");
    expect(["music", "dancing"]).toContain(activityFor({ ...base, music: true }).activity);
    expect(activityFor({ ...base, mode: "study" }).activity).toBe("flashcards");
    expect(activityFor({ ...base, mode: "languages" }).activity).toBe("reading");
    expect(activityFor({ ...base, mode: "art" }).activity).toBe("sketchpad");
    expect(activityFor({ ...base, lowPower: true }).activity).toBe("napping");
  });
  it("packs a school bag on school mornings, yawns awake early, and winds down in the evening", () => {
    expect(activityFor({ ...base, hour: 7, minute: 20, schoolDay: true, schoolStart: "08:30" }).activity).toBe("packing");
    expect(activityFor({ ...base, hour: 7, minute: 20, schoolDay: false }).activity).toBe("waking");
    expect(["cocoa", "reading", "stargazing"]).toContain(activityFor({ ...base, hour: 19 }).activity);
    expect(["cocoa", "reading", "stargazing"]).toContain(activityFor({ ...base, hour: 21 }).activity);
  });
  it("picks one of her hobbies now and then when free, and otherwise nothing", () => {
    const seen = new Set<string>();
    for (let m = 0; m < 24 * 60; m += 10) { const r = activityFor({ ...base, hour: 10 + Math.floor(m / 600), minute: m % 60, hobbies: ["music", "games"], hobbyActivities: HOBBY }); seen.add(r.activity); }
    expect([...seen].every((a) => a === "none" || [...HOBBY.music, ...HOBBY.games].includes(a))).toBe(true);
    expect(seen.has("none")).toBe(true);
    expect(activityFor({ ...base }).activity).toBe("none");
  });
});
