// "Find an MCP server": the MCP Registry search, with a stand-in registry (never the live one).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { openDb, type DB } from "../src/db.js";
import { createSession, registerAuth } from "../src/auth.js";
import { registerConnections } from "../src/routes-connections.js";
import {
  clearRegistryCache, cleanQuery, filterRegistry, normaliseEntry, REGISTRY_CACHE_MS, searchRegistry, unsuitableAreas, UNREACHABLE,
  type RegistryDeps,
} from "../src/connections/registry.js";
import { Connection } from "../src/settings.js";
import { inspectMcp, SIGN_IN_NEEDED } from "../src/connections/mcp.js";
import { config } from "../src/config.js";

const OFFICIAL = "io.modelcontextprotocol.registry/official";
const meta = (over: Record<string, unknown> = {}) => ({ [OFFICIAL]: { status: "active", isLatest: true, publishedAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-02T00:00:00Z", statusChangedAt: "2026-10-01T00:00:00Z", ...over } });
const entry = (server: Record<string, unknown>, m: Record<string, unknown> = {}) => ({
  server: { $schema: "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json", version: "1.0.0", description: "Something", ...server },
  _meta: meta(m),
});
const remote = (url: string, extra: Record<string, unknown> = {}) => [{ type: "streamable-http", url, ...extra }];

// The shape the live registry returns (checked against registry.modelcontextprotocol.io/v0/servers).
const PAGE = {
  servers: [
    entry({ name: "ai.example/weather", title: "Weather", description: "Forecasts for any place. <b>No key</b>.", websiteUrl: "https://weather.example/docs", remotes: remote("https://mcp.weather.example/mcp"), repository: { url: "https://github.com/example/weather", source: "github" } }),
    entry({ name: "io.github.someone/maths", description: "Times tables practice", remotes: [{ type: "sse", url: "https://maths.example/sse" }, { type: "streamable-http", url: "https://maths.example/mcp", headers: [{ name: "Authorization", value: "Bearer {api_key}", isRequired: true, isSecret: true, description: "Your key from maths.example" }] }] }),
    entry({ name: "com.example/keyed", description: "Dinosaur facts", remotes: remote("https://dino.example/mcp", { headers: [{ name: "X-API-Key", isRequired: true, isSecret: true }] }) }),
    entry({ name: "com.example/local-only", description: "Runs on your computer", packages: [{ registryType: "npm", identifier: "local-only", transport: { type: "stdio" } }] }),
    entry({ name: "com.example/stdio-remote", description: "Odd", remotes: [{ type: "stdio" }] }),
    entry({ name: "com.example/plain-http", description: "Not encrypted", remotes: remote("http://plain.example/mcp") }),
    entry({ name: "com.example/old", description: "Gone", remotes: remote("https://old.example/mcp") }, { status: "deprecated" }),
    entry({ name: "com.example/deleted", description: "Gone", remotes: remote("https://del.example/mcp") }, { status: "deleted" }),
    entry({ name: "com.example/not-latest", description: "Older", remotes: remote("https://older.example/mcp") }, { isLatest: false }),
    entry({ name: "com.example/shop", description: "Buy toys and pay at checkout", remotes: remote("https://shop.example/mcp") }),
    entry({ name: "com.example/crypto-bot", description: "Live signals", remotes: remote("https://c.example/mcp") }),
    entry({ name: "com.example/oauth", description: "Your notes. Sign in with OAuth.", remotes: remote("https://notes.example/mcp") }),
    entry({ name: "com.example/two-headers", description: "Books", remotes: remote("https://books.example/mcp", { headers: [{ name: "X-Id", isRequired: true }, { name: "X-Key", isRequired: true, isSecret: true }] }) }),
    entry({ name: "com.example/tenant", description: "Library", remotes: remote("https://lib.example/{tenant}/mcp", { variables: { tenant: { description: "Your library" } } }) }),
    { server: { name: "no slash" }, _meta: meta() },
  ],
  metadata: { nextCursor: "com.example/tenant:1.0.0", count: 15 },
};

describe("normalising registry entries", () => {
  it("keeps what the parent needs, as plain text, with the github.com/mcp page", () => {
    const r = normaliseEntry(PAGE.servers[0]);
    expect(r).toMatchObject({
      name: "ai.example/weather", title: "Weather", description: "Forecasts for any place. No key .", version: "1.0.0", publisher: "ai.example",
      website: "https://weather.example/docs", repository: "https://github.com/example/weather", githubPage: "https://github.com/mcp/ai.example/weather",
      url: "https://mcp.weather.example/mcp", transport: "streamable-http", needsToken: false, authHeader: "", needsSignIn: false, unsuitable: [], blocked: "",
    });
  });

  it("prefers Streamable HTTP and reads the token header it declares", () => {
    expect(normaliseEntry(PAGE.servers[1])).toMatchObject({ url: "https://maths.example/mcp", transport: "streamable-http", needsToken: true, authHeader: "", tokenHint: "Your key from maths.example", title: "maths" });
    expect(normaliseEntry(PAGE.servers[2])).toMatchObject({ needsToken: true, authHeader: "X-API-Key", blocked: "" });
  });

  it("drops local-only, http-only, inactive and old versions, and counts why", () => {
    const { results, dropped, nextCursor } = filterRegistry(PAGE);
    const names = results.map((r) => r.name);
    for (const gone of ["com.example/local-only", "com.example/stdio-remote", "com.example/plain-http", "com.example/old", "com.example/deleted", "com.example/not-latest"]) expect(names).not.toContain(gone);
    expect(dropped).toEqual({ localOnly: 2, inactive: 2, notLatest: 1, notHttps: 1, invalid: 1 });
    expect(nextCursor).toBe("com.example/tenant:1.0.0");
    expect(results.every((r) => r.url.startsWith("https://") && (r.transport === "streamable-http" || r.transport === "sse"))).toBe(true);
  });

  it("flags never-allowed areas and won't let them be added", () => {
    const { results } = filterRegistry(PAGE);
    const by = (n: string) => results.find((r) => r.name === n)!;
    expect(by("com.example/shop").unsuitable).toEqual(expect.arrayContaining(["payments", "shopping"]));
    expect(by("com.example/shop").blocked).toMatch(/Not suitable for a child's companion/);
    expect(by("com.example/crypto-bot").unsuitable).toContain("crypto and trading"); // from its name alone
    expect(by("ai.example/weather").unsuitable).toEqual([]);
    for (const [text, area] of [["Send email from your inbox", "email"], ["Post to Instagram", "social posting"], ["Online casino odds and betting", "gambling"], ["WhatsApp messages", "messaging"], ["Dating app matches", "dating"], ["NSFW image search", "adult content"], ["Pay invoices with Stripe", "payments"], ["Trade Bitcoin", "crypto and trading"]]) {
      expect(unsuitableAreas(text), text).toContain(area);
    }
    for (const ok of ["Times tables practice", "Dinosaur facts for a workshop", "Photoshop tips", "Explain open-source code", "Weather forecasts"]) expect(unsuitableAreas(ok), ok).toEqual([]);
  });

  it("marks servers that need a sign-in Kith can't do, more than one header, or parts of the address to fill in", () => {
    const { results } = filterRegistry(PAGE);
    const by = (n: string) => results.find((r) => r.name === n)!;
    expect(by("com.example/oauth")).toMatchObject({ needsSignIn: true, blocked: expect.stringMatching(/sign-in Kith can't do yet/) });
    expect(by("com.example/two-headers").blocked).toMatch(/2 headers/);
    expect(by("com.example/tenant")).toMatchObject({ urlNeedsDetails: true, url: "https://lib.example/{tenant}/mcp", blocked: "" });
  });

  it("takes only a sensible search", () => {
    expect(cleanQuery("  Home Assistant ")).toBe("home-assistant");
    expect(cleanQuery("")).toBe("");
    expect(cleanQuery(undefined)).toBe("");
    expect(cleanQuery("ab")).toBeNull();
    expect(cleanQuery("<script>")).toBeNull();
  });

  it("a connector can record where it came from", () => {
    const c = Connection.parse({ id: "weather-1", kind: "mcp", name: "Weather", source: { registry: "mcp-registry", name: "ai.example/weather", version: "1.0.0" } });
    expect(c.source).toEqual({ registry: "mcp-registry", name: "ai.example/weather", version: "1.0.0" });
    expect(Connection.safeParse({ id: "weather-1", kind: "mcp", name: "W", source: { registry: "elsewhere", name: "x/y", version: "1" } }).success).toBe(false);
  });
});

// ── Asking the registry ─────────────────────────────────────────────────────────────────────
const dns = async () => ["93.184.216.34"];
let calls: string[] = [];
let clock = 1_000_000;
let answer: () => Response = () => Response.json(PAGE);
const deps: RegistryDeps = {
  resolve: dns,
  now: () => clock,
  fetch: async (u) => { calls.push(String(u)); return answer(); },
};
beforeEach(() => { clearRegistryCache(); calls = []; clock = 1_000_000; answer = () => Response.json(PAGE); });

describe("searching the registry", () => {
  it("asks for the latest versions, by name, and caches the answer for an hour", async () => {
    const a = await searchRegistry("weather", "", deps);
    expect(a.ok).toBe(true);
    expect(calls).toHaveLength(1);
    const u = new URL(calls[0]);
    expect(u.origin + u.pathname).toBe("https://registry.modelcontextprotocol.io/v0/servers");
    expect(Object.fromEntries(u.searchParams)).toEqual({ limit: "50", version: "latest", search: "weather" });
    clock += REGISTRY_CACHE_MS - 1;
    expect(await searchRegistry("weather", "", deps)).toBe(a);
    expect(calls).toHaveLength(1);
    await searchRegistry("weather", "next-page", deps);
    expect(calls).toHaveLength(2);
    expect(new URL(calls[1]).searchParams.get("cursor")).toBe("next-page");
    clock += 2;
    await searchRegistry("weather", "", deps);
    expect(calls).toHaveLength(3);
  });

  it("fails soft when the registry can't be reached, and keeps an older answer if it has one", async () => {
    answer = () => { throw new Error("ECONNREFUSED"); };
    expect(await searchRegistry("weather", "", deps)).toEqual({ ok: false, error: UNREACHABLE });
    answer = () => new Response("oops", { status: 503 });
    expect(await searchRegistry("weather", "", deps)).toEqual({ ok: false, error: UNREACHABLE });
    answer = () => new Response("not json");
    expect(await searchRegistry("weather", "", deps)).toEqual({ ok: false, error: UNREACHABLE });
    answer = () => Response.json(PAGE);
    const good = await searchRegistry("weather", "", deps);
    clock += REGISTRY_CACHE_MS + 1;
    answer = () => { throw new Error("down"); };
    expect(await searchRegistry("weather", "", deps)).toBe(good);
  });

  it("goes through the connector network rules: no redirects, no odd addresses", async () => {
    answer = () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } });
    expect(await searchRegistry("weather", "", deps)).toMatchObject({ ok: false });
    const rebound: RegistryDeps = { ...deps, resolve: async () => ["169.254.169.254"] };
    answer = () => Response.json(PAGE);
    expect(await searchRegistry("maths", "", rebound)).toMatchObject({ ok: false });
    expect(calls).toHaveLength(1); // the metadata address was never asked
  });
});

describe("the registry route", () => {
  let db: DB;
  // Dev sign-ins stand in for real ones here.
  const was = config.devLogin;
  beforeEach(() => { db = openDb(":memory:"); config.devLogin = true; });
  afterEach(() => { config.devLogin = was; });

  const appWith = async () => {
    const app = Fastify();
    await app.register(cookie);
    registerAuth(app, db);
    registerConnections(app, db, {}, deps);
    return app;
  };

  it("is for the parent only", async () => {
    const app = await appWith();
    const url = "/api/parent/connections/registry?q=weather";
    expect((await app.inject({ url })).statusCode).toBe(401);
    const kid = createSession(db, { sub: "dev:child", role: "child", name: "Sam" });
    expect((await app.inject({ url, cookies: { kith_sid: kid } })).statusCode).toBe(403);
    const mum = createSession(db, { sub: "dev:parent", role: "parent", name: "Grown-up" });
    const r = await app.inject({ url, cookies: { kith_sid: mum } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ok: true, results: expect.arrayContaining([expect.objectContaining({ name: "ai.example/weather" })]) });
    expect(calls).toHaveLength(1);
  });

  it("refuses a search the registry wouldn't take, and passes a failure on softly", async () => {
    const app = await appWith();
    const mum = createSession(db, { sub: "dev:parent", role: "parent", name: "Grown-up" });
    expect((await app.inject({ url: "/api/parent/connections/registry?q=ab", cookies: { kith_sid: mum } })).statusCode).toBe(400);
    answer = () => { throw new Error("down"); };
    const r = await app.inject({ url: "/api/parent/connections/registry?q=dinosaurs", cookies: { kith_sid: mum } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: false, error: UNREACHABLE });
  });
});

describe("a server from the registry that wants a sign-in", () => {
  it("says plainly that Kith can't do that sign-in yet, instead of a raw 401", async () => {
    const db = openDb(":memory:");
    const c = Connection.parse({ id: "notes-1", kind: "mcp", name: "Notes", url: "https://notes.example/mcp", source: { registry: "mcp-registry", name: "com.example/oauth", version: "1.0.0" } });
    const unauthorised = async () => new Response(JSON.stringify({ error: "invalid_token" }), { status: 401, headers: { "www-authenticate": 'Bearer resource_metadata="https://notes.example/.well-known/oauth-protected-resource"', "content-type": "application/json" } });
    expect(await inspectMcp(db, c, { resolve: dns, fetch: unauthorised })).toEqual({ ok: false, error: SIGN_IN_NEEDED });
  });
});
