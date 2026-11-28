// Signing in from the native apps (auth-native.ts): the handoff with a PKCE-style secret, the
// confirm step, the app's own scheme at the end, and bearer sessions on the API. Against the same
// kind of stand-in provider as pocketid.test.ts.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import crypto from "node:crypto";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { openDb } from "../src/db.js";
import { config } from "../src/config.js";
import { createSession, rateLimitKey, registerAuth, resetOidcForTests, signOutEverywhere } from "../src/auth.js";
import { challengeFor, registerNativeAuth } from "../src/auth-native.js";

const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function sign(claims: Record<string, unknown>) {
  const head = b64({ alg: "RS256", typ: "JWT", kid: "k1" });
  const body = b64(claims);
  return `${head}.${body}.${crypto.sign("RSA-SHA256", Buffer.from(`${head}.${body}`), privateKey).toString("base64url")}`;
}

let issuer = "";
let user: Record<string, unknown> = {};
const codes = new Map<string, { challenge: string; nonce: string }>();
const provider = http.createServer(async (req, res) => {
  const url = new URL(req.url!, issuer);
  const json = (o: unknown) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (url.pathname === "/.well-known/openid-configuration") {
    return json({
      issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`,
      response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"],
      code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"],
    });
  }
  if (url.pathname === "/jwks") return json({ keys: [jwk] });
  if (url.pathname === "/token" && req.method === "POST") {
    let body = "";
    for await (const c of req) body += c;
    const p = new URLSearchParams(body);
    const code = codes.get(p.get("code") ?? "");
    if (!code || crypto.createHash("sha256").update(p.get("code_verifier") ?? "").digest("base64url") !== code.challenge) {
      res.writeHead(400, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: "invalid_grant" }));
    }
    const now = Math.floor(Date.now() / 1000);
    return json({ access_token: "at", token_type: "Bearer", expires_in: 3600, id_token: sign({ iss: issuer, aud: "kith", iat: now, exp: now + 3600, nonce: code.nonce, ...user }) });
  }
  res.writeHead(404).end();
});

beforeAll(async () => {
  await new Promise<void>((r) => provider.listen(0, "127.0.0.1", r));
  issuer = `http://127.0.0.1:${(provider.address() as { port: number }).port}`;
  Object.assign(config.oidc, { issuer, clientId: "kith", clientSecret: "", childGroup: "kith-child", parentGroup: "kith-parent", trustEmail: false });
  config.people.child = [];
  config.people.parents = [];
  config.publicUrl = "http://localhost:8787";
  resetOidcForTests();
});
afterAll(() => provider.close());

const CHILD = { sub: "u-123", given_name: "Sam", groups: ["kith-child"] };
const PARENT = { sub: "u-456", groups: ["kith-parent"] };
const APP = { "x-kith": "1" };

async function fresh() {
  const db = openDb(":memory:");
  const app = Fastify();
  await app.register(cookie);
  registerAuth(app, db);
  registerNativeAuth(app, db);
  app.get("/api/whoami", async (req) => ({ role: req.user!.role, name: req.user!.name }));
  app.post("/api/change", async () => ({ ok: true }));
  return { app, db };
}
type F = Awaited<ReturnType<typeof fresh>>;

async function start(f: F, appName: "child" | "parent" = "child", device: "mac" | "phone" = "mac") {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const r = await f.app.inject({ method: "POST", url: "/auth/native/start", headers: APP, payload: { app: appName, device, challenge: challengeFor(verifier) } });
  expect(r.statusCode).toBe(200);
  return { ...(r.json() as { id: string; code: string; loginPath: string; callbackScheme: string; expiresIn: number }), verifier };
}
const collect = (f: F, s: { id: string; verifier: string }, verifier = s.verifier) =>
  f.app.inject({ method: "POST", url: "/auth/native/token", headers: APP, payload: { id: s.id, verifier } });

/** What the sign-in sheet does: the login page, the provider, back to Kith. Returns the last answer. */
async function sheet(f: F, loginPath: string, claims: Record<string, unknown>) {
  user = claims;
  const login = await f.app.inject({ method: "GET", url: loginPath });
  expect(login.statusCode).toBe(302);
  const auth = new URL(login.headers.location as string);
  const code = crypto.randomBytes(8).toString("hex");
  codes.set(code, { challenge: auth.searchParams.get("code_challenge")!, nonce: auth.searchParams.get("nonce")! });
  return f.app.inject({ method: "GET", url: `/auth/callback?code=${code}&state=${auth.searchParams.get("state")}&iss=${encodeURIComponent(issuer)}` });
}
async function answer(f: F, back: { headers: Record<string, unknown> }, said: "yes" | "no" = "yes") {
  expect(back.headers.location).toBe("/auth/handoff/confirm");
  const token = /kith_confirm=([^;]+)/.exec(String(back.headers["set-cookie"]))![1];
  const page = await f.app.inject({ method: "GET", url: "/auth/handoff/confirm", cookies: { kith_confirm: token } });
  const csrf = /name="csrf" value="([^"]+)"/.exec(page.body)![1];
  const post = await f.app.inject({
    method: "POST", url: "/auth/handoff/confirm", cookies: { kith_confirm: token },
    headers: { "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams({ csrf, answer: said }).toString(),
  });
  return { page, post };
}

describe("native sign-in", () => {
  it("signs the child in on the Mac: the confirm step, the app's scheme, then a bearer session", async () => {
    const f = await fresh();
    const s = await start(f);
    expect(s.code).toMatch(/^\d{4}$/);
    expect(s.callbackScheme).toBe("kith");
    expect(s.loginPath).toBe(`/auth/login?handoff=${s.id}`);
    expect((await collect(f, s)).json()).toEqual({ pending: true });
    const { page, post } = await answer(f, await sheet(f, s.loginPath, CHILD));
    expect(page.body).toContain("Finish signing in as Sam to Kith on your Mac?");
    expect(page.body).toContain(`>${s.code}<`);
    // The page's form may finish on the app's scheme, and only that one.
    expect(page.headers["content-security-policy"]).toContain("form-action 'self' kith:;");
    expect(post.headers.location).toBe("kith://signin?result=done");
    // Nothing secret in the address, and no cookie for the sheet.
    expect(String(post.headers.location)).not.toContain(s.id);
    expect(String(post.headers["set-cookie"] ?? "")).not.toContain("kith_sid=");
    const got = await collect(f, s);
    expect(got.statusCode).toBe(200);
    expect(got.headers["set-cookie"]).toBeUndefined();
    expect(got.headers["cache-control"]).toBe("no-store");
    const t = got.json() as { token: string; role: string; expiresAt: number };
    expect(t.role).toBe("child");
    expect(t.expiresAt).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    // Single use.
    expect((await collect(f, s)).statusCode).toBe(410);
    const me = await f.app.inject({ method: "GET", url: "/api/whoami", headers: { authorization: `Bearer ${t.token}`, "x-kith-app": "child" } });
    expect(me.json()).toEqual({ role: "child", name: "Sam" });
  });

  it("hands nothing over for a wrong verifier, and a wrong guess doesn't use it up", async () => {
    const f = await fresh();
    const s = await start(f, "child", "phone");
    await answer(f, await sheet(f, s.loginPath, CHILD));
    expect((await collect(f, s, crypto.randomBytes(32).toString("base64url"))).statusCode).toBe(403);
    // The challenge itself (seen by the server, maybe logged) isn't the verifier.
    expect((await collect(f, s, challengeFor(s.verifier))).statusCode).toBe(403);
    expect((await collect(f, s, "short")).statusCode).toBe(400);
    expect((await collect(f, s)).json()).toMatchObject({ role: "child" });
  });

  it("keeps the two kinds of handoff apart: no cookie for a native one, no token for a web one", async () => {
    const f = await fresh();
    const s = await start(f);
    await answer(f, await sheet(f, s.loginPath, CHILD));
    const asCookie = await f.app.inject({ method: "GET", url: `/auth/handoff/${s.id}`, headers: { "x-kith-handoff-secret": s.verifier } });
    expect(asCookie.statusCode).toBe(400);
    expect(asCookie.headers["set-cookie"]).toBeUndefined();
    expect((await collect(f, s)).statusCode).toBe(200);

    const web = (await f.app.inject({ method: "POST", url: "/auth/handoff/start", payload: { app: "child", device: "mac" } })).json() as { id: string; secret: string };
    const { post } = await answer(f, await sheet(f, `/auth/login?handoff=${web.id}`, CHILD));
    expect(post.headers.location).toBe("/signin?signin=done"); // the web flow is as it was
    expect((await collect(f, { id: web.id, verifier: web.secret })).statusCode).toBe(400);
    expect((await f.app.inject({ method: "GET", url: `/auth/handoff/${web.id}`, headers: { "x-kith-handoff-secret": web.secret } })).json()).toEqual({ ok: true, redirect: "/" });
  });

  it("Kith Parent finishes on its own scheme, and the wrong person is told kindly", async () => {
    const f = await fresh();
    const s = await start(f, "parent");
    expect(s.callbackScheme).toBe("kith-parent");
    const back = await sheet(f, s.loginPath, CHILD);
    expect(back.headers.location).toBe("kith-parent://signin?result=use-child-app");
    const got = await collect(f, s);
    expect(got.statusCode).toBe(403);
    expect(got.json()).toEqual({ error: "use-child-app" });
    expect(f.db.prepare("SELECT COUNT(*) AS n FROM sessions").get()).toEqual({ n: 0 });

    const p = await start(f, "parent");
    const { page, post } = await answer(f, await sheet(f, p.loginPath, PARENT));
    expect(page.headers["content-security-policy"]).toContain("form-action 'self' kith-parent:;");
    expect(post.headers.location).toBe("kith-parent://signin?result=done");
    const t = (await collect(f, p)).json() as { role: string; expiresAt: number };
    expect(t.role).toBe("parent");
    expect(t.expiresAt).toBeLessThan(Date.now() + 8 * 86_400_000);
  });

  it("No on the confirm page cancels it", async () => {
    const f = await fresh();
    const s = await start(f);
    const { post } = await answer(f, await sheet(f, s.loginPath, CHILD), "no");
    expect(post.headers.location).toBe("kith://signin?result=cancelled");
    expect((await collect(f, s)).json()).toEqual({ error: "cancelled" });
  });

  it("only starts for the app itself, with a proper challenge", async () => {
    const f = await fresh();
    const challenge = challengeFor("x".repeat(43));
    expect((await f.app.inject({ method: "POST", url: "/auth/native/start", payload: { app: "child", device: "mac", challenge } })).statusCode).toBe(403);
    expect((await f.app.inject({ method: "POST", url: "/auth/native/token", payload: { id: "x".repeat(43), verifier: "y".repeat(43) } })).statusCode).toBe(403);
    for (const payload of [{ app: "child", device: "mac" }, { app: "child", device: "mac", challenge: "short" }, { app: "x", device: "mac", challenge }, { app: "child", device: "tv", challenge }]) {
      expect((await f.app.inject({ method: "POST", url: "/auth/native/start", headers: APP, payload })).statusCode).toBe(400);
    }
    // A made-up handoff id isn't one the app started.
    expect((await collect(f, { id: crypto.randomBytes(32).toString("base64url"), verifier: crypto.randomBytes(32).toString("base64url") })).statusCode).toBe(410);
  });

  it("expires with the handoff", async () => {
    const f = await fresh();
    const s = await start(f);
    await answer(f, await sheet(f, s.loginPath, CHILD));
    f.db.prepare("UPDATE auth_handoff_start SET created = ?").run(Date.now() - 16 * 60_000);
    expect((await collect(f, s)).statusCode).toBe(410);
    expect(f.db.prepare("SELECT COUNT(*) AS n FROM sessions").get()).toEqual({ n: 0 });
  });

  it("dev sign-in is off unless KITH_DEV_LOGIN is", async () => {
    const f = await fresh();
    expect((await f.app.inject({ method: "POST", url: "/auth/native/dev", headers: APP, payload: { role: "child" } })).statusCode).toBe(404);
    config.devLogin = true;
    try {
      expect((await f.app.inject({ method: "POST", url: "/auth/native/dev", payload: { role: "child" } })).statusCode).toBe(403);
      const t = (await f.app.inject({ method: "POST", url: "/auth/native/dev", headers: APP, payload: { role: "parent" } })).json() as { token: string; role: string };
      expect(t.role).toBe("parent");
      expect((await f.app.inject({ method: "GET", url: "/api/whoami", headers: { authorization: `Bearer ${t.token}` } })).json()).toMatchObject({ role: "parent" });
    } finally {
      config.devLogin = false;
    }
  });
});

describe("bearer sessions on the API", () => {
  it("work like the cookie: X-Kith on changes, the app hint, sign out, sign out everywhere", async () => {
    const f = await fresh();
    const sid = createSession(f.db, { sub: "dev:child", role: "child", name: "Sam" });
    config.devLogin = true; // dev: subs are only valid while dev sign-in is on
    try {
      const h = { authorization: `Bearer ${sid}` };
      expect((await f.app.inject({ method: "GET", url: "/api/whoami", headers: h })).statusCode).toBe(200);
      expect((await f.app.inject({ method: "POST", url: "/api/change", headers: h })).statusCode).toBe(403);
      expect((await f.app.inject({ method: "POST", url: "/api/change", headers: { ...h, ...APP } })).statusCode).toBe(200);
      const wrongApp = await f.app.inject({ method: "GET", url: "/api/whoami", headers: { ...h, "x-kith-app": "parent" } });
      expect(wrongApp.statusCode).toBe(403);
      expect(wrongApp.json()).toMatchObject({ code: "wrong-app" });
      // Its own rate-limit allowance, like a cookie session.
      expect(rateLimitKey(f.db)({ headers: h, cookies: {}, ip: "1.2.3.4" } as never)).toMatch(/^s:/);
      // Signing out with the token ends it.
      expect((await f.app.inject({ method: "POST", url: "/auth/logout", headers: h })).statusCode).toBe(200);
      expect((await f.app.inject({ method: "GET", url: "/api/whoami", headers: h })).statusCode).toBe(401);

      const again = createSession(f.db, { sub: "dev:child", role: "child", name: "Sam" });
      expect(signOutEverywhere(f.db)).toBe(1);
      expect((await f.app.inject({ method: "GET", url: "/api/whoami", headers: { authorization: `Bearer ${again}` } })).statusCode).toBe(401);
    } finally {
      config.devLogin = false;
    }
  });

  it("judges a request with an Authorization header on it alone, never falling back to the cookie", async () => {
    const f = await fresh();
    config.devLogin = true;
    try {
      const sid = createSession(f.db, { sub: "dev:child", role: "child", name: "Sam" });
      expect((await f.app.inject({ method: "GET", url: "/api/whoami", cookies: { kith_sid: sid } })).statusCode).toBe(200);
      for (const authorization of ["Bearer nope", `Basic ${sid}`, `Bearer ${crypto.randomBytes(32).toString("base64url")}`, ""]) {
        expect((await f.app.inject({ method: "GET", url: "/api/whoami", cookies: { kith_sid: sid }, headers: { authorization } })).statusCode).toBe(401);
      }
      expect(rateLimitKey(f.db)({ headers: { authorization: "Bearer nope" }, cookies: { kith_sid: sid }, ip: "1.2.3.4" } as never)).toBe("ip:1.2.3.4");
    } finally {
      config.devLogin = false;
    }
  });
});
