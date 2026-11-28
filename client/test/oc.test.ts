import { describe, expect, it } from "vitest";
import { fieldCredit, fieldShare, lcs, ownAnswer, takeIdea, words, youWrote } from "../src/lib/authorship";
import { realNames, scrubNames } from "../src/lib/ocExport";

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
