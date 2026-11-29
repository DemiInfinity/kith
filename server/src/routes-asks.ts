// Asking to visit a blocked site, and the parent's browser tools: the asks themselves, the allowed
// sites, "Test a site", and the age bands with their categories. See desk/asks.ts and
// docs/safety.md ("Age bands", "Asking to visit a site"); the routes are listed in docs/desk.md.

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { DB } from "./db.js";
import { config } from "./config.js";
import { childName, requireRole } from "./auth.js";
import { loadParentSettings } from "./settings.js";
import type { Studio } from "./desk/studio.js";
import { allowRows, childAsks, decideAsk, listAsks, raiseAsk, removeAllowed } from "./desk/asks.js";
import { ageFrom, ASKABLE, BAND_DEFAULTS, BANDS, CATEGORIES, CATEGORY_KEYS, categoryLabel, effectiveBand, PUBLIC_LISTS } from "./desk/blocklist.js";
import { screenInput } from "./reporting/outside.js";
import type { Reporter } from "./reporting/reporter.js";
import type { SafetyChecker } from "./safety/check.js";

export interface AskDeps { db: DB; studio: Pick<Studio, "browser">; reporters: Reporter[]; safety: SafetyChecker; onChange?: () => void }

const either = requireRole("child", "parent");
const child = requireRole("child");
const parent = requireRole("parent");

export function registerAsks(app: FastifyInstance, d: AskDeps) {
  const { db, studio } = d;
  const changed = () => { try { d.onChange?.(); } catch { /* the stream may be gone */ } };

  // Her asks (no previews), or, for the parent, everything they need to answer them.
  app.get("/api/browser/asks", { preHandler: either }, async (req) => {
    const s = loadParentSettings(db).browser;
    if (req.user!.role === "child") return { asks: childAsks(db, s), asking: s.asks.enabled, reasonRequired: s.asks.reasonRequired };
    return { asks: listAsks(db).map((a) => ({ ...a, label: categoryLabel(a.category) })), allowed: allowRows(db), settings: s.asks };
  });

  // She asks to visit a blocked site. Her reason goes through the safety rules first (a worry is
  // reported the usual tell-first way); the site must be blocked, and in a category she may ask about.
  app.post("/api/browser/asks", { preHandler: child, config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (req, reply) => {
    const body = z.object({ url: z.string().min(1).max(500), reason: z.string().max(200).optional() }).parse(req.body ?? {});
    const s = loadParentSettings(db).browser;
    const v = studio.browser.verdict(body.url, s);
    if (!v.blocked) return reply.code(409).send({ error: "That site isn't blocked: you can open it." });
    if (!v.askable) {
      const msg = v.locked ? `That kind of site can't be unblocked, even by ${config.people.parentLabel}.` : !s.asks.enabled ? "That site's blocked." : "That kind of site can't be asked about.";
      return reply.code(409).send({ error: msg, code: v.locked ? "locked" : "not-askable" });
    }
    const reason = (body.reason ?? "").trim();
    const ok = await screenInput({ db, reporters: d.reporters, safety: d.safety, childName: childName(db) }, reply, reason, "an ask to visit a website", {
      categories: ["sexual", "personal_info", "romance", "meetup"],
      message: () => "Could you put that reason another way? Keep it short, and leave out personal details.",
    });
    if (!ok) return reply;
    const r = raiseAsk(db, s, { url: body.url, category: v.category, reason, by: "child" });
    if (!r.ok) return reply.code(r.code === "too-many" ? 429 : 409).send({ error: r.message, code: r.code });
    if (!r.duplicate) studio.browser.announce(r.ask);
    changed();
    const p = config.people.parentLabel;
    return { ask: { id: r.ask.id, host: r.ask.host, status: r.ask.status }, duplicate: r.duplicate, message: r.duplicate ? `You've already asked ${p} about ${r.ask.host}. They'll see it soon.` : `Asked ${p}. You'll see their answer here and in today's activity.` };
  });

  // The parent's answer. Only the parent; primary priority categories can't be allowed.
  app.post("/api/parent/browser/asks/:id", { preHandler: parent }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const { choice } = z.object({ choice: z.enum(["once", "week", "always", "no"]) }).parse(req.body ?? {});
    const r = decideAsk(db, loadParentSettings(db).browser, id, choice);
    if (!r.ok) return reply.code(409).send({ error: r.message });
    changed();
    return { ask: r.ask, words: r.words };
  });

  app.delete("/api/parent/browser/allow", { preHandler: parent }, async (req) => {
    const { host } = z.object({ host: z.string().min(1).max(200) }).parse(req.query ?? {});
    const removed = removeAllowed(db, host);
    changed();
    return { removed };
  });

  // "Test a site": which rule, if any, blocks a domain, in the settings as they are now.
  app.get("/api/parent/browser/test", { preHandler: parent }, async (req) => {
    const { site } = z.object({ site: z.string().min(1).max(300) }).parse(req.query ?? {});
    const url = /^https?:\/\//i.test(site) ? site.replace(/^http:/i, "https:") : `https://${site.trim()}`;
    const v = studio.browser.verdict(url);
    if (!v.blocked) return { blocked: false, host: v.host, why: v.why === "support" ? "A support service: always open." : v.why === "allowed" ? "You allowed this site." : v.why === "favourite" ? "One of the favourite sites." : "Not in any blocked category." };
    return v;
  });

  // The age bands, the categories (with tier and why), each band's defaults, and the lists in use.
  app.get("/api/parent/browser/bands", { preHandler: parent }, async () => {
    const p = loadParentSettings(db);
    const status = studio.browser.lists.status();
    return {
      bands: BANDS, defaults: BAND_DEFAULTS, askable: ASKABLE, parentLabel: config.people.parentLabel,
      categories: CATEGORY_KEYS.map((k) => ({ key: k, label: CATEGORIES[k].label, tier: CATEGORIES[k].tier, why: CATEGORIES[k].why })),
      age: ageFrom(p.age.birthYear, p.age.birthMonth), band: effectiveBand(p.age),
      lists: PUBLIC_LISTS.map((l) => ({ ...l, ...(status.find((x) => x.id === l.id) ?? {}) })),
    };
  });
}
