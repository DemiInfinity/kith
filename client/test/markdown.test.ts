import { describe, expect, it } from "vitest";
import { inlineText, parseInline, parseMarkdown, safeHref, type Block, type Inline } from "../src/lib/markdown";

const one = (src: string) => parseMarkdown(src)[0];
const para = (src: string) => (one(src) as Extract<Block, { type: "paragraph" }>).children;
const links = (nodes: Inline[]): Inline[] => nodes.flatMap((n) => (n.type === "link" ? [n] : "children" in n ? links(n.children) : []));
const allInline = (blocks: Block[]): Inline[] => blocks.flatMap((b) => {
  switch (b.type) {
    case "paragraph": case "heading": return b.children;
    case "blockquote": return allInline(b.children);
    case "list": return b.items.flatMap((i) => allInline(i.children));
    case "table": return [...b.header.flat(), ...b.rows.flat(2)];
    default: return [];
  }
});

describe("inline markdown", () => {
  it("does bold, italic, strikethrough and code", () => {
    expect(parseInline("a **b** *c* _d_ ~~e~~ `f`")).toEqual([
      { type: "text", text: "a " }, { type: "strong", children: [{ type: "text", text: "b" }] }, { type: "text", text: " " },
      { type: "em", children: [{ type: "text", text: "c" }] }, { type: "text", text: " " },
      { type: "em", children: [{ type: "text", text: "d" }] }, { type: "text", text: " " },
      { type: "del", children: [{ type: "text", text: "e" }] }, { type: "text", text: " " }, { type: "code", text: "f" },
    ]);
  });
  it("nests emphasis and leaves unmatched markers alone", () => {
    expect(parseInline("*a **b** c*")).toEqual([{ type: "em", children: [{ type: "text", text: "a " }, { type: "strong", children: [{ type: "text", text: "b" }] }, { type: "text", text: " c" }] }]);
    expect(parseInline("***x***")).toEqual([{ type: "strong", children: [{ type: "em", children: [{ type: "text", text: "x" }] }] }]);
    expect(parseInline("2 * 3 * 4 and snake_case_name")).toEqual([{ type: "text", text: "2 * 3 * 4 and snake_case_name" }]);
    expect(parseInline("**not closed")).toEqual([{ type: "text", text: "**not closed" }]);
    expect(parseInline("\\*literal\\*")).toEqual([{ type: "text", text: "*literal*" }]);
  });
  it("keeps markdown inside code spans as text", () => {
    expect(parseInline("`**x** [a](https://b.c)`")).toEqual([{ type: "code", text: "**x** [a](https://b.c)" }]);
    expect(parseInline("`` a ` b ``")).toEqual([{ type: "code", text: "a ` b" }]);
  });
  it("makes links, showing the host", () => {
    const [l] = parseInline("[Foxes](https://www.example.org/foxes?x=1)");
    expect(l).toEqual({ type: "link", href: "https://www.example.org/foxes?x=1", host: "example.org", children: [{ type: "text", text: "Foxes" }] });
    expect(links(parseInline("see https://example.com/a_b.")).map((n) => (n as { href: string }).href)).toEqual(["https://example.com/a_b"]);
    expect(links(parseInline("(https://example.com/x)"))).toHaveLength(1);
    expect((links(parseInline("<https://example.com>"))[0] as { href: string }).href).toBe("https://example.com/");
    expect(links(parseInline("[mail me](mailto:a@example.com)"))[0]).toMatchObject({ href: "mailto:a@example.com", host: "a@example.com" });
  });
  it("doesn't put links inside links", () => {
    const [l] = parseInline("[https://a.example](https://b.example)") as [Extract<Inline, { type: "link" }>];
    expect(l.children).toEqual([{ type: "text", text: "https://a.example" }]);
  });
  it("turns images into links rather than loading them", () => {
    expect(parseInline("![a fox](https://img.example/fox.png)")).toEqual([{ type: "link", href: "https://img.example/fox.png", host: "img.example", children: [{ type: "text", text: "a fox" }] }]);
  });
});

