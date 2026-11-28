#!/usr/bin/env node
// Layout check: opens every screen of the web app, as the child and as the parent, at phone, tablet
// and desktop sizes, and looks for content that doesn't span its box properly:
//   - the page scrolls sideways (document wider than the window);
//   - something sticks out past the left or right edge of the window;
//   - text or a block is wider than its own box (a long word, a URL, a table) without scrolling;
//   - a main area (the screen, the message list, the composer, the tab bar) has collapsed to no height;
//   - in chat: the composer isn't fully on screen, or the newest message is hidden behind something.
//
// It needs a running Kith with KITH_DEV_LOGIN=true (the "Try as" buttons) and the web client, e.g.
//   KITH_DEV_LOGIN=true KITH_DESK_TOKEN=dev KITH_DATA_DIR=/tmp/kith-layout npm run dev -w server
//   npm run dev -w client
//   node scripts/layout-check.mjs --url http://localhost:5173 --out /tmp/layout-shots
//
// Options:
//   --url <base>          where the client runs (default http://localhost:5173)
//   --out <dir>           also save a full-window screenshot of every screen there
//   --roles child,parent  which people to check (default both)
//   --sizes 390x844,...   which window sizes (default: the list below)
//   --only /,/study       only these child paths
//   --json                print the findings as JSON
// Chromium: Playwright's own (npx playwright-core install chromium), or set CHROMIUM_PATH.
// Exit code 1 when anything is found, so it can run in CI.

import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright-core")); }
catch { ({ chromium } = require(new URL("../desk/node_modules/playwright-core", import.meta.url).pathname)); }

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const BASE = arg("url", "http://localhost:5173").replace(/\/$/, "");
const OUT = arg("out", "");
const ROLES = arg("roles", "child,parent").split(",");
const SIZES = arg("sizes", "360x740,390x844,844x390,768x1024,1100x800,1440x900,1920x1080").split(",").map((s) => {
  const [w, h] = s.split("x").map(Number);
  return { w, h, name: s };
});
const ONLY = arg("only", "");
const JSON_OUT = process.argv.includes("--json");

const CHILD_PATHS = [
  "/", "/study", "/languages", "/create", "/stories", "/art", "/oc", "/my-pip", "/pip",
  "/settings", "/me", "/memory", "/shared", "/google", "/notifications", "/connectors", "/help",
].filter((p) => !ONLY || ONLY.split(",").includes(p));
// Extra child states: things that open over a screen.
const CHILD_STATES = ONLY ? [] : [
  { name: "side-chats", path: "/", open: async (page) => { await page.getByRole("button", { name: /side chats/i }).first().click(); } },
  { name: "profile", path: "/", open: async (page) => { await page.getByRole("button", { name: /profile/i }).first().click(); } },
  // The oldest messages: the header's hanging picture must sit above them, not over them.
  { name: "chat-top", path: "/", keepScroll: true, top: true, open: async (page) => {
    await page.evaluate(() => { const m = document.querySelector(".messages"); if (m) m.scrollTop = 0; });
  } },
  // The on-screen keyboard (as Android and the app's own --app-height do it): the window gets shorter,
  // and the composer and the newest message must stay in view on their own. The size goes back afterwards.
  { name: "keyboard", path: "/", keepScroll: true, open: async (page) => {
    await page.locator(".composer textarea").focus();
    const v = page.viewportSize();
    await page.setViewportSize({ width: v.width, height: Math.round(v.height * 0.58) });
    page.restoreSize = v;
  } },
  { name: "grown-up", path: "/", open: async (page) => { await page.getByRole("button", { name: /grown-up\?/i }).first().click(); } },
  // Last, as it changes the open chat: the newest side chat (an empty chat, perhaps with a long title).
  { name: "side-chat", path: "/", open: async (page) => {
    const docked = page.locator(".chatsdock .threadpick:visible");
    if (!(await docked.count())) { await page.getByRole("button", { name: /side chats/i }).first().click(); await page.waitForTimeout(500); }
    const picks = page.locator(".chatsdock .threadpick:visible, .drawer.open .threadpick:visible");
    await picks.nth(1).waitFor({ timeout: 5000 });
    await picks.nth(1).click();
  } },
];
const PARENT_TABS = ["Overview", "Reports", "Desk", "Connectors", "Skills", "Settings", "Help"];

