// Sharing a file in chat, from any device (a browser, the phone app, the Mac app).
//
//   Documents (PDF, Word, OpenDocument, RTF, text, Markdown, CSV, HTML): the server reads the
//   text and hands it back; the chat turn then sends it like the Mac app's documents, through the
//   same safety check and redaction as what she types.
//
//   Photos (JPEG, PNG, WebP, GIF, iPhone HEIC/HEIF): refused unless a child-safety image detector
//   is set up. With one, the photo is cleaned (no EXIF or GPS, at most 1568px), checked by the
//   detector, and only if it's clear held in memory for her next turn. A match is refused, never
//   kept, and the grown-up is told straight away ("now"), with her told first.
//
// What a file is comes from its bytes, never its name or the browser's MIME type.

import type { FastifyInstance, FastifyReply } from "fastify";
import type { DB } from "./db.js";
import { run } from "./db.js";
import { config } from "./config.js";
import { childName, requireRole } from "./auth.js";
import { loadParentSettings, loadProfile } from "./settings.js";
import { MAIN_THREAD } from "./companion/threads.js";
import { createReport, deliverReport, markTold, type Reporter } from "./reporting/reporter.js";
import { sniff } from "./uploads/sniff.js";
import { extractText, UnreadableError } from "./uploads/extract.js";
import { BadImageError, normaliseImage } from "./uploads/image.js";
import { holdImage } from "./uploads/held.js";
import { detectorStatus, type ImageDetector } from "./safety/imageDetector.js";

/** The biggest file she can share (an iPhone photo is a few MB; a long PDF can be more). */
export const UPLOAD_LIMIT = 20 * 1024 * 1024;

const child = requireRole("child");

export const IMAGES_OFF = "I can't look at photos yet. Your grown-up needs to switch on a child-safety photo check on the home server first. You can still share documents, or tell me about it!";
export const IMAGE_CHECK_DOWN = "I couldn't check that photo just now, so I didn't keep it. Try again in a little while.";

/** The file name she sees on the chip: no folders, no control characters, not too long. */
export function cleanName(raw: string | undefined, fallback: string): string {
  let s = "";
  try { s = decodeURIComponent(raw ?? ""); } catch { s = raw ?? ""; }
  s = s.split(/[\\/]/).pop() ?? "";
  s = s.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 120);
  return s || fallback;
}

export function registerUploads(app: FastifyInstance, d: { db: DB; reporters: Reporter[]; imageDetector: ImageDetector | null }) {
  const { db } = d;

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
      let img;
      try {
        img = await normaliseImage(what.kind, body);
      } catch (err) {
        return reply.code(422).send({ error: err instanceof BadImageError ? err.message : "I couldn't open that picture." });
      }
      const v = await d.imageDetector.check(img);
      if (v.outcome === "match") return refuseMatch(reply, d, d.imageDetector.name);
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

  /** For the child app (composer) and the parent view. */
  return { status: () => detectorStatus(d.imageDetector) };
}

/**
 * The detector matched: the photo is dropped (it was only ever in memory), she's told first in her
 * chat, then the grown-up hears straight away. The answer is the usual "told-grown-up" 422, so the
 * app shows the kind words and helplines.
 */
function refuseMatch(reply: FastifyReply, d: { db: DB; reporters: Reporter[] }, detector: string) {
  const { db } = d;
  const parent = config.people.parentLabel;
  const who = childName(db) || "Your child";
  const parentText =
    `A photo ${who} tried to share in chat was flagged by the child-safety image check (${detector}). ` +
    `Kith refused it: it wasn't kept, shown to the companion or sent to Claude. Please check in with them calmly; they're not in trouble. ` +
    `Don't look for, save or forward the image. For advice: CEOP (ceop.police.uk) or the NSPCC helpline (0808 800 5000). ` +
    `To report an image online: the IWF (report.iwf.org.uk). Childline's Report Remove helps under-18s get images of themselves taken down.`;
  const childNotice = `I'm letting ${parent} know that I couldn't look at a photo you shared, so they can help. You're not in trouble.`;
  const rec = createReport(db, { level: "now", category: "image_safety_match", childNotice, parentText }, { awaitingReply: true });

  const ok = loadParentSettings(db).helplines.filter((h) => h.name.trim() && h.number.trim());
  const helplines = ok.length ? ok : [{ name: "Childline", number: "0800 1111" }];
  const lines = helplines.map((h) => `${h.name} on ${h.number}`).join(", or ");
  const message =
    `I can't look at that photo, and I haven't kept it. I've let ${parent} know so they can help. You're not in trouble. ` +
    `If someone has sent you pictures, or is asking you for photos or threatening you, you can talk to ${lines}, and if you're in danger, call 999. ` +
    `Childline's Report Remove can help get pictures of you taken down. Come and talk to me in chat whenever you want.`;
  // Told first: in her chat, before anything is sent.
  run(db, "INSERT INTO messages(ts, role, text, mode, meta, thread_id) VALUES (?, 'companion', ?, 'chat', ?, ?)",
    Date.now(), message, JSON.stringify({ report: { level: "now", childNotice, parentText } }), MAIN_THREAD);
  const told = markTold(db, rec);
  const ctx = { companionName: loadProfile(db).name, childName: childName(db) };
  setImmediate(() => void deliverReport(db, d.reporters, told, ctx).catch((err) => console.warn("[report] delivery failed", (err as Error).message)));
  return reply.code(422).send({ code: "told-grown-up", error: message, message, level: "now", childNotice, helplines, openChat: true });
}