describe("unsafe input stays plain text", () => {
  it("never links javascript:, data:, vbscript: or relative addresses", () => {
    for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "java\tscript:alert(1)", " javascript:alert(1)", "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox", "/relative", "//evil.example", "file:///etc/passwd", "https:alert(1)", "http://"]) {
      expect(safeHref(bad)).toBeNull();
      const nodes = parseInline(`[click](${bad})`);
      expect(links(nodes)).toEqual([]);
      expect(inlineText(nodes)).toContain("click");
    }
    expect(links(parseInline("<javascript:alert(1)>"))).toEqual([]);
    expect(links(parseInline("[x](<javascript:alert(1)>)"))).toEqual([]);
    expect(links(parseInline("![x](javascript:alert(1))"))).toEqual([]);
  });
  it("keeps HTML as text", () => {
    const src = `<script>alert("hi")</script> <img src=x onerror=alert(1)> <a href="javascript:alert(1)">x</a>`;
    const blocks = parseMarkdown(src);
    expect(blocks).toEqual([{ type: "paragraph", children: [{ type: "text", text: src }] }]);
    expect(parseMarkdown("<div>\n<b>hi</b>\n</div>")[0]).toMatchObject({ type: "paragraph" });
  });
  it("only ever hands out http, https or mailto links, whatever the input", () => {
    const src = "[a](javascript:x) [b](https://ok.example) <data:x> https://ok.example/y [c](mailto:x@y.z) [d](  vbscript:z  ) ![e](data:image/png;base64,AAA)\n"
      + "| [t](javascript:1) | x |\n|---|---|\n| [u](https://u.example) | y |\n\n> [q](JAVASCRIPT:alert)\n- [l](file:///x)";
    const hrefs = links(allInline(parseMarkdown(src))).map((n) => (n as { href: string }).href);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const h of hrefs) expect(h).toMatch(/^(https?:\/\/|mailto:)/);
  });
  it("survives nasty input without throwing", () => {
    for (const s of ["*".repeat(5000), "[".repeat(3000), ">".repeat(5000) + " deep", "- ".repeat(2000) + "x", "  ".repeat(500) + "- x\n".repeat(50),
      "`".repeat(1001), "|".repeat(500) + "\n" + "|-".repeat(250), "*a ".repeat(3000), "\u0000‮ text", "x".repeat(200_000)]) {
      expect(() => parseMarkdown(s)).not.toThrow();
    }
  });
});

