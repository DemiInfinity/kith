import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import WebSocket from "ws";
import { openDb, all } from "../src/db.js";
import { config } from "../src/config.js";
import { createSession, registerAuth } from "../src/auth.js";
import { loadParentSettings, saveParentSettings } from "../src/settings.js";
import { DeskStream, framer, mergeQueue, originAllowed, tidyInput, WINDOW, type Peer } from "../src/desk/stream.js";
import { loadLayout, registerDesktop, saveLayout } from "../src/routes-desktop.js";

// ── Helpers: a fake desk stream, a fake studio, fake sockets ─────────────────────────────────
const json = (m: unknown) => { const b = Buffer.from(JSON.stringify(m)); return Buffer.concat([Buffer.from([2]), b]); };
const frame = (seq: number) => { const h = Buffer.from(JSON.stringify({ seq, ts: 1, fmt: "jpeg", vw: 1280, vh: 720, tab: 0 })); const l = Buffer.alloc(2); l.writeUInt16BE(h.length); return Buffer.concat([Buffer.from([1]), l, h, Buffer.from([0xff, 0xd8, seq])]); };
const wire = (p: Buffer) => { const n = Buffer.alloc(4); n.writeUInt32BE(p.length); return Buffer.concat([n, p]); };
const tick = () => new Promise((r) => setTimeout(r, 5));

function fakeUpstream() {
  const waiting: ((b: Buffer | null) => void)[] = [];
  const queue: Buffer[] = [];
  return {
    push(b: Buffer) { const w = waiting.shift(); if (w) w(b); else queue.push(b); },
    async *iter(_q: unknown, signal: AbortSignal) {
      while (!signal.aborted) {
        const b = queue.shift() ?? await new Promise<Buffer | null>((r) => { waiting.push(r); signal.addEventListener("abort", () => r(null), { once: true }); });
        if (!b) return;
        yield b;
      }
    },
  };
}

const state = (over: Record<string, unknown> = {}) => ({ t: "state", running: true, busy: false, url: "https://en.wikipedia.org/wiki/Cell", title: "Cell", why: "", jobId: null, tabs: [{ title: "Cell", url: "https://en.wikipedia.org/wiki/Cell" }], active: 0, driver: null, robotCheck: false, signIn: false, cursor: { x: 1, y: 2 }, streaming: true, ...over });

function setup(opts: { jobs?: { id: number; status: string; title: string; error: string | null; file_id: string | null }[]; allowed?: boolean } = {}) {
  const db = openDb(":memory:");
  const up = fakeUpstream();
  const posts: { path: string; body: unknown }[] = [];
  const calls: string[] = [];
  let jobs = opts.jobs ?? [];
  const studio = {
    desk: {
      takeOver: async (who: string) => { calls.push(`takeover:${who}`); return { url: "", title: "" }; },
      act: async (a: { type: string; url?: string }) => { calls.push(`act:${a.type}:${a.url ?? ""}`); return { url: a.url ?? "", title: "A page", navigated: a.type === "go" }; },
      release: async () => { calls.push("release"); return { ok: true }; },
      sleepBrowser: async () => { calls.push("sleep"); return { slept: true }; },
    },
    browser: {
      safeTitle: async (t: string, url: string) => (/rude/i.test(t) ? new URL(url).hostname : t),
      allowed: () => opts.allowed ?? true,
      verdict: (url: string) => (opts.allowed ?? true) ? { blocked: false, host: new URL(url).hostname }
        : { blocked: true, host: new URL(url).hostname, category: "gambling", label: "Gambling and betting", locked: false, via: "list", why: "Priority content.", askable: true },
      deskRules: () => ({ mode: "blocklist", sites: [], assetHosts: [], blocked: [], words: [] }),
    },
    jobs: () => jobs,
  };
  const s = new DeskStream({
    db, studio: studio as never, upstream: (q, signal) => up.iter(q, signal),
    post: async (path, body) => { posts.push({ path, body }); return { status: 200, body: {} }; },
    jobsEvery: 60_000,
  });
  const peer = (bufferedAmount = 0) => {
    const got: (Record<string, unknown> | Buffer)[] = [];
    const p: Peer & { got: typeof got; bufferedAmount: number } = { got, bufferedAmount, send: (d) => { got.push(typeof d === "string" ? JSON.parse(d) : d); }, close: () => undefined };
    return p;
  };
  const msgs = (p: { got: (Record<string, unknown> | Buffer)[] }, t?: string) => p.got.filter((g): g is Record<string, unknown> => !Buffer.isBuffer(g) && (!t || g.t === t));
  const frames = (p: { got: (Record<string, unknown> | Buffer)[] }) => p.got.filter((g): g is Buffer => Buffer.isBuffer(g));
  return { db, up, s, posts, calls, peer, msgs, frames, setJobs: (j: typeof jobs) => { jobs = j; } };
}

