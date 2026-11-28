// The look's newer parts, kept in step with the client (client/src/pip3d/look.ts).

import { describe, expect, it } from "vitest";
import { DEFAULT_LOOK, Look, matchLook, STYLES } from "../src/pip/look.js";

describe("the toon finish", () => {
  it("is a finish both kinds can have, and words find it", () => {
    expect(STYLES).toContain("toon");
    expect(Look.parse({ ...DEFAULT_LOOK, style: "toon" }).style).toBe("toon");
    expect(matchLook("a cel-shaded fox blob").look.style).toBe("toon");
    expect(matchLook("a cartoon bunny").look.style).toBe("toon");
  });
});