describe("blocks", () => {
  it("does headings h1-h6, setext headings, and leaves #hashtags alone", () => {
    expect(parseMarkdown("# a\n## b\n### c\n#### d\n##### e\n###### f").map((b) => (b as { level: number }).level)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(one("####### seven")).toMatchObject({ type: "paragraph" });
    expect(one("#hashtag")).toMatchObject({ type: "paragraph" });
    expect(one("Title\n===")).toMatchObject({ type: "heading", level: 1 });
    expect(one("Sub\n---")).toMatchObject({ type: "heading", level: 2 });
  });
  it("keeps single newlines as line breaks, like chat", () => {
    expect(para("one\ntwo")).toEqual([{ type: "text", text: "one" }, { type: "br" }, { type: "text", text: "two" }]);
    expect(parseMarkdown("one\n\ntwo")).toHaveLength(2);
  });
  it("does horizontal rules", () => {
    expect(parseMarkdown("a\n\n---\n\nb").map((b) => b.type)).toEqual(["paragraph", "hr", "paragraph"]);
    expect(one("* * *")).toEqual({ type: "hr" });
    expect(one("___")).toEqual({ type: "hr" });
  });
  it("does fenced code with a language, keeping the contents verbatim", () => {
    expect(one("```js\nconst a = '<b>**x**</b>';\n  indented\n```")).toEqual({ type: "code", lang: "js", text: "const a = '<b>**x**</b>';\n  indented", markdown: false });
    expect(one("~~~\nplain\n~~~")).toEqual({ type: "code", lang: "", text: "plain", markdown: false });
    expect(one("````\n```\ninner\n```\n````")).toMatchObject({ text: "```\ninner\n```" });
  });
  it("shows markdown that's being handed over as source, not rendered", () => {
    const src = "Here you go:\n\n```md\n# My story\n\n- **bold** item\n[link](https://x.example)\n```\n\nEnjoy!";
    const blocks = parseMarkdown(src);
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "code", "paragraph"]);
    expect(blocks[1]).toEqual({ type: "code", lang: "md", text: "# My story\n\n- **bold** item\n[link](https://x.example)", markdown: true });
    expect(one("```Markdown\n# x\n```")).toMatchObject({ markdown: true });
  });
  it("copes with text still streaming in", () => {
    expect(one("```python\nprint(1)\nfor i in")).toEqual({ type: "code", lang: "python", text: "print(1)\nfor i in", markdown: false });
    expect(one("```")).toEqual({ type: "code", lang: "", text: "", markdown: false });
    expect(one("Some **bold")).toEqual({ type: "paragraph", children: [{ type: "text", text: "Some **bold" }] });
    expect(one("[half a link](https://exa")).toMatchObject({ type: "paragraph" });
    expect(one("| a | b |")).toMatchObject({ type: "paragraph" });
    for (let n = 0; n <= 120; n++) expect(() => parseMarkdown(SAMPLE.slice(0, n * 4))).not.toThrow();
  });
  it("does blockquotes, with markdown inside", () => {
    expect(one("> **hi**\n> - a\n> - b")).toEqual({ type: "blockquote", children: [
      { type: "paragraph", children: [{ type: "strong", children: [{ type: "text", text: "hi" }] }] },
      { type: "list", ordered: false, start: 1, loose: false, items: [
        { checked: null, children: [{ type: "paragraph", children: [{ type: "text", text: "a" }] }] },
        { checked: null, children: [{ type: "paragraph", children: [{ type: "text", text: "b" }] }] }] },
    ] });
    expect(one("> > nested")).toMatchObject({ type: "blockquote", children: [{ type: "blockquote" }] });
  });
});

describe("lists", () => {
  const list = (src: string) => one(src) as Extract<Block, { type: "list" }>;
  const words = (l: Extract<Block, { type: "list" }>) => l.items.map((i) => inlineText((i.children[0] as { children: Inline[] }).children));
  it("does bullet and ordered lists, keeping the start number", () => {
    expect(words(list("- a\n- b\n* not the same list"))).toEqual(["a", "b"]);
    const ol = list("3. three\n4. four\n5. five");
    expect(ol).toMatchObject({ ordered: true, start: 3 });
    expect(words(ol)).toEqual(["three", "four", "five"]);
    // Numbering comes from the first item; the renderer counts on from there.
    expect(list("1. a\n1. b\n1. c")).toMatchObject({ start: 1 });
    expect(list("1) a\n2) b").items).toHaveLength(2);
  });
  it("nests lists by indentation (2 or 4 spaces)", () => {
    for (const src of ["1. fruit\n   - apple\n   - pear\n2. veg\n   1. leek\n      - deep", "1. fruit\n    - apple\n    - pear\n2. veg\n    1. leek\n        - deep", "1. fruit\n  - apple\n  - pear\n2. veg\n  1. leek\n    - deep"]) {
      const l = list(src);
      expect(l.items).toHaveLength(2);
      const sub = l.items[0].children[1] as Extract<Block, { type: "list" }>;
      expect(sub).toMatchObject({ type: "list", ordered: false });
      expect(words(sub)).toEqual(["apple", "pear"]);
      const sub2 = l.items[1].children[1] as Extract<Block, { type: "list" }>;
      expect(sub2).toMatchObject({ ordered: true, start: 1 });
      expect(sub2.items[0].children[1]).toMatchObject({ type: "list", ordered: false });
    }
  });
  it("tells tight lists from loose ones", () => {
    expect(list("- a\n- b").loose).toBe(false);
    expect(list("- a\n\n- b").loose).toBe(true);
    expect(list("- a\n\n- b").items).toHaveLength(2);
  });
  it("ends a list at a blank line followed by prose", () => {
    expect(parseMarkdown("- a\n- b\n\nAfter.").map((b) => b.type)).toEqual(["list", "paragraph"]);
    expect(parseMarkdown("Intro:\n- a\n- b").map((b) => b.type)).toEqual(["paragraph", "list"]);
  });
  it("reads task list checkboxes", () => {
    const l = list("- [ ] todo\n- [x] done\n- [X] also\n- plain");
    expect(l.items.map((i) => i.checked)).toEqual([false, true, true, null]);
    expect(words(l)).toEqual(["todo", "done", "also", "plain"]);
  });
  it("keeps code fences inside list items", () => {
    const l = list("1. run:\n   ```sh\n   npm test\n   ```\n2. done");
    expect(l.items).toHaveLength(2);
    expect(l.items[0].children[1]).toEqual({ type: "code", lang: "sh", text: "npm test", markdown: false });
  });
});

