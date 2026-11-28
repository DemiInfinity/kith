// Signing in from the native apps (apps/desktop: react-native-macos; apps/mobile: Expo). They have
// no web view, so no cookie jar shared with the browser where the person signs in. They use the
// same handoff and "Finish signing in?" confirm step as the installed web apps (auth.ts), with two
// differences:
//
//   - PKCE-style secret. The app makes its own random verifier and sends only its SHA-256 (the
//     challenge) to start. The verifier crosses the network once, in the app's own POST to collect,
//     never in a URL. Knowing a handoff id (it's in the sign-in URL, so it can end up in history or
//     logs) is no use without it.
//   - A bearer token, not a cookie. Collecting gives the app a session id, which it keeps in the
//     Keychain and sends as `Authorization: Bearer …` (sessionIdFrom() in auth.ts). It's an
//     ordinary session row: the same lifetime (30 days child, 7 parent), still checked against the
//     configured people on every request, ended by "Sign out everywhere" and by /auth/logout.
//
// The sign-in sheet (ASWebAuthenticationSession / a Custom Tab) finishes on the app's own scheme,
// kith://signin?result=… (kith-parent:// for Kith Parent). The server picks the scheme from the
// app hint; it never takes a redirect address from the client, so this can't be made into an open
// redirect. Nothing secret is in that address, so another app claiming the scheme learns nothing.
//
// Flow, with the routes here and in auth.ts:
//   POST /auth/native/start {app, device, challenge} → {id, code, loginPath, callbackScheme, expiresIn}
//   (sheet) GET /auth/login?handoff=<id> → provider → /auth/callback → /auth/handoff/confirm → Yes
//           → kith://signin?result=done
//   POST /auth/native/token {id, verifier} → {pending: true} | {token, role, expiresAt} | 4xx {error}

import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { DB } from "./db.js";
import { get } from "./db.js";
import { config } from "./config.js";
import { collectHandoff, createSession, expireHandoffs, nativeScheme, startNativeHandoff, SESSION_DAYS, type Role } from "./auth.js";

const HANDOFF_LIFE_S = 15 * 60;
const B64URL_32 = /^[A-Za-z0-9_-]{43}$/;

const StartBody = z.object({
  app: z.enum(["child", "parent"]),
  device: z.enum(["mac", "phone"]),
  // base64url(SHA-256(verifier)), as in PKCE (RFC 7636, S256).
  challenge: z.string().regex(B64URL_32),
});
const TokenBody = z.object({
  id: z.string().regex(B64URL_32),
  // The app's random verifier: 32 bytes, base64url (43 characters).
  verifier: z.string().regex(B64URL_32),
});

/**
 * Native apps always send X-Kith. A browser page can't send it cross-site without a CORS preflight
 * (which Kith never answers), so a web page can't drive these routes from someone's browser.
 */
function fromApp(req: FastifyRequest, reply: FastifyReply): boolean {
  if (req.headers["x-kith"] === "1") return true;
  void reply.code(403).send({ error: "Missing X-Kith header." });
  return false;
}

function issued(db: DB, sid: string, role: Role) {
  const row = get<{ expires: number }>(db, "SELECT expires FROM sessions WHERE id = ?", sid);
  return { token: sid, role, expiresAt: row?.expires ?? Date.now() + SESSION_DAYS[role] * 86_400_000 };
}

export function registerNativeAuth(app: FastifyInstance, db: DB) {
  app.post("/auth/native/start", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    if (!fromApp(req, reply)) return reply;
    if (!config.oidc.issuer) return reply.code(503).send({ error: "Sign-in isn't set up yet (KITH_OIDC_ISSUER).", code: "no-oidc" });
    const parsed = StartBody.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "bad request" });
    const b = parsed.data;
    expireHandoffs(db);
    const secretHash = Buffer.from(b.challenge, "base64url").toString("hex");
    const h = startNativeHandoff(db, b.app, b.device, secretHash);
    return {
      id: h.id,
      code: h.code,
      loginPath: `/auth/login?handoff=${h.id}`,
      callbackScheme: nativeScheme(b.app),
      expiresIn: HANDOFF_LIFE_S,
    };
  });

  // The app asks every second or so while the sheet is open, and once more when the sheet closes.
  app.post("/auth/native/token", { config: { rateLimit: { max: 90, timeWindow: "1 minute" } } }, async (req, reply) => {
    if (!fromApp(req, reply)) return reply;
    const parsed = TokenBody.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "bad handoff" });
    const got = collectHandoff(db, parsed.data.id, parsed.data.verifier, "native");
    reply.header("Cache-Control", "no-store");
    if ("pending" in got) return { pending: true };
    if ("error" in got) return reply.code(got.status).send({ error: got.error });
    return issued(db, got.sid, got.role);
  });

  // Local testing without a provider, the same as /auth/dev. Off unless KITH_DEV_LOGIN=true.
  app.post("/auth/native/dev", async (req, reply) => {
    if (!config.devLogin) return reply.code(404).send({ error: "not found" });
    if (!fromApp(req, reply)) return reply;
    const role: Role = (req.body as { role?: unknown } | undefined)?.role === "parent" ? "parent" : "child";
    const sid = createSession(db, { sub: `dev:${role}`, role, name: role === "child" ? config.people.childName || "Sam" : "Grown-up" });
    reply.header("Cache-Control", "no-store");
    return issued(db, sid, role);
  });
}

/** For tests: the challenge an app sends for a verifier. */
export function challengeFor(verifier: string): string {
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}
