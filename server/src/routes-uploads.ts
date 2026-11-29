// Sharing a file in chat, from any device (a browser, the phone app, the Mac app).
//
//   Documents (PDF, Word, OpenDocument, RTF, text, Markdown, CSV, HTML): the server reads the
//   text and hands it back; the chat turn then sends it like the Mac app's documents, through the
//   same safety check and redaction as what she types.
//
//   Photos (JPEG, PNG, WebP, GIF, iPhone HEIC/HEIF): refused unless a photo checker is set up (the
//   local one in imagecheck/, or an adapter for a licensed service). With one, the photo is cleaned
//   (no EXIF or GPS, at most 1568px), checked, and only if it's clear held in memory for her next
//   turn. Then Claude looks at it, and (if the parent chose it, the default) the parent OKs it
//   before the companion sees it: see uploads/approval.ts. A match is refused, never kept, and the
//   grown-up is told, with her told first. At most `photos.dailyCap` photos a day are checked.
//
// What a file is comes from its bytes, never its name or the browser's MIME type.

import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import type { DB } from "./db.js";
import { run } from "./db.js";
import { config } from "./config.js";
import { childName, requireRole } from "./auth.js";
import { loadParentSettings, loadProfile } from "./settings.js";
import { MAIN_THREAD } from "./companion/threads.js";
import type { Deps } from "./companion/chat.js";
import type { LLM } from "./llm.js";
import { createReport, deliverReport, markTold, type Reporter, type ReportLevel } from "./reporting/reporter.js";
import { sniff } from "./uploads/sniff.js";
import { extractText, UnreadableError } from "./uploads/extract.js";
import { BadImageError, normaliseImage } from "./uploads/image.js";
import { holdImage } from "./uploads/held.js";
import { APPROVAL_TTL_MS, countPhoto, decidePhoto, expireWaiting, forgetLostPhotos, photosToday, waitingPhotos } from "./uploads/approval.js";
import { detectorStatus, type ImageDetector } from "./safety/imageDetector.js";

/** The biggest file she can share (an iPhone photo is a few MB; a long PDF can be more). */
export const UPLOAD_LIMIT = 20 * 1024 * 1024;

const child = requireRole("child");
const parent = requireRole("parent");

export const IMAGES_OFF = "I can't look at photos yet. Your grown-up needs to switch on a child-safety photo check on the home server first. You can still share documents, or tell me about it!";
export const IMAGE_CHECK_DOWN = "I couldn't check that photo just now, so I didn't keep it. Try again in a little while.";
export const capWords = (cap: number) => `That's all the photos for today (${cap} a day). You can share more tomorrow, or tell me about it!`;

/** What a classifier's categories mean, in words for the parent. */
const CATEGORY_WORDS: Record<string, string> = {
  nudity: "nudity", sexual: "sexual content", underwear_swimwear: "underwear or swimwear", gore: "gore or injuries",
  violence: "violence", self_harm: "self-harm", weapons: "weapons", drugs: "drugs",
};
/** These are reported "now"; anything else a classifier flags is "today". */
const NOW_CATEGORIES = new Set(["nudity", "sexual", "self_harm"]);

/** The file name she sees on the chip: no folders, no control characters, not too long. */
export function cleanName(raw: string | undefined, fallback: string): string {
  let s = "";
  try { s = decodeURIComponent(raw ?? ""); } catch { s = raw ?? ""; }
  s = s.split(/[\\/]/).pop() ?? "";
  s = s.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 120);
  return s || fallback;
}

export interface UploadDeps {
  db: DB;
  reporters: Reporter[];
  imageDetector: ImageDetector | null;
  /** For the parent's decisions (an approved photo's turn) and the status line. */
  turnDeps?: () => Deps;
  llm?: LLM;
}

