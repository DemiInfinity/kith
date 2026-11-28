import { describe, expect, it } from "vitest";
import { addressFor, decodeFrame, fitRect, queueInput, streamUrl, toPage } from "../src/desktop/protocol";
import { clampWin, empty, NARROW, parseLayout, reduce, stacked, toLayout, type WM } from "../src/desktop/wm";

const B = { w: 1200, h: 700 };
const open = (s: WM, app: "browser" | "files" | "todo" | "item", item?: string) => reduce(s, { type: "open", app, item, bounds: B });

describe("the window manager", () => {
  it("opens apps once each, items once per item, and focuses the newest", () => {
    let s = open(empty, "browser");
    s = open(s, "files");
    s = open(s, "browser"); // already open: just brought forward
    s = open(s, "item", "cell-quiz");
    s = open(s, "item", "poster");
    expect(s.windows.map((w) => w.id)).toEqual(["browser", "files", "item:cell-quiz", "item:poster"]);
    expect(s.focused).toBe("item:poster");
    expect(stacked(s).at(-1)!.id).toBe("item:poster");
  });
  it("stacks by focus, and keeps z small", () => {
    let s = open(open(open(empty, "browser"), "files"), "todo");
    for (let i = 0; i < 50; i++) s = reduce(s, { type: "focus", id: i % 2 ? "browser" : "files" });
    expect(Math.max(...s.windows.map((w) => w.z))).toBe(3);
    expect(stacked(s).map((w) => w.id)).toEqual(["todo", "files", "browser"]); // the last focus (i = 49) was the browser
  });
  it("minimises to the taskbar and passes focus on; restoring brings it back on top", () => {
    let s = open(open(empty, "browser"), "files");
    s = reduce(s, { type: "minimise", id: "files" });
    expect(s.windows.find((w) => w.id === "files")!.state).toBe("min");
    expect(s.focused).toBe("browser");
    s = reduce(s, { type: "restore", id: "files" });
    expect(s.focused).toBe("files");
    expect(s.windows.find((w) => w.id === "files")!.state).toBe("normal");
  });
  it("maximises and restores, and doesn't move a maximised window", () => {
    let s = open(empty, "files");
    const before = s.windows[0];
    s = reduce(s, { type: "toggleMax", id: "files" });
    s = reduce(s, { type: "move", id: "files", x: 400, y: 400, bounds: B });
    expect(s.windows[0]).toMatchObject({ state: "max", x: before.x, y: before.y });
    s = reduce(s, { type: "toggleMax", id: "files" });
    expect(s.windows[0].state).toBe("normal");
  });
  it("keeps windows on the desktop with the title bar reachable, and at least the minimum size", () => {
    const w = clampWin({ id: "a", app: "files", x: -5000, y: -50, w: 10, h: 10, z: 1, state: "normal" }, B);
    expect(w.x).toBe(-(w.w - 80));
    expect(w.y).toBe(0);
    expect(w.w).toBeGreaterThanOrEqual(280);
    const far = clampWin({ ...w, x: 9999, y: 9999 }, B);
    expect(far.x).toBe(B.w - 80);
    expect(far.y).toBe(B.h - 36);
    let s = open(empty, "files");
    s = reduce(s, { type: "resize", id: "files", w: 5000, h: 5000, bounds: B });
    expect(s.windows[0].w).toBeLessThanOrEqual(B.w);
  });
  it("on a phone-sized desktop, windows open filling the screen", () => {
    const s = reduce(empty, { type: "open", app: "files", bounds: { w: NARROW - 1, h: 700 } });
    expect(s.windows[0].state).toBe("max");
  });
  it("closes, and drops windows whose item is gone", () => {
    let s = open(open(open(empty, "browser"), "item", "a"), "item", "b");
    s = reduce(s, { type: "close", id: "item:b" });
    expect(s.focused).toBe("item:a");
    s = reduce(s, { type: "keep", ids: (id) => id !== "item:a" });
    expect(s.windows.map((w) => w.id)).toEqual(["browser"]);
    expect(s.focused).toBe("browser");
  });
  it("saves and loads a layout, ignoring anything odd", () => {
    const s = open(open(empty, "browser"), "item", "a");
    const back = reduce(empty, { type: "load", layout: JSON.parse(JSON.stringify(toLayout(s))), bounds: B });
    expect(back.windows).toEqual(s.windows);
    expect(back.focused).toBe("item:a");
    expect(parseLayout({ v: 2, windows: [] })).toBeNull();
    const odd = parseLayout({ v: 1, windows: [{ id: "x", app: "shell", x: 0, y: 0, w: 1, h: 1, z: 1 }, { id: "i", app: "item", x: 0, y: 0, w: 300, h: 300, z: 1 }, { id: "f", app: "files", x: 0, y: 0, w: 300, h: 300, z: 1, state: "weird" }] });
    expect(odd!.windows.map((w) => [w.id, w.state])).toEqual([["f", "normal"]]);
  });
});

