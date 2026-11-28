// More of the OC workshop: the guided interview's ideas, version history, the moodboard, story
// seeds and changes to the world. The companion's calls here are priced on the desk budget, like
// the rest of the workshop's making, and every word it suggests gets the same output check as chat
// before she sees it. What she types is checked like anywhere outside chat (a
// worry is reported, she's told first); romance and personal details are turned down.

import type { FastifyInstance, FastifyReply } from "fastify";
import { config } from "./config.js";
import { childName, requireRole } from "./auth.js";
import { callJson, OfflineError } from "./llm.js";
import { isWorry, reportOutsideChat, screenInput, sendOutsideReport, withRuleWorries } from "./reporting/outside.js";
import { charactersForPrompt, getCharacter, listCharacters, listVersions, listWorld, PIN_ICONS, restoreVersion, sheetProblems, updateWorld } from "./desk/oc.js";
import {
  changeMembership, changeWorld, createMap, createWorld, deleteMap, getMap, getWorld, listMaps, listWorlds, mapWords, MembershipBody, removeWorld, saveMap,
  timelineOrder, worldCoverSvg,
} from "./desk/ocWorlds.js";
import { saveStory } from "./study/story.js";
import { moodboardSvg, moodboardWords } from "./desk/moodboard.js";
import { DeskError } from "./desk/deskClient.js";
import { checkOutputRules } from "./safety/rules.js";
import { IDEAS_SCHEMA, IDEAS_SYSTEM, IdeasBody, ideasInput, ideasPrompt, QUESTIONS, SEEDS_SCHEMA, SEEDS_SYSTEM, safeIdeas, safeSeeds } from "./desk/ocInterview.js";
import { z } from "zod";
import type { AppDeps } from "./routes.js";

const COSY = "Let's keep it cosy and friendly: no romance or grown-up stuff.";
const ROMANCE_WORDS = /\b(girlfriend|boyfriend|crush|dating|in love)\b/i;
const child = requireRole("child");
const either = requireRole("child", "parent");

