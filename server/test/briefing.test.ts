import { describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { openDb } from "../src/db.js";
import { buildBriefing, heartbeatAbilities, lastBriefing, roughTokens, type BriefingInput, type BriefTool } from "../src/companion/briefing.js";
import { CompanionProfile, defaultConnections, loadParentSettings, saveParentSettings, saveProfile } from "../src/settings.js";
import { takeTurn } from "../src/companion/chat.js";
import { Safety } from "../src/safety/check.js";
import { Studio } from "../src/desk/studio.js";
import type { CallOpts, LLM } from "../src/llm.js";

const t = (name: string, connection = "companion", level: "look" | "act" = "act", description = `Does ${name}.`): BriefTool => ({ name, connection, level, description });

const CORE = ["remember", "propose_soul_change", "tune_personality", "change_checkins", "request_language", "schedule", "recall_history", "start_desk_project", "change_desk_item", "save_character", "add_to_world"].map((n) => t(n));

/** Everything switched on at once: the largest the briefing gets. */
function everything(): BriefingInput {
  const conns = defaultConnections().map((c) => ({ ...c, enabled: true, features: { edit: true, calendar: true, tasks: true } }));
  return {
    tools: [
      ...CORE,
      t("board_post"), t("board_inbox", "companion", "look"), t("board_read", "companion", "look"), t("update_board_profile"),
      t("home_devices", "Home", "look"), t("home_control", "Home"),
      t("room__room_status", "room", "look"), t("room__room_control", "room"),
      t("kin__get_today", "kin", "look"), t("kin__list_events", "kin", "look"), t("kin__list_chores", "kin", "look"), t("kin__list_reminders", "kin", "look"),
      t("jellyfin__find_media", "jellyfin", "look"), t("jellyfin__make_playlist", "jellyfin"),
      t("calculator__calculate", "calculator", "look"), t("dictionary__define_word", "dictionary", "look"), t("web__read_page", "web", "look"),
      t("add_calendar_event"), t("add_reminder"),
      ...["google_files", "google_read_file", "calendar_events", "homework_list"].map((n) => t(n, "Google", "look")),
      ...["google_propose_edit", "google_mark_coursework", "calendar_propose", "homework_propose"].map((n) => t(n, "Google")),
      t("end_call"), t("use_skill", "skills", "look"),
    ],
    companion: "Pip", parent: "Mum", mode: "talk", connections: conns,
    browser: { enabled: true, mode: "blocklist" }, coursework: false, deskCanWork: true, googleLinked: true, calendarShared: true,
    quietHours: { start: "22:00", end: "07:00" }, quietNow: true, languages: ["Japanese", "Spanish"],
  };
}

function bare(): BriefingInput {
  return {
    tools: CORE, companion: "Pip", parent: "Mum", mode: "chat", connections: defaultConnections(),
    browser: { enabled: true, mode: "blocklist" }, coursework: false, deskCanWork: true, googleLinked: false, calendarShared: false,
    quietHours: { start: "22:00", end: "07:00" }, quietNow: false, languages: [],
  };
}

describe("the capabilities briefing", () => {
  it("lists the tools it has, grouped by area, and nothing it doesn't have", () => {
    const b = buildBriefing(bare());
    expect(b.stable).toContain("- Desk (making things): change_desk_item, start_desk_project");
    expect(b.stable).toContain("- Memory and you: change_checkins, propose_soul_change, recall_history, remember, tune_personality");
    for (const absent of ["end_call", "board_post", "google_files", "add_calendar_event", "home_control", "Voice call", "Google (their own account)", "use_skill"]) {
      expect(b.stable).not.toContain(absent);
    }
  });

  it("shows connections with their look/act level, and Google, home and calls when present", () => {
    const b = buildBriefing(everything());
    expect(b.stable).toContain("- Kin (calendar, chores, reminders) (look only): kin__get_today");
    expect(b.stable).toContain("- Jellyfin (films and music) (can act): jellyfin__find_media, jellyfin__make_playlist");
    expect(b.stable).toMatch(/- Home: home_control, home_devices, room__room_control, room__room_status/);
    expect(b.stable).toContain("- Voice call: end_call");
    expect(b.stable).toContain("- Plans: add_calendar_event, add_reminder, schedule");
    expect(b.stable).toContain("calendar_propose");
    expect(b.now).toContain("Web: in chat only with web__read_page");
    expect(b.now).toContain("quiet hours (22:00–07:00)");
    expect(b.now).toContain("Languages they're learning: Japanese, Spanish");
    expect(b.now).not.toContain("Switched off by");
  });

  it("picks up a tool it has never heard of from the tool list", () => {
    const i = bare();
    i.tools = [...i.tools, t("web_search", "companion", "look", "Search the web with SafeSearch strict. Use for facts."), t("read_upload", "companion", "look", "Read a file they uploaded.")];
    const b = buildBriefing(i);
    expect(b.stable).toContain("- read_upload (look only): Read a file they uploaded.");
    expect(b.stable).toContain("- web_search (look only): Search the web with SafeSearch strict.");
    expect(b.now).toContain("Web: in chat only with web_search");
  });

  it("says what's off and why", () => {
    const b = buildBriefing(bare());
    expect(b.now).toContain("Switched off by Mum: Bedroom lights (Home Assistant), Kin (calendar, chores, reminders), Jellyfin (films and music), Calculator, Dictionary, Google Drive (their own account), Websites.");
    expect(b.now).toContain("Mac Calendar & Reminders: not shared");
    expect(b.now).toContain("Web: no live web in chat; desk projects can look things up first");
    expect(b.now).toContain("Not on a call");

    const i = bare();
    i.connections = i.connections.map((c) => (c.kind === "google-drive" || c.kind === "kin" ? { ...c, enabled: true } : c));
    i.deskCanWork = false;
    i.browser = { enabled: false, mode: "blocklist" };
    const b2 = buildBriefing(i);
    expect(b2.now).toContain("Google: on, but their account isn't linked yet");
    expect(b2.now).toContain("Kin (calendar, chores, reminders): switched on, but not reachable right now.");
    expect(b2.now).toContain("desk's energy is used up");
    expect(b2.now).toContain("the desk browser is off");

    i.googleLinked = true;
    i.coursework = true;
    const b3 = buildBriefing(i);
    expect(b3.now).toContain("Not switched on by Mum: editing Docs/Sheets/Slides, their Google Calendar, a Homework list.");
    expect(b3.now).toContain("this is coursework, so you're a tutor only");
  });

  it("is deterministic: the stable part doesn't depend on tool order or on what's volatile", () => {
    const a = everything();
    const b = { ...everything(), tools: [...everything().tools].reverse(), quietNow: false, languages: [], deskCanWork: false };
    expect(buildBriefing(b).stable).toBe(buildBriefing(a).stable);
    expect(buildBriefing(a)).toEqual(buildBriefing(everything()));
  });

  it("stays compact, even with everything switched on", () => {
    const b = buildBriefing(everything());
    const tokens = roughTokens(`${b.stable}\n\n${b.now}`);
    expect(tokens).toBeLessThan(900);
    expect(roughTokens(b.stable)).toBeLessThan(800);
    expect(roughTokens(buildBriefing(bare()).stable + buildBriefing(bare()).now)).toBeLessThan(700);
  });

  it("tells the heartbeat what a beat can do, and which check-ins are off", () => {
    const p = CompanionProfile.parse({ checkins: { askHowThingsWent: false, morningHello: false, waterWhileRevising: true }, notifications: { checkins: false, reminders: true, deskReady: true } });
    const s = heartbeatAbilities(p, "Mum");
    expect(s).toContain("only shows in chat");
    expect(s).toContain("switched off asking how things went, a morning hello");
    expect(s).toContain("can't make things");
  });
});

describe("the briefing in a real turn", () => {
  it("goes in the cached safeguards block (stable) and the last block (now), and is kept for the parent", async () => {
    const db = openDb(":memory:");
    saveProfile(db, CompanionProfile.parse({ name: "Pip", setupDone: true }));
    const s = loadParentSettings(db);
    saveParentSettings(db, { ...s, connections: s.connections.map((c) => (c.kind === "calculator" ? { ...c, enabled: true } : c)) });
    const calls: CallOpts[] = [];
    const llm: LLM = {
      available: true,
      call: async (o: CallOpts) => {
        calls.push(o);
        const sys = JSON.stringify(o.params.system);
        const text = sys.includes("Decide whether their grown-up") ? JSON.stringify({ level: "none", categories: [], parent_summary: "", steer: "" })
          : sys.includes("draft reply") ? JSON.stringify({ ok: true, categories: [], reason: "" }) : "Hi!";
        return { id: "m", type: "message", role: "assistant", model: "x", stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text, citations: null }] } as unknown as Anthropic.Message;
      },
    } as LLM;
    const safety = new Safety(llm);
    await takeTurn({ db, llm, safety, reporters: [], studio: new Studio(db, llm, safety), childName: "Sam" }, { text: "what can you do?", mode: "chat" });
    const chat = calls.find((c) => c.kind === "chat")!;
    const system = chat.params.system as unknown as { text: string; cache_control?: unknown }[];
    expect(system[0].text.startsWith("SAFEGUARDS")).toBe(true);
    expect(system[0].text).toContain("WHAT YOU CAN DO");
    expect(system[0].text).toContain("- Calculator (look only): calculator__calculate");
    expect(system[0].cache_control).toBeTruthy();
    const last = system[system.length - 1];
    expect(last.cache_control).toBeUndefined();
    expect(last.text).toContain("Right now (what's off and why");
    expect(last.text).toContain("Switched off by");
    expect(system[0].text).not.toContain("You can't browse the internet");
    const kept = lastBriefing(db)!;
    expect(kept.stable).toBe(system[0].text.slice(system[0].text.indexOf("WHAT YOU CAN DO")));
    expect(kept.tokens).toBeGreaterThan(100);
  });
});
