// The parent's connector routes: the safe catalogue, searching the MCP Registry, checking an MCP server's tools, approving
// (and pinning) the ones the parent picks, and the server-side tokens. Parent only.

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { DB } from "./db.js";
import { requireRole } from "./auth.js";
import { canStoreKeys } from "./apikey.js";
import { Connection, isMcpKind, loadParentSettings, saveParentSettings } from "./settings.js";
import { CATALOGUE } from "./connections/catalogue.js";
import { approveMcp, inspectMcp, removeToken, saveToken, tokenStatus, type McpDeps } from "./connections/mcp.js";
import { cleanQuery, searchRegistry, type RegistryDeps } from "./connections/registry.js";

const parent = requireRole("parent");
const Id = z.string().regex(/^[a-z0-9-]{2,32}$/);
const limit = { rateLimit: { max: 20, timeWindow: "1 minute" } };

/** The parent's copy of a connector, with the server-only fields kept as the server has them. */
function fromParent(db: DB, raw: unknown): Connection | string {
  const p = Connection.safeParse(raw);
  if (!p.success) return p.error.issues[0]?.message ?? "That connector isn't right.";
  if (!isMcpKind(p.data.kind)) return "Only MCP connectors have tools to check.";
  const saved = loadParentSettings(db).connections.find((c) => c.id === p.data.id);
  return { ...p.data, legacyTrust: saved?.legacyTrust ?? false };
}

export function registerConnections(app: FastifyInstance, db: DB, deps: McpDeps = {}, registryDeps: RegistryDeps = {}) {
  app.get("/api/parent/connections/catalogue", { preHandler: parent }, async () => ({
    catalogue: CATALOGUE,
    tokens: tokenStatus(db, loadParentSettings(db).connections),
    canStoreTokens: canStoreKeys(),
  }));

  // "Find an MCP server": the public MCP Registry, hosted servers only, tidied and cached for an
  // hour. Community listings: picking one only fills in the form, which is checked as usual.
  app.get("/api/parent/connections/registry", { preHandler: parent, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const q = req.query as { q?: unknown; cursor?: unknown };
    const query = cleanQuery(q.q);
    if (query === null) return reply.code(400).send({ error: "Search with at least 3 letters or numbers." });
    const cursor = typeof q.cursor === "string" ? q.cursor.slice(0, 300) : "";
    return searchRegistry(query, cursor, registryDeps);
  });

  // Each saved MCP connector, checked against what the parent approved: "changed, needs review".
  app.get("/api/parent/connections/status", { preHandler: parent, config: limit }, async () => {
    const conns = loadParentSettings(db).connections.filter((c) => isMcpKind(c.kind) && c.url);
    const out = await Promise.all(conns.map(async (c) => {
      const r = await inspectMcp(db, c, deps);
      return [c.id, r.ok
        ? { ok: true, needsReview: r.needsReview, urlChanged: r.urlChanged, approved: r.tools.filter((t) => t.enabled).length, changed: r.tools.filter((t) => t.status === "changed").map((t) => t.name), added: r.tools.filter((t) => t.status === "new").map((t) => t.name), missing: r.missing, pinnedAt: r.pinnedAt }
        : { ok: false, error: r.error }] as const;
    }));
    return { status: Object.fromEntries(out) };
  });

  // Look at a server's tools without changing anything (the connector needn't be saved yet).
  app.post("/api/parent/connections/inspect", { preHandler: parent, config: limit }, async (req, reply) => {
    const c = fromParent(db, (req.body as { connection?: unknown })?.connection);
    if (typeof c === "string") return reply.code(400).send({ error: c });
    return inspectMcp(db, c, deps);
  });

  // Switch on the tools the parent picked, pin the server's list as it is now, and save the connector.
  app.post("/api/parent/connections/approve", { preHandler: parent, config: limit }, async (req, reply) => {
    const body = req.body as { connection?: unknown; tools?: unknown };
    const c = fromParent(db, body?.connection);
    if (typeof c === "string") return reply.code(400).send({ error: c });
    const tools = z.array(z.string().max(80)).max(50).safeParse(body?.tools ?? []);
    if (!tools.success) return reply.code(400).send({ error: "Up to 50 tools." });
    const r = await approveMcp(db, c, tools.data, deps);
    if (!r.ok) return reply.code(422).send({ error: r.error });
    const s = loadParentSettings(db);
    const i = s.connections.findIndex((x) => x.id === c.id);
    if (i >= 0) s.connections[i] = r.connection;
    else if (s.connections.length < 20) s.connections.push(r.connection);
    else return reply.code(409).send({ error: "That's the most connectors Kith keeps (20). Remove one first." });
    saveParentSettings(db, s);
    return { connection: r.connection, inspection: r.inspection };
  });

  // A token typed into the parent view: sealed on the server, never sent back.
  app.put("/api/parent/connections/:id/token", { preHandler: parent, config: limit }, async (req, reply) => {
    const id = Id.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: "Unknown connector." });
    const token = String((req.body as { token?: unknown })?.token ?? "").trim();
    if (!canStoreKeys()) return reply.code(409).send({ error: "Set KITH_SECRET_KEY on the server first (openssl rand -hex 32), so tokens can be stored encrypted. Or name a KITH_CONN_ variable instead." });
    if (!/^[\x21-\x7e]{1,4000}$/.test(token)) return reply.code(400).send({ error: "That doesn't look like a token." });
    saveToken(db, id.data, token);
    return { ok: true };
  });
  app.delete("/api/parent/connections/:id/token", { preHandler: parent }, async (req, reply) => {
    const id = Id.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: "Unknown connector." });
    removeToken(db, id.data);
    return { ok: true };
  });
}