describe("reading the desk's stream", () => {
  it("splits messages however the bytes arrive", () => {
    const all = Buffer.concat([wire(json({ t: "state" })), wire(frame(1)), wire(json({ t: "ping" }))]);
    const split = framer();
    const out: Buffer[] = [];
    for (let i = 0; i < all.length; i += 3) out.push(...split(all.subarray(i, i + 3)));
    expect(out.map((p) => p[0])).toEqual([2, 1, 2]);
    expect(JSON.parse(out[2].subarray(1).toString())).toEqual({ t: "ping" });
  });
  it("refuses an absurd length rather than waiting for ever", () => {
    const b = Buffer.alloc(4); b.writeUInt32BE(50_000_000);
    expect(() => framer()(b)).toThrow(/too big/);
  });
});

describe("input from a watcher", () => {
  it("keeps only known events and merges pointer moves", () => {
    expect(tidyInput([{ k: "move", x: 1, y: 1 }, { k: "move", x: 2, y: 2 }, { k: "down", x: 2, y: 2 }, { k: "key", key: "Meta" }, { k: "text", text: "" }, { k: "eval" }])).toEqual([
      { k: "move", x: 2, y: 2 }, { k: "down", x: 2, y: 2, b: 0, n: 1 },
    ]);
    expect(mergeQueue([{ k: "move", x: 1, y: 1 }], [{ k: "move", x: 5, y: 5 }, { k: "text", text: "hi" }])).toEqual([{ k: "move", x: 5, y: 5 }, { k: "text", text: "hi" }]);
  });
});

describe("the WebSocket's origin check", () => {
  it("lets in this server's own pages and apps without an Origin, and nothing else", () => {
    expect(originAllowed(undefined, "kith.home", "https://kith.home")).toBe(true);
    expect(originAllowed("https://kith.home", "kith.home", "https://kith.home")).toBe(true);
    expect(originAllowed("http://localhost:5173", "localhost:5173", "https://kith.home")).toBe(true); // the dev server, proxied
    expect(originAllowed("https://evil.example", "kith.home", "https://kith.home")).toBe(false);
    expect(originAllowed("null", "kith.home", "https://kith.home")).toBe(false);
  });
});

