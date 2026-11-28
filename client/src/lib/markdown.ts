/**
 * A small, safe Markdown parser: text in, a plain-data tree out. It knows nothing about React or
 * the DOM, so a React Native app can reuse it and draw the same tree with its own components.
 *
 * Safety: raw HTML is never interpreted (`<script>` stays the text "<script>"), and a link only
 * becomes a link when its address is http, https or mailto. Everything else stays text. Images are
 * not loaded: `![alt](url)` becomes a link (when the address is allowed) so nothing is fetched
 * from the web just by showing a message.
 *
 * It copes with half-written text (a reply still streaming in): an unclosed code fence runs to
 * the end, an unclosed `**` is just two stars, and nothing throws.
 *
 * Supported: paragraphs (single newlines are line breaks, as in chat), ATX and setext headings
 * h1-h6, fenced code blocks with a language (```md / ```markdown blocks are flagged `markdown`, to
 * be shown verbatim), blockquotes, nested bullet and ordered lists (with their start number),
 * task list checkboxes, GFM pipe tables with alignment, horizontal rules, bold, italic,
 * strikethrough, inline code, links, autolinks (<https://…> and bare https://… addresses),
 * backslash escapes.
 */

export type Inline =
  | { type: "text"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "del"; children: Inline[] }
  | { type: "code"; text: string }
  | { type: "link"; href: string; host: string; children: Inline[] }
  | { type: "br" };

export type Align = "left" | "center" | "right" | null;

export interface ListItem { checked: boolean | null; children: Block[] }

export type Block =
  | { type: "paragraph"; children: Inline[] }
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; children: Inline[] }
  | { type: "code"; lang: string; text: string; markdown: boolean }
  | { type: "blockquote"; children: Block[] }
  | { type: "list"; ordered: boolean; start: number; loose: boolean; items: ListItem[] }
  | { type: "table"; align: Align[]; header: Inline[][]; rows: Inline[][][] }
  | { type: "hr" };

/** How deep quotes and lists may nest before the rest is treated as plain text. */
const MAX_DEPTH = 16;
/** Longer messages are cut (with an ellipsis) rather than parsed: chat never needs this much. */
const MAX_LENGTH = 100_000;
/** How far to look for the end of a link's label or address (keeps long unclosed "[" quick). */
const MAX_LINK = 2048;

// ── Links ──────────────────────────────────────────────────────────────────────────────────────

/**
 * The address if it is safe to link to (http, https or mailto), otherwise null. Control
 * characters and whitespace are rejected outright, so "java\tscript:" tricks can't slip through.
 */
export function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (!href || /[\u0000- \u007f-\u009f\s]/.test(href)) return null;
  if (/^https?:\/\/[^/?#]/i.test(href)) {
    try { const u = new URL(href); return u.protocol === "http:" || u.protocol === "https:" ? u.href : null; } catch { return null; }
  }
  if (/^mailto:[^@\s]+@[^@\s]+$/i.test(href)) return href;
  return null;
}

/** The part of an address worth showing beside a link: the host, or the email address. */
export function linkHost(href: string): string {
  if (/^mailto:/i.test(href)) return href.slice(7);
  try { return new URL(href).host.replace(/^www\./, ""); } catch { return ""; }
}

// ── Inline ─────────────────────────────────────────────────────────────────────────────────────

const PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);
const isWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

interface Ctx { noCloser: Map<string, number>; depth: number }

function pushText(out: Inline[], text: string) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.type === "text") last.text += text;
  else out.push({ type: "text", text });
}

/** Where `delim` closes emphasis in `s` at or after `from`, or -1. */
function findCloser(s: string, delim: string, from: number, ctx: Ctx): number {
  const bound = ctx.noCloser.get(delim);
  if (bound !== undefined && from >= bound) return -1;
  let i = from;
  while ((i = s.indexOf(delim, i)) !== -1) {
    const before = s[i - 1], after = s[i + delim.length];
    const escaped = before === "\\" && (i < 2 || s[i - 2] !== "\\");
    const ch = delim[0];
    const ok = !escaped && !isSpace(before) && before !== ch && i > from
      // A closing run must not be part of a longer run of the same character (so `**` doesn't close `*`).
      && after !== ch && (ch !== "_" || !isWord(after));
    if (ok) return i;
    i += 1;
  }
  // Valid closers don't depend on where the opener is, so nothing later can match either.
  ctx.noCloser.set(delim, Math.min(from, bound ?? Infinity));
  return -1;
}

