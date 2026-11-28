import { describe, expect, it } from "vitest";
import { bandEnergy, bytesToPower, classifyViseme, parseTimeline, shapeFromOpen, VISEMES, visemeAt, VisemeSmoother } from "../src/lib/visemes";
import { wavTimeline } from "../src/lib/audio";

const BIN = 24000 / 1024; // the analyser's bin width for 24 kHz audio and a 1024-point FFT
/** A spectrum with peaks (Hz, strength), on a little floor of noise. */
function spectrum(peaks: [number, number][], width = 90): Float32Array {
  const p = new Float32Array(512);
  for (let i = 0; i < p.length; i++) {
    const f = i * BIN;
    p[i] = 1e-6 + peaks.reduce((s, [hz, a]) => s + a * Math.exp(-(((f - hz) / width) ** 2)), 0);
  }
  return p;
}

describe("visemes from the sound", () => {
  it("knows eight shapes", () => {
    expect(VISEMES).toEqual(["A", "E", "I", "O", "U", "MBP", "FV", "rest"]);
  });
  it("tells the vowels apart by their formants", () => {
    // a voice: a little low hum (the pitch), then the vowel's first two formants
    const vowel = (f1: number, f2: number, a2 = 0.6) => spectrum([[130, 0.25], [f1, 1], [f2, a2]]);
    expect(classifyViseme(vowel(750, 1250), BIN, 0.8)).toBe("A");
    expect(classifyViseme(vowel(550, 1900), BIN, 0.5)).toBe("E");
    expect(classifyViseme(vowel(320, 2300), BIN, 0.4)).toBe("I");
    expect(classifyViseme(vowel(520, 900, 0.05), BIN, 0.5)).toBe("O");
    expect(classifyViseme(vowel(320, 800, 0.05), BIN, 0.3)).toBe("U");
  });
  it("hears hiss as F/V, a closed hum as M/B/P, and quiet as rest", () => {
    expect(classifyViseme(spectrum([[6000, 1], [7000, 1], [300, 0.1]], 500), BIN, 0.3)).toBe("FV");
    expect(classifyViseme(spectrum([[120, 1], [400, 0.05]]), BIN, 0.12)).toBe("MBP");
    expect(classifyViseme(spectrum([[750, 1]]), BIN, 0.02)).toBe("rest");
    expect(classifyViseme(new Float32Array(512), BIN, 0.5)).toBe("rest");
  });
  it("adds up band energy and reads the analyser's decibels", () => {
    expect(bandEnergy([1, 1, 1, 1], 100, 100, 200)).toBe(2);
    const p = bytesToPower([0, 255], -100, -30);
    expect(p[0]).toBe(0);
    expect(p[1]).toBeCloseTo(1e-3);
  });
  it("holds a shape for a moment so it doesn't flicker", () => {
    const s = new VisemeSmoother(70);
    expect(s.push("A", 0)).toBe("A");
    expect(s.push("E", 30)).toBe("A");
    expect(s.push("E", 80)).toBe("E");
    expect(s.push("rest", 90)).toBe("rest");
  });
  it("falls back to loudness for anything without a shape", () => {
    expect(shapeFromOpen(0)).toBe("rest");
    expect(shapeFromOpen(0.2)).toBe("MBP");
    expect(shapeFromOpen(0.9)).toBe("A");
  });
});

describe("the Mac voice's timeline", () => {
  it("is read from the WAV's kvis chunk and looked up by time", () => {
    const text = "0:MBP;120:A;300:rest;410:FV";
    const body = new TextEncoder().encode(text);
    const pad = body.length % 2;
    const buf = new ArrayBuffer(44 + 4 + 8 + body.length + pad);
    const v = new DataView(buf), w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    w(0, "RIFF"); v.setUint32(4, buf.byteLength - 8, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 24000, true); v.setUint32(28, 48000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, "data"); v.setUint32(40, 4, true); w(48, "kvis"); v.setUint32(52, body.length, true); new Uint8Array(buf, 56).set(body);
    const tl = wavTimeline(buf)!;
    expect(tl).toEqual(parseTimeline(text));
    expect(visemeAt(tl, 0.05)).toBe("MBP");
    expect(visemeAt(tl, 0.2)).toBe("A");
    expect(visemeAt(tl, 0.35)).toBe("rest");
    expect(visemeAt(tl, 9)).toBe("FV");
    expect(visemeAt(tl, -1)).toBe("rest");
  });
  it("ignores anything it doesn't know, and a WAV without one", () => {
    expect(parseTimeline("0:A;x:B;10:HUG;20:E")).toEqual([{ t: 0, v: "A" }, { t: 0.02, v: "E" }]);
    expect(wavTimeline(new ArrayBuffer(8))).toBeNull();
  });
});