describe("the live desktop hub", () => {
  it("says hello, shares state with titles checked, and only sends pictures to people watching", async () => {
    const t = setup();
    const a = t.peer(), b = t.peer();
    const ja = t.s.join(a, "child", "Sam");
    t.s.join(b, "parent", "Mum");
    expect(t.msgs(a, "hello")[0]).toMatchObject({ v: 1, you: "Sam", role: "child", canEdit: true });
    expect(t.msgs(b, "hello")[0]).toMatchObject({ role: "parent", canEdit: false });
    expect(t.msgs(a, "presence").at(-1)).toEqual({ t: "presence", watching: ["Sam", "Mum"] });
    t.up.push(json(state({ title: "Something rude", tabs: [{ title: "Something rude", url: "https://en.wikipedia.org/x" }] })));
    await tick();
    const st = t.msgs(b, "state").at(-1)!;
    expect(st.title).toBe("en.wikipedia.org");
    expect((st.tabs as { title: string }[])[0].title).toBe("en.wikipedia.org");
    expect(t.msgs(a, "cursor").at(-1)).toMatchObject({ x: 1, y: 2, by: "companion" });
    ja.message(JSON.stringify({ t: "watch", maxW: 854, maxH: 480 }));
    await tick();
    t.up.push(frame(1));
    await tick();
    expect(t.frames(a)).toHaveLength(1);
    expect(t.frames(b)).toHaveLength(0); // not watching
    expect(t.s.castOptions).toMatchObject({ maxW: 854, maxH: 480 });
    expect(t.posts.some((p) => p.path === "/browser/stream/tune")).toBe(true);
    t.s.shutdown();
  });

  it("skips pictures for a watcher that hasn't caught up, then sends the latest", async () => {
    const t = setup();
    const a = t.peer();
    const ja = t.s.join(a, "child", "Sam");
    ja.message(JSON.stringify({ t: "watch" }));
    await tick();
    for (let i = 1; i <= 5; i++) t.up.push(frame(i));
    await tick();
    expect(t.frames(a)).toHaveLength(WINDOW);
    ja.message(JSON.stringify({ t: "ack", seq: 1 }));
    await tick();
    const got = t.frames(a);
    expect(got).toHaveLength(WINDOW + 1);
    expect(got.at(-1)!.at(-1)).toBe(5); // the newest picture, not the next in line
    t.s.shutdown();
  });

  it("lowers quality when a watcher keeps falling behind", async () => {
    const t = setup();
    const a = t.peer(5_000_000); // its socket is full
    const ja = t.s.join(a, "child", "Sam");
    ja.message(JSON.stringify({ t: "watch" }));
    await tick();
    const q0 = t.s.castOptions.quality;
    for (let i = 1; i <= 10; i++) t.up.push(frame(i));
    await tick();
    t.s.retune();
    expect(t.s.castOptions.quality).toBeLessThan(q0);
    t.s.shutdown();
  });

  it("only the person driving can send input, which goes to the desk merged and rate-limited", async () => {
    const t = setup();
    const a = t.peer(), b = t.peer();
    const ja = t.s.join(a, "child", "Sam");
    const jb = t.s.join(b, "parent", "Mum");
    t.up.push(json(state({ driver: "Sam" })));
    await tick();
    jb.message(JSON.stringify({ t: "in", e: [{ k: "move", x: 1, y: 1 }] }));
    await tick();
    expect(t.msgs(b, "error").at(-1)).toMatchObject({ code: "not-driving" });
    ja.message(JSON.stringify({ t: "in", e: [{ k: "move", x: 1, y: 1 }, { k: "move", x: 9, y: 9 }, { k: "text", text: "cells" }] }));
    await tick();
    const sent = t.posts.filter((p) => p.path === "/browser/input");
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ events: [{ k: "move", x: 9, y: 9 }, { k: "text", text: "cells" }] });
    // A flood is refused.
    ja.message(JSON.stringify({ t: "in", e: Array.from({ length: 64 }, (_, i) => ({ k: "down", x: i, y: 1 })) }));
    ja.message(JSON.stringify({ t: "in", e: Array.from({ length: 64 }, (_, i) => ({ k: "down", x: i, y: 1 })) }));
    ja.message(JSON.stringify({ t: "in", e: Array.from({ length: 64 }, (_, i) => ({ k: "down", x: i, y: 1 })) }));
    ja.message(JSON.stringify({ t: "in", e: Array.from({ length: 64 }, (_, i) => ({ k: "down", x: i, y: 1 })) }));
    await tick();
    expect(t.msgs(a, "error").some((m) => m.code === "rate")).toBe(true);
    t.s.shutdown();
  });

  it("checks addresses on the server before the desk opens them, and logs pages a person opens once", async () => {
    const t = setup({ allowed: false });
    const a = t.peer();
    const ja = t.s.join(a, "child", "Sam");
    t.up.push(json(state({ driver: "Sam" })));
    await tick();
    ja.message(JSON.stringify({ t: "nav", a: "go", url: "https://blocked.example/" }));
    await tick();
    expect(t.msgs(a, "error").at(-1)).toMatchObject({ code: "blocked", message: "That site's blocked (category: Gambling and betting).", blocked: { host: "blocked.example", category: "gambling", canAsk: true, locked: false, ask: null } });
    expect(t.calls.filter((c) => c.startsWith("act:go"))).toHaveLength(0);
    // The desk announces a page the driver opened by clicking: logged once, title checked.
    t.up.push(json({ t: "nav", url: "https://en.wikipedia.org/wiki/Mitosis", title: "Mitosis", by: "Sam" }));
    t.up.push(json({ t: "nav", url: "https://en.wikipedia.org/wiki/Mitosis", title: "Mitosis", by: "Sam" }));
    await tick();
    const log = all<{ url: string; why: string; title: string }>(t.db, "SELECT url, why, title FROM browse_log");
    expect(log).toEqual([{ url: "https://en.wikipedia.org/wiki/Mitosis", why: "taken over by Sam", title: "Mitosis" }]);
    t.s.shutdown();
  });

  it("won't take over when browsing is off", async () => {
    const t = setup();
    const st = loadParentSettings(t.db); st.browser.enabled = false; saveParentSettings(t.db, st);
    const a = t.peer();
    t.s.join(a, "child", "Sam").message(JSON.stringify({ t: "takeover" }));
    await tick();
    expect(t.msgs(a, "error").at(-1)).toMatchObject({ code: "off" });
    expect(t.calls).toEqual([]);
    t.s.shutdown();
  });

  it("turns the companion's job changes into notifications", async () => {
    const t = setup({ jobs: [{ id: 1, status: "working", title: "Cell quiz", error: null, file_id: null }] });
    const a = t.peer();
    t.s.join(a, "child", "Sam");
    expect(t.msgs(a, "notify")).toHaveLength(0); // what was already going on isn't announced
    t.setJobs([{ id: 1, status: "done", title: "Cell quiz", error: null, file_id: "cell-quiz" }, { id: 2, status: "working", title: "Poster", error: null, file_id: null }]);
    t.s.checkJobs();
    const n = t.msgs(a, "notify");
    expect(n.map((m) => m.title)).toEqual(["Cell quiz is ready", "Pip is making Poster"]);
    expect(t.msgs(a, "files")).toHaveLength(1);
    expect(t.msgs(a, "jobs").at(-1)!.jobs).toHaveLength(2);
    t.s.shutdown();
  });
});

