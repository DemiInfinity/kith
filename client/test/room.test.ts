import { describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript, no types
import { roomMood } from "../src/pip3d/room.js";

describe("Pip's room", () => {
  it("follows the local clock", () => {
    expect(roomMood(8).time).toBe("morning");
    expect(roomMood(13).time).toBe("day");
    expect(roomMood(19).time).toBe("evening");
    expect(roomMood(23).time).toBe("night");
    expect(roomMood(3).time).toBe("night");
    expect(roomMood(-1).time).toBe("night");
  });
  it("has the lamp on in the evening and the fairy lights at night", () => {
    expect(roomMood(19).lamp).toBeGreaterThan(0);
    expect(roomMood(13).lamp).toBe(0);
    expect(roomMood(23).fairy).toBe(1);
    expect(roomMood(8).fairy).toBe(0);
  });
  it("is dim on Low power: less light, no lamp, just the fairy lights", () => {
    const full = roomMood(19), low = roomMood(19, true);
    expect(low.low).toBe(true);
    expect(low.key).toBeLessThan(full.key);
    expect(low.hemi).toBeLessThan(full.hemi);
    expect(low.lamp).toBe(0);
    expect(low.fairy).toBeGreaterThan(0);
  });
});
