import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import {
  ApiError, OFFLINE_WORDS, basicMarkdown, base64url, challengeFor, chatReducer, collectNativeSession, createApi, fromBase64,
  initialChat, isHomeHost, normalizeServer, sha256, startNativeSignIn, timeoutFor, visibleMessages, waitForNativeSession,
  type Message, type Turn,
} from "../src/index";

describe("sha256 and base64url", () => {
  it("matches node:crypto for many lengths", () => {
    for (const n of [0, 1, 3, 31, 32, 55, 56, 63, 64, 65, 119, 200]) {
      const data = crypto.randomBytes(n);
      expect(Buffer.from(sha256(new Uint8Array(data))).toString("hex")).toBe(crypto.createHash("sha256").update(data).digest("hex"));
      expect(base64url(new Uint8Array(data))).toBe(data.toString("base64url"));
      expect(Buffer.from(fromBase64(data.toString("base64")))).toEqual(data);
    }
  });
  it("makes the RFC 7636 example challenge", () => {
    expect(challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });
});

describe("server address", () => {
  it("adds https and keeps only the origin", () => {
    expect(normalizeServer(" ai.example.com/ ")).toEqual({ ok: true, url: "https://ai.example.com" });
    expect(normalizeServer("https://ai.example.com:8443/some/page?x")).toEqual({ ok: true, url: "https://ai.example.com:8443" });
  });
  it("allows plain http only at home", () => {
    for (const h of ["http://localhost:8787", "http://192.168.1.20", "http://10.0.0.5:8787", "http://kith.local", "http://kith", "http://[::1]:8787"]) {
      expect(normalizeServer(h).ok).toBe(true);
    }
    for (const h of ["http://ai.example.com", "http://8.8.8.8", "http://172.32.0.1", "ftp://x", "https://me:pw@ai.example.com", ""]) {
      expect(normalizeServer(h).ok).toBe(false);
    }
    expect(isHomeHost("172.20.1.1")).toBe(true);
  });
  it("tidies case and default ports, and refuses malformed hosts", () => {
    expect(normalizeServer("HTTPS://AI.Example.com:443")).toEqual({ ok: true, url: "https://ai.example.com" });
    expect(normalizeServer("http://192.168.1.20:80/")).toEqual({ ok: true, url: "http://192.168.1.20" });
    for (const h of ["https://a..b", "https://.x.com", "https://x.com:99999", "https://x y.com", "https://"]) expect(normalizeServer(h).ok).toBe(false);
  });
});

describe("the API client", () => {
  const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  it("sends X-Kith on changes, the app's own headers, and no cookies for native apps", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const api = createApi({
      baseUrl: () => "https://ai.example.com", credentials: "omit",
      headers: () => ({ Authorization: "Bearer t" }),
      fetch: (async (url: string, init: RequestInit) => { seen.push({ url, init }); return res(200, { ok: true }); }) as never,
    });
    await api("/api/me");
    await api("/api/chat", { body: { text: "hi" } });
    expect(seen[0].url).toBe("https://ai.example.com/api/me");
    expect(seen[0].init.headers).toEqual({ Authorization: "Bearer t" });
    expect(seen[1].init.method).toBe("POST");
    expect(seen[1].init.headers).toMatchObject({ "X-Kith": "1", "Content-Type": "application/json", Authorization: "Bearer t" });
    expect(seen[1].init.credentials).toBe("omit");
  });
  it("turns failures into friendly errors, and says when the session ended", async () => {
    let signedOut = 0;
    const answers = [res(401, { error: "Please sign in." }), res(502, {}), res(422, { code: "told-grown-up", error: "I've let them know." })];
    const api = createApi({ baseUrl: () => "", fetch: (async () => answers.shift()!) as never, onSignedOut: () => signedOut++ });
    await expect(api("/api/me")).rejects.toMatchObject({ status: 401, message: "Please sign in." });
    expect(signedOut).toBe(1);
    await expect(api("/api/me")).rejects.toMatchObject({ message: OFFLINE_WORDS, code: "offline" });
    await expect(api("/api/desk/make", { body: {} })).rejects.toMatchObject({ code: "told-grown-up", message: "I've let them know." });
    const offline = createApi({ baseUrl: () => "", fetch: (async () => { throw new TypeError("network"); }) as never });
    await expect(offline("/api/me")).rejects.toBeInstanceOf(ApiError);
  });
  it("gives slow calls a minute", () => {
    expect(timeoutFor("/api/chat", "POST")).toBe(60_000);
    expect(timeoutFor("/api/chat", "GET")).toBe(15_000);
  });
});