describe("the desktop routes", () => {
  it("keep a window layout per person, and refuse nonsense", async () => {
    const db = openDb(":memory:");
    saveLayout(db, "child|a", { v: 1, windows: [{ id: "files", app: "files", x: 10, y: 10, w: 400, h: 300, z: 1, state: "normal" }], focused: "files" });
    expect(loadLayout(db, "child|a")?.windows[0].app).toBe("files");
    expect(loadLayout(db, "parent|b")).toBeNull();
  });

  it("only open the live stream with a session, from this server's own pages", async () => {
    const db = openDb(":memory:");
    const app = Fastify();
    await app.register(cookie);
    registerAuth(app, db);
    const up = fakeUpstream();
    const studio = { desk: {}, browser: { safeTitle: async (t: string) => t }, jobs: () => [] };
    const stream = new DeskStream({ db, studio: studio as never, upstream: (q, s) => up.iter(q, s), post: async () => ({ status: 200, body: {} }) });
    await registerDesktop(app, { db, studio: studio as never, reporters: [], safety: {} as never, stream });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const port = (app.server.address() as { port: number }).port;
    const was = config.devLogin;
    config.devLogin = true; // dev sessions only count with dev sign-in on
    const kid = createSession(db, { sub: "dev:child", role: "child", name: "Sam" });
    const open = (headers: Record<string, string>, q = "") => new Promise<{ status?: number; hello?: Record<string, unknown> }>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/api/desk/stream${q}`, { headers });
      ws.on("unexpected-response", (_req, res) => { resolve({ status: res.statusCode }); ws.terminate(); });
      ws.on("message", (d) => { const m = JSON.parse(d.toString()); if (m.t === "hello") { resolve({ hello: m }); ws.close(); } });
      ws.on("error", () => undefined);
    });
    try {
      expect((await open({})).status).toBe(401);
      expect((await open({ Cookie: `kith_sid=${kid}`, Origin: "https://evil.example" })).status).toBe(403);
      expect((await open({ Cookie: `kith_sid=${kid}` }, "?app=parent")).status).toBe(403);
      const ok = await open({ Cookie: `kith_sid=${kid}`, Origin: `http://127.0.0.1:${port}` });
      expect(ok.hello).toMatchObject({ t: "hello", role: "child" });
    } finally {
      config.devLogin = was;
      await app.close();
    }
  });
});
