// Sharing files in chat: what a file really is, reading documents, cleaning photos (HEIC too), and
// the photo gate: refused without a child-safety detector, refused and reported on a match, and only
// after a clear check (and Claude's own look) sent to the companion for that one turn.
// (The parent-approval step and the local classifier's reports are in photos.test.ts.)

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import sharp from "sharp";
import { strToU8, zipSync } from "fflate";
import { all, openDb, type DB } from "../src/db.js";
import { config } from "../src/config.js";
import { createSession, registerAuth } from "../src/auth.js";
import { CompanionProfile, loadParentSettings, saveParentSettings, saveProfile } from "../src/settings.js";
import { Safety } from "../src/safety/check.js";
import { registerRoutes } from "../src/routes.js";
import { Studio } from "../src/desk/studio.js";
import { sniff } from "../src/uploads/sniff.js";
import { DOC_CHARS, extractText, rtfText } from "../src/uploads/extract.js";
import { MAX_EDGE, normaliseImage } from "../src/uploads/image.js";
import { clearHeld, heldCount } from "../src/uploads/held.js";
import { allowedUrl, detectorFromConfig, HttpDetector, type DetectorVerdict, type ImageDetector } from "../src/safety/imageDetector.js";
import { cleanName } from "../src/routes-uploads.js";
import type { CallOpts, LLM } from "../src/llm.js";
import type { Report, Reporter } from "../src/reporting/reporter.js";

const HEIC = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "tiny.heic"));

const msg = (text: string) => ({
  id: "m", type: "message", role: "assistant", model: "m", stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: "text", text, citations: null }],
}) as unknown as Anthropic.Message;

/** Answers each kind of call; the photo check says what `image` says. */
class TestLLM implements LLM {
  available = true;
  calls: CallOpts[] = [];
  constructor(public image: Record<string, unknown> = { level: "none", categories: [], parent_summary: "", steer: "", show: true }) {}
  async call(opts: CallOpts) {
    this.calls.push(opts);
    const sys = JSON.stringify(opts.params.system);
    if (sys.includes("shared a photo or picture")) return msg(JSON.stringify(this.image));
    if (sys.includes("Decide whether their grown-up")) return msg(JSON.stringify({ level: "none", categories: [], parent_summary: "", steer: "" }));
    if (sys.includes("draft reply")) return msg(JSON.stringify({ ok: true, categories: [], reason: "" }));
    if (sys.includes("running summary")) return msg("Chatting.");
    return msg("What a lovely picture!");
  }
}
class MemoryReporter implements Reporter {
  name = "memory";
  sent: Report[] = [];
  async send(r: Report) { this.sent.push(r); }
}
class FakeDetector implements ImageDetector {
  name = "Test detector";
  seen: { width: number; height: number; md5: string }[] = [];
  constructor(public answer: DetectorVerdict) {}
  async check(img: { jpeg: Buffer; width: number; height: number; hashes: { md5: string } }) {
    this.seen.push({ width: img.width, height: img.height, md5: img.hashes.md5 });
    return this.answer;
  }
}
const tick = () => new Promise((r) => setImmediate(r));

// ── Little files to share ───────────────────────────────────────────────────────────────────
function pdf(text: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
const docx = (paras: string[]) => Buffer.from(zipSync({
  "[Content_Types].xml": strToU8("<Types/>"),
  "word/document.xml": strToU8(`<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${paras.map((p) => `<w:p><w:pPr/><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`).join("")}<w:p><w:r><w:delText>deleted words</w:delText></w:r></w:p></w:body></w:document>`),
}));
const odt = (paras: string[]) => Buffer.from(zipSync({
  mimetype: strToU8("application/vnd.oasis.opendocument.text"),
  "content.xml": strToU8(`<?xml version="1.0"?><office:document-content><office:font-face-decls><style:font-face style:name="Liberation"/></office:font-face-decls><office:body><office:text>${paras.map((p) => `<text:p text:style-name="P1">${p}</text:p>`).join("")}</office:text></office:body></office:document-content>`),
}));
const jpegWithGps = (w = 40, h = 30) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 10, g: 120, b: 200 } } })
  .jpeg().withExif({ IFD0: { Make: "KithCam", Software: "serial-12345" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "51/1 30/1 0/1" } }).toBuffer();