const WorldChange = z.object({
  kind: z.enum(["place", "event", "group"]).optional(), name: z.string().max(60).optional(), note: z.string().max(400).optional(),
  when: z.string().max(40).optional(), x: z.number().min(0).max(100).optional(), y: z.number().min(0).max(100).optional(),
  pin: z.object({ icon: z.enum(PIN_ICONS), color: z.string().regex(/^#[0-9a-fA-F]{6}$/), size: z.number().int().min(1).max(3) }).optional(),
  // null takes the link away.
  mapId: z.number().int().positive().nullable().optional(), placeId: z.number().int().positive().nullable().optional(),
  characterIds: z.array(z.number().int().positive()).max(12).optional(),
}).strict();
const svgHeaders = { "Content-Type": "image/svg+xml; charset=utf-8", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox", "Cache-Control": "private, no-cache" };

export function registerOc(app: FastifyInstance, d: AppDeps) {
  const { db, llm, safety, studio } = d;

  /** Her words, checked before anything is asked of the model. */
  const okText = async (reply: FastifyReply, text: string, where: string) => {
    const ok = await screenInput({ db, reporters: d.reporters, safety, childName: childName(db) }, reply, text, where, {
      categories: ["sexual", "romance", "personal_info"],
      message: (bad) => (bad.includes("personal_info") ? "Leave out personal details like your address or school." : COSY),
    });
    if (ok && ROMANCE_WORDS.test(text)) { reply.code(422).send({ error: COSY }); return false; }
    return ok;
  };

  /** Her own writing (sheets, the world): a worry the fixed rules find is reported, she's told first. */
  const worry = (reply: FastifyReply, text: string) => {
    const v = withRuleWorries({ level: "none", categories: [], parentSummary: "", steer: "", source: "rules" }, text);
    if (!isWorry(v)) return false;
    sendOutsideReport(reply, reportOutsideChat({ db, reporters: d.reporters, childName: childName(db) }, v, "the OC workshop"));
    return true;
  };

  /** A small JSON call on the desk budget. Null (and a reply sent) when it can't run. */
  async function deskJson<T>(reply: FastifyReply, system: string, prompt: string, schema: Record<string, unknown>, parse: (v: unknown) => T, maxTokens = 1200): Promise<T | null> {
    if (!llm.available) { reply.code(409).send({ error: "Ideas need the API key to be set up first. Your own ideas always work." }); return null; }
    if (!studio.deskEnergy().canWork) { reply.code(409).send({ error: "The desk's energy for today is used up. It tops up tomorrow; your own ideas always work." }); return null; }
    try {
      return await callJson(llm, {
        bucket: "desk", kind: "oc",
        params: { model: config.anthropic.lowModel, max_tokens: maxTokens, output_config: { effort: "low" }, system, messages: [{ role: "user", content: prompt }] } as never,
        schema, parse,
      });
    } catch (err) {
      if (err instanceof OfflineError) { reply.code(503).send({ error: err.message }); return null; }
      reply.code(502).send({ error: "I couldn't think of ideas just now. Try again in a moment, or use your own." });
      return null;
    }
  }

  // ── The guided interview ───────────────────────────────────────────────────────────────
  app.get("/api/oc/interview", { preHandler: child }, async () => ({ questions: QUESTIONS }));

  app.post("/api/oc/ideas", { preHandler: child, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const b = IdeasBody.parse(req.body);
    if (!(await okText(reply, ideasInput(b), "the OC interview"))) return;
    const prompt = ideasPrompt(b);
    const out = await deskJson(reply, IDEAS_SYSTEM, prompt, IDEAS_SCHEMA, (v) => z.object({ ideas: z.array(z.string()) }).parse(v));
    if (!out) return;
    const ideas = safeIdeas(b.field, out.ideas);
    const check = ideas.length ? await safety.checkOutput(ideas.join("\n"), prompt.slice(0, 2000), "desk") : { ok: false };
    if (!check.ok) return reply.code(422).send({ error: "I couldn't come up with ideas that are okay just now. Your own idea is the best one anyway!" });
    return { ideas };
  });

  // ── Version history (the last 20 saves of each character) ─────────────────────────────────
  const cid = (req: { params: unknown }) => Number((req.params as { id: string }).id);
  app.get("/api/oc/characters/:id/versions", { preHandler: either }, async (req, reply) => {
    if (!getCharacter(db, cid(req))) return reply.code(404).send({ error: "not found" });
    return { versions: listVersions(db, cid(req)).map((v) => ({ id: v.id, ts: v.ts, sheet: v.sheet })) };
  });
  app.post("/api/oc/characters/:id/versions/:vid/restore", { preHandler: child }, async (req, reply) => {
    const r = restoreVersion(db, cid(req), Number((req.params as { vid: string }).vid));
    if (r.ok) return r.character;
    return reply.code("missing" in r ? 404 : 422).send({ error: `Not put back: ${r.problems.join("; ")}` });
  });

  // ── The moodboard: an SVG drawn from the sheet, the same every time, kept on the desk ─────
  app.get("/api/oc/characters/:id/moodboard.svg", { preHandler: either }, async (req, reply) => {
    const c = getCharacter(db, cid(req));
    if (!c) return reply.code(404).send({ error: "not found" });
    return reply.header("Content-Type", "image/svg+xml; charset=utf-8").header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox").header("Cache-Control", "private, no-cache")
      .send(moodboardSvg(c.sheet));
  });
  app.post("/api/oc/characters/:id/moodboard", { preHandler: child, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = getCharacter(db, cid(req));
    if (!c) return reply.code(404).send({ error: "not found" });
    // Her words were checked when the sheet was saved; the fixed output rules read them again, as for anything on the desk.
    if (checkOutputRules(moodboardWords(c.sheet)).length || sheetProblems(c.sheet).length) return reply.code(422).send({ error: "That moodboard can't go on the desk." });
    try {
      const item = await studio.desk.create({
        kind: "moodboard", title: `${c.sheet.name.slice(0, 60)}’s moodboard`, icon: "🎨", format: "svg",
        summary: "palette, traits and theme song", characterIds: [c.id], content: moodboardSvg(c.sheet),
      });
      return item;
    } catch (err) {
      if (err instanceof DeskError) return reply.code(err.problems.length ? 422 : 503).send({ error: err.problems.length ? `The desk didn't keep it: it ${err.problems.join(", ")}.` : err.message });
      throw err;
    }
  });

  // ── Story seeds: "Three story seeds for Luna" (the desk budget, checked like chat) ──────────
  app.post("/api/oc/characters/:id/seeds", { preHandler: child, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = getCharacter(db, cid(req));
    if (!c) return reply.code(404).send({ error: "not found" });
    const prompt = `Three story seeds starring this character:\n${charactersForPrompt(db, [c.id])}`;
    const out = await deskJson(reply, SEEDS_SYSTEM, prompt, SEEDS_SCHEMA, (v) => z.object({ seeds: z.array(z.object({ title: z.string(), pitch: z.string() })) }).parse(v), 1500);
    if (!out) return;
    const seeds = safeSeeds(out.seeds);
    const check = seeds.length ? await safety.checkOutput(seeds.map((s) => `${s.title}\n${s.pitch}`).join("\n\n"), prompt.slice(0, 2000), "desk") : { ok: false };
    if (!check.ok) return reply.code(422).send({ error: "I couldn't think of story seeds that are okay just now. Try again in a moment." });
    return { seeds };
  });

  // ── The world: places on the map, events on the timeline (adding and deleting are in routes.ts) ──
  // ── Worlds: her characters' stories or universes, each with its own places, events, groups and maps ──
  const wid = (req: { params: unknown }) => Number((req.params as { id: string }).id);
  const notSaved = (reply: FastifyReply, r: { problems: string[]; missing?: boolean }) =>
    reply.code(r.missing ? 404 : 422).send({ error: `Not saved: ${r.problems.join("; ")}` });
  const words = (b: unknown, keys: string[]) => keys.map((k) => (b as Record<string, unknown> | null)?.[k]).filter((x): x is string => typeof x === "string").join(". ");

  app.get("/api/oc/worlds", { preHandler: either }, async () => ({ worlds: listWorlds(db) }));
  app.post("/api/oc/worlds", { preHandler: child }, async (req, reply) => {
    if (worry(reply, words(req.body, ["name", "premise"]))) return;
    const r = createWorld(db, req.body);
    return r.ok ? r.world : notSaved(reply, r);
  });
  /** One world and everything in it: its characters, places, events, groups and maps. */
  app.get("/api/oc/worlds/:id", { preHandler: either }, async (req, reply) => {
    const w = getWorld(db, wid(req));
    if (!w) return reply.code(404).send({ error: "not found" });
    return { world: w, characters: listCharacters(db, w.id), entries: listWorld(db, w.id), maps: listMaps(db, w.id) };
  });
  app.put("/api/oc/worlds/:id", { preHandler: child }, async (req, reply) => {
    if (worry(reply, words(req.body, ["name", "premise"]))) return;
    const r = changeWorld(db, wid(req), req.body);
    return r.ok ? r.world : notSaved(reply, r);
  });
  // What happens to its characters is always said: ?characters=keep (they stay, Unsorted if in no other world) or delete.
  app.delete("/api/oc/worlds/:id", { preHandler: child }, async (req, reply) => {
    const how = (req.query as { characters?: string }).characters;
    if (how !== "keep" && how !== "delete") return reply.code(400).send({ error: "Say what happens to its characters: keep or delete." });
    const r = removeWorld(db, wid(req), how);
    return r ? { ok: true, ...r } : reply.code(404).send({ error: "not found" });
  });
  app.get("/api/oc/worlds/:id/cover.svg", { preHandler: either }, async (req, reply) => {
    const w = getWorld(db, wid(req));
    if (!w) return reply.code(404).send({ error: "not found" });
    return reply.headers(svgHeaders).send(worldCoverSvg(w));
  });
  /** In or out of a world, moved, made at home there, or copied into it. */
  app.post("/api/oc/characters/:id/worlds", { preHandler: child }, async (req, reply) => {
    const p = MembershipBody.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "That change didn't make sense." });
    const r = changeMembership(db, cid(req), p.data);
    return r.ok ? r.character : notSaved(reply, r);
  });

  // ── Maps (several per world) ────────────────────────────────────────────────────────────
  const mapWorry = (reply: FastifyReply, body: unknown) => {
    const b = (body ?? {}) as { name?: unknown; doc?: unknown };
    const all = [typeof b.name === "string" ? b.name : ""];
    try { all.push(...mapWords("", b.doc as never)); } catch { /* not a map yet: checked when it's parsed */ }
    return worry(reply, all.filter((x) => typeof x === "string" && x).join(". "));
  };
  app.get("/api/oc/worlds/:id/maps", { preHandler: either }, async (req, reply) => {
    if (!getWorld(db, wid(req))) return reply.code(404).send({ error: "not found" });
    return { maps: listMaps(db, wid(req)) };
  });
  app.post("/api/oc/worlds/:id/maps", { preHandler: child }, async (req, reply) => {
    if (mapWorry(reply, req.body)) return;
    const b = (req.body ?? {}) as { name?: unknown; doc?: unknown };
    const r = createMap(db, wid(req), b.name, b.doc ?? {});
    return r.ok ? r.map : notSaved(reply, r);
  });
  app.get("/api/oc/maps/:id", { preHandler: either }, async (req, reply) => getMap(db, wid(req)) ?? reply.code(404).send({ error: "not found" }));
  app.put("/api/oc/maps/:id", { preHandler: child, bodyLimit: 128 * 1024 }, async (req, reply) => {
    if (mapWorry(reply, req.body)) return;
    const b = (req.body ?? {}) as { name?: unknown; doc?: unknown };
    const r = saveMap(db, wid(req), { name: b.name, doc: b.doc });
    return r.ok ? r.map : notSaved(reply, r);
  });
  app.delete("/api/oc/maps/:id", { preHandler: child }, async (req, reply) => {
    const r = deleteMap(db, wid(req));
    return r.ok ? r : reply.code(r.missing ? 404 : 409).send({ error: r.problems.join("; ") });
  });

  // ── A Kith story (Create › Stories) from a world: its cast, premise, places and timeline in the bible ──
  app.post("/api/oc/worlds/:id/story", { preHandler: child }, async (req, reply) => {
    const w = getWorld(db, wid(req));
    if (!w) return reply.code(404).send({ error: "not found" });
    const b = z.object({ title: z.string().trim().min(1).max(80).optional(), characterIds: z.array(z.number().int().positive()).max(6).optional() }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "That didn't make sense." });
    if (b.data.title && worry(reply, b.data.title)) return;
    if (b.data.title && sheetProblems({ backstory: b.data.title }).length) return reply.code(422).send({ error: COSY });
    const members = listCharacters(db, w.id);
    const cast = (b.data.characterIds ?? members.map((c) => c.id)).filter((id) => members.some((c) => c.id === id)).slice(0, 6);
    const entries = listWorld(db, w.id);
    const places = entries.filter((e) => e.kind === "place").slice(0, 12);
    const events = timelineOrder(entries.filter((e) => e.kind === "event")).slice(0, 12);
    const bible = [
      `World: ${w.name}${w.premise ? ` (${w.premise})` : ""}`,
      cast.length ? `Cast: ${cast.map((id) => members.find((c) => c.id === id)!.sheet.name).join(", ")}` : "",
      places.length ? `Places: ${places.map((p) => p.name).join(", ")}` : "",
      events.length ? `Timeline so far: ${events.map((e) => `${e.when ? `${e.when}: ` : ""}${e.name}`).join("; ")}` : "",
    ].filter(Boolean).join("\n").slice(0, 4000);
    return saveStory(db, null, { title: b.data.title ?? `A ${w.name} story`.slice(0, 80), friendLabel: "my friend", characterIds: cast, bible, worldId: w.id });
  });

  app.put("/api/oc/world/:id", { preHandler: child }, async (req, reply) => {
    const p = WorldChange.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "That change didn't make sense." });
    const b = p.data;
    if (worry(reply, [b.name, b.note, b.when].filter(Boolean).join(". "))) return;
    const r = updateWorld(db, Number((req.params as { id: string }).id), b);
    if (r.ok) return r;
    return reply.code("missing" in r ? 404 : 422).send({ error: `Not saved: ${r.problems.join("; ")}` });
  });
}