/** The index of the `]` matching the `[` at `open`, or -1. */
function matchBracket(s: string, open: number): number {
  let depth = 0;
  const stop = Math.min(s.length, open + MAX_LINK);
  for (let i = open; i < stop; i++) {
    const c = s[i];
    if (c === "\\") { i++; continue; }
    if (c === "`") { const run = /^`+/.exec(s.slice(i))![0]; const end = s.indexOf(run, i + run.length); if (end !== -1) { i = end + run.length - 1; continue; } }
    if (c === "[") depth++;
    else if (c === "]" && --depth === 0) return i;
  }
  return -1;
}

/** `(url "title")` starting at `open`: the url and where it ends, or null. */
function linkDest(s: string, open: number): { url: string; end: number } | null {
  if (s[open] !== "(") return null;
  let i = open + 1;
  while (s[i] === " ") i++;
  let url = "";
  if (s[i] === "<") {
    const close = s.indexOf(">", i);
    if (close === -1) return null;
    url = s.slice(i + 1, close); i = close + 1;
  } else {
    let depth = 0;
    const start = i;
    const stop = Math.min(s.length, open + MAX_LINK);
    for (; i < stop; i++) {
      const c = s[i];
      if (c === "\\") { i++; continue; }
      if (c === "(") depth++;
      else if (c === ")") { if (depth === 0) break; depth--; }
      else if (c === " " || c === "\n") break;
    }
    url = s.slice(start, i);
  }
  while (s[i] === " ") i++;
  if (s[i] === '"' || s[i] === "'") { const close = s.indexOf(s[i], i + 1); if (close === -1) return null; i = close + 1; while (s[i] === " ") i++; }
  if (s[i] !== ")") return null;
  return { url: url.replace(/\\(.)/g, "$1"), end: i + 1 };
}

const BARE_URL = /^(?:https?:\/\/)[^\s<>]+/i;

function trimBareUrl(url: string): string {
  // Trailing punctuation usually belongs to the sentence, not the address.
  for (;;) {
    const last = url[url.length - 1];
    if (/[.,:;!?'"*_~]/.test(last)) { url = url.slice(0, -1); continue; }
    if (last === ")" && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) { url = url.slice(0, -1); continue; }
    return url;
  }
}

/** Links can't hold links: any inside a label become their plain contents. */
function unlink(nodes: Inline[]): Inline[] {
  return nodes.flatMap((n): Inline[] => (n.type === "link" ? unlink(n.children) : "children" in n ? [{ ...n, children: unlink(n.children) } as Inline] : [n]));
}

function link(href: string, children: Inline[]): Inline {
  return { type: "link", href, host: linkHost(href), children };
}

export function parseInline(s: string, depth = 0): Inline[] {
  return inlineInto(s, { noCloser: new Map(), depth });
}

function inlineInto(s: string, ctx: Ctx): Inline[] {
  const out: Inline[] = [];
  if (ctx.depth > MAX_DEPTH) { pushText(out, s); return out; }
  const inner = (t: string) => inlineInto(t, { noCloser: new Map(), depth: ctx.depth + 1 });
  let text = "";
  const flush = () => { pushText(out, text); text = ""; };
  for (let i = 0; i < s.length;) {
    const c = s[i];

    if (c === "\\" && i + 1 < s.length && PUNCT.test(s[i + 1])) { text += s[i + 1]; i += 2; continue; }
    if (c === "\n") { flush(); out.push({ type: "br" }); i++; continue; }

    if (c === "`") {
      const run = /^`+/.exec(s.slice(i))![0];
      const end = s.indexOf(run, i + run.length);
      // The closing run must be exactly as long as the opening one.
      if (end !== -1 && s[end + run.length] !== "`") {
        let code = s.slice(i + run.length, end).replace(/\n/g, " ");
        if (/^ .*[^ ].* $/.test(code)) code = code.slice(1, -1);
        flush(); out.push({ type: "code", text: code }); i = end + run.length; continue;
      }
      text += run; i += run.length; continue;
    }

    if (c === "<") {
      const m = /^<([a-z][a-z0-9+.-]*:[^\s<>]+)>/i.exec(s.slice(i));
      const href = m && safeHref(m[1]);
      if (m && href) { flush(); out.push(link(href, [{ type: "text", text: m[1].replace(/^mailto:/i, "") }])); i += m[0].length; continue; }
      const mail = /^<([^\s<>@]+@[^\s<>@]+\.[a-z]{2,})>/i.exec(s.slice(i));
      if (mail) { flush(); out.push(link(`mailto:${mail[1]}`, [{ type: "text", text: mail[1] }])); i += mail[0].length; continue; }
      text += c; i++; continue;
    }

    if (c === "[" || (c === "!" && s[i + 1] === "[")) {
      const open = c === "!" ? i + 1 : i;
      const close = matchBracket(s, open);
      const dest = close !== -1 ? linkDest(s, close + 1) : null;
      if (dest) {
        const label = s.slice(open + 1, close);
        const href = safeHref(dest.url);
        flush();
        if (href) out.push(link(href, c === "!" ? [{ type: "text", text: label || linkHost(href) }] : unlink(inner(label))));
        else for (const n of c === "!" ? [{ type: "text", text: label } as Inline] : inner(label)) n.type === "text" ? pushText(out, n.text) : out.push(n);
        i = dest.end; continue;
      }
      text += c; i++; continue;
    }

    if ((c === "h" || c === "H") && !isWord(s[i - 1])) {
      const m = BARE_URL.exec(s.slice(i));
      if (m) {
        const url = trimBareUrl(m[0]);
        const href = safeHref(url);
        if (href) { flush(); out.push(link(href, [{ type: "text", text: url }])); i += url.length; continue; }
      }
    }

    if (c === "*" || c === "_" || c === "~") {
      const run = new RegExp(`^\\${c}+`).exec(s.slice(i))![0];
      const after = s[i + run.length];
      const leftOk = !isSpace(after) && (c !== "_" || !isWord(s[i - 1]));
      const tries: [string, (k: Inline[]) => Inline][] =
        c === "~" ? (run.length === 2 ? [["~~", (k) => ({ type: "del", children: k })]] : [])
          : run.length >= 3 ? [[c.repeat(3), (k) => ({ type: "strong", children: [{ type: "em", children: k }] })], [c.repeat(2), (k) => ({ type: "strong", children: k })]]
            : run.length === 2 ? [[c.repeat(2), (k) => ({ type: "strong", children: k })]]
              : [[c, (k) => ({ type: "em", children: k })]];
      let done = false;
      if (leftOk) {
        for (const [delim, make] of tries) {
          const start = i + delim.length;
          const end = findCloser(s, delim, start, ctx);
          if (end !== -1) {
            flush();
            out.push(make(inner(s.slice(start, end))));
            i = end + delim.length; done = true; break;
          }
        }
      }
      if (done) continue;
      text += run; i += run.length; continue;
    }

    text += c; i++;
  }
  flush();
  return out;
}

