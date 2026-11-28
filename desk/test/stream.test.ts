import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DeskStore } from "../src/store.js";
import { clampOptions, DEFAULTS, packFrame, packJson } from "../src/screencast.js";
import { MAX_TEXT, parseEvents } from "../src/input.js";
import { maxTabs, memoryLimit, CHROMIUM_ARGS } from "../src/chromium.js";

describe("the live stream's framing", () => {
  it("frames JSON as [u32 length][2][json]", () => {
    const b = packJson({ t: "state", url: "https://en.wikipedia.org/" });
    expect(b.readUInt32BE(0)).toBe(b.length - 4);
    expect(b[4]).toBe(2);
    expect(JSON.parse(b.subarray(5).toString())).toEqual({ t: "state", url: "https://en.wikipedia.org/" });
  });
  it("frames a picture as [u32 length][1][u16 header length][header][image]", () => {
    const img = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const b = packFrame({ seq: 3, ts: 1, fmt: "jpeg", vw: 1280, vh: 720, tab: 0 }, img);
    expect(b.readUInt32BE(0)).toBe(b.length - 4);
    expect(b[4]).toBe(1);
    const hl = b.readUInt16BE(5);
    expect(JSON.parse(b.subarray(7, 7 + hl).toString()).seq).toBe(3);
    expect(b.subarray(7 + hl)).toEqual(img);
  });
});

describe("screencast options", () => {
  it("keeps sizes and quality in range, and falls back for nonsense", () => {
    expect(clampOptions({ maxW: 99999, maxH: 5, quality: 300, everyNth: 0 })).toEqual({ maxW: 1280, maxH: 90, quality: 90, everyNth: 1 });
    expect(clampOptions({ maxW: "abc", quality: null })).toEqual(DEFAULTS);
    expect(clampOptions({ maxW: "854", maxH: "480", quality: "55" })).toMatchObject({ maxW: 854, maxH: 480, quality: 55 });
  });
});

describe("input from a person driving", () => {
  it("keeps pointer events on the page and buttons and clicks sensible", () => {
    expect(parseEvents([{ k: "move", x: -5, y: 99999 }, { k: "down", x: 10.4, y: 20, b: 7, n: 9 }, { k: "up", x: 10, y: 20, b: 2, n: 2 }])).toEqual([
      { k: "move", x: 0, y: 719 }, { k: "down", x: 10, y: 20, b: 0, n: 1 }, { k: "up", x: 10, y: 20, b: 2, n: 2 },
    ]);
  });
  it("only lets through the listed keys (no shortcuts)", () => {
    const got = parseEvents([{ k: "key", key: "Enter" }, { k: "key", key: "Control" }, { k: "key", key: "Tab", shift: true }, { k: "key", key: "F12" }, { k: "key", key: "a" }]);
    expect(got).toEqual([{ k: "key", key: "Enter", shift: false }, { k: "key", key: "Tab", shift: true }]);
  });
  it("caps text at 500 characters a batch and strips control characters", () => {
    const got = parseEvents([{ k: "text", text: "a\u0000b\u001bc" }, { k: "text", text: "x".repeat(800) }]);
    expect(got[0]).toEqual({ k: "text", text: "abc" });
    expect(got.reduce((t, e) => t + (e.k === "text" ? e.text.length : 0), 0)).toBe(MAX_TEXT);
  });
  it("drops what it doesn't understand, and caps the batch", () => {
    expect(parseEvents("nope")).toEqual([]);
    expect(parseEvents([null, 3, { k: "eval", code: "x" }, { k: "wheel", x: 1, y: 1, dx: 0, dy: 1e9 }])).toEqual([{ k: "wheel", x: 1, y: 1, dx: 0, dy: 2000 }]);
    expect(parseEvents(Array.from({ length: 500 }, () => ({ k: "move", x: 1, y: 1 })))).toHaveLength(64);
  });
});

describe("renaming in Files", () => {
  it("changes only the name, keeps versions, and refuses empty names", () => {
    const store = new DeskStore(fs.mkdtempSync(path.join(os.tmpdir(), "kith-rename-")));
    const w = store.write({ kind: "notes", title: "Cells", format: "md", content: "# Cells\nThe basic unit of life." });
    expect(w.ok).toBe(true);
    const id = w.ok ? w.meta.id : "";
    const m = store.rename(id, "  Cells (revision)\u0007 ");
    expect(m?.title).toBe("Cells (revision)");
    expect(m?.version).toBe(1);
    expect(store.read(id)?.content).toMatch(/basic unit/);
    expect(store.rename(id, "   ")).toBeNull();
    expect(store.rename("nope-nope", "x")).toBeNull();
  });
});

describe("Chromium in a small container", () => {
  it("fits the number of tabs to the memory limit", () => {
    expect(maxTabs(768 * 1_048_576, undefined)).toBe(6);
    expect(maxTabs(512 * 1_048_576, undefined)).toBe(3);
    expect(maxTabs(256 * 1_048_576, undefined)).toBe(2);
    expect(maxTabs(4096 * 1_048_576, undefined)).toBe(8);
    expect(maxTabs(null, undefined)).toBe(8);
    expect(maxTabs(768 * 1_048_576, "3")).toBe(3);
    expect(maxTabs(768 * 1_048_576, "99")).toBe(12);
  });
  it("reads cgroup v2 and v1 limits, and treats 'max' as none", () => {
    expect(memoryLimit((p) => (p.endsWith("memory.max") ? "805306368\n" : ""))).toBe(805306368);
    expect(memoryLimit((p) => { if (p.endsWith("memory.max")) return "max"; throw new Error("no v1"); })).toBeNull();
    expect(memoryLimit((p) => { if (p.endsWith("memory.max")) throw new Error("no v2"); return "536870912"; })).toBe(536870912);
    expect(memoryLimit((p) => { if (p.endsWith("memory.max")) throw new Error("no v2"); return "9223372036854771712"; })).toBeNull();
  });
  it("doesn't switch off the sandbox or site isolation", () => {
    expect(CHROMIUM_ARGS.join(" ")).not.toMatch(/no-sandbox|disable-web-security|site-per-process|disable-site-isolation|IsolateOrigins/);
  });
});
