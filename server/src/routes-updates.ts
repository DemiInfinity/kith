// App updates, uploaded to and handed out by the family's own Kith server (docs/updates.md).
//
// The grown-up uploads a signed build in the parent view (App updates); the server checks it (app,
// platform, version newer than what's there, file type, size, and its signature against the
// family's update public key, KITH_UPDATE_PUBLIC_KEY) and keeps it in the update store
// (updates/store.ts). The desktop apps then update from here, and the web app links to the
// download. The server never signs anything: an upload whose signature doesn't verify is refused,
// and the apps check the signature again before installing.
//
// Public (no sign-in: the apps check before anyone signs in, and nothing here is private):
//   GET /api/public/updates/:app/:target/:arch/latest.json[?current=1.2.3]
//       Tauri's dynamic update answer for one platform ({version, notes, pub_date, url, signature}),
//       or 204 when there's nothing to do. `current` is kept as what that app last reported.
//   GET /api/public/updates/:app/latest.json     the current build for every platform (static format)
//   GET /api/public/updates/:app/files/:version/:slot/:file   a build or its .sig
// Parent (X-Kith header and a parent session, like every parent route):
//   GET    /api/parent/updates                    versions, which is current, what each app reported
//   POST   /api/parent/updates/upload?app&target&arch&version[&notes&name&current=0]
//          body: the build (or a .tar holding the build and its .sig), Content-Type
//          application/x-kith-update; X-Kith-Signature: the .sig file's contents, base64 (unless in the .tar)
//   POST   /api/parent/updates/:app/current       {version}: hand this one out (also how to roll back)
//   DELETE /api/parent/updates/:app/:version      remove a version that isn't current

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { DB } from "./db.js";
import { all, run } from "./db.js";
import { config } from "./config.js";
import { requireRole } from "./auth.js";
import { parsePublicKey } from "./updates/minisign.js";
import {
  addBuild, APP_RE, ARCHES, compareVersions, configuredPublicKey, currentVersion, deleteVersion, feedFor, incomingDir, KNOWN_APPS,
  maxUploadBytes, readIndex, safeFile, setCurrent, storedApps, TARGETS, UpdateError, updatesDir, VERSION_RE,
} from "./updates/store.js";

export const UPLOAD_TYPE = "application/x-kith-update";

// ── What each app last reported ───────────────────────────────────────────────────────────────

const ready = new WeakSet<DB>();
function schema(db: DB) {
  if (ready.has(db)) return;
  ready.add(db);
  db.exec("CREATE TABLE IF NOT EXISTS update_reports (app TEXT NOT NULL, target TEXT NOT NULL, arch TEXT NOT NULL, version TEXT NOT NULL, seen INTEGER NOT NULL, PRIMARY KEY (app, target, arch))");
}

/**
 * Keeps the version an app said it runs. Not signed in, so not proof of anything: the parent sees
 * it as "last reported". Bounded: known or stored apps, known platforms, one row for each.
 */
export function recordReport(db: DB, root: string, r: { app: string; target: string; arch: string; version: string }, now = Date.now()) {
  schema(db);
  if (!VERSION_RE.test(r.version)) return;
  if (!(TARGETS as readonly string[]).includes(r.target) || !(ARCHES as readonly string[]).includes(r.arch)) return;
  if (!(r.app in KNOWN_APPS) && !storedApps(root).includes(r.app)) return;
  run(db, "INSERT INTO update_reports(app, target, arch, version, seen) VALUES (?,?,?,?,?) ON CONFLICT(app, target, arch) DO UPDATE SET version = excluded.version, seen = excluded.seen", r.app, r.target, r.arch, r.version, now);
}

export function updatesOverview(db: DB, root: string) {
  schema(db);
  const reports = all<{ app: string; target: string; arch: string; version: string; seen: number }>(db, "SELECT app, target, arch, version, seen FROM update_reports ORDER BY app, target, arch");
  const ids = [...new Set([...Object.keys(KNOWN_APPS), ...storedApps(root), ...reports.map((r) => r.app)])];
  return ids.map((app) => {
    const idx = readIndex(root, app);
    const cur = currentVersion(idx);
    return {
      app,
      name: KNOWN_APPS[app] ?? app,
      current: idx.current,
      versions: idx.versions.map((v) => ({
        version: v.version, notes: v.notes, pubDate: v.pub_date, uploaded: v.uploaded,
        platforms: Object.entries(v.platforms).map(([k, e]) => ({ platform: k, size: e.size, sha256: e.sha256, file: e.file.split("/").pop() })),
      })),
      reported: reports.filter((r) => r.app === app).map((r) => ({
        platform: `${r.target}-${r.arch}`, version: r.version, seen: r.seen,
        upToDate: cur ? compareVersions(r.version, cur.version) === 0 : null,
      })),
    };
  });
}