// ── Blocks ─────────────────────────────────────────────────────────────────────────────────────

const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}>/;
const LIST = /^( *)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*)|[ \t]*$)/;
const TABLE_DELIM = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;

const blank = (l: string) => /^\s*$/.test(l);
const indentOf = (l: string) => /^ */.exec(l)![0].length;

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "", inCode = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && s[i + 1] === "|") { cur += "|"; i++; continue; }
    if (c === "`") inCode = !inCode;
    if (c === "|" && !inCode) { cells.push(cur.trim()); cur = ""; continue; }
    cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

function isTableStart(lines: string[], i: number): boolean {
  return i + 1 < lines.length && lines[i].includes("|") && TABLE_DELIM.test(lines[i + 1]) && lines[i + 1].includes("-")
    && (lines[i + 1].includes("|") || splitRow(lines[i]).length === 1)
    && splitRow(lines[i]).length === splitRow(lines[i + 1]).length;
}

/** Does this line start a block that can interrupt a paragraph? */
function interrupts(lines: string[], i: number): boolean {
  const l = lines[i];
  if (FENCE.test(l) || ATX.test(l) || HR.test(l) || QUOTE.test(l) || isTableStart(lines, i)) return true;
  const m = LIST.exec(l);
  // An ordered list only interrupts a paragraph when it starts at 1 (so "in 2024. we…" stays prose).
  return !!m && m[3] !== undefined && (!/\d/.test(m[2]) || parseInt(m[2], 10) === 1);
}

