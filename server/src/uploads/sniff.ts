// What an uploaded file really is, from its first bytes. The name and the browser's MIME type are
// never trusted: a ".pdf" that starts like a ZIP is a ZIP, and a ".txt" with NUL bytes isn't text.

import { unzipSync } from "fflate";

export type DocKind = "pdf" | "docx" | "odt" | "rtf" | "html" | "text";
export type ImageKind = "jpeg" | "png" | "webp" | "gif" | "heic" | "heif";
export type Sniffed =
  | { type: "document"; kind: DocKind }
  | { type: "image"; kind: ImageKind }
  /** Something we recognise but don't open, with a kind word for the message. */
  | { type: "unsupported"; what: string }
  | { type: "unknown" };

const starts = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, Math.min(to, b.length)));

/** HEIF brands (ISO BMFF `ftyp`): HEVC-coded ones are HEIC; mif1/msf1 alone are plain HEIF. */
const HEIC_BRANDS = ["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs"];
const HEIF_BRANDS = ["mif1", "msf1", "heif"];

export function sniff(buf: Uint8Array): Sniffed {
  const b = buf;
  if (b.length < 4) return b.length && looksLikeText(b) ? { type: "document", kind: "text" } : { type: "unknown" };
  // Images
  if (starts(b, [0xff, 0xd8, 0xff])) return { type: "image", kind: "jpeg" };
  if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { type: "image", kind: "png" };
  if (ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a") return { type: "image", kind: "gif" };
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return { type: "image", kind: "webp" };
  if (ascii(b, 4, 8) === "ftyp") {
    const size = Math.min(((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0, 256, b.length);
    const major = ascii(b, 8, 12);
    const brands = [major];
    for (let i = 16; i + 4 <= size; i += 4) brands.push(ascii(b, i, i + 4));
    if (brands.includes("avif") || brands.includes("avis")) return { type: "unsupported", what: "AVIF picture" };
    if (brands.some((x) => HEIC_BRANDS.includes(x))) return { type: "image", kind: "heic" };
    if (brands.some((x) => HEIF_BRANDS.includes(x))) return { type: "image", kind: "heif" };
    if (["qt  ", "isom", "mp41", "mp42", "M4V ", "3gp4", "3gp5"].some((x) => brands.includes(x))) return { type: "unsupported", what: "video" };
    return { type: "unknown" };
  }
  if (ascii(b, 0, 4) === "RIFF" && ["AVI ", "WAVE"].includes(ascii(b, 8, 12))) return { type: "unsupported", what: ascii(b, 8, 12) === "WAVE" ? "sound file" : "video" };
  if (starts(b, [0x1a, 0x45, 0xdf, 0xa3])) return { type: "unsupported", what: "video" };
  // Documents
  if (ascii(b, 0, 5) === "%PDF-") return { type: "document", kind: "pdf" };
  if (ascii(b, 0, 5) === "{\\rtf") return { type: "document", kind: "rtf" };
  if (starts(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return { type: "unsupported", what: "old Word or Office file (.doc)" };
  if (starts(b, [0x50, 0x4b, 0x03, 0x04])) return sniffZip(b);
  if (starts(b, [0x7f, 0x45, 0x4c, 0x46]) || ascii(b, 0, 2) === "MZ" || starts(b, [0xcf, 0xfa, 0xed, 0xfe]) || starts(b, [0xca, 0xfe, 0xba, 0xbe])) return { type: "unsupported", what: "program" };
  if (looksLikeText(b)) {
    const head = decodeText(b.subarray(0, 2048)).trimStart().slice(0, 200).toLowerCase();
    if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return { type: "unsupported", what: "SVG picture" };
    if (head.startsWith("<!doctype html") || head.startsWith("<html") || /^<(head|body|meta|div|p|h1)[\s>]/.test(head)) return { type: "document", kind: "html" };
    return { type: "document", kind: "text" };
  }
  return { type: "unknown" };
}

/** A ZIP is a Word document if it has word/document.xml, an OpenDocument text if its mimetype says so. */
function sniffZip(b: Uint8Array): Sniffed {
  const names: string[] = [];
  let mimetype = "";
  try {
    const files = unzipSync(b, {
      filter: (f) => {
        names.push(f.name);
        return f.name === "mimetype" && f.originalSize < 200;
      },
    });
    if (files.mimetype) mimetype = new TextDecoder().decode(files.mimetype).trim();
  } catch {
    return { type: "unknown" };
  }
  if (names.includes("word/document.xml")) return { type: "document", kind: "docx" };
  if (mimetype === "application/vnd.oasis.opendocument.text") return { type: "document", kind: "odt" };
  if (names.some((n) => n.startsWith("ppt/")) || mimetype.includes("presentation")) return { type: "unsupported", what: "slideshow" };
  if (names.some((n) => n.startsWith("xl/")) || mimetype.includes("spreadsheet")) return { type: "unsupported", what: "spreadsheet" };
  return { type: "unsupported", what: "ZIP file" };
}

/** UTF-8 (or UTF-16 with a BOM) with no NULs and hardly any control characters. */
export function looksLikeText(b: Uint8Array): boolean {
  const sample = b.subarray(0, 8192);
  if (sample.length >= 2 && ((sample[0] === 0xff && sample[1] === 0xfe) || (sample[0] === 0xfe && sample[1] === 0xff))) return true;
  let text: string;
  try {
    // A multi-byte character may be cut at the end of the sample: allow for that.
    text = new TextDecoder("utf-8", { fatal: true }).decode(sample.length === b.length ? sample : trimPartial(sample));
  } catch {
    return false;
  }
  if (text.includes("\u0000")) return false;
  const control = [...text].filter((c) => { const n = c.charCodeAt(0); return n < 32 && n !== 9 && n !== 10 && n !== 13 && n !== 12; }).length;
  return control <= Math.max(2, text.length / 200);
}

function trimPartial(b: Uint8Array): Uint8Array {
  let end = b.length;
  // Step back over continuation bytes and a lead byte whose sequence runs past the end.
  for (let i = 1; i <= 3 && end - i >= 0; i++) {
    const c = b[end - i];
    if ((c & 0xc0) === 0x80) continue;
    if (c >= 0xc0) end -= i;
    break;
  }
  return b.subarray(0, end);
}

export function decodeText(b: Uint8Array): string {
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b.subarray(2));
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b.subarray(2));
  return new TextDecoder("utf-8").decode(b).replace(/^﻿/, "");
}
