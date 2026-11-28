import { describe, expect, it } from "vitest";
import { CONSENT_SELECTORS, friendlyError, HIDE_OVERLAYS, keepLinks, looksLikeConsentWall, READER_SCRIPT, readableType, statusMessage, tidyText } from "../src/read.js";

const block = { mode: "blocklist" as const, sites: ["en.wikipedia.org"], assetHosts: [], blocked: ["badsite.example"], words: ["porn"] };
const safe = { mode: "safelist" as const, sites: ["en.wikipedia.org", "www.bbc.co.uk/bitesize"], assetHosts: [] };

describe("reading a page's text", () => {
  it("keeps the words, drops cookie and page furniture, and keeps headings and bullets", () => {
    const raw = "\n\n#\nCells\n\nAccept all cookies\nSkip to content\nA cell is   the basic unit of life.\n\n\n\n-\nNucleus\n- Membrane\n | \nShare\n";
    expect(tidyText(raw)).toBe("# Cells\n\nA cell is the basic unit of life.\n\n- Nucleus\n- Membrane");
  });
  it("caps long text at a word boundary", () => {
    const t = tidyText("word ".repeat(10_000), 100);
    expect(t.length).toBeLessThanOrEqual(102);
    expect(t.endsWith(" …")).toBe(true);
  });
  it("the in-page scripts are expressions that parse (they run in Chromium)", () => {
    expect(() => new Function(`return ${READER_SCRIPT}`)).not.toThrow();
    expect(() => new Function(`return ${HIDE_OVERLAYS}`)).not.toThrow();
    for (const sel of CONSENT_SELECTORS) expect(HIDE_OVERLAYS).toContain(JSON.stringify(sel).slice(1, -1));
  });
});

describe("consent walls", () => {
  it("spots a page that's only a cookie question", () => {
    expect(looksLikeConsentWall("Before you continue", "We use cookies and data to deliver our services. Accept all / Reject all")).toBe(true);
    expect(looksLikeConsentWall("", "", "https://consent.google.com/ml?continue=x")).toBe(true);
  });
  it("leaves a real article alone, even one that mentions cookies", () => {
    const article = "We value your privacy. " + "Photosynthesis is how plants make food from light. ".repeat(60);
    expect(looksLikeConsentWall("Photosynthesis", article)).toBe(false);
    expect(looksLikeConsentWall("How to bake cookies", "Mix butter and sugar…")).toBe(false);
  });
});

describe("links Pip could follow", () => {
  const links = [
    { url: "/wiki/Mitochondrion", text: "Mitochondrion" },
    { url: "https://en.wikipedia.org/wiki/Cell#History", text: "History" }, // this page
    { url: "https://en.wikipedia.org/wiki/Mitochondrion#x", text: "again" }, // duplicate once the anchor goes
    { url: "http://insecure.example/", text: "Insecure" },
    { url: "https://badsite.example/x", text: "Blocked" },
    { url: "https://free-porn.example/", text: "Word-blocked" },
    { url: "https://www.nhm.ac.uk/discover", text: "Museum" },
    { url: "https://www.nhm.ac.uk/a", text: "read more" },
    { url: "javascript:alert(1)", text: "Script" },
  ];
  it("keeps allowed https links once each, resolved against the page, with words that say where they go", () => {
    expect(keepLinks(links, block, "https://en.wikipedia.org/wiki/Cell")).toEqual([
      { url: "https://en.wikipedia.org/wiki/Mitochondrion", text: "Mitochondrion" },
      { url: "https://www.nhm.ac.uk/discover", text: "Museum" },
    ]);
  });
  it("in safe-list mode keeps only safe-listed links", () => {
    expect(keepLinks(links, safe, "https://en.wikipedia.org/wiki/Cell").map((l) => l.url)).toEqual(["https://en.wikipedia.org/wiki/Mitochondrion"]);
  });
  it("stops at the cap", () => {
    const many = Array.from({ length: 100 }, (_, i) => ({ url: `https://en.wikipedia.org/wiki/P${i}`, text: `Page ${i}` }));
    expect(keepLinks(many, block, "https://en.wikipedia.org/wiki/Cell", 10)).toHaveLength(10);
  });
});

describe("plain words when something goes wrong", () => {
  it("explains browser errors", () => {
    expect(friendlyError("page.goto: net::ERR_NAME_NOT_RESOLVED at https://x.example/")).toMatch(/doesn't seem to exist/);
    expect(friendlyError("page.goto: Timeout 20000ms exceeded.")).toMatch(/too long/);
    expect(friendlyError("net::ERR_TUNNEL_CONNECTION_FAILED")).toMatch(/way out/);
    expect(friendlyError("page.goto: Download is starting")).toMatch(/doesn't download/);
    expect(friendlyError("net::ERR_BLOCKED_BY_CLIENT")).toMatch(/blocked/);
  });
  it("passes plain messages through", () => {
    const robot = "Robot check: this site wants to know if I'm human, so I stopped here.";
    expect(friendlyError(robot)).toBe(robot);
  });
  it("explains answer codes", () => {
    expect(statusMessage(404)).toMatch(/doesn't exist/);
    expect(statusMessage(403)).toMatch(/wouldn't let/);
    expect(statusMessage(429)).toMatch(/too many/);
    expect(statusMessage(503)).toMatch(/problems/);
  });
  it("only reads pages, not files", () => {
    expect(readableType("text/html; charset=utf-8")).toBe(true);
    expect(readableType(undefined)).toBe(true);
    expect(readableType("application/pdf")).toBe(false);
    expect(readableType("image/png")).toBe(false);
  });
});