function parseLines(lines: string[], depth: number): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (blank(line)) { i++; continue; }

    if (depth > MAX_DEPTH) {
      blocks.push({ type: "paragraph", children: [{ type: "text", text: lines.slice(i).join("\n") }] });
      break;
    }

    // Fenced code. An unclosed fence (still streaming) runs to the end.
    const f = FENCE.exec(line);
    if (f && !(f[1][0] === "`" && f[2].includes("`"))) {
      const fence = f[1], indent = indentOf(line);
      const lang = f[2].replace(/\\(.)/g, "$1").toLowerCase();
      const body: string[] = [];
      i++;
      while (i < lines.length) {
        const close = new RegExp(`^ {0,3}${fence[0] === "`" ? "`" : "~"}{${fence.length},}[ \\t]*$`);
        if (close.test(lines[i])) { i++; break; }
        body.push(lines[i].replace(new RegExp(`^ {0,${indent}}`), ""));
        i++;
      }
      blocks.push({ type: "code", lang, text: body.join("\n"), markdown: lang === "md" || lang === "markdown" });
      continue;
    }

    const h = ATX.exec(line);
    if (h) { blocks.push({ type: "heading", level: h[1].length as 1, children: parseInline(h[2] ?? "", depth) }); i++; continue; }

    if (HR.test(line)) { blocks.push({ type: "hr" }); i++; continue; }

    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && !blank(lines[i])) {
        if (QUOTE.test(lines[i])) body.push(lines[i].replace(/^ {0,3}> ?/, ""));
        else if (body.length && !interrupts(lines, i)) body.push(lines[i]); // lazy continuation
        else break;
        i++;
      }
      blocks.push({ type: "blockquote", children: parseLines(body, depth + 1) });
      continue;
    }

    if (isTableStart(lines, i)) {
      const header = splitRow(line);
      const align: Align[] = splitRow(lines[i + 1]).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : null));
      const fit = (cells: string[]) => header.map((_, k) => parseInline(cells[k] ?? "", depth));
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && !blank(lines[i]) && lines[i].includes("|") && !FENCE.test(lines[i]) && !QUOTE.test(lines[i])) {
        rows.push(fit(splitRow(lines[i]))); i++;
      }
      blocks.push({ type: "table", align, header: fit(header), rows });
      continue;
    }

    const lm = LIST.exec(line);
    if (lm) { i = parseList(lines, i, depth, blocks); continue; }

    // Paragraph, possibly a setext heading.
    const para: string[] = [line.trim()];
    i++;
    let level: 1 | 2 | null = null;
    while (i < lines.length && !blank(lines[i])) {
      const st = SETEXT.exec(lines[i]);
      if (st) { level = st[1][0] === "=" ? 1 : 2; i++; break; }
      if (interrupts(lines, i)) break;
      para.push(lines[i].trim()); i++;
    }
    const children = parseInline(para.join("\n"), depth);
    blocks.push(level ? { type: "heading", level, children } : { type: "paragraph", children });
  }
  return blocks;
}

/** Parses the list starting at line `i` into `blocks`; returns the next line to read. */
function parseList(lines: string[], i: number, depth: number, blocks: Block[]): number {
  const first = LIST.exec(lines[i])!;
  const base = first[1].length;
  const ordered = /\d/.test(first[2]);
  const marker = ordered ? first[2].slice(-1) : first[2];
  const start = ordered ? parseInt(first[2], 10) : 1;
  const items: ListItem[] = [];
  let loose = false;
  let sawBlank = false;

  while (i < lines.length) {
    const m = LIST.exec(lines[i]);
    if (!m || m[1].length > base + 3 || m[1].length < base) break;
    const sameKind = ordered ? /\d/.test(m[2]) && m[2].slice(-1) === marker : m[2] === marker;
    if (!sameKind) break;
    if (sawBlank && items.length) loose = true;
    sawBlank = false;

    const contentIndent = m[1].length + m[2].length + 1;
    const body: string[] = [m[3] ?? ""];
    i++;
    let blankRun = false;
    let inFence = FENCE.test(body[0]);
    while (i < lines.length) {
      const l = lines[i];
      if (blank(l)) { body.push(""); blankRun = true; i++; continue; }
      const ind = indentOf(l);
      if (inFence || ind > base) {
        // Indented further than this list's markers: it belongs to this item (a nested list, more text).
        body.push(l.slice(Math.min(ind, contentIndent)));
        if (FENCE.test(l)) inFence = !inFence;
        blankRun = false; i++; continue;
      }
      if (!blankRun && !LIST.test(l) && !interrupts(lines, i)) { body.push(l.trim()); i++; continue; } // lazy continuation
      break;
    }
    // Trailing blank lines belong between items, not inside this one.
    while (body.length > 1 && blank(body[body.length - 1])) { body.pop(); sawBlank = true; }
    if (body.slice(1).some(blank)) loose = true;

    let checked: boolean | null = null;
    const task = /^\[([ xX])\](?:[ \t]+|$)/.exec(body[0]);
    if (task) { checked = task[1] !== " "; body[0] = body[0].slice(task[0].length); }
    items.push({ checked, children: parseLines(body, depth + 1) });

    // A blank line, then something that isn't another item of this list: the list is over.
    if (sawBlank && i < lines.length && !LIST.test(lines[i])) break;
  }
  blocks.push({ type: "list", ordered, start, loose, items });
  return i;
}

/** Parse Markdown text into blocks. Never throws; any input gives some tree. */
export function parseMarkdown(src: string): Block[] {
  let text = String(src ?? "");
  if (text.length > MAX_LENGTH) text = `${text.slice(0, MAX_LENGTH)}…`;
  const lines = text.replace(/\r\n?/g, "\n").replace(/^\t+/gm, (t) => "    ".repeat(t.length)).split("\n");
  try {
    return parseLines(lines, 0);
  } catch {
    return [{ type: "paragraph", children: [{ type: "text", text }] }];
  }
}

/** The plain words of some inline content (for labels, copy, accessibility). */
export function inlineText(nodes: Inline[]): string {
  return nodes.map((n) => (n.type === "text" || n.type === "code" ? n.text : n.type === "br" ? "\n" : inlineText(n.children))).join("");
}
