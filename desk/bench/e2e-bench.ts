// End to end through the Kith server, the way the apps use it: a child and a parent signed in
// (dev sign-in), the old way (POST /api/desk/browser/action, GET /api/desk/browser every second)
// and the new way (one WebSocket each at /api/desk/stream). Needs a running server, desk and egress:
//   KITH=http://127.0.0.1:18787 npx tsx desk/bench/e2e-bench.ts [old|new]
// The server must have KITH_DEV_LOGIN=true (local testing only).

import WebSocket from "ws";

const KITH = process.env.KITH ?? "http://127.0.0.1:18787";
const mode = process.argv[2] ?? "new";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] * 10) / 10 : NaN; };

async function signIn(role: "child" | "parent") {
  const r = await fetch(`${KITH}/auth/dev?role=${role}`, { redirect: "manual" });
  const c = r.headers.getSetCookie().find((x) => x.startsWith("kith_sid="))!;
  return c.split(";")[0];
}
const api = (cookie: string, path: string, body?: unknown) => fetch(KITH + path, {
  method: body === undefined ? "GET" : "POST", headers: { Cookie: cookie, "X-Kith": "1", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
  body: body === undefined ? undefined : JSON.stringify(body),
});

function connect(cookie: string) {
  const ws = new WebSocket(`${KITH.replace(/^http/, "ws")}/api/desk/stream?v=1`, { headers: { Cookie: cookie, Origin: KITH } });
  let bytes = 0, frames = 0;
  const waiters: ((t: number) => void)[] = [];
  const msgs: Record<string, unknown>[] = [];
  ws.on("message", (d: Buffer, binary: boolean) => {
    bytes += d.length;
    if (binary) {
      frames++;
      const hl = d.readUInt16BE(1);
      const seq = JSON.parse(d.subarray(3, 3 + hl).toString()).seq;
      ws.send(JSON.stringify({ t: "ack", seq }));
      const t = performance.now();
      for (const w of waiters.splice(0)) w(t);
    } else msgs.push(JSON.parse(d.toString()));
  });
  return {
    ws, msgs, open: new Promise((r) => ws.once("open", r)),
    send: (m: unknown) => ws.send(JSON.stringify(m)),
    nextFrame: () => new Promise<number>((r) => waiters.push(r)),
    stats: () => ({ bytes, frames }),
  };
}

async function oldWay(kid: string, mum: string) {
  await api(kid, "/api/desk/browser/takeover", {});
  // Mum watches the way the old desk page did: GET /api/desk/browser every second.
  let mumBytes = 0, mumFrames = 0, last = "", watching = true;
  const watcher = (async () => {
    while (watching) {
      const j = await (await api(mum, "/api/desk/browser")).text();
      mumBytes += j.length;
      const f = (JSON.parse(j) as { live?: { frame?: string } }).live?.frame ?? "";
      if (f && f !== last) { mumFrames++; last = f; }
      await sleep(1000);
    }
  })();
  const lat: number[] = [];
  const t0 = performance.now();
  const end = Date.now() + 15_000;
  let i = 0;
  while (Date.now() < end) {
    const t = performance.now();
    await sleep(160); // the old client's typing gather
    await api(kid, "/api/desk/browser/action", i++ % 2 ? { type: "key", key: "Backspace" } : { type: "type", text: "a" });
    lat.push(performance.now() - t);
    await sleep(100);
  }
  watching = false;
  await watcher;
  const secs = (performance.now() - t0) / 1000;
  await api(kid, "/api/desk/browser/release", {});
  return { driverKeyToPictureMs: { p50: pct(lat, 50), p95: pct(lat, 95) }, watcher: { framesPerSec: Math.round((mumFrames / secs) * 10) / 10, kbPerSec: Math.round(mumBytes / 1024 / secs), seesChangesWithinMs: "up to ~1000 after the driver" } };
}

async function newWay(kid: string, mum: string) {
  const a = connect(kid), b = connect(mum);
  await Promise.all([a.open, b.open]);
  a.send({ t: "watch", maxW: 1280, maxH: 720 });
  b.send({ t: "watch", maxW: 1280, maxH: 720 });
  a.send({ t: "takeover" });
  await sleep(2500);
  // Click into the search box first (Pip's homepage).
  a.send({ t: "in", e: [{ k: "down", x: 600, y: 387, b: 0, n: 1 }, { k: "up", x: 600, y: 387, b: 0, n: 1 }] });
  await sleep(500);
  const latA: number[] = [], latB: number[] = [];
  const s0 = b.stats(), t0 = performance.now();
  const end = Date.now() + 15_000;
  let i = 0;
  while (Date.now() < end) {
    const t = performance.now();
    const fa = a.nextFrame(), fb = b.nextFrame();
    a.send({ t: "in", e: [i++ % 2 ? { k: "key", key: "Backspace" } : { k: "text", text: "a" }] });
    const [ta, tb] = await Promise.all([Promise.race([fa, sleep(1500).then(() => NaN)]), Promise.race([fb, sleep(1500).then(() => NaN)])]);
    if (!Number.isNaN(ta)) latA.push(ta - t);
    if (!Number.isNaN(tb)) latB.push(tb - t);
    await sleep(100);
  }
  const secs = (performance.now() - t0) / 1000, s1 = b.stats();
  // The pointer: everyone sees it as a tiny message.
  const curLat: number[] = [];
  for (let k = 0; k < 20; k++) {
    const t = performance.now();
    const seen = new Promise<number>((r) => { const h = (d: Buffer, bin: boolean) => { if (!bin && JSON.parse(d.toString()).t === "cursor") { b.ws.off("message", h); r(performance.now()); } }; b.ws.on("message", h); });
    a.send({ t: "in", e: [{ k: "move", x: 200 + k * 13, y: 400 }] });
    const got = await Promise.race([seen, sleep(1000).then(() => NaN)]);
    if (!Number.isNaN(got)) curLat.push(got - t);
    await sleep(60);
  }
  a.send({ t: "release" });
  await sleep(300);
  a.ws.close(); b.ws.close();
  return {
    driverKeyToPictureMs: { p50: pct(latA, 50), p95: pct(latA, 95) },
    watcherKeyToPictureMs: { p50: pct(latB, 50), p95: pct(latB, 95) },
    watcher: { framesPerSec: Math.round(((s1.frames - s0.frames) / secs) * 10) / 10, kbPerSec: Math.round((s1.bytes - s0.bytes) / 1024 / secs) },
    pointerSeenByOtherMs: { p50: pct(curLat, 50), p95: pct(curLat, 95) },
    totals: { a: a.stats(), b: b.stats() }, errors: a.msgs.filter((m) => m.t === "error").slice(0, 3),
  };
}

const main = async () => {
  const kid = await signIn("child"), mum = await signIn("parent");
  console.log(JSON.stringify({ mode, ...(mode === "old" ? await oldWay(kid, mum) : await newWay(kid, mum)) }, null, 2));
};
void main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
