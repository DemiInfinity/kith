// A shared document's text, read on the home server (so it works the same from a browser, the
// phone app or the Mac app). Only the text: pictures inside a document are never looked at.
// The text then goes into the chat turn the same way the Mac app's documents do, through the same
// safety check and personal-details redaction as what she types.

import { unzipSync } from "fflate";
import { decodeText, type DocKind } from "./sniff.js";

/** The same cap as the Mac app's documents (and /api/chat's `file.text`). */
export const DOC_CHARS = 12_000;
/** The biggest XML part we'll inflate from a Word or OpenDocument file (a ZIP bomb stops here). */
const MAX_XML = 40_000_000;
/** PDFs: stop after this many pages even if there's still room. */
const MAX_PDF_PAGES = 300;

export class UnreadableError extends Error {}

export interface Extracted { text: string; truncated: boolean }

export async function extractText(kind: DocKind, buf: Uint8Array): Promise<Extracted> {
  let raw: string;
  switch (kind) {
    case "pdf": raw = await pdfText(buf); break;
    case "docx": raw = xmlText(zipPart(buf, "word/document.xml"), WORD); break;
    case "odt": raw = xmlText(zipPart(buf, "content.xml"), ODT); break;
    case "rtf": raw = rtfText(decodeLatin1(buf)); break;
    case "html": raw = htmlText(decodeText(buf)); break;
    case "text": raw = decodeText(buf); break;
  }
  const text = tidy(raw);
  if (!text) throw new UnreadableError("I couldn't find any words in that file.");
  return text.length > DOC_CHARS ? { text: text.slice(0, DOC_CHARS), truncated: true } : { text, truncated: false };
}

function tidy(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    // Control characters other than tab and newline go.
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/[ \t\u00a0]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ── PDF ─────────────────────────────────────────────────────────────────────────────────────
async function pdfText(buf: Uint8Array): Promise<string> {
  const { getDocumentProxy } = await import("unpdf");
  let pdf;
  try {
    // A copy: pdf.js takes ownership of (detaches) the buffer it's given.
    pdf = await getDocumentProxy(new Uint8Array(buf), { stopAtErrors: false, disableFontFace: true });
  } catch (err) {
    const msg = (err as Error).message ?? "";
    throw new UnreadableError(/password/i.test(msg) ? "That PDF has a password, so I can't open it." : "I couldn't open that PDF.");
  }
  try {
    const out: string[] = [];
    let length = 0;
    for (let i = 1; i <= Math.min(pdf.numPages, MAX_PDF_PAGES) && length <= DOC_CHARS; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      let line = "";
      for (const item of content.items as { str?: string; hasEOL?: boolean }[]) {
        if (typeof item.str !== "string") continue;
        line += item.str + (item.hasEOL ? "\n" : "");
      }
      out.push(line);
      length += line.length;
      page.cleanup();
    }
    return out.join("\n\n");
  } finally {
    await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.().catch(() => undefined);
  }
}

// ── Word (.docx) and OpenDocument (.odt) ────────────────────────────────────────────────────
function zipPart(buf: Uint8Array, name: string): string {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(buf, { filter: (f) => f.name === name && f.originalSize <= MAX_XML });
  } catch {
    throw new UnreadableError("I couldn't open that document.");
  }
  const part = files[name];
  if (!part) throw new UnreadableError("That document is too big for me to read.");
  return new TextDecoder("utf-8").decode(part);
}

/** Which tags mean what, for turning document XML into plain text. */
interface XmlRules { text: RegExp; breaks: RegExp; tabs: RegExp; spaces?: RegExp; skip?: RegExp }
const WORD: XmlRules = {
  // Deleted text in tracked changes, and field instructions, aren't part of what's read.
  skip: /<w:(delText|instrText)\b[^>]*>[\s\S]*?<\/w:\1>/g,
  text: /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(p|br|cr|tab)\b[^>]*\/?>|<\/w:p>/g,
  breaks: /^(<\/w:p>|<w:(br|cr)\b)/,
  tabs: /^<w:tab\b/,
};
const ODT: XmlRules = {
  text: /<text:(s|tab|line-break)\b[^>]*\/?>|<\/text:(p|h)>|(?<=>)([^<]+)(?=<)/g,
  breaks: /^(<\/text:(p|h)>|<text:line-break\b)/,
  tabs: /^<text:tab\b/,
  spaces: /^<text:s\b/,
};