describe("the live-desktop protocol", () => {
  it("decodes a picture message", () => {
    const header = new TextEncoder().encode(JSON.stringify({ seq: 7, ts: 1, fmt: "jpeg", vw: 1280, vh: 720, tab: 0 }));
    const msg = new Uint8Array(3 + header.length + 3);
    msg[0] = 1; msg[1] = header.length >> 8; msg[2] = header.length & 255;
    msg.set(header, 3);
    msg.set([0xff, 0xd8, 9], 3 + header.length);
    const f = decodeFrame(msg.buffer)!;
    expect(f.header.seq).toBe(7);
    expect([...f.image]).toEqual([0xff, 0xd8, 9]);
    expect(decodeFrame(new Uint8Array([2, 0, 0]))).toBeNull();
    expect(decodeFrame(new Uint8Array([1, 0, 50, 1]))).toBeNull();
  });
  it("builds the stream address from the page or the API base", () => {
    expect(streamUrl("", { protocol: "https:", host: "kith.home" }, null)).toBe("wss://kith.home/api/desk/stream?v=1");
    expect(streamUrl("http://192.168.1.5:8787", { protocol: "file:", host: "" }, "child")).toBe("ws://192.168.1.5:8787/api/desk/stream?v=1&app=child");
  });
  it("maps a point on the picture to the page, inside the page", () => {
    const r = { left: 100, top: 50, width: 640, height: 360 };
    expect(toPage(420, 230, r, { w: 1280, h: 720 })).toEqual({ x: 640, y: 360 });
    expect(toPage(0, 0, r, { w: 1280, h: 720 })).toEqual({ x: 0, y: 0 });
    expect(toPage(5000, 5000, r, { w: 1280, h: 720 })).toEqual({ x: 1279, y: 719 });
    expect(fitRect({ width: 800, height: 800 }, { w: 1280, h: 720 })).toEqual({ left: 0, top: 175, width: 800, height: 450 });
  });
  it("merges moves, adds up wheel turns and joins typing, keeping order", () => {
    let q = queueInput([], { k: "move", x: 1, y: 1 });
    q = queueInput(q, { k: "move", x: 2, y: 2 });
    q = queueInput(q, { k: "wheel", x: 2, y: 2, dx: 0, dy: 10 });
    q = queueInput(q, { k: "wheel", x: 2, y: 2, dx: 0, dy: 15 });
    q = queueInput(q, { k: "text", text: "ce" });
    q = queueInput(q, { k: "text", text: "lls" });
    q = queueInput(q, { k: "key", key: "Enter" });
    expect(q).toEqual([{ k: "move", x: 2, y: 2 }, { k: "wheel", x: 2, y: 2, dx: 0, dy: 25 }, { k: "text", text: "cells" }, { k: "key", key: "Enter" }]);
  });
  it("turns what's typed in the address bar into an address or a safe search", () => {
    expect(addressFor("https://en.wikipedia.org/wiki/Cell")).toBe("https://en.wikipedia.org/wiki/Cell");
    expect(addressFor("bbc.co.uk/bitesize")).toBe("https://bbc.co.uk/bitesize");
    expect(addressFor("how do cells divide")).toMatch(/^https:\/\/www\.bing\.com\/search\?adlt=strict.*q=how%20do%20cells%20divide$/);
  });
});
