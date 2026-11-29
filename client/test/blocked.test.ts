import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BlockedPanel, blockedWords } from "../src/desktop/BlockedPanel";
import type { BlockedInfo } from "../src/desktop/protocol";

const info = (p: Partial<BlockedInfo> = {}): BlockedInfo => ({
  url: "https://omegle.com/", host: "omegle.com", category: "strangers", label: "Anonymous chat and meeting strangers",
  why: "Random video and text chat with strangers.", locked: false, canAsk: true, reasonRequired: false, ask: null, ...p,
});
const render = (i: BlockedInfo, parentLabel = "Dad", canAskHere = true) =>
  renderToStaticMarkup(createElement(BlockedPanel, { info: i, parentLabel, canAskHere, onClose: () => undefined }));

describe("the blocked page", () => {
  it("says which category blocked it, and offers to ask the parent by their own label", () => {
    const html = render(info());
    expect(html).toContain("That site’s blocked (category: Anonymous chat and meeting strangers)");
    expect(html).toContain("omegle.com");
    expect(html).toContain("Ask Dad");
    expect(html).not.toContain("Mum");
    expect(html).toContain("(optional)");
    expect(render(info(), "Grandma")).toContain("Ask Grandma");
  });
  it("never offers to ask about an always-blocked category, and says why kindly", () => {
    const html = render(info({ category: "adult", label: "Pornography and sexual content", locked: true, canAsk: false }));
    expect(html).not.toContain("Ask Dad");
    expect(html).toContain("always blocked, for every age. Not even Dad can unblock it.");
  });
  it("has no button when asking is off or not allowed for that category, or for the parent", () => {
    expect(render(info({ canAsk: false }))).not.toContain("Ask Dad");
    expect(render(info(), "Dad", false)).not.toContain("Ask Dad");
  });
  it("shows an open ask instead of a second button, and a reason box when one is required", () => {
    const open = render(info({ ask: { id: 3, status: "open" } }));
    expect(open).not.toContain(">Ask Dad<");
    expect(open).toContain("You’ve asked Dad.");
    const req = render(info({ reasonRequired: true }));
    expect(req).not.toContain("(optional)");
    expect(req).toContain("required");
  });
  it("words the safe list and declined asks too", () => {
    expect(blockedWords(info({ category: "safelist", label: "x" }), "Mum").title).toBe("That page isn’t on the safe list");
    expect(blockedWords(info({ ask: { id: 1, status: "declined" } }), "Mum").status).toMatch(/said not this one, last time. Thanks for asking first/);
  });
});
