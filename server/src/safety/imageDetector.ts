// The child-safety image detector. Every photo shared in chat is checked by it after it's been
// cleaned up (see uploads/image.ts) and before it's kept anywhere or sent to Claude. Without one,
// photos are refused: that's the rule in docs/minors-policy.md ("If image upload is ever added, add
// detection first").
//
// Kith ships one detector: a local open classifier (imagecheck/, the "photos" Compose profile) that
// runs on the home server, so no photo leaves home for it. It isn't hash matching against known
// abuse images: those lists (Thorn Safer, the IWF hash list, PhotoDNA) are licensed to
// organisations. Any detector, the local one or an adapter for a licensed service, answers one
// small HTTP contract, set up with environment variables:
//
//   KITH_IMAGE_SAFETY_DETECTOR=http
//   KITH_IMAGE_SAFETY_URL=http://imagecheck:8080/check       (https, or http to a host on your own network)
//   KITH_IMAGE_SAFETY_TOKEN=…                                (optional; sent as a Bearer token)
//   KITH_IMAGE_SAFETY_NAME="Thorn Safer"                     (optional; what the parent view calls it)
//
// Kith POSTs JSON: { image: <base64 JPEG>, mediaType: "image/jpeg", width, height,
// hashes: { md5, sha1, sha256 } } (the hashes are of the bytes as uploaded, for exact-match lists).
// The detector answers 200 with { "match": true | false } (and optionally "label"). Anything else
// (an error status, a timeout, a body without a boolean "match") counts as "couldn't check", and the
// photo is refused. It fails closed.
//
// A classifier (like Kith's own local one, imagecheck/) also says which "categories" it matched
// (nudity, sexual, underwear_swimwear, gore, violence, self_harm, weapons, drugs). A match with
// categories means "this looks unsafe", not "this is a known abuse image", and is reported that way
// (see routes-uploads.ts). A match without them is treated as a known-image (hash list) match.

import { config } from "../config.js";

export interface ImageToCheck {
  jpeg: Buffer;
  width: number;
  height: number;
  hashes: { md5: string; sha1: string; sha256: string };
}

export type DetectorVerdict =
  | { outcome: "clear" }
  | { outcome: "match"; label?: string; categories?: string[] }
  /** The detector couldn't give an answer: treated as a refusal, never as clear. */
  | { outcome: "unavailable"; reason: string };

export interface ImageDetector {
  readonly name: string;
  check(img: ImageToCheck): Promise<DetectorVerdict>;
  /** Whether it's answering (GET /health next to its URL). Optional: without it, "not known". */
  health?(): Promise<boolean>;
}

/** What the child app and the parent view are told. */
export interface DetectorStatus { configured: boolean; name: string; reason: string }

export const NOT_SET_UP =
  "Photos stay off until a child-safety image check is set up on the home server.";

export function detectorStatus(d: ImageDetector | null): DetectorStatus {
  if (d) return { configured: true, name: d.name, reason: "" };
  const kind = config.imageSafety.detector;
  const why = !kind ? NOT_SET_UP
    : kind !== "http" ? `${NOT_SET_UP} (KITH_IMAGE_SAFETY_DETECTOR is “${kind}”, which Kith doesn't know.)`
    : `${NOT_SET_UP} (KITH_IMAGE_SAFETY_URL is missing or isn't https.)`;
  return { configured: false, name: "", reason: why };
}

/** The detector from the environment, or null (photos refused). */
export function detectorFromConfig(c = config.imageSafety): ImageDetector | null {
  if (c.detector !== "http") return null;
  if (!allowedUrl(c.url)) return null;
  return new HttpDetector(c.url, c.token, c.name || "Image safety check", c.timeoutMs);
}

/** https anywhere, or plain http only to this machine or a private network address / container name. */
export function allowedUrl(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  if (u.protocol !== "http:") return false;
  const h = u.hostname;
  return h === "localhost" || !h.includes(".") || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h === "[::1]";
}

export class HttpDetector implements ImageDetector {
  constructor(private url: string, private token: string, readonly name: string, private timeoutMs = 15_000) {}

  async check(img: ImageToCheck): Promise<DetectorVerdict> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await fetch(this.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
        body: JSON.stringify({ image: img.jpeg.toString("base64"), mediaType: "image/jpeg", width: img.width, height: img.height, hashes: img.hashes }),
        signal: ctrl.signal,
        redirect: "error",
      });
      if (!res.ok) return { outcome: "unavailable", reason: `the detector answered ${res.status}` };
      const j = (await res.json().catch(() => null)) as { match?: unknown; label?: unknown; categories?: unknown } | null;
      if (!j || typeof j.match !== "boolean") return { outcome: "unavailable", reason: "the detector's answer had no match field" };
      if (!j.match) return { outcome: "clear" };
      const label = typeof j.label === "string" && j.label ? j.label.slice(0, 80) : undefined;
      const categories = Array.isArray(j.categories)
        ? [...new Set(j.categories.filter((c): c is string => typeof c === "string" && /^[a-z_]{1,32}$/.test(c)))].slice(0, 10)
        : [];
      return { outcome: "match", label, ...(categories.length ? { categories } : {}) };
    } catch (err) {
      return { outcome: "unavailable", reason: ctrl.signal.aborted ? "the detector timed out" : (err as Error).message.slice(0, 120) };
    } finally {
      clearTimeout(t);
    }
  }

  async health(): Promise<boolean> {
    try {
      const res = await fetch(new URL("/health", this.url), { signal: AbortSignal.timeout(2000), redirect: "error" });
      return res.ok;
    } catch {
      return false;
    }
  }
}
