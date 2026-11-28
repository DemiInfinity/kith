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
import { charactersForPrompt, getCharacter, listVersions, restoreVersion, sheetProblems, updateWorld } from "./desk/oc.js";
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
}).strict();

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