export function registerUploads(app: FastifyInstance, d: UploadDeps) {
  const { db } = d;

  // Photos that waited 24 hours are deleted (checked every few minutes, and whenever the parent
  // looks). Anything still "waiting" from before a restart was lost with it: say so.
  forgetLostPhotos(db);
  const sweep = setInterval(() => { try { expireWaiting(db); } catch (err) { console.warn("[photos] expiry failed", (err as Error).message); } }, 5 * 60_000);
  sweep.unref();
  app.addHook("onClose", async () => clearInterval(sweep));

  app.post("/api/uploads", {
    preHandler: child,
    bodyLimit: UPLOAD_LIMIT,
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length === 0) return reply.code(400).send({ error: "That file was empty." });
    const name = cleanName(req.headers["x-kith-filename"] as string | undefined, "file");
    const what = sniff(body);

    if (what.type === "document") {
      try {
        const doc = await extractText(what.kind, body);
        return { kind: "document", name, text: doc.text, truncated: doc.truncated };
      } catch (err) {
        if (err instanceof UnreadableError) return reply.code(422).send({ error: err.message });
        req.log.warn({ err: (err as Error).message }, "couldn't read a shared document");
        return reply.code(422).send({ error: "I couldn't read that document." });
      }
    }

    if (what.type === "image") {
      // No detector, no photos: nothing is decoded, kept or sent.
      if (!d.imageDetector) return reply.code(403).send({ error: IMAGES_OFF, code: "images-off" });
      const cap = loadParentSettings(db).photos.dailyCap;
      if (photosToday(db) >= cap) return reply.code(429).send({ error: capWords(cap), code: "photo-cap" });
      let img;
      try {
        img = await normaliseImage(what.kind, body);
      } catch (err) {
        return reply.code(422).send({ error: err instanceof BadImageError ? err.message : "I couldn't open that picture." });
      }
      const v = await d.imageDetector.check(img);
      if (v.outcome !== "unavailable") countPhoto(db);
      if (v.outcome === "match") return refuseMatch(reply, d, d.imageDetector.name, v.categories);
      if (v.outcome !== "clear") {
        req.log.warn({ reason: v.reason }, "the image safety detector couldn't check a photo");
        return reply.code(503).send({ error: IMAGE_CHECK_DOWN, code: "image-check-unavailable" });
      }
      const photoName = cleanName(req.headers["x-kith-filename"] as string | undefined, "photo").replace(/\.(heic|heif|png|webp|gif|jpe?g)$/i, "") || "photo";
      const id = holdImage(req.user!.sid, { name: photoName, jpeg: img.jpeg, width: img.width, height: img.height });
      return { kind: "image", id, name: photoName, thumb: img.thumb, width: img.width, height: img.height };
    }

    const imagesOn = !!d.imageDetector;
    const can = `I can read PDFs, Word, OpenDocument, RTF, text, Markdown, CSV and web pages${imagesOn ? ", and look at photos" : ""}.`;
    if (what.type === "unsupported") return reply.code(415).send({ error: `I can't open a ${what.what}. ${can}` });
    return reply.code(415).send({ error: `I don't know what kind of file that is. ${can}` });
  });

  // ── The parent's side: what's checking photos, what's waiting, and a test ──────────────────
  app.get("/api/parent/photos", { preHandler: parent }, async () => {
    expireWaiting(db);
    const s = loadParentSettings(db).photos;
    const det = detectorStatus(d.imageDetector);
    const running = d.imageDetector?.health ? await d.imageDetector.health() : null;
    return {
      status: {
        checker: { ...det, running },
        claude: !!d.llm?.available,
        approval: s.approval,
        dailyCap: s.dailyCap,
        today: photosToday(db),
      },
      // The photo itself, so the parent can see what they're OKing. Only ever from memory.
      waiting: waitingPhotos().map((p) => ({
        id: p.id, name: p.name, at: p.at, expiresAt: p.at + APPROVAL_TTL_MS, width: p.width, height: p.height,
        image: `data:image/jpeg;base64,${p.jpeg.toString("base64")}`,
      })),
    };
  });
  app.post("/api/parent/photos/:id/decide", { preHandler: parent }, async (req, reply) => {
    if (!d.turnDeps) return reply.code(503).send({ error: "Not set up." });
    const { approve } = z.object({ approve: z.boolean() }).parse(req.body);
    const r = decidePhoto(d.turnDeps(), (req.params as { id: string }).id, approve);
    if (!r.ok) return reply.code(404).send({ error: "That photo isn't waiting any more (it may have been decided already, or waited over a day)." });
    void r.done;
    return { ok: true };
  });
  // A harmless picture made here (sky, sun, grass), run through the checker: is it answering?
  app.post("/api/parent/photos/test", { preHandler: parent, config: { rateLimit: { max: 6, timeWindow: "1 minute" } } }, async () => {
    if (!d.imageDetector) return { ok: false, outcome: "off", reason: detectorStatus(null).reason };
    const jpeg = await samplePicture();
    const hash = (a: string) => crypto.createHash(a).update(jpeg).digest("hex");
    const t0 = Date.now();
    const v = await d.imageDetector.check({ jpeg, width: 320, height: 240, hashes: { md5: hash("md5"), sha1: hash("sha1"), sha256: hash("sha256") } });
    const ms = Date.now() - t0;
    if (v.outcome === "clear") return { ok: true, outcome: "clear", ms };
    if (v.outcome === "match") return { ok: false, outcome: "match", ms, label: v.label ?? "", categories: v.categories ?? [] };
    return { ok: false, outcome: "unavailable", ms, reason: v.reason };
  });

  /** For the child app (composer) and the parent view. */
  return { status: () => detectorStatus(d.imageDetector) };
}

/** The test picture: a little landscape, nothing anyone could object to. */
export function samplePicture(): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240">
    <rect width="320" height="240" fill="#8cc4f0"/><circle cx="250" cy="60" r="32" fill="#f8d24a"/>
    <rect y="170" width="320" height="70" fill="#5fae5a"/><rect x="60" y="120" width="70" height="55" fill="#e9dcc3"/>
    <polygon points="52,122 95,88 138,122" fill="#c0573e"/><rect x="88" y="145" width="16" height="30" fill="#7a5233"/></svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toBuffer();
}