// ── Routes ────────────────────────────────────────────────────────────────────────────────────

/** Where this request came from, for the builds' full addresses (Tauri wants a full URL). */
function origin(req: FastifyRequest): string {
  const host = req.host;
  const proto = req.protocol === "https" ? "https" : "http";
  return typeof host === "string" && /^(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/.test(host) ? `${proto}://${host}` : config.publicUrl;
}
const fileUrl = (req: FastifyRequest, app: string, file: string) =>
  `${origin(req)}/api/public/updates/${app}/files/${file.split("/").map(encodeURIComponent).join("/")}`;

function sendError(reply: FastifyReply, e: unknown) {
  if (e instanceof UpdateError) return reply.code(e.status).send({ error: e.message });
  throw e;
}

export function registerUpdates(app: FastifyInstance, db: DB, opts: { dir?: string; publicKey?: () => string } = {}) {
  schema(db);
  const root = () => opts.dir ?? updatesDir();
  const publicKey = opts.publicKey ?? configuredPublicKey;
  const parent = requireRole("parent");
  // The apps check about once a day; these only stop someone hammering the feed or the downloads.
  const feedLimit = { rateLimit: { max: 30, timeWindow: "1 minute" } };
  const fileLimit = { rateLimit: { max: 10, timeWindow: "1 minute" } };
  const noStore = (reply: FastifyReply) => reply.header("Cache-Control", "no-store");

  // Uploads aren't read into memory: the body is streamed to a file in the store, with a size cap.
  app.addContentTypeParser(UPLOAD_TYPE, (_req, payload, done) => done(null, payload));

  app.get("/api/public/updates/:app/:target/:arch/latest.json", { config: feedLimit }, async (req, reply) => {
    const p = req.params as { app: string; target: string; arch: string };
    const current = (req.query as { current?: unknown }).current;
    noStore(reply);
    if (!APP_RE.test(p.app) || !(TARGETS as readonly string[]).includes(p.target) || !(ARCHES as readonly string[]).includes(p.arch)) {
      return reply.code(404).send({ error: "No such app or platform." });
    }
    const version = typeof current === "string" ? current : undefined;
    if (version) recordReport(db, root(), { app: p.app, target: p.target, arch: p.arch, version });
    const f = feedFor(readIndex(root(), p.app), p.target, p.arch, version);
    if (!f) return reply.code(204).send();
    return {
      version: f.v.version, notes: f.v.notes, pub_date: f.v.pub_date, url: fileUrl(req, p.app, f.entry.file), signature: f.entry.signature,
      sha256: f.entry.sha256, size: f.entry.size, ...(f.rollback ? { rollback: true } : {}),
    };
  });

  app.get("/api/public/updates/:app/latest.json", { config: feedLimit }, async (req, reply) => {
    const a = (req.params as { app: string }).app;
    noStore(reply);
    const v = APP_RE.test(a) ? currentVersion(readIndex(root(), a)) : null;
    if (!v) return reply.code(404).send({ error: "Nothing published for this app." });
    const platforms = Object.fromEntries(Object.entries(v.platforms).map(([k, e]) => [k, { url: fileUrl(req, a, e.file), signature: e.signature, sha256: e.sha256, size: e.size }]));
    return { version: v.version, notes: v.notes, pub_date: v.pub_date, platforms };
  });

  app.get("/api/public/updates/:app/files/:version/:slot/:file", { config: fileLimit }, async (req, reply) => {
    const p = req.params as { app: string; version: string; slot: string; file: string };
    const file = safeFile(root(), p.app, p.version, p.slot, p.file);
    if (!file) return reply.code(404).send({ error: "Not found." });
    // A version's files never change once stored (a new build needs a new version).
    reply.header("Cache-Control", "public, max-age=31536000, immutable")
      .header("Content-Length", String(fs.statSync(file).size))
      .header("Content-Disposition", `attachment; filename="${p.file}"`)
      .type(p.file.endsWith(".sig") ? "text/plain; charset=utf-8" : "application/octet-stream");
    if (req.method === "HEAD") return reply.send();
    return reply.send(fs.createReadStream(file));
  });

  app.get("/api/parent/updates", { preHandler: parent }, async () => {
    const key = publicKey();
    let keyId: string | null = null;
    try { keyId = key ? parsePublicKey(key).keyId.toUpperCase() : null; } catch { /* shown as not usable */ }
    return { key: { configured: Boolean(key), usable: Boolean(keyId), id: keyId }, maxMb: Math.round(maxUploadBytes() / 1048576), apps: updatesOverview(db, root()) };
  });

  const UploadQuery = z.object({
    app: z.string().regex(APP_RE), target: z.enum(TARGETS), arch: z.union([z.enum(ARCHES), z.literal("universal")]),
    version: z.string().regex(VERSION_RE), notes: z.string().max(4000).optional(), name: z.string().max(200).optional(),
    current: z.enum(["0", "1"]).optional(),
  });
  app.post("/api/parent/updates/upload", {
    preHandler: parent, config: { rateLimit: { max: 20, timeWindow: "1 hour" } }, bodyLimit: maxUploadBytes(),
  }, async (req, reply) => {
    if (!String(req.headers["content-type"] ?? "").startsWith(UPLOAD_TYPE)) return reply.code(415).send({ error: `Send the build as ${UPLOAD_TYPE}.` });
    const parsed = UploadQuery.safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: "Say which app, platform (darwin, windows, linux), processor (aarch64, x86_64, universal) and version (like 1.2.3) this is." });
    const q = parsed.data;
    const sigHeader = req.headers["x-kith-signature"];
    let signature: string | undefined;
    if (typeof sigHeader === "string" && sigHeader.trim()) {
      if (sigHeader.length > 12000) return reply.code(400).send({ error: "That .sig file is too big to be a signature." });
      signature = Buffer.from(sigHeader.trim(), "base64").toString("utf8").trim();
    }
    const limit = maxUploadBytes();
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > limit) return reply.code(413).send({ error: `That's bigger than the ${Math.round(limit / 1048576)} MB limit (KITH_UPDATE_MAX_MB).` });
    const r = root();
    const tmp = path.join(incomingDir(r), `${Date.now()}-${crypto.randomBytes(6).toString("hex")}.part`);
    let seen = 0;
    const cap = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        seen += chunk.length;
        cb(seen > limit ? new UpdateError(413, `That's bigger than the ${Math.round(limit / 1048576)} MB limit (KITH_UPDATE_MAX_MB).`) : null, chunk);
      },
    });
    try {
      await pipeline(req.body as NodeJS.ReadableStream, cap, fs.createWriteStream(tmp, { flags: "wx" }));
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      if (e instanceof UpdateError) return sendError(reply, e);
      return reply.code(400).send({ error: "The upload didn't finish. Try again." });
    }
    if (seen === 0) { fs.rmSync(tmp, { force: true }); return reply.code(400).send({ error: "That file is empty." }); }
    try {
      const out = addBuild(r, { app: q.app, target: q.target, arch: q.arch, version: q.version, notes: q.notes, name: q.name, file: tmp, signature, publicKey: publicKey(), makeCurrent: q.current !== "0" });
      return out;
    } catch (e) {
      return sendError(reply, e);
    }
  });

  app.post("/api/parent/updates/:app/current", { preHandler: parent }, async (req, reply) => {
    const a = (req.params as { app: string }).app;
    const body = z.object({ version: z.string().regex(VERSION_RE) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Which version?" });
    const { version } = body.data;
    try {
      setCurrent(root(), a, version);
      return { ok: true, current: version };
    } catch (e) {
      return sendError(reply, e);
    }
  });

  app.delete("/api/parent/updates/:app/:version", { preHandler: parent }, async (req, reply) => {
    const p = req.params as { app: string; version: string };
    try {
      deleteVersion(root(), p.app, p.version);
      return { ok: true };
    } catch (e) {
      return sendError(reply, e);
    }
  });
}