/** Runs in the page: returns a list of problems. */
function inspect(atBottom = true) {
  const vw = window.innerWidth, vh = window.innerHeight;
  const out = [];
  const label = (el) => {
    let s = el.tagName.toLowerCase();
    if (el.id) s += `#${el.id}`;
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3) : [];
    if (cls.length) s += `.${cls.join(".")}`;
    const p = el.parentElement;
    if (p && p !== document.body) {
      const pc = typeof p.className === "string" ? p.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".") : "";
      s = `${p.tagName.toLowerCase()}${pc ? "." + pc : ""} > ${s}`;
    }
    return s;
  };
  const hidden = (el) => {
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return true;
      if (e.hasAttribute("inert") || e.getAttribute("aria-hidden") === "true" || e.hidden) return true;
      if (e.tagName === "DIALOG" && !e.open) return true;
    }
    return false;
  };
  // Clipped or scrolled by an ancestor that is itself on screen: the overflow is contained.
  const contained = (el, axis) => {
    for (let e = el.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e);
      const ov = axis === "x" ? cs.overflowX : cs.overflowY;
      if (ov !== "visible") {
        const r = e.getBoundingClientRect();
        return axis === "x" ? r.left >= -1 && r.right <= vw + 1 : r.top >= -1 && r.bottom <= vh + 1;
      }
      if (cs.position === "fixed") {
        // A closed drawer or panel parked off screen on purpose.
        const r = e.getBoundingClientRect();
        if (r.left >= vw - 1 || r.right <= 1) return true;
      }
    }
    return false;
  };
  const se = document.scrollingElement || document.documentElement;
  if (se.scrollWidth > vw + 1) out.push({ kind: "page-scrolls-sideways", detail: `document is ${se.scrollWidth}px wide in a ${vw}px window` });
  const all = [...document.body.querySelectorAll("*")];
  const overflowing = [];
  for (const el of all) {
    if (el.closest("svg") && el.tagName !== "svg") continue;
    if (["SCRIPT", "STYLE", "OPTION", "BR"].includes(el.tagName)) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if ((r.right > vw + 1 || r.left < -1) && !hidden(el) && !contained(el, "x")) {
      out.push({ kind: "off-screen", el: label(el), detail: `x ${Math.round(r.left)}..${Math.round(r.right)} in a ${vw}px window` });
    }
    const cs = getComputedStyle(el);
    if (cs.display !== "inline" && cs.overflowX === "visible" && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2 && !["svg", "canvas"].includes(el.tagName.toLowerCase()) && !hidden(el)) {
      overflowing.push(el);
    }
  }
  // Only the innermost box whose content is too wide (its ancestors overflow because of it).
  for (const el of overflowing) {
    if (overflowing.some((o) => o !== el && el.contains(o))) continue;
    out.push({ kind: "content-wider-than-box", el: label(el), detail: `content ${el.scrollWidth}px in a ${el.clientWidth}px box` });
  }
  for (const sel of [".main", ".main > .screen", ".messages", ".composer", ".tabbar", ".phead", ".sidebar", ".deskaside"]) {
    for (const el of document.querySelectorAll(sel)) {
      if (hidden(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.height < 1 || r.width < 1) out.push({ kind: "collapsed", el: label(el), detail: `${Math.round(r.width)}×${Math.round(r.height)}` });
    }
  }
  // Chat: the composer is fully on screen and the newest message can be seen above it. Skipped while
  // something meant to cover the page is open (a sheet, the side-chats drawer, the phone profile).
  // (On a computer the profile panel sits beside the chat instead, so the chat is still checked.)
  const modalCovers = [...document.querySelectorAll("dialog[open], .drawer.open, .profilepanel.open, .scrim, .deskmodal")]
    .some((m) => !m.classList.contains("profilepanel") || getComputedStyle(m).position === "fixed");
  const composer = document.querySelector(".composer");
  const list = document.querySelector(".messages");
  if (composer && !hidden(composer) && list && !modalCovers) {
    const c = composer.getBoundingClientRect();
    if (c.bottom > vh + 1 || c.top < 0) out.push({ kind: "composer-off-screen", el: label(composer), detail: `y ${Math.round(c.top)}..${Math.round(c.bottom)} in a ${vh}px window` });
    const field = composer.querySelector("textarea");
    if (field) {
      const f = field.getBoundingClientRect();
      const hit = document.elementFromPoint(f.left + f.width / 2, f.top + f.height / 2);
      if (hit && !composer.contains(hit)) out.push({ kind: "composer-covered", el: label(field), detail: `covered by ${label(hit)}` });
    }
    const bubbles = [...list.querySelectorAll(".bubble")];
    const last = atBottom ? bubbles[bubbles.length - 1] : null;
    if (last) {
      const b = last.getBoundingClientRect();
      const y = Math.min(b.bottom - 4, c.top - 4);
      const x = b.left + Math.min(20, b.width / 2);
      const hit = document.elementFromPoint(x, y);
      if (b.bottom > c.top + 1) out.push({ kind: "newest-message-under-composer", el: label(last), detail: `bubble ends at ${Math.round(b.bottom)}, composer starts at ${Math.round(c.top)}` });
      else if (hit && !last.contains(hit) && !list.contains(hit)) out.push({ kind: "newest-message-covered", el: label(last), detail: `covered by ${label(hit)}` });
    }
    // Anything floating over the message list (positioned outside it, and on top where it overlaps).
    const lr = list.getBoundingClientRect();
    const top = Math.max(lr.top, 0), bottom = Math.min(lr.bottom, vh);
    const seen = new Set();
    for (const el of document.body.querySelectorAll("*")) {
      if (list.contains(el) || el.contains(list) || hidden(el)) continue;
      const pos = getComputedStyle(el).position;
      if (pos !== "absolute" && pos !== "fixed" && pos !== "sticky") continue;
      const r = el.getBoundingClientRect();
      const ix = Math.min(r.right, lr.right) - Math.max(r.left, lr.left);
      const iy = Math.min(r.bottom, bottom) - Math.max(r.top, top);
      if (ix < 8 || iy < 8) continue;
      const cx = Math.max(r.left, lr.left) + ix / 2, cy = Math.max(r.top, top) + iy / 2;
      const hit = document.elementFromPoint(cx, cy);
      if (!hit || !el.contains(hit)) continue;
      // Only when it's over something in the chat, not the list's empty padding.
      const overContent = [...list.querySelectorAll(".bubble, .notice, .daymark, .reportcard, .filecard, .charcard, .msgactions, .cmdcard")].some((c) => {
        const q = c.getBoundingClientRect();
        return Math.min(q.right, r.right) - Math.max(q.left, r.left) > 4 && Math.min(q.bottom, r.bottom) - Math.max(q.top, r.top) > 4;
      });
      if (!overContent) continue;
      const outer = [...seen].find((s) => s.contains(el));
      if (outer) continue;
      seen.add(el);
      out.push({ kind: "covers-chat", el: label(el), detail: `${Math.round(ix)}×${Math.round(iy)}px over the messages` });
    }
  }
  return out;
}