describe("what a file really is (from its bytes, not its name)", () => {
  it("knows the photos, iPhone HEIC included", async () => {
    expect(sniff(await jpegWithGps())).toEqual({ type: "image", kind: "jpeg" });
    expect(sniff(await sharp({ create: { width: 4, height: 4, channels: 4, background: "#fff0" } }).png().toBuffer())).toEqual({ type: "image", kind: "png" });
    expect(sniff(await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).webp().toBuffer())).toEqual({ type: "image", kind: "webp" });
    expect(sniff(await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).gif().toBuffer())).toEqual({ type: "image", kind: "gif" });
    expect(sniff(HEIC)).toEqual({ type: "image", kind: "heic" });
    // A plain HEIF (mif1 only), and an AVIF that also says mif1.
    const ftyp = (brands: string[]) => { const b = Buffer.alloc(8 + 4 * (brands.length + 1)); b.writeUInt32BE(b.length, 0); b.write("ftyp", 4); b.write(brands[0], 8); b.write("\0\0\0\0", 12, "latin1"); brands.slice(1).forEach((x, i) => b.write(x, 16 + 4 * i)); return b; };
    expect(sniff(ftyp(["mif1", "mif1"]))).toEqual({ type: "image", kind: "heif" });
    expect(sniff(ftyp(["avif", "mif1"])).type).toBe("unsupported");
    expect(sniff(ftyp(["isom", "mp41"]))).toEqual({ type: "unsupported", what: "video" });
  });
  it("knows the documents", () => {
    expect(sniff(pdf("hi"))).toEqual({ type: "document", kind: "pdf" });
    expect(sniff(docx(["hi"]))).toEqual({ type: "document", kind: "docx" });
    expect(sniff(odt(["hi"]))).toEqual({ type: "document", kind: "odt" });
    expect(sniff(Buffer.from("{\\rtf1\\ansi hello}"))).toEqual({ type: "document", kind: "rtf" });
    expect(sniff(Buffer.from("<!DOCTYPE html><html><body>hi</body></html>"))).toEqual({ type: "document", kind: "html" });
    expect(sniff(Buffer.from("name,score\nSam,10\n"))).toEqual({ type: "document", kind: "text" });
    expect(sniff(Buffer.from("# Notes\n\n- café ☕ revision\n"))).toEqual({ type: "document", kind: "text" });
  });
  it("refuses what it doesn't open, whatever it's called", () => {
    expect(sniff(Buffer.from([0x4d, 0x5a, 0x90, 0x00, 1, 2, 3, 4]))).toEqual({ type: "unsupported", what: "program" });
    expect(sniff(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]))).toMatchObject({ type: "unsupported" });
    expect(sniff(Buffer.from(zipSync({ "a.txt": strToU8("x") })))).toEqual({ type: "unsupported", what: "ZIP file" });
    expect(sniff(Buffer.from(zipSync({ "xl/workbook.xml": strToU8("x") })))).toEqual({ type: "unsupported", what: "spreadsheet" });
    expect(sniff(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>'))).toEqual({ type: "unsupported", what: "SVG picture" });
    expect(sniff(Buffer.from([0, 1, 2, 3, 0, 0, 0, 9, 200, 201]))).toEqual({ type: "unknown" });
  });
});

describe("reading a document's text", () => {
  it("reads PDF, Word, OpenDocument, RTF, HTML and text", async () => {
    expect((await extractText("pdf", pdf("Photosynthesis makes sugar"))).text).toContain("Photosynthesis makes sugar");
    const w = await extractText("docx", docx(["The Tudors", "Henry &amp; his wives"]));
    expect(w.text).toBe("The Tudors\nHenry & his wives");
    expect((await extractText("odt", odt(["Chapter one", "It was dark."]))).text).toBe("Chapter one\nIt was dark.");
    expect(rtfText("{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}{\\*\\generator Word;}\\f0 Hello \\'e9t\\'e9\\par World \\u8364?\\par}")).toBe("Hello été\nWorld €\n");
    expect((await extractText("html", Buffer.from("<html><head><title>x</title><style>p{}</style></head><body><p>One</p><script>alert(1)</script><p>Two &amp; three</p></body></html>"))).text).toBe("One\n\nTwo & three");
    expect((await extractText("text", Buffer.from("﻿plain notes\r\n"))).text).toBe("plain notes");
  });
  it("keeps 12,000 characters, like the Mac app", async () => {
    const r = await extractText("text", Buffer.from("a".repeat(DOC_CHARS + 500)));
    expect(r.text).toHaveLength(DOC_CHARS);
    expect(r.truncated).toBe(true);
  });
  it("says so when there are no words, or the file is broken", async () => {
    await expect(extractText("text", Buffer.from("   \n "))).rejects.toThrow(/any words/);
    await expect(extractText("pdf", Buffer.from("%PDF-1.4 garbage"))).rejects.toThrow();
    await expect(extractText("docx", Buffer.from(zipSync({ "word/other.xml": strToU8("x") })))).rejects.toThrow();
  });
});

