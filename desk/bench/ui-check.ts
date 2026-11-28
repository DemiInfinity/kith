// Drives the real web app (a running Kith with dev sign-in) in a headless Chromium: the child opens
// the desk, takes over, searches and opens a page; the parent watches. Saves screenshots to OUT.
//   KITH=http://127.0.0.1:18787 OUT=/tmp/shots npx tsx desk/bench/ui-check.ts
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const KITH = process.env.KITH ?? "http://127.0.0.1:18787";
const OUT = process.env.OUT ?? ".";
fs.mkdirSync(OUT, { recursive: true });
const shot = (p: import("playwright-core").Page, n: string) => p.screenshot({ path: path.join(OUT, `${n}.png`) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const b = await chromium.launch({ headless: true });
const kid = await b.newContext({ viewport: { width: 1400, height: 950 } });
const mum = await b.newContext({ viewport: { width: 1400, height: 950 } });
const k = await kid.newPage(), m = await mum.newPage();
const logs: string[] = [];
k.on("console", (c) => { if (c.type() === "error") logs.push(`kid: ${c.text()}`); });
m.on("console", (c) => { if (c.type() === "error") logs.push(`mum: ${c.text()}`); });
await k.goto(`${KITH}/auth/dev?role=child`);
await m.goto(`${KITH}/auth/dev?role=parent`);
// Skip the first-run setup.
await k.evaluate(() => fetch("/api/profile", { method: "PUT", headers: { "X-Kith": "1", "Content-Type": "application/json" }, body: JSON.stringify({ setupDone: true }) }));
await k.goto(`${KITH}/pip`);
await sleep(2000);
await shot(k, "0-first");
await k.waitForSelector(".kd", { timeout: 20_000 });
await sleep(1500);
await shot(k, "1-desktop");
// Open Files and the to-do from the start menu.
await k.click(".kd-startbtn");
await shot(k, "2-start-menu");
await k.click(".kd-start button:has-text('Files')");
await sleep(400);
await k.click(".kd-startbtn");
await k.click(".kd-start button:has-text('to-do')");
await sleep(400);
await shot(k, "3-windows");
// Bring the browser forward and take over.
await k.click(".kd-task:has-text('browser')");
await k.click(".kb-drive");
await sleep(2500);
const stage = k.locator(".app-browser .kb-screen");
const box = (await stage.boundingBox())!;
// The homepage's search box is in the middle; type into it and search.
await k.mouse.click(box.x + box.width * 0.47, box.y + box.height * 0.537);
await k.keyboard.type("mitosis", { delay: 40 });
await sleep(400);
await shot(k, "4-typing");
await k.fill(".kb-url input", "en.wikipedia.org/wiki/Mitosis");
await k.press(".kb-url input", "Enter");
await sleep(6000);
await shot(k, "5-wikipedia");
await k.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await k.mouse.wheel(0, 800);
await sleep(800);
await shot(k, "6-scrolled");
// The parent's view of the same desk.
await m.goto(`${KITH}/parent`);
await sleep(1500);
const deskTab = m.locator("button:has-text('Desk')").first();
if (await deskTab.count()) await deskTab.click();
await m.waitForSelector(".kd", { timeout: 20_000 }).catch(() => undefined);
await sleep(2500);
await shot(m, "7-parent-watching");
console.log(JSON.stringify({ errors: logs.slice(0, 10) }, null, 2));
await k.click(".kb-drive").catch(() => undefined);
await b.close();
