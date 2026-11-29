// Photos in chat with the local photo checker and the parent's OK (the trial set-up):
//   the checker (a stand-in here) → Claude's own look → the parent approves or declines, and
//   only then does the companion see it. Plus: the checker's categories decide how a refusal is
//   reported, it fails closed, waiting photos go after 24 hours, and there's a daily cap.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import http from "node:http";
import type Anthropic from "@anthropic-ai/sdk";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import sharp from "sharp";
import { all, openDb, run, type DB } from "../src/db.js";
import { config } from "../src/config.js";
import { createSession, registerAuth } from "../src/auth.js";
import { CompanionProfile, loadParentSettings, saveParentSettings, saveProfile } from "../src/settings.js";
import { Safety } from "../src/safety/check.js";
import { registerRoutes } from "../src/routes.js";
import { Studio } from "../src/desk/studio.js";
import { clearHeld, heldCount } from "../src/uploads/held.js";
import { APPROVAL_TTL_MS, clearWaiting, expireWaiting, waitingPhotos } from "../src/uploads/approval.js";
import { HttpDetector, type DetectorVerdict, type ImageDetector } from "../src/safety/imageDetector.js";
import type { CallOpts, LLM } from "../src/llm.js";
import type { Report, Reporter } from "../src/reporting/reporter.js";

const msg = (text: string) => ({
  id: "m", type: "message", role: "assistant", model: "m", stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: "text", text, citations: null }],
}) as unknown as Anthropic.Message;

/** Answers each kind of call; Claude's photo check says what `image` says (or fails, if null). */
class TestLLM implements LLM {
  available = true;
  calls: CallOpts[] = [];
  constructor(public image: Record<string, unknown> | null = { level: "none", categories: [], parent_summary: "", steer: "", show: true }) {}
  async call(opts: CallOpts) {
    this.calls.push(opts);
    const sys = JSON.stringify(opts.params.system);
    if (sys.includes("shared a photo or picture")) {
      if (!this.image) throw new Error("the photo check is down");
      return msg(JSON.stringify(this.image));
    }
    if (sys.includes("Decide whether their grown-up")) return msg(JSON.stringify({ level: "none", categories: [], parent_summary: "", steer: "" }));
    if (sys.includes("draft reply")) return msg(JSON.stringify({ ok: true, categories: [], reason: "" }));
    if (sys.includes("running summary")) return msg("Chatting.");
    return msg("What a lovely picture!");
  }
  chats() { return this.calls.filter((c) => c.kind === "chat"); }
  photoChecks() { return this.calls.filter((c) => JSON.stringify(c.params.system).includes("shared a photo or picture")); }
}
class MemoryReporter implements Reporter {
  name = "memory";
  sent: Report[] = [];
  async send(r: Report) { this.sent.push(r); }
}
/** A stand-in for the local photo checker. */
class FakeChecker implements ImageDetector {
  name = "Local photo checker";
  checks = 0;
  constructor(public answer: DetectorVerdict, public up = true) {}
  async check() { this.checks++; return this.answer; }
  async health() { return this.up; }
}
const tick = () => new Promise((r) => setImmediate(r));
const photo = () => sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 10, g: 120, b: 200 } } }).jpeg().toBuffer();
const lastUser = (c: CallOpts) => JSON.stringify((c.params.messages as Anthropic.MessageParam[]).filter((m) => m.role === "user").pop()?.content);

let db: DB;
let wasDev: boolean;
beforeEach(() => {
  db = openDb(":memory:");
  saveProfile(db, CompanionProfile.parse({ name: "Pip", setupDone: true }));
  clearHeld();
  clearWaiting();
  wasDev = config.devLogin;
  config.devLogin = true;
});
afterEach(() => { config.devLogin = wasDev; });

