// Measures the desk browser's live view end to end, at the desk's HTTP edge (what the Kith server
// sees), so the old screenshot polling and the new screencast stream can be compared on one machine.
//
//   npx tsx desk/bench/stream-bench.ts poll     # the old way: GET /browser/live every second, POST /browser/action
//   npx tsx desk/bench/stream-bench.ts stream   # the new way: GET /browser/stream, POST /browser/input
//   npx tsx desk/bench/stream-bench.ts pipeline # Chromium alone: screenshot loop vs screencast on an animated page
//
// It starts its own desk (a temporary folder, no egress proxy: only the desk's own homepage is used,
// so nothing leaves the machine) and samples the CPU and memory of the desk and its Chromium.

import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const mode = process.argv[2] ?? "poll";
const PORT = 18790 + Math.floor(Math.random() * 500);
const TOKEN = "bench-token";
const BASE = `http://127.0.0.1:${PORT}`;
const H = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : NaN; };
const r1 = (n: number) => Math.round(n * 10) / 10;

// ── CPU and memory of a process tree (ps works on macOS and Linux) ────────────────────────────
function tree(root: number) {
  const out = execFileSync("ps", ["-A", "-o", "pid=,ppid=,rss=,time="], { encoding: "utf8" });
  const rows = out.trim().split("\n").map((l) => l.trim().split(/\s+/)).map(([pid, ppid, rss, time]) => ({ pid: +pid, ppid: +ppid, rss: +rss, cpu: cpuSecs(time) }));
  const keep = new Set([root]);
  for (let changed = true; changed;) { changed = false; for (const r of rows) if (!keep.has(r.pid) && keep.has(r.ppid)) { keep.add(r.pid); changed = true; } }
  const mine = rows.filter((r) => keep.has(r.pid));
  return { rssMb: mine.reduce((t, r) => t + r.rss, 0) / 1024, cpu: mine.reduce((t, r) => t + r.cpu, 0), procs: mine.length };
}
function cpuSecs(t: string) {
  // [[dd-]hh:]mm:ss[.xx]
  const [d, rest] = t.includes("-") ? t.split("-") : ["0", t];
  const parts = rest.split(":").map(Number);
  while (parts.length < 3) parts.unshift(0);
  return +d * 86400 + parts[0] * 3600 + parts[1] * 60 + parts[2];
}
async function sampled<T>(root: number, fn: () => Promise<T>) {
  const a = tree(root), t0 = Date.now();
  let peak = a.rssMb;
  const timer = setInterval(() => { peak = Math.max(peak, tree(root).rssMb); }, 500);
  const result = await fn();
  clearInterval(timer);
  const b = tree(root);
  const secs = (Date.now() - t0) / 1000;
  return { result, cpuPct: r1(((b.cpu - a.cpu) / secs) * 100), rssMb: r1(b.rssMb), peakMb: r1(Math.max(peak, b.rssMb)), procs: b.procs };
}

