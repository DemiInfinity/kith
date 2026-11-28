#!/usr/bin/env node
// Screenshots of the web app, for side-by-side parity checks with the desktop app
// (docs/desktop.md › Keeping parity). Headless Chromium (playwright-core), dev sign-in.
//
//   node desktop/tools/web-shot.mjs <server> <out-dir> [--role child|parent] [--width 1440 --height 900] path=name …
//   node desktop/tools/web-shot.mjs http://127.0.0.1:8898 /tmp/shots /=chat /study=study
//
// The server must run with KITH_DEV_LOGIN=true and serve the built client (npm run build -w client).
// The window size matches the desktop app's default (1440×900 logical, 2× pixels), so the two
// pictures line up.

import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const role = opt("role", "child");
const width = Number(opt("width", 1440));
const height = Number(opt("height", 900));
const [server, out, ...shots] = args;
if (!server || !out || !shots.length) {
  console.error("usage: web-shot.mjs <server> <out-dir> [--role child|parent] path=name …");
  process.exit(2);
}
fs.mkdirSync(out, { recursive: true });
// playwright-core's own browser if it's installed; otherwise KITH_CHROME, or Google Chrome.
let browser;
try {
  browser = await chromium.launch();
} catch {
  const exe = process.env.KITH_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  browser = await chromium.launch({ executablePath: exe, headless: true });
}
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: "reduce" });
await page.goto(`${server}/auth/dev?role=${role}`);
for (const s of shots) {
  const [p, name] = s.split("=");
  await page.goto(`${server}${p}`);
  await page.waitForTimeout(1500);
  const file = path.join(out, `${name}.png`);
  await page.screenshot({ path: file });
  console.log(`shot ${file}`);
}
await browser.close();
