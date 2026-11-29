// The 3D companion's gesture: one from a closed list, chosen next to the mood, never when a worry
// was raised, and nothing affectionate or close-contact.

import { beforeEach, describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { openDb, type DB } from "../src/db.js";
import { CompanionProfile, saveProfile } from "../src/settings.js";
import { Safety } from "../src/safety/check.js";
import { Studio } from "../src/desk/studio.js";
import { takeTurn, type Deps } from "../src/companion/chat.js";
import { checkGesture, GESTURES, gestureFor } from "../src/pip/gesture.js";
import type { CallOpts, LLM } from "../src/llm.js";

const msg = (t: string) => ({
  id: "m", type: "message", role: "assistant", model: "m", stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: "text", text: t, citations: null }],
}) as unknown as Anthropic.Message;

function fakeLLM(reply: string, worry = false): LLM {
  return {
    available: true,
    async call(opts: CallOpts) {
      const sys = JSON.stringify(opts.params.system);
      if (sys.includes("Decide whether their grown-up")) {
        return msg(JSON.stringify(worry
          ? { level: "today", categories: ["bullying"], parent_summary: "They mentioned being bullied.", steer: "be kind" }
          : { level: "none", categories: [], parent_summary: "", steer: "" }));
      }
      if (sys.includes("draft reply")) return msg(JSON.stringify({ ok: true, categories: [], reason: "" }));
      return msg(reply);
    },
  } as LLM;
}

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
  saveProfile(db, CompanionProfile.parse({ name: "Pip", setupDone: true }));
});
const deps = (llm: LLM): Deps => {
  const safety = new Safety(llm);
  return { db, llm, safety, reporters: [], studio: new Studio(db, llm, safety), childName: "Sam" };
};

describe("gestures", () => {
  it("are a closed list with nothing close-contact on it", () => {
    expect(GESTURES).toEqual(["nod", "wave", "clap", "shrug", "think", "dance", "cheer", "thumbsup", "facepalm", "peek", "spin", "bow", "salute"]);
    for (const bad of ["hug", "kiss", "hold_hands", "cuddle", "heart", "wink", "blow_kiss", "pat", "high_five", "lean"]) expect(checkGesture(bad)).toBeNull();
    for (const g of GESTURES) expect(checkGesture(g)).toBe(g);
    expect(checkGesture("wave")).toBe("wave");
    expect(checkGesture(3)).toBeNull();
  });
  it("come from the reply's words", () => {
    expect(gestureFor("Hiya! How was your day?", "happy")).toBe("wave");
    expect(gestureFor("Night night, talk tomorrow.", "happy")).toBe("wave");
    expect(gestureFor("You did it! Well done on that test.", "happy")).toBe("clap");
    expect(gestureFor("Hmm, let me think about that one.", "thinking")).toBe("think");
    expect(gestureFor("I'm not sure, it depends on the weather.", "happy")).toBe("shrug");
    expect(gestureFor("Yes, that's right.", "happy")).toBe("nod");
    expect(gestureFor("The capital of France is Paris.", "happy")).toBeNull();
    expect(gestureFor("Woohoo, you passed!", "happy")).toBe("cheer");
    expect(gestureFor("Happy birthday! Let's celebrate.", "happy")).toBe("dance");
    expect(gestureFor("Ooh, good idea, let's try it.", "happy")).toBe("thumbsup");
    expect(gestureFor("Oops, I got that wrong. It's 12.", "happy")).toBe("facepalm");
    expect(gestureFor("Guess what I found out?", "happy")).toBe("peek");
    expect(gestureFor("Ta-da! Here's your timetable.", "happy")).toBe("spin");
    expect(gestureFor("You're welcome!", "happy")).toBe("bow");
    expect(gestureFor("On it! Making the list now.", "happy")).toBe("salute");
  });
  it("never come with a concerned or resting reply", () => {
    expect(gestureFor("Well done for telling me.", "concerned")).toBeNull();
    expect(gestureFor("Hi! I'm resting now.", "resting")).toBeNull();
  });
  it("are in the turn result, and left out when a worry is raised", async () => {
    const t = await takeTurn(deps(fakeLLM("Hiya! What are we up to?")), { text: "hi pip", mode: "talk" });
    expect(t.gesture).toBe("wave");
    const w = await takeTurn(deps(fakeLLM("Hi. I'm going to let your grown-up know. You're not in trouble.", true)), { text: "people are mean to me", mode: "talk" });
    expect(w.report).not.toBeNull();
    expect(w.gesture).toBeNull();
  });
});