// ── The desk under test ───────────────────────────────────────────────────────────────────────
async function startDesk() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kith-bench-"));
  const tsx = path.resolve(import.meta.dirname, "../../node_modules/.bin/tsx");
  const p = spawn(tsx, [path.resolve(import.meta.dirname, "../src/index.ts")], {
    env: { ...process.env, DESK_PORT: String(PORT), KITH_DESK_TOKEN: TOKEN, DESK_DIR: dir, DESK_EGRESS_PROXY: "http://127.0.0.1:9", DESK_BROWSER_IDLE_MINUTES: "10" },
    stdio: ["ignore", "inherit", "inherit"],
  });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/health")).ok) break; } catch { /* not yet */ } await sleep(100); }
  return { pid: p.pid!, stop: () => { p.kill("SIGTERM"); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const post = (p: string, body: unknown) => fetch(BASE + p, { method: "POST", headers: H, body: JSON.stringify(body) });
const rules = { mode: "blocklist", sites: ["en.wikipedia.org"], assetHosts: [] };

// The homepage's search box is near the top middle; typing into it changes the picture.
const BOX = { x: 640, y: 300 };

async function pollMode(pid: number) {
  await post("/browser/takeover", { who: "bench", rules, name: "Pip" });
  // Watching a quiet page for 10 s, the way the old client did: GET /browser/live every second.
  const idle = await sampled(pid, async () => {
    let bytes = 0, frames = 0, last = ""; const lat: number[] = [];
    const end = Date.now() + 10_000;
    while (Date.now() < end) {
      const t = performance.now();
      const j = await (await fetch(BASE + "/browser/live", { headers: H })).text();
      lat.push(performance.now() - t);
      bytes += j.length;
      const f = (JSON.parse(j) as { frame: string }).frame;
      if (f !== last) { frames++; last = f; }
      await sleep(1000);
    }
    return { kbPerSec: r1(bytes / 1024 / 10), newFramesPerSec: r1(frames / 10), getMs: r1(pct(lat, 50)) };
  });
  // Clicking into the search box: the picture comes back with the action's answer.
  const click: number[] = [];
  for (let i = 0; i < 8; i++) {
    const t = performance.now();
    await post("/browser/action", { type: "click", ...BOX });
    click.push(performance.now() - t);
  }
  // Typing: the old client gathered letters for 160 ms, then sent them; the picture came back with the answer.
  const typing = await sampled(pid, async () => {
    const lat: number[] = [];
    let bytes = 0;
    const end = Date.now() + 10_000;
    while (Date.now() < end) {
      const t = performance.now();
      await sleep(160); // the client's gathering delay
      const r = await post("/browser/action", { type: "type", text: "ab" });
      bytes += (await r.text()).length;
      lat.push(performance.now() - t);
      await post("/browser/action", { type: "key", key: "Backspace" });
      await post("/browser/action", { type: "key", key: "Backspace" });
    }
    return { keyToPictureMsP50: r1(pct(lat, 50)), keyToPictureMsP95: r1(pct(lat, 95)), kbPerSec: r1(bytes / 1024 / 10) };
  });
  // Moving the pointer: the old client sent it at most every 120 ms; others saw it on their next 1 s poll.
  const moves: number[] = [];
  for (let i = 0; i < 20; i++) {
    const t = performance.now();
    await post("/browser/action", { type: "move", x: 300 + i * 10, y: 300 });
    moves.push(performance.now() - t);
  }
  return { idle, clickMsP50: r1(pct(click, 50)), clickMsP95: r1(pct(click, 95)), typing, pointerPostMs: r1(pct(moves, 50)), pointerSeenByOthersMs: "up to 1000 + 120 (poll + send interval)" };
}

/** Reads the desk's stream: [u32 length][payload]; payload[0] 1 = frame ([u16 header length][header JSON][image]), 2 = JSON. */
async function* readStream(body: ReadableStream<Uint8Array>) {
  let buf = Buffer.alloc(0);
  for await (const chunk of body) {
    buf = Buffer.concat([buf, Buffer.from(chunk)]);
    while (buf.length >= 4) {
      const n = buf.readUInt32BE(0);
      if (buf.length < 4 + n) break;
      const p = buf.subarray(4, 4 + n);
      buf = buf.subarray(4 + n);
      if (p[0] === 1) { const hl = p.readUInt16BE(1); yield { kind: "frame" as const, header: JSON.parse(p.subarray(3, 3 + hl).toString()), bytes: p.length }; }
      else yield { kind: "json" as const, msg: JSON.parse(p.subarray(1).toString()), bytes: p.length };
    }
  }
}

async function streamMode(pid: number) {
  await post("/browser/takeover", { who: "bench", rules, name: "Pip" });
  const ctrl = new AbortController();
  const res = await fetch(BASE + "/browser/stream?maxW=1280&maxH=720", { headers: H, signal: ctrl.signal });
  let bytes = 0, frames = 0;
  let waiters: ((t: number) => void)[] = [];
  void (async () => {
    try {
      for await (const m of readStream(res.body!)) {
        bytes += m.bytes;
        if (m.kind === "frame") { frames++; const t = performance.now(); const w = waiters; waiters = []; for (const f of w) f(t); }
      }
    } catch { /* stopped */ }
  })();
  const nextFrame = () => new Promise<number>((r) => waiters.push(r));
  const input = (e: unknown[]) => post("/browser/input", { events: e });
  await sleep(1500);
  // Watching a quiet page for 10 s: frames only come when something changes.
  const idle = await sampled(pid, async () => {
    const b0 = bytes, f0 = frames;
    await sleep(10_000);
    return { kbPerSec: r1((bytes - b0) / 1024 / 10), newFramesPerSec: r1((frames - f0) / 10) };
  });
  const click: number[] = [];
  for (let i = 0; i < 8; i++) {
    // Alternately into the search box and onto the empty page, so every click changes something
    // (the box gains or loses focus).
    const at = i % 2 ? BOX : { x: 120, y: 660 };
    await sleep(600); // let the caret's blink settle into a known state
    const t = performance.now();
    const f = nextFrame();
    await input([{ k: "down", ...at, b: 0, n: 1 }, { k: "up", ...at, b: 0, n: 1 }]);
    const got = await Promise.race([f, sleep(1500).then(() => NaN)]);
    if (!Number.isNaN(got)) click.push(got - t);
    await sleep(150);
  }
  const typing = await sampled(pid, async () => {
    const lat: number[] = [];
    const b0 = bytes, f0 = frames;
    const end = Date.now() + 10_000;
    let i = 0;
    while (Date.now() < end) {
      const t = performance.now();
      const f = nextFrame();
      await input([i++ % 2 ? { k: "key", key: "Backspace" } : { k: "text", text: "a" }]);
      const got = await Promise.race([f, sleep(1500).then(() => NaN)]);
      if (!Number.isNaN(got)) lat.push(got - t);
      await sleep(100); // about ten keys a second
    }
    return { keyToPictureMsP50: r1(pct(lat, 50)), keyToPictureMsP95: r1(pct(lat, 95)), framesPerSec: r1((frames - f0) / 10), kbPerSec: r1((bytes - b0) / 1024 / 10) };
  });
  // Pointer: everyone watching gets it as a small cursor message, not a picture.
  const moves: number[] = [];
  for (let i = 0; i < 20; i++) {
    const t = performance.now();
    await input([{ k: "move", x: 300 + i * 10, y: 300 }]);
    moves.push(performance.now() - t);
  }
  ctrl.abort();
  return { idle, clickMsP50: r1(pct(click, 50)), clickMsP95: r1(pct(click, 95)), typing, pointerPostMs: r1(pct(moves, 50)) };
}

async function pipeline() {
  const { chromium } = await import("playwright-core");
  const b = await chromium.launch({ headless: true });
  const page = await b.newPage({ viewport: { width: 1280, height: 720 } });
  // A page that changes every frame (a moving block over some text), like a video or an animation.
  await page.setContent(`<body style="margin:0;font:18px system-ui"><div id=b style="position:absolute;width:200px;height:200px;background:linear-gradient(45deg,#d9a3e0,#f59646)"></div>${"<p>Cells are the basic unit of life. ".repeat(60)}</p><script>let t=0;(function f(){t++;b.style.transform='translate('+(400+300*Math.sin(t/20))+'px,'+(200+150*Math.cos(t/30))+'px)';requestAnimationFrame(f)})()</script></body>`);
  const pid = (b as unknown as { process?: () => { pid: number } }).process?.()?.pid;
  const shots = await sampled(pid ?? process.pid, async () => {
    const t0 = Date.now(); let n = 0, bytes = 0; const ms: number[] = [];
    while (Date.now() - t0 < 5000) { const t = performance.now(); const s = await page.screenshot({ type: "jpeg", quality: 55 }); ms.push(performance.now() - t); n++; bytes += Math.ceil(s.length / 3) * 4; }
    return { fps: r1(n / 5), kbPerFrame: r1(bytes / n / 1024), msPerShotP50: r1(pct(ms, 50)) };
  });
  const cdp = await page.context().newCDPSession(page);
  const cast = async (quality: number, maxWidth: number, maxHeight: number) => sampled(pid ?? process.pid, async () => {
    let n = 0, bytes = 0;
    cdp.on("Page.screencastFrame", (f: { data: string; sessionId: number }) => { n++; bytes += Buffer.byteLength(f.data, "base64"); void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => undefined); });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality, maxWidth, maxHeight, everyNthFrame: 1 });
    await sleep(5000);
    await cdp.send("Page.stopScreencast");
    cdp.removeAllListeners("Page.screencastFrame");
    return { fps: r1(n / 5), kbPerFrame: r1(bytes / Math.max(1, n) / 1024), kbPerSec: r1(bytes / 1024 / 5) };
  });
  const castHigh = await cast(70, 1280, 720);
  const castPhone = await cast(55, 854, 480);
  await b.close();
  return { screenshotLoop: shots, screencast1280q70: castHigh, screencast854q55: castPhone };
}

const main = async () => {
  if (mode === "pipeline") { console.log(JSON.stringify(await pipeline(), null, 2)); return; }
  const desk = await startDesk();
  try {
    const out = mode === "stream" ? await streamMode(desk.pid) : await pollMode(desk.pid);
    console.log(JSON.stringify({ mode, ...out }, null, 2));
  } finally { desk.stop(); }
};
void main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