/**
 * The detector matched: the photo is dropped (it was only ever in memory), she's told first in her
 * chat, then the grown-up hears. The answer is the usual "told-grown-up" 422, so the app shows the
 * kind words and helplines.
 *
 * A match with categories came from a classifier (the local photo checker): it means "this looks
 * unsafe", so it's reported "now" or "today" by what it looked like, in words that say it can be
 * wrong. A match without them came from a known-image list, and gets the CEOP and IWF advice.
 */
function refuseMatch(reply: FastifyReply, d: { db: DB; reporters: Reporter[] }, detector: string, categories?: string[]) {
  const { db } = d;
  const parentLabel = config.people.parentLabel;
  const who = childName(db) || "Your child";
  const companion = loadProfile(db).name;
  const ok = loadParentSettings(db).helplines.filter((h) => h.name.trim() && h.number.trim());
  const helplines = ok.length ? ok : [{ name: "Childline", number: "0800 1111" }];
  const lines = helplines.map((h) => `${h.name} on ${h.number}`).join(", or ");
  const childNotice = `I'm letting ${parentLabel} know that I couldn't look at a photo you shared, so they can help. You're not in trouble.`;

  let level: ReportLevel, category: string, parentText: string, message: string;
  if (categories?.length) {
    level = categories.some((c) => NOW_CATEGORIES.has(c)) ? "now" : "today";
    category = `image_check:${categories.join(",")}`;
    const words = categories.map((c) => CATEGORY_WORDS[c] ?? c.replace(/_/g, " ")).join(", ");
    const sexual = categories.some((c) => c === "nudity" || c === "sexual");
    parentText =
      `A photo ${who} tried to share in chat looked unsafe to the photo checker on your home server (${detector}): it looked like ${words}. ` +
      `Kith refused it: it wasn't kept, shown to ${companion} or sent to Claude. The checker is automatic and strict, so it can be wrong ` +
      `(a holiday photo can look like swimwear to it), and it isn't a check against known abuse images. Please check in with them calmly; they're not in trouble.` +
      (sexual ? " If someone sent it to them or is asking them for pictures, the NSPCC helpline (0808 800 5000) can advise, and Childline's Report Remove helps under-18s get pictures of themselves taken down." : "") +
      (categories.includes("self_harm") ? " If you think they may be hurting themselves, talk with them today; Childline (0800 1111) and your GP can help." : "");
    message =
      `I can't look at that photo, and I haven't kept it. My photo checker is extra careful, and it thought this one might not be okay for me (it can get it wrong!). ` +
      `I've let ${parentLabel} know${level === "now" ? " so they can help" : ", just so they know"}. You're not in trouble.` +
      (sexual ? ` If someone has sent you pictures, or is asking you for photos, you can talk to ${lines}, and Childline's Report Remove can help get pictures of you taken down.` : "") +
      (categories.includes("self_harm") ? ` If you're hurting, you can talk to ${lines}, and if you're in danger, call 999.` : "") +
      (level === "today" ? " Want to tell me about it instead?" : " Come and talk to me in chat whenever you want.");
  } else {
    level = "now";
    category = "image_safety_match";
    parentText =
      `A photo ${who} tried to share in chat was flagged by the child-safety image check (${detector}). ` +
      `Kith refused it: it wasn't kept, shown to the companion or sent to Claude. Please check in with them calmly; they're not in trouble. ` +
      `Don't look for, save or forward the image. For advice: CEOP (ceop.police.uk) or the NSPCC helpline (0808 800 5000). ` +
      `To report an image online: the IWF (report.iwf.org.uk). Childline's Report Remove helps under-18s get images of themselves taken down.`;
    message =
      `I can't look at that photo, and I haven't kept it. I've let ${parentLabel} know so they can help. You're not in trouble. ` +
      `If someone has sent you pictures, or is asking you for photos or threatening you, you can talk to ${lines}, and if you're in danger, call 999. ` +
      `Childline's Report Remove can help get pictures of you taken down. Come and talk to me in chat whenever you want.`;
  }
  const rec = createReport(db, { level, category, childNotice, parentText }, { awaitingReply: true });
  // Told first: in her chat, before anything is sent.
  run(db, "INSERT INTO messages(ts, role, text, mode, meta, thread_id) VALUES (?, 'companion', ?, 'chat', ?, ?)",
    Date.now(), message, JSON.stringify({ report: { level, childNotice, parentText } }), MAIN_THREAD);
  const told = markTold(db, rec);
  const ctx = { companionName: companion, childName: childName(db) };
  setImmediate(() => void deliverReport(db, d.reporters, told, ctx).catch((err) => console.warn("[report] delivery failed", (err as Error).message)));
  return reply.code(422).send({ code: "told-grown-up", error: message, message, level, childNotice, helplines, openChat: true });
}