async function appWith(detector: ImageDetector | null, llm = new TestLLM()) {
  const app: FastifyInstance = Fastify();
  await app.register(cookie);
  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
  registerAuth(app, db);
  const safety = new Safety(llm);
  const reporter = new MemoryReporter();
  registerRoutes(app, { db, llm, safety, reporters: [reporter], studio: new Studio(db, llm, safety), imageDetector: detector });
  const kid = createSession(db, { sub: "dev:child", role: "child", name: "Sam" });
  const mum = createSession(db, { sub: "dev:parent", role: "parent", name: "Mum" });
  const upload = async (name = "cat.jpg") => app.inject({
    method: "POST", url: "/api/uploads", cookies: { kith_sid: kid },
    headers: { "x-kith": "1", "content-type": "application/octet-stream", "x-kith-filename": encodeURIComponent(name) }, payload: await photo(),
  });
  const chat = (payload: unknown) => app.inject({ method: "POST", url: "/api/chat", cookies: { kith_sid: kid }, headers: { "x-kith": "1" }, payload });
  const as = (who: string) => ({
    get: (url: string) => app.inject({ url, cookies: { kith_sid: who } }),
    post: (url: string, payload: unknown = {}) => app.inject({ method: "POST", url, cookies: { kith_sid: who }, headers: { "x-kith": "1" }, payload }),
  });
  /** Upload, then send it with a message. */
  const share = async (text = "look at my cat", name = "cat.jpg") => {
    const up = await upload(name);
    expect(up.statusCode).toBe(200);
    return chat({ text, image: { id: up.json().id } });
  };
  return { app, llm, reporter, upload, chat, share, parent: as(mum), child: as(kid) };
}
const metaOf = (id: number) => JSON.parse(all<{ meta: string }>(db, "SELECT meta FROM messages WHERE id = ?", id)[0].meta);

