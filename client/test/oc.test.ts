import { describe, expect, it } from "vitest";
import { fieldCredit, fieldShare, lcs, ownAnswer, takeIdea, words, youWrote } from "../src/lib/authorship";
import { realNames, scrubNames } from "../src/lib/ocExport";
import { timelineOrder, webLayout, webLinks, whenNumber } from "../src/lib/world";

describe("exports carry no real names", () => {
  it("takes her name out of every line, as whole words in any case", () => {
    const names = realNames("Sam Lee", "", "x");
    expect(names).toEqual(["Sam Lee", "Sam", "Lee"]);
    expect(scrubNames("Best friend of Sam Lee, made by sam", names)).toBe("Best friend of …, made by …");
    expect(scrubNames("Samphire likes sampling Leeks", names)).toBe("Samphire likes sampling Leeks");
    expect(scrubNames("nothing (to) [change]", realNames("a.b"))).toBe("nothing (to) [change]");
  });
});

describe("authorship", () => {
  it("counts words, and the words that still follow the companion's idea", () => {
    expect(words("Rainy days, old MAPS & it's toast!")).toEqual(["rainy", "days", "old", "maps", "it's", "toast"]);
    expect(lcs(["a", "b", "c", "d"], ["a", "c", "d", "e"])).toBe(3);
    expect(lcs([], ["a"])).toBe(0);
    expect(fieldShare("old maps", "old maps")).toEqual({ child: 0, pip: 2 });
    expect(fieldShare("old maps and toast", "old maps")).toEqual({ child: 2, pip: 2 });
    expect(fieldShare("new maps", "old maps")).toEqual({ child: 1, pip: 1 });
    expect(fieldShare("all mine here")).toEqual({ child: 3, pip: 0 });
  });

  it("credits each field: you, the companion, or both", () => {
    expect(fieldCredit("")).toBeNull();
    expect(fieldCredit("mine")).toBe("you");
    expect(fieldCredit("old maps", "old maps")).toBe("pip");
    expect(fieldCredit("old maps, mostly", "old maps")).toBe("both");
  });

  it("you wrote N% across the sheet", () => {
    expect(youWrote({})).toBeNull();
    expect(youWrote({ likes: "toast and jam" })).toBe(100);
    // 2 of hers ("and toast") + 2 of the companion's ("old maps") on likes, 4 of hers on powers.
    expect(youWrote({ likes: "old maps and toast", powers: "talks to the birds", pipText: { likes: "old maps" } })).toBe(75);
    expect(youWrote({ likes: "old maps", pipText: { likes: "old maps" } })).toBe(0);
  });

  it("taking an idea credits the companion; her own answer is all hers again", () => {
    const a = takeIdea({ likes: "" }, "likes", "old maps");
    expect(a).toEqual({ likes: "old maps", pipText: { likes: "old maps" } });
    expect(youWrote(a)).toBe(0);
    const b = ownAnswer(a, "likes", "sea glass");
    expect(b.pipText).toEqual({});
    expect(youWrote(b)).toBe(100);
  });
});

describe("the world's pictures", () => {
  it("lays characters round a circle, the same way every time", () => {
    expect(webLayout([7], 400)).toEqual([{ id: 7, x: 200, y: 200 }]);
    const four = webLayout([1, 2, 3, 4], 400, 100);
    expect(four).toEqual([{ id: 1, x: 200, y: 100 }, { id: 2, x: 300, y: 200 }, { id: 3, x: 200, y: 300 }, { id: 4, x: 100, y: 200 }]);
    expect(webLayout([1, 2, 3, 4], 400, 100)).toEqual(four);
  });
  it("one line per linked pair (kinds from both sides), leaves for people who aren't OCs", () => {
    const chars = [
      { id: 1, name: "Luna", relationships: [{ with: "Kit", withId: 2, kind: "rival" }, { with: "Gran", kind: "family" }, { with: "Gone", withId: 99, kind: "friend" }] },
      { id: 2, name: "Kit", relationships: [{ with: "Luna", withId: 1, kind: "rival" }, { with: "Luna", withId: 1, kind: "teammate" }, { with: "Kit", withId: 2, kind: "friend" }] },
    ];
    const nodes = webLayout([1, 2], 400);
    const { edges, leaves } = webLinks(chars, nodes, 400);
    expect(edges).toEqual([{ from: 1, to: 2, kinds: ["rival", "teammate"] }]);
    expect(leaves.map((l) => [l.from, l.name])).toEqual([[1, "Gran"], [1, "Gone"]]);
  });
  it("puts the timeline in order of when", () => {
    expect(whenNumber("Year 12, spring")).toBe(12);
    expect(whenNumber("the storm")).toBeNull();
    const ev = [{ id: 1, when: "the storm" }, { id: 2, when: "Year 3" }, { id: 3, when: "Year 1" }, { id: 4, when: "" }, { id: 5, when: "Year 1" }];
    expect(timelineOrder(ev).map((e) => e.id)).toEqual([3, 5, 2, 1, 4]);
  });
});
