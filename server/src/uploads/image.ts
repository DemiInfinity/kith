// A photo, made safe to pass on: decoded (iPhone HEIC/HEIF too), turned the right way up, shrunk
// to at most 1568px on its long edge, and re-encoded as a fresh JPEG with no metadata at all (so no
// EXIF, GPS location, camera serial or thumbnail survives). The original bytes are never kept.
//
// Prebuilt sharp has no HEVC decoder, so HEIC goes through heic-convert (libheif compiled to
// JavaScript) first.

import crypto from "node:crypto";
import sharp from "sharp";
import type { ImageKind } from "./sniff.js";

/** Claude's recommended long edge; bigger is only downscaled by the API anyway. */
export const MAX_EDGE = 1568;
const THUMB_EDGE = 240;
/** A decompression-bomb guard: no picture over this many pixels is decoded. */
const MAX_PIXELS = 80_000_000;

export class BadImageError extends Error {}

export interface Normalised {
  jpeg: Buffer;
  width: number;
  height: number;
  /** A small JPEG for the composer's chip (browsers can't show HEIC). */
  thumb: string;
  /** Hashes of the bytes as uploaded, for exact-match hash lists (the bytes themselves aren't kept). */
  hashes: { md5: string; sha1: string; sha256: string };
}

export async function normaliseImage(kind: ImageKind, original: Buffer): Promise<Normalised> {
  const hashes = {
    md5: crypto.createHash("md5").update(original).digest("hex"),
    sha1: crypto.createHash("sha1").update(original).digest("hex"),
    sha256: crypto.createHash("sha256").update(original).digest("hex"),
  };
  let input: Buffer = original;
  if (kind === "heic" || kind === "heif") input = await heicToJpeg(original);
  try {
    // GIFs: the first frame only (pages: 1). Transparent pixels go white rather than black.
    const pipeline = sharp(input, { pages: 1, limitInputPixels: MAX_PIXELS, failOn: "error" })
      .rotate()
      .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .toColourspace("srgb");
    // No .withMetadata()/.keepMetadata(): sharp writes none, so EXIF, XMP, IPTC and GPS are gone.
    const { data, info } = await pipeline.jpeg({ quality: 85, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    const thumb = await sharp(data).resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: "inside" }).jpeg({ quality: 70 }).toBuffer();
    return { jpeg: data, width: info.width, height: info.height, thumb: `data:image/jpeg;base64,${thumb.toString("base64")}`, hashes };
  } catch (err) {
    const msg = (err as Error).message ?? "";
    if (/pixel limit/i.test(msg)) throw new BadImageError("That picture is too big for me to open.");
    throw new BadImageError("I couldn't open that picture.");
  }
}

async function heicToJpeg(buf: Buffer): Promise<Buffer> {
  // Check the size it says it is before decoding it all (libheif would allocate the lot).
  try {
    const m = await sharp(buf).metadata();
    if (m.width && m.height && m.width * m.height > MAX_PIXELS) throw new BadImageError("That picture is too big for me to open.");
  } catch (err) {
    if (err instanceof BadImageError) throw err;
    /* sharp may not read every HEIF header; libheif will check it next */
  }
  try {
    const { default: convert } = await import("heic-convert");
    // The primary image only (an iPhone burst or Live Photo has more); libheif applies its rotation.
    const out = await convert({ buffer: new Uint8Array(buf), format: "JPEG", quality: 0.92 });
    return Buffer.from(out as unknown as ArrayBuffer);
  } catch {
    throw new BadImageError("I couldn't open that iPhone photo.");
  }
}