async function settle(page) {
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(900);
}

/** Scrolls the message list to the bottom (as the app does when it opens) before checking. */
async function toBottom(page) {
  await page.evaluate(() => { const m = document.querySelector(".messages"); if (m) m.scrollTop = m.scrollHeight; });
  await page.waitForTimeout(150);
}

async function main() {
  if (OUT) mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const findings = [];
  const check = async (page, role, size, screen, opts = {}) => {
    if (!opts.keepScroll) await toBottom(page);
    const issues = await page.evaluate(inspect, !opts.top);
    for (const i of issues) findings.push({ role, size: size.name, screen, ...i });
    if (OUT) await page.screenshot({ path: join(OUT, `${role}_${screen.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "chat"}_${size.name}.png`) });
  };
  for (const role of ROLES) {
    for (const size of SIZES) {
      const phone = size.w < 768 || size.h < 500;
      const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1, reducedMotion: "reduce" });
      const page = await ctx.newPage();
      await page.goto(`${BASE}/auth/dev?role=${role}`);
      await settle(page);
      if (role === "child") {
        // First run: finish the welcome wizard through the API so every screen can be reached.
        await page.evaluate(async () => {
          const me = await (await fetch("/api/me")).json();
          if (!me.profile?.setupDone) {
            await fetch("/api/profile", { method: "PUT", headers: { "Content-Type": "application/json", "X-Kith": "1" }, body: JSON.stringify({ ...me.profile, name: me.profile.name || "Pip", look: me.profile.look || me.looks?.[0], setupDone: true }) });
          }
        });
        for (const p of CHILD_PATHS) {
          try { await page.goto(`${BASE}${p}`); await settle(page); await check(page, role, size, p); }
          catch (e) { findings.push({ role, size: size.name, screen: p, kind: "could-not-open", detail: String(e.message).split("\n")[0] }); }
        }
        for (const s of CHILD_STATES) {
          await page.goto(`${BASE}${s.path}`);
          await settle(page);
          try { await s.open(page); await page.waitForTimeout(600); await check(page, role, size, s.name, s); }
          catch (e) { findings.push({ role, size: size.name, screen: s.name, kind: "could-not-open", detail: String(e.message).split("\n")[0] }); }
          finally { if (page.restoreSize) { await page.setViewportSize(page.restoreSize); page.restoreSize = undefined; } }
        }
      } else {
        await page.goto(`${BASE}/parent`);
        await settle(page);
        for (const t of PARENT_TABS) {
          try {
            const btn = page.locator(`.sidebar .navbtn:visible, .ptabs .chip:visible, [role=tab]:visible`).filter({ hasText: new RegExp(`^${t}|${t}$`, "i") }).first();
            await btn.click({ timeout: 3000 });
            await page.waitForTimeout(700);
            await check(page, role, size, `parent-${t.toLowerCase()}`);
          } catch (e) { findings.push({ role, size: size.name, screen: `parent-${t}`, kind: "could-not-open", detail: String(e.message).split("\n")[0] }); }
        }
      }
      await ctx.close();
    }
  }
  await browser.close();
  if (JSON_OUT) console.log(JSON.stringify(findings, null, 2));
  else if (!findings.length) console.log("Layout check: nothing found.");
  else for (const f of findings) console.log(`${f.role.padEnd(6)} ${f.size.padEnd(9)} ${f.screen.padEnd(18)} ${f.kind}: ${f.el ? f.el + " · " : ""}${f.detail}`);
  process.exit(findings.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
