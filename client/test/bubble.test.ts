import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clickOpensMenu, keyOpensMenu } from "../src/lib/bubble";

// A tiny stand-in for an element: `closest` returns the nearest match among its ancestors.
function el(tag: string, parent: ReturnType<typeof el> | null = null) {
  const node = {
    tag, parent,
    closest(sel: string): unknown {
      const tags = sel.split(",").map((s) => s.trim());
      for (let n: typeof node | null = node; n; n = n.parent) if (tags.includes(n.tag)) return n;
      return null;
    },
  };
  return node;
}

describe("the chat bubble's message menu", () => {
  const bubble = el("div");
  it("opens on a click on the bubble's text", () => {
    expect(clickOpensMenu(el("span", bubble) as never, bubble)).toBe(true);
    expect(clickOpensMenu(bubble as never, bubble)).toBe(true);
  });
  it("doesn't open when a link or button inside the bubble is clicked", () => {
    expect(clickOpensMenu(el("a", bubble) as never, bubble)).toBe(false);
    expect(clickOpensMenu(el("span", el("a", bubble)) as never, bubble)).toBe(false);
    expect(clickOpensMenu(el("button", bubble) as never, bubble)).toBe(false);
  });
  it("opens from the keyboard with Enter or Space on the focused bubble", () => {
    expect(keyOpensMenu({ key: "Enter", target: bubble, currentTarget: bubble })).toBe(true);
    expect(keyOpensMenu({ key: " ", target: bubble, currentTarget: bubble })).toBe(true);
    expect(keyOpensMenu({ key: "a", target: bubble, currentTarget: bubble })).toBe(false);
    // Enter on a link inside it follows the link instead.
    expect(keyOpensMenu({ key: "Enter", target: el("a", bubble), currentTarget: bubble })).toBe(false);
  });
  it("is focusable and keeps the More button", () => {
    const src = readFileSync(new URL("../src/screens/Chat.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/className="bubble" tabIndex=/);
    expect(src).toMatch(/onKeyDown=\{\(e\) => \{ if \(m\.id > 0 && keyOpensMenu\(e\)\)/);
    expect(src).toContain('aria-label="More for this message"');
  });
});

describe("fonts", () => {
  it("loads Caveat as the Latin subset, in the two weights used (500 and 700 for b.hand)", () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(f)) files.push(p); } };
    walk(new URL("../src", import.meta.url).pathname);
    const imports = files.flatMap((f) => readFileSync(f, "utf8").match(/@fontsource\/caveat[^"']*/g) ?? []);
    expect(imports.length).toBeGreaterThan(0);
    for (const i of imports) expect(i).toMatch(/^@fontsource\/caveat\/latin-(500|700)\.css$/);
  });
});
