// The companion's desktop: the live stream (a WebSocket, see docs/desk.md), each person's window
// layout, and renaming in Files. Registered from index.ts, next to the other route files.
//
// Why a WebSocket and not SSE + POST: pictures are binary (base64 in SSE would add a third), and
// input wants one ordered, low-latency channel. The WebSocket keeps Kith's sign-in model:
// - The upgrade is an ordinary GET /api/… request, so the session cookie (HttpOnly, SameSite=Lax)
//   and the role check run exactly as for every other API call.
// - Browsers can't add the X-Kith header to a WebSocket, so the cross-site guard is the Origin
//   header instead, which browsers always send on a WebSocket and pages can't change: it must be
//   this server's own address. (Apps that aren't browsers send no Origin and still need a session.)
// - The app hint (?app=child|parent) works like the X-Kith-App header.

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import websocket from "@fastify/websocket";
import { z } from "zod";
import type { DB } from "./db.js";
import { get, run } from "./db.js";
import { config } from "./config.js";
import { childName, requireRole } from "./auth.js";
import type { Studio } from "./desk/studio.js";
import { DeskError } from "./desk/deskClient.js";
import { DeskStream, originAllowed } from "./desk/stream.js";
import { registerAsks } from "./routes-asks.js";
import { screenInput } from "./reporting/outside.js";
import type { Reporter } from "./reporting/reporter.js";
import type { SafetyChecker } from "./safety/check.js";

export interface DesktopDeps { db: DB; studio: Studio; reporters: Reporter[]; safety: SafetyChecker; stream?: DeskStream }

const either = requireRole("child", "parent");
const child = requireRole("child");

// ── Window layouts, one per person ─────────────────────────────────────────────────────────
const Win = z.object({
  id: z.string().min(1).max(80),
  app: z.enum(["browser", "files", "todo", "journal", "item", "about"]),
  item: z.string().max(80).optional(),
  title: z.string().max(120).optional(),
  x: z.number().finite(), y: z.number().finite(), w: z.number().finite().min(120).max(4000), h: z.number().finite().min(80).max(4000),
  z: z.number().int().min(0).max(100_000),
  state: z.enum(["normal", "min", "max"]),
});
export const Layout = z.object({ v: z.literal(1), windows: z.array(Win).max(24), focused: z.string().max(80).nullable().optional() });
export type Layout = z.infer<typeof Layout>;

function layoutSchema(db: DB) {
  db.exec("CREATE TABLE IF NOT EXISTS desktop_layout (person TEXT PRIMARY KEY, json TEXT NOT NULL, updated INTEGER NOT NULL)");
}
const personKey = (u: { role: string; sub: string }) => `${u.role}|${u.sub}`.slice(0, 300);

export function loadLayout(db: DB, person: string): Layout | null {
  layoutSchema(db);
  const row = get<{ json: string }>(db, "SELECT json FROM desktop_layout WHERE person = ?", person);
  if (!row) return null;
  const p = Layout.safeParse(JSON.parse(row.json));
  return p.success ? p.data : null;
}
export function saveLayout(db: DB, person: string, l: Layout) {
  layoutSchema(db);
  run(db, "INSERT INTO desktop_layout(person, json, updated) VALUES (?,?,?) ON CONFLICT(person) DO UPDATE SET json = excluded.json, updated = excluded.updated", person, JSON.stringify(l), Date.now());
}

export async function registerDesktop(app: FastifyInstance, d: DesktopDeps) {
  const { db, studio } = d;
  const stream = d.stream ?? new DeskStream({ db, studio });
  // Asks: a change is shown on the blocked page straight away.
  registerAsks(app, { db, studio, reporters: d.reporters, safety: d.safety, onChange: () => stream.refresh() });
  await app.register(websocket, { options: { maxPayload: 64 * 1024, perMessageDeflate: false } });
  app.addHook("onClose", async () => stream.shutdown());

  const who = (role: string) => (role === "parent" ? config.people.parentLabel : childName(db) || "you");

  // The live desktop. Same session and role check as any API call; see the note at the top.
  app.get("/api/desk/stream", {
    websocket: true,
    preHandler: [either, async (req: FastifyRequest, reply: FastifyReply) => {
      if (!originAllowed(req.headers.origin, req.headers.host)) return reply.code(403).send({ error: "Not from here." });
      const hint = (req.query as { app?: string }).app;
      if ((hint === "child" || hint === "parent") && req.user!.role !== hint) return reply.code(403).send({ error: "Wrong app.", code: "wrong-app" });
    }],
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
  }, (socket, req) => {
    const user = req.user!;
    const s = stream.join(socket as unknown as import("./desk/stream.js").Peer, user.role, who(user.role));
    socket.on("message", (data: Buffer, isBinary: boolean) => { if (!isBinary) s.message(data); });
    socket.on("close", () => s.close());
    socket.on("error", () => s.close());
  });

  app.get("/api/desk/desktop", { preHandler: either }, async (req) => ({ layout: loadLayout(db, personKey(req.user!)) }));
  app.put("/api/desk/desktop", { preHandler: either, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const l = Layout.parse((req.body as { layout?: unknown })?.layout);
    saveLayout(db, personKey(req.user!), l);
    return { ok: true };
  });

  // Renaming something in Files (the child's own things; the parent can look, not change).
  app.put("/api/desk/items/:id/title", { preHandler: child, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { title } = z.object({ title: z.string().trim().min(1).max(80) }).parse(req.body);
    const ok = await screenInput({ db, reporters: d.reporters, safety: d.safety, childName: childName(db) }, reply, title, "a desk file's name", { categories: ["sexual", "romance"], message: () => "That's not a name I can use. Try another?" });
    if (!ok) return;
    try {
      return await studio.desk.rename((req.params as { id: string }).id, title);
    } catch (err) {
      return reply.code(err instanceof DeskError && /not found/i.test(err.message) ? 404 : 502).send({ error: (err as Error).message });
    }
  });
  return stream;
}