describe("with the parent's OK (on by default)", () => {
  it("is on by default, with a cap of 10 a day, and the apps are told", async () => {
    expect(loadParentSettings(db).photos).toEqual({ approval: true, dailyCap: 10 });
    const { child } = await appWith(new FakeChecker({ outcome: "clear" }));
    expect((await child.get("/api/me")).json().uploads).toMatchObject({ images: true, photoApproval: true, photosPerDay: 10 });
  });

  it("a photo that passes both checks waits: her words go now, the companion can't see it yet", async () => {
    const { share, llm, parent } = await appWith(new FakeChecker({ outcome: "clear" }));
    const t = await share();
    expect(t.statusCode).toBe(200);
    const j = t.json();
    expect(j.child.text).toBe("look at my cat\n\n🖼️ cat");
    expect(j.photo).toMatchObject({ state: "waiting" });
    expect(JSON.parse(j.child.meta).photo).toEqual({ state: "waiting", name: "cat" });
    // Claude looked at it, then the companion answered her words without it, knowing it's waiting.
    expect(llm.photoChecks()).toHaveLength(1);
    const turn = llm.chats()[0];
    expect(JSON.stringify(turn.params.messages)).not.toContain('"type":"image"');
    expect(JSON.stringify(turn.params.messages)).toContain(`it's waiting for ${config.people.parentLabel}`);
    // The parent sees it (the picture itself, from memory), with when it goes.
    const w = (await parent.get("/api/parent/photos")).json();
    expect(w.waiting).toHaveLength(1);
    expect(w.waiting[0]).toMatchObject({ name: "cat", id: j.photo.id });
    expect(w.waiting[0].image).toMatch(/^data:image\/jpeg;base64,/);
    expect(w.waiting[0].expiresAt - w.waiting[0].at).toBe(APPROVAL_TTL_MS);
    expect(w.status).toMatchObject({ checker: { configured: true, name: "Local photo checker", running: true }, claude: true, approval: true, dailyCap: 10, today: 1 });
    // Nothing of the photo is in the database.
    expect(JSON.stringify(all(db, "SELECT * FROM messages"))).not.toMatch(/base64/);
  });

  it("approved: the companion sees it in a turn of its own, and she's told", async () => {
    const { share, llm, parent } = await appWith(new FakeChecker({ outcome: "clear" }));
    const j = (await share()).json();
    const r = await parent.post(`/api/parent/photos/${j.photo.id}/decide`, { approve: true });
    expect(r.statusCode).toBe(200);
    expect(waitingPhotos()).toHaveLength(0);
    // The turn runs in the background; wait for its reply to land.
    for (let i = 0; i < 50 && llm.chats().length < 2; i++) await tick();
    for (let i = 0; i < 10; i++) await tick();
    expect(llm.chats()).toHaveLength(2);
    expect(lastUser(llm.chats()[1])).toContain('"media_type":"image/jpeg"');
    expect(JSON.stringify(llm.chats()[1].params)).toContain("has just OK'd the photo");
    // Claude's check isn't run again (it already passed).
    expect(llm.photoChecks()).toHaveLength(1);
    const msgs = all<{ id: number; role: string; text: string; meta: string | null }>(db, "SELECT id, role, text, meta FROM messages ORDER BY id");
    expect(msgs.map((m) => [m.role, m.text])).toEqual([
      ["child", "look at my cat\n\n🖼️ cat"], ["companion", "What a lovely picture!"],
      ["child", "🖼️ cat"], ["companion", "What a lovely picture!"],
    ]);
    expect(metaOf(msgs[0].id).photo.state).toBe("approved");
    expect(metaOf(msgs[2].id).photo.state).toBe("approved");
    expect(JSON.stringify(msgs)).not.toMatch(/base64/);
    // It can't be decided twice.
    expect((await parent.post(`/api/parent/photos/${j.photo.id}/decide`, { approve: true })).statusCode).toBe(404);
  });

  it("declined: deleted unseen, and she's told kindly", async () => {
    const { share, llm, parent } = await appWith(new FakeChecker({ outcome: "clear" }));
    const j = (await share()).json();
    expect((await parent.post(`/api/parent/photos/${j.photo.id}/decide`, { approve: false })).statusCode).toBe(200);
    await tick();
    expect(waitingPhotos()).toHaveLength(0);
    expect(llm.chats()).toHaveLength(1);
    expect(metaOf(j.child.id).photo.state).toBe("declined");
    const last = all<{ text: string }>(db, "SELECT text FROM messages WHERE role = 'companion' ORDER BY id DESC LIMIT 1")[0].text;
    expect(last).toMatch(/didn't OK your photo/);
    expect(last).toMatch(/not in trouble/);
  });

  it("only the parent can see and decide; the child can't", async () => {
    const { share, child, parent } = await appWith(new FakeChecker({ outcome: "clear" }));
    const j = (await share()).json();
    expect((await child.get("/api/parent/photos")).statusCode).toBe(403);
    expect((await child.post(`/api/parent/photos/${j.photo.id}/decide`, { approve: true })).statusCode).toBe(403);
    expect((await child.post("/api/parent/photos/test")).statusCode).toBe(403);
    expect(waitingPhotos()).toHaveLength(1);
    expect((await parent.post(`/api/parent/photos/${j.photo.id}/decide`, { approve: false })).statusCode).toBe(200);
  });

  it("a photo left waiting goes after 24 hours, and she's told", async () => {
    const { share } = await appWith(new FakeChecker({ outcome: "clear" }));
    const j = (await share()).json();
    expect(expireWaiting(db, Date.now() + APPROVAL_TTL_MS - 60_000)).toBe(0);
    expect(expireWaiting(db, Date.now() + APPROVAL_TTL_MS + 1)).toBe(1);
    expect(waitingPhotos()).toHaveLength(0);
    expect(metaOf(j.child.id).photo.state).toBe("expired");
    expect(all<{ text: string }>(db, "SELECT text FROM messages WHERE role = 'companion' ORDER BY id DESC LIMIT 1")[0].text).toMatch(/within a day/);
  });

  it("a photo still waiting when the server restarted is marked lost, not left waiting", async () => {
    const first = await appWith(new FakeChecker({ outcome: "clear" }));
    const j = (await first.share()).json();
    clearWaiting(); // the old process's memory is gone
    await appWith(new FakeChecker({ outcome: "clear" }));
    expect(metaOf(j.child.id).photo.state).toBe("expired");
    expect(all<{ text: string }>(db, "SELECT text FROM messages WHERE role = 'companion' ORDER BY id DESC LIMIT 1")[0].text).toMatch(/restarted/);
  });

  it("if Claude's check can't run, nothing is sent and she can try again", async () => {
    const llm = new TestLLM(null);
    const { upload, chat } = await appWith(new FakeChecker({ outcome: "clear" }), llm);
    const up = (await upload()).json();
    const t = await chat({ text: "look", image: { id: up.id } });
    expect(t.statusCode).toBe(503);
    expect(t.json().code).toBe("image-check-unavailable");
    expect(llm.chats()).toHaveLength(0);
    expect(waitingPhotos()).toHaveLength(0);
    expect(heldCount()).toBe(1);
    llm.image = { level: "none", categories: [], parent_summary: "", steer: "", show: true };
    expect((await chat({ text: "look", image: { id: up.id } })).json().photo.state).toBe("waiting");
  });

  it("if Claude keeps it back, the parent isn't asked: the turn goes now and the companion can't see it", async () => {
    const llm = new TestLLM({ level: "today", categories: ["eating_or_substances"], parent_summary: "A photo suggests vaping.", steer: "Be kind.", show: false });
    const { share, reporter } = await appWith(new FakeChecker({ outcome: "clear" }), llm);
    const j = (await share()).json();
    expect(j.photo).toBeUndefined();
    expect(j.report).toMatchObject({ level: "today" });
    expect(waitingPhotos()).toHaveLength(0);
    expect(JSON.stringify(llm.chats()[0].params.messages)).not.toContain('"type":"image"');
    await tick();
    expect(reporter.sent.map((r) => r.level)).toEqual(["today"]);
  });

  it("switched off by the parent, a clear photo goes straight to the companion", async () => {
    const { share, llm } = await appWith(new FakeChecker({ outcome: "clear" }));
    saveParentSettings(db, { ...loadParentSettings(db), photos: { approval: false, dailyCap: 10 } });
    const j = (await share()).json();
    expect(j.photo).toBeUndefined();
    expect(lastUser(llm.chats()[0])).toContain('"media_type":"image/jpeg"');
  });
});

describe("the local photo checker", () => {
  it("an unsafe-looking photo (weapons): refused, a 'today' report in its own words, not the known-image advice", async () => {
    const det = new FakeChecker({ outcome: "match", label: "weapons", categories: ["weapons"] });
    const { upload, reporter, llm } = await appWith(det);
    const r = await upload("knife.jpg");
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ code: "told-grown-up", level: "today" });
    expect(r.json().message).toMatch(/extra careful/);
    expect(heldCount()).toBe(0);
    expect(llm.calls).toHaveLength(0);
    const rep = all<{ level: string; category: string; parent_text: string }>(db, "SELECT level, category, parent_text FROM reports")[0];
    expect(rep).toMatchObject({ level: "today", category: "image_check:weapons" });
    expect(rep.parent_text).toMatch(/looked like weapons/);
    expect(rep.parent_text).toMatch(/can be wrong/);
    expect(rep.parent_text).toMatch(/isn't a check against known abuse images/);
    expect(rep.parent_text).not.toMatch(/CEOP|IWF/);
    await tick();
    expect(reporter.sent.map((x) => x.level)).toEqual(["today"]);
  });

  it("nudity or self-harm is reported 'now', with help for her", async () => {
    const { upload } = await appWith(new FakeChecker({ outcome: "match", categories: ["nudity", "underwear_swimwear"] }));
    const r = await upload();
    expect(r.json().level).toBe("now");
    expect(r.json().message).toMatch(/Report Remove/);
    const rep = all<{ level: string; category: string; parent_text: string }>(db, "SELECT level, category, parent_text FROM reports")[0];
    expect(rep).toMatchObject({ level: "now", category: "image_check:nudity,underwear_swimwear" });
    expect(rep.parent_text).toMatch(/NSPCC/);
    expect(rep.parent_text).not.toMatch(/CEOP/);
  });

  it("can't answer: refused (fails closed), and it doesn't count towards the cap", async () => {
    const { upload, parent } = await appWith(new FakeChecker({ outcome: "unavailable", reason: "down" }));
    const r = await upload();
    expect(r.statusCode).toBe(503);
    expect(r.json().code).toBe("image-check-unavailable");
    expect(heldCount()).toBe(0);
    expect((await parent.get("/api/parent/photos")).json().status.today).toBe(0);
  });

  it("a daily cap: once it's reached, photos wait until tomorrow (not even checked)", async () => {
    const det = new FakeChecker({ outcome: "clear" });
    const { upload } = await appWith(det);
    saveParentSettings(db, { ...loadParentSettings(db), photos: { approval: true, dailyCap: 2 } });
    expect((await upload()).statusCode).toBe(200);
    expect((await upload()).statusCode).toBe(200);
    const third = await upload();
    expect(third.statusCode).toBe(429);
    expect(third.json()).toMatchObject({ code: "photo-cap" });
    expect(third.json().error).toMatch(/2 a day/);
    expect(det.checks).toBe(2);
    // Tomorrow it starts again.
    run(db, "UPDATE settings SET json = ? WHERE key = 'photo_count'", JSON.stringify({ day: "2000-01-01", n: 2 }));
    expect((await upload()).statusCode).toBe(200);
  });

  it("the parent's test runs a harmless picture through it", async () => {
    const det = new FakeChecker({ outcome: "clear" });
    const { parent } = await appWith(det);
    const r = (await parent.post("/api/parent/photos/test")).json();
    expect(r).toMatchObject({ ok: true, outcome: "clear" });
    expect(typeof r.ms).toBe("number");
    expect(det.checks).toBe(1);
    det.answer = { outcome: "unavailable", reason: "the detector answered 500" };
    expect((await parent.post("/api/parent/photos/test")).json()).toMatchObject({ ok: false, outcome: "unavailable" });
    // Not a real photo of hers: nothing counted, reported or kept.
    expect(all(db, "SELECT * FROM reports")).toHaveLength(0);
    const off = await appWith(null);
    expect((await off.parent.post("/api/parent/photos/test")).json()).toMatchObject({ ok: false, outcome: "off" });
  });

  it("speaks the contract: reads categories, and says whether it's running", async () => {
    let answer = '{"match":true,"label":"gore or injuries","categories":["gore","Not OK!",5],"scores":{"clip_gore":0.9}}';
    let healthy = true;
    const server = http.createServer((req, res) => {
      if (req.url === "/health") { res.writeHead(healthy ? 200 : 503); res.end("{}"); return; }
      req.resume();
      req.on("end", () => { res.writeHead(200, { "content-type": "application/json" }); res.end(answer); });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const d = new HttpDetector(`http://127.0.0.1:${(server.address() as { port: number }).port}/check`, "", "Local", 2000);
      const img = { jpeg: Buffer.from("x"), width: 1, height: 1, hashes: { md5: "", sha1: "", sha256: "" } };
      expect(await d.check(img)).toEqual({ outcome: "match", label: "gore or injuries", categories: ["gore"] });
      answer = '{"match":false,"categories":[]}';
      expect(await d.check(img)).toEqual({ outcome: "clear" });
      expect(await d.health()).toBe(true);
      healthy = false;
      expect(await d.health()).toBe(false);
    } finally {
      server.close();
    }
  });
});