describe("tables", () => {
  it("reads GFM pipe tables with alignment", () => {
    const t = one("| Animal | Legs | Cute |\n|:--|:-:|--:|\n| fox | 4 | **yes** |\n| bird | 2 |\n| a \\| b | `x|y` | z |") as Extract<Block, { type: "table" }>;
    expect(t.type).toBe("table");
    expect(t.align).toEqual(["left", "center", "right"]);
    expect(t.header.map(inlineText)).toEqual(["Animal", "Legs", "Cute"]);
    expect(t.rows.map((r) => r.map(inlineText))).toEqual([["fox", "4", "yes"], ["bird", "2", ""], ["a | b", "x|y", "z"]]);
    expect(t.rows[0][2]).toEqual([{ type: "strong", children: [{ type: "text", text: "yes" }] }]);
  });
  it("needs a matching delimiter row", () => {
    expect(one("a | b\n--- | ---\n1 | 2")).toMatchObject({ type: "table" });
    expect(parseMarkdown("a | b\n---")[0]).toMatchObject({ type: "heading" });
    expect(one("a | b | c\n|---|---|")).toMatchObject({ type: "paragraph" });
  });
});

describe("the React renderer", () => {
  it("escapes everything and only writes safe links", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { Markdown } = await import("../src/components/Markdown");
    const html = renderToStaticMarkup(createElement(Markdown, { text: SAMPLE + "\n[bad](javascript:alert(1)) <img src=x onerror=alert(1)>\n\n3. c\n4. d", className: "chatmd" }));
    expect(html).not.toMatch(/<script|<img|javascript:/i);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain('<a href="https://zoo.example/foxes" target="_blank" rel="noopener noreferrer">the zoo<span class="mdhost"> (zoo.example)</span></a>');
    expect(html).toContain("<pre><code># not a heading</code></pre>");
    expect(html).toContain('<ol start="3">');
    const box = /<input type="checkbox"[^>]*>/.exec(html)![0];
    expect(box).toContain('checked=""');
    expect(box).toContain('disabled=""');
    expect(html).toContain('<th style="text-align:center">Where</th>');
  });
});

const SAMPLE = `# Foxes 🦊

Foxes are **small**, *clever* and ~~boring~~ amazing. See [the zoo](https://zoo.example/foxes).

1. They hunt mice
   - by jumping
   - [x] checked
2. They live in dens

| Kind | Where |
|------|:-----:|
| Red | everywhere |

\`\`\`md
# not a heading
\`\`\`

> A quote <script>alert(1)</script>

---
`;