function xmlText(xml: string, r: XmlRules): string {
  if (r.skip) xml = xml.replace(r.skip, "");
  // ODT: only the document body (not the styles and fonts before it).
  const body = /<office:body\b[\s\S]*<\/office:body>/.exec(xml)?.[0] ?? xml;
  let out = "";
  for (const m of body.matchAll(r.text)) {
    const tag = m[0];
    if (r.breaks.test(tag)) out += "\n";
    else if (r.tabs.test(tag)) out += "\t";
    else if (r.spaces?.test(tag)) {
      const c = Number(/text:c="(\d+)"/.exec(tag)?.[1] ?? 1);
      out += " ".repeat(Math.min(c, 40));
    } else if (tag.startsWith("<w:p")) {
      // An opening paragraph tag: the break comes at its end.
    } else {
      const t = m[1] ?? m[3] ?? "";
      out += decodeEntities(t.replace(/<[^>]+>/g, ""));
    }
    if (out.length > DOC_CHARS * 2) break;
  }
  return out;
}

// ── RTF ─────────────────────────────────────────────────────────────────────────────────────
/** Groups whose text isn't part of what's written (fonts, colours, styles, pictures, metadata). */
const RTF_SKIP = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "header", "footer", "headerl", "headerr", "footerl", "footerr", "listtable", "listoverridetable", "rsidtbl", "generator", "themedata", "colorschememapping", "datastore", "latentstyles", "xmlnstbl", "filetbl", "revtbl", "pgdsctbl"]);
const CP1252: Record<number, number> = { 0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021, 0x88: 0x2c6, 0x89: 0x2030, 0x8a: 0x160, 0x8b: 0x2039, 0x8c: 0x152, 0x8e: 0x17d, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x2dc, 0x99: 0x2122, 0x9a: 0x161, 0x9b: 0x203a, 0x9c: 0x153, 0x9e: 0x17e, 0x9f: 0x178 };

function decodeLatin1(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
}

export function rtfText(rtf: string): string {
  let out = "";
  // Each group remembers whether it's skipped and how many characters follow a \u (its \ucN).
  const stack: { skip: boolean; uc: number }[] = [];
  let skip = false, uc = 1, pendingSkip = 0;
  let i = 0;
  const emit = (s: string) => {
    if (skip) return;
    if (pendingSkip > 0) { pendingSkip -= 1; return; }
    out += s;
  };
  while (i < rtf.length && out.length <= DOC_CHARS * 2) {
    const c = rtf[i];
    if (c === "{") { stack.push({ skip, uc }); i++; continue; }
    if (c === "}") { const s = stack.pop(); if (s) { skip = s.skip; uc = s.uc; } i++; continue; }
    if (c === "\\") {
      const n = rtf[i + 1];
      if (n === "\\" || n === "{" || n === "}") { emit(n); i += 2; continue; }
      if (n === "'") { const code = parseInt(rtf.slice(i + 2, i + 4), 16); emit(String.fromCharCode(CP1252[code] ?? code)); i += 4; continue; }
      if (n === "*") { skip = true; i += 2; continue; }
      if (n === "~") { emit("\u00a0"); i += 2; continue; }
      if (n === "-" || n === "_") { i += 2; continue; }
      if (n === "\n" || n === "\r") { emit("\n"); i += 2; continue; }
      const m = /^([a-zA-Z]{1,32})(-?\d{1,10})? ?/.exec(rtf.slice(i + 1, i + 46));
      if (!m) { i += 2; continue; }
      i += 1 + m[0].length;
      const word = m[1], arg = m[2] !== undefined ? Number(m[2]) : undefined;
      if (RTF_SKIP.has(word)) skip = true;
      else if (word === "par" || word === "line" || word === "sect" || word === "page" || word === "row") emit("\n");
      else if (word === "tab" || word === "cell") emit("\t");
      else if (word === "uc" && arg !== undefined) uc = arg;
      else if (word === "u" && arg !== undefined) { emit(String.fromCharCode(arg < 0 ? arg + 65536 : arg)); if (!skip) pendingSkip = uc; }
      else if (word === "bin" && arg) i += arg;
      else if (word === "emdash") emit("—");
      else if (word === "endash") emit("–");
      else if (word === "lquote") emit("‘");
      else if (word === "rquote") emit("’");
      else if (word === "ldblquote") emit("“");
      else if (word === "rdblquote") emit("”");
      else if (word === "bullet") emit("•");
      continue;
    }
    if (c === "\r" || c === "\n") { i++; continue; }
    emit(c);
    i++;
  }
  return out;
}

// ── HTML ────────────────────────────────────────────────────────────────────────────────────
export function htmlText(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/?(p|div|h[1-6]|li|ul|ol|tr|table|section|article|header|footer|blockquote|pre|hr)\b[^>]*>/gi, "\n")
      .replace(/<\/?(td|th)\b[^>]*>/gi, "\t")
      .replace(/<[^>]*>/g, ""),
  ).replace(/[ \t]{2,}/g, " ");
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", pound: "£", euro: "€", copy: "©" };
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    }
    return NAMED[e.toLowerCase()] ?? all;
  });
}
