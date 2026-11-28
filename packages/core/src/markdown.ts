// Where the native apps get a Markdown tree from. Pip's replies (and desk items in "md" format)
// are Markdown; the web client renders them with its own code. Native views can't take HTML, so
// they render a small tree of nodes instead.
//
// This is the hook-in point: a fuller parser (the shared Markdown AST work) registers itself with
// setMarkdownParser() and every native screen picks it up. Until then the built-in one below covers
// what chat needs: paragraphs, line breaks, bullet and numbered lists, **bold**, *italic*, `code`.
// It never produces links or images: a link in a reply shows as its text.

export type MdInline =
  | { type: "text"; text: string }
  | { type: "strong"; children: MdInline[] }
  | { type: "em"; children: MdInline[] }
  | { type: "code"; text: string }
  | { type: "break" };

export type MdBlock =
  | { type: "paragraph"; children: MdInline[] }
  | { type: "heading"; level: 1 | 2 | 3; children: MdInline[] }
  | { type: "list"; ordered: boolean; items: MdInline[][] }
  | { type: "codeblock"; text: string };

export interface MarkdownParser { parse(md: string): MdBlock[] }

/** **bold**, *italic* / _italic_, `code`. Unclosed markers stay as they are. */
export function parseInline(s: string): MdInline[] {
  const out: MdInline[] = [];
  const re = /(\*\*([^*]+)\*\*|`([^`]+)`|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_)/g;
  let last = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m.index > last) out.push({ type: "text", text: s.slice(last, m.index) });
    if (m[2] !== undefined) out.push({ type: "strong", children: parseInline(m[2]) });
    else if (m[3] !== undefined) out.push({ type: "code", text: m[3] });
    else out.push({ type: "em", children: parseInline(m[4] ?? m[5]) });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ type: "text", text: s.slice(last) });
  return out;
}

const withBreaks = (lines: string[]): MdInline[] =>
  lines.flatMap((l, i) => (i === 0 ? parseInline(l) : [{ type: "break" } as MdInline, ...parseInline(l)]));

export const basicMarkdown: MarkdownParser = {
  parse(md) {
    const blocks: MdBlock[] = [];
    const lines = md.replace(/\r\n?/g, "\n").split("\n");
    let para: string[] = [];
    const flush = () => { if (para.length) blocks.push({ type: "paragraph", children: withBreaks(para) }); para = []; };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^```/.test(line)) {
        flush();
        const code: string[] = [];
        for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]);
        blocks.push({ type: "codeblock", text: code.join("\n") });
        continue;
      }
      const h = /^(#{1,3})\s+(.*)$/.exec(line);
      if (h) { flush(); blocks.push({ type: "heading", level: h[1].length as 1 | 2 | 3, children: parseInline(h[2]) }); continue; }
      const li = /^\s*([-*•]|\d+[.)])\s+(.*)$/.exec(line);
      if (li) {
        flush();
        const ordered = /\d/.test(li[1]);
        const prev = blocks[blocks.length - 1];
        if (prev?.type === "list" && prev.ordered === ordered) prev.items.push(parseInline(li[2]));
        else blocks.push({ type: "list", ordered, items: [parseInline(li[2])] });
        continue;
      }
      if (!line.trim()) { flush(); continue; }
      para.push(line);
    }
    flush();
    return blocks;
  },
};

let current: MarkdownParser = basicMarkdown;
export function setMarkdownParser(p: MarkdownParser) { current = p; }
export function parseMarkdown(md: string): MdBlock[] { return current.parse(md); }