describe("native sign-in (client side)", () => {
  it("sends only the challenge to start, and the verifier to collect", async () => {
    const bodies: Record<string, unknown>[] = [];
    let polls = 0;
    const fake = (async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      bodies.push({ url, ...body });
      if (url.endsWith("/auth/native/start")) return new Response(JSON.stringify({ id: "h1", code: "1234", loginPath: "/auth/login?handoff=h1", callbackScheme: "kith", expiresIn: 900 }), { status: 200 });
      polls++;
      return new Response(JSON.stringify(polls < 2 ? { pending: true } : { token: "tok", role: "child", expiresAt: 9 }), { status: 200 });
    }) as never;
    const s = await startNativeSignIn("https://k.example", { app: "child", device: "mac" }, { randomBytes: async (n) => new Uint8Array(crypto.randomBytes(n)), fetch: fake });
    expect(s.loginUrl).toBe("https://k.example/auth/login?handoff=h1");
    expect(bodies[0].challenge).toBe(challengeFor(s.verifier));
    expect(JSON.stringify(bodies[0])).not.toContain(s.verifier);
    expect(await waitForNativeSession("https://k.example", s, { fetch: fake, everyMs: 1 })).toEqual({ token: "tok", role: "child", expiresAt: 9 });
    expect(bodies[1]).toMatchObject({ id: "h1", verifier: s.verifier });
  });
  it("explains a refusal kindly", async () => {
    const fake = (async () => new Response(JSON.stringify({ error: "use-parent-app" }), { status: 403 })) as never;
    await expect(collectNativeSession("https://k", { id: "x", verifier: "y" }, { fetch: fake })).rejects.toMatchObject({ code: "use-parent-app", message: "This is the kids’ Kith. Grown-ups use Kith Parent." });
  });
});

describe("chat state", () => {
  const m = (id: number, role: Message["role"], text: string): Message => ({ id, ts: id, role, text, mode: "chat", meta: null });
  it("shows the message on its way, then the turn", () => {
    let s = chatReducer(initialChat, { type: "loaded", messages: [m(1, "companion", "Hi!")] });
    s = chatReducer(s, { type: "send", text: "hello", now: 100 });
    expect(visibleMessages(s).map((x) => x.text)).toEqual(["Hi!", "hello"]);
    expect(s.mood).toBe("thinking");
    // A second send while one is on its way is ignored.
    expect(chatReducer(s, { type: "send", text: "again", now: 101 })).toBe(s);
    const turn = { child: m(2, "child", "hello"), reply: m(3, "companion", "Hey!"), mood: "happy", energy: { mode: "full", percent: 90 }, openHelp: false } as unknown as Turn;
    s = chatReducer(s, { type: "turn", turn });
    expect(visibleMessages(s).map((x) => x.id)).toEqual([1, 2, 3]);
    expect(s.sending).toBeNull();
  });
  it("puts the words back when a send fails", () => {
    let s = chatReducer(initialChat, { type: "send", text: "hello", now: 1 });
    s = chatReducer(s, { type: "sendFailed", error: OFFLINE_WORDS });
    expect(s).toMatchObject({ sending: null, error: OFFLINE_WORDS, unsent: "hello" });
  });
});

describe("markdown (built-in parser)", () => {
  it("covers what chat needs and never makes links", () => {
    const b = basicMarkdown.parse("# Hi\n\nSome **bold** and *soft* `code`\nnext line\n\n- one\n- two\n\n1. first\n\n[a link](https://x)");
    expect(b.map((x) => x.type)).toEqual(["heading", "paragraph", "list", "list", "paragraph"]);
    expect(b[1]).toEqual({ type: "paragraph", children: [
      { type: "text", text: "Some " }, { type: "strong", children: [{ type: "text", text: "bold" }] }, { type: "text", text: " and " },
      { type: "em", children: [{ type: "text", text: "soft" }] }, { type: "text", text: " " }, { type: "code", text: "code" },
      { type: "break" }, { type: "text", text: "next line" },
    ] });
    expect(JSON.stringify(b[4])).toContain("[a link](https://x)");
  });
});