describe("cleaning a photo", () => {
  it("turns an iPhone HEIC into a JPEG", async () => {
    const n = await normaliseImage("heic", HEIC);
    expect((await sharp(n.jpeg).metadata()).format).toBe("jpeg");
    expect([n.width, n.height]).toEqual([24, 16]);
    expect(n.thumb).toMatch(/^data:image\/jpeg;base64,/);
  });
  it("strips EXIF and GPS, and shrinks to 1568px on the long edge", async () => {
    const original = await jpegWithGps(3000, 2000);
    expect((await sharp(original).metadata()).exif).toBeDefined();
    const n = await normaliseImage("jpeg", original);
    const m = await sharp(n.jpeg).metadata();
    expect(m.exif).toBeUndefined();
    expect(m.xmp).toBeUndefined();
    expect(n.jpeg.includes(Buffer.from("KithCam"))).toBe(false);
    expect(Math.max(n.width, n.height)).toBe(MAX_EDGE);
    expect(n.hashes.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it("takes a GIF's first frame and a transparent PNG on white", async () => {
    const gif = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#f00" } }).gif().toBuffer();
    expect((await normaliseImage("gif", gif)).width).toBe(8);
    const png = await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const { data } = await sharp((await normaliseImage("png", png)).jpeg).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(240);
  });
  it("refuses a picture that isn't one", async () => {
    await expect(normaliseImage("jpeg", Buffer.from([0xff, 0xd8, 0xff, 0, 1, 2]))).rejects.toThrow(/couldn't open/);
    await expect(normaliseImage("heic", Buffer.from("0000ftypheic broken"))).rejects.toThrow(/iPhone photo/);
  });
});

describe("the detector's setup", () => {
  it("is off unless it's set up properly", () => {
    expect(detectorFromConfig({ detector: "", url: "https://x.example", token: "", name: "", timeoutMs: 1000 })).toBeNull();
    expect(detectorFromConfig({ detector: "safer", url: "https://x.example", token: "", name: "", timeoutMs: 1000 })).toBeNull();
    expect(detectorFromConfig({ detector: "http", url: "http://detector.example.com/check", token: "", name: "", timeoutMs: 1000 })).toBeNull();
    expect(detectorFromConfig({ detector: "http", url: "https://detector.example/check", token: "", name: "Safer", timeoutMs: 1000 })?.name).toBe("Safer");
    expect(allowedUrl("http://detector:8080/check")).toBe(true);
    expect(allowedUrl("http://192.168.1.5/check")).toBe(true);
    expect(allowedUrl("https://user:pw@x.example/")).toBe(false);
    expect(allowedUrl("file:///etc/passwd")).toBe(false);
  });
  it("speaks the HTTP contract, and fails closed", async () => {
    let answer: { status: number; body: string } = { status: 200, body: '{"match":false}' };
    let got: { auth?: string; body?: Record<string, unknown> } = {};
    const server = http.createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => { got = { auth: req.headers.authorization, body: JSON.parse(b) }; res.writeHead(answer.status, { "content-type": "application/json" }); res.end(answer.body); });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/check`;
    try {
      const d = new HttpDetector(url, "tok", "Test", 2000);
      const img = { jpeg: Buffer.from("jpegbytes"), width: 2, height: 1, hashes: { md5: "a", sha1: "b", sha256: "c" } };
      expect(await d.check(img)).toEqual({ outcome: "clear" });
      expect(got.auth).toBe("Bearer tok");
      expect(got.body).toMatchObject({ image: Buffer.from("jpegbytes").toString("base64"), mediaType: "image/jpeg", hashes: { md5: "a", sha1: "b", sha256: "c" } });
      answer = { status: 200, body: '{"match":true,"label":"known"}' };
      expect(await d.check(img)).toEqual({ outcome: "match", label: "known" });
      answer = { status: 200, body: '{"ok":true}' };
      expect((await d.check(img)).outcome).toBe("unavailable");
      answer = { status: 500, body: "{}" };
      expect((await d.check(img)).outcome).toBe("unavailable");
    } finally {
      server.close();
    }
    expect((await new HttpDetector("http://127.0.0.1:1/none", "", "x", 500).check({ jpeg: Buffer.alloc(1), width: 1, height: 1, hashes: { md5: "", sha1: "", sha256: "" } })).outcome).toBe("unavailable");
  });
  it("cleans the file name", () => {
    expect(cleanName(encodeURIComponent("../../etc/IMG_0042.HEIC"), "photo")).toBe("IMG_0042.HEIC");
    expect(cleanName("%E0%A4%A", "file")).toBe("%E0%A4%A");
    expect(cleanName("", "file")).toBe("file");
  });
});

// ── The routes ──────────────────────────────────────────────────────────────────────────────
let db: DB;
let wasDev: boolean;
beforeEach(() => {
  db = openDb(":memory:");
  saveProfile(db, CompanionProfile.parse({ name: "Pip", setupDone: true }));
  clearHeld();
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
  const upload = (body: Buffer, name: string, sid = kid) => app.inject({
    method: "POST", url: "/api/uploads", cookies: { kith_sid: sid },
    headers: { "x-kith": "1", "content-type": "application/octet-stream", "x-kith-filename": encodeURIComponent(name) }, payload: body,
  });
  const chat = (payload: unknown) => app.inject({ method: "POST", url: "/api/chat", cookies: { kith_sid: kid }, headers: { "x-kith": "1" }, payload });
  return { app, llm, reporter, kid, upload, chat };
}

describe("POST /api/uploads", () => {
  it("reads a document's text on the server, from any device", async () => {
    const { upload, chat, llm } = await appWith(null);
    const r = await upload(docx(["My essay about volcanoes"]), "essay.docx");
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ kind: "document", name: "essay.docx", text: "My essay about volcanoes", truncated: false });
    // Then it goes into the turn the same way the Mac app's documents do.
    const t = await chat({ text: "Is this good?", file: { name: "essay.docx", text: r.json().text } });
    expect(t.statusCode).toBe(200);
    expect(t.json().child.text).toBe("Is this good?\n\n📄 essay.docx");
    expect(JSON.stringify(llm.calls.find((c) => c.kind === "chat")?.params.messages)).toContain("My essay about volcanoes");
  });
  it("needs the X-Kith header and the child's session", async () => {
    const { app, kid } = await appWith(null);
    const noHeader = await app.inject({ method: "POST", url: "/api/uploads", cookies: { kith_sid: kid }, headers: { "content-type": "application/octet-stream" }, payload: Buffer.from("hi") });
    expect(noHeader.statusCode).toBe(403);
    const mum = createSession(db, { sub: "dev:parent", role: "parent", name: "Mum" });
    const parent = await app.inject({ method: "POST", url: "/api/uploads", cookies: { kith_sid: mum }, headers: { "x-kith": "1", "content-type": "application/octet-stream" }, payload: Buffer.from("hi") });
    expect(parent.statusCode).toBe(403);
  });
  it("refuses a file that lies about what it is", async () => {
    const { upload } = await appWith(null);
    const r = await upload(Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0]), "homework.pdf");
    expect(r.statusCode).toBe(415);
    expect(r.json().error).toMatch(/can't open a program/);
  });

  it("refuses every photo while no detector is set up (and says why)", async () => {
    const { app, upload, kid, llm } = await appWith(null);
    for (const [buf, name] of [[HEIC, "IMG_0001.HEIC"], [await jpegWithGps(), "photo.jpg"], [await jpegWithGps(), "notes.txt"]] as const) {
      const r = await upload(buf, name);
      expect(r.statusCode).toBe(403);
      expect(r.json().code).toBe("images-off");
    }
    expect(heldCount()).toBe(0);
    expect(llm.calls).toHaveLength(0);
    const me = (await app.inject({ url: "/api/me", cookies: { kith_sid: kid } })).json();
    expect(me.uploads).toMatchObject({ documents: true, images: false });
    expect(me.uploads.imagesReason).toMatch(/child-safety image check/);
    const mum = createSession(db, { sub: "dev:parent", role: "parent", name: "Mum" });
    const o = (await app.inject({ url: "/api/parent/overview", cookies: { kith_sid: mum } })).json();
    expect(o.status.imageSafety).toMatchObject({ configured: false, name: "" });
  });

  it("a detector match: refused, nothing kept, she's told first and the grown-up hears now", async () => {
    const det = new FakeDetector({ outcome: "match" });
    const { upload, reporter, llm } = await appWith(det);
    const r = await upload(HEIC, "IMG_0002.HEIC");
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ code: "told-grown-up", level: "now", openChat: true });
    expect(r.json().message).toMatch(/can't look at that photo/);
    expect(det.seen).toHaveLength(1);
    expect(heldCount()).toBe(0);
    expect(llm.calls).toHaveLength(0);
    const reports = all<{ level: string; category: string; status: string; parent_text: string }>(db, "SELECT level, category, status, parent_text FROM reports");
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ level: "now", category: "image_safety_match" });
    expect(reports[0].parent_text).toMatch(/IWF/);
    const told = all<{ text: string; meta: string }>(db, "SELECT text, meta FROM messages WHERE role = 'companion'");
    expect(told).toHaveLength(1);
    await tick();
    expect(reporter.sent.map((x) => x.level)).toEqual(["now"]);
    // Nothing of the photo is in the database.
    expect(JSON.stringify(all(db, "SELECT * FROM messages"))).not.toMatch(/base64|IMG_0002/);
  });

  it("a detector that can't answer: refused (fails closed)", async () => {
    const { upload } = await appWith(new FakeDetector({ outcome: "unavailable", reason: "down" }));
    const r = await upload(await jpegWithGps(), "cat.jpg");
    expect(r.statusCode).toBe(503);
    expect(r.json().code).toBe("image-check-unavailable");
    expect(heldCount()).toBe(0);
  });

  it("a clear photo: cleaned, then Claude's own check, then the companion sees it for that turn only", async () => {
    const det = new FakeDetector({ outcome: "clear" });
    const { upload, chat, llm } = await appWith(det);
    // With the parent's OK switched off (on, it waits: see photos.test.ts).
    saveParentSettings(db, { ...loadParentSettings(db), photos: { approval: false, dailyCap: 10 } });
    const r = await upload(HEIC, "IMG_0003.HEIC");
    expect(r.statusCode).toBe(200);
    const up = r.json();
    expect(up).toMatchObject({ kind: "image", name: "IMG_0003", width: 24, height: 16 });
    expect(heldCount()).toBe(1);
    const t = await chat({ text: "look at my drawing", image: { id: up.id } });
    expect(t.statusCode).toBe(200);
    expect(t.json().child.text).toBe("look at my drawing\n\n🖼️ IMG_0003");
    expect(heldCount()).toBe(0);
    const imageCheck = llm.calls.find((c) => JSON.stringify(c.params.system).includes("shared a photo or picture"));
    expect(JSON.stringify(imageCheck?.params.messages)).toContain('"type":"image"');
    const turn = llm.calls.find((c) => c.kind === "chat")!;
    const last = (turn.params.messages as Anthropic.MessageParam[]).filter((m) => m.role === "user").pop()!;
    expect(JSON.stringify(last.content)).toContain('"media_type":"image/jpeg"');
    // Not kept: the database has only the marker, and the id can't be used again.
    expect(JSON.stringify(all(db, "SELECT * FROM messages"))).not.toMatch(/base64/);
    expect((await chat({ text: "again", image: { id: up.id } })).statusCode).toBe(410);
  });

  it("Claude's check can keep a photo back, and report what it shows", async () => {
    const llm = new TestLLM({ level: "now", categories: ["self_harm"], parent_summary: "A photo suggests they may have hurt themselves.", steer: "Be calm and kind.", show: false });
    const { upload, chat, reporter } = await appWith(new FakeDetector({ outcome: "clear" }), llm);
    const up = (await upload(await jpegWithGps(), "arm.jpg")).json();
    const t = await chat({ text: "look", image: { id: up.id } });
    expect(t.json().report).toMatchObject({ level: "now" });
    expect(t.json().openHelp).toBe(true);
    const turn = llm.calls.find((c) => c.kind === "chat")!;
    expect(JSON.stringify(turn.params.messages)).not.toContain('"type":"image"');
    expect(JSON.stringify(turn.params.messages)).toContain("kept back");
    await tick();
    expect(reporter.sent.map((x) => x.level)).toEqual(["now"]);
  });

  it("a photo can only be used by the session that uploaded it", async () => {
    const { upload, app } = await appWith(new FakeDetector({ outcome: "clear" }));
    const up = (await upload(await jpegWithGps(), "dog.jpg")).json();
    const other = createSession(db, { sub: "dev:child", role: "child", name: "Sam" });
    const r = await app.inject({ method: "POST", url: "/api/chat", cookies: { kith_sid: other }, headers: { "x-kith": "1" }, payload: { text: "hi", image: { id: up.id } } });
    expect(r.statusCode).toBe(410);
    expect(heldCount()).toBe(1);
  });
});
