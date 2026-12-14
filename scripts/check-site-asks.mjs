// Build the server first with npm run build -w server. Run from the repo root. Set CHROMIUM_PATH to use a system Chromium installation.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer } from "vite";

import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../server/dist/db.js";
import { createSession, registerAuth } from "../server/dist/auth.js";
import { registerAsks } from "../server/dist/routes-asks.js";
import { Browser } from "../server/dist/desk/browse.js";
import { config } from "../server/dist/config.js";
import { ASK_TTL_MS } from "../server/dist/desk/asks.js";

const fixture = `
  import { createElement as h } from "react";
  import { createRoot } from "react-dom/client";
  import { BlockedPanel } from "/src/desktop/BlockedPanel.tsx";
  import { AsksCard } from "/src/screens/BrowserRules.tsx";
  const root = createRoot(document.querySelector("#root"));
  window.showAsks = () => root.render(h(AsksCard, { child: "Sam", companion: "Pip" }));
  root.render(h(BlockedPanel, { parentLabel: "Mum", canAskHere: true, onClose() {}, info: {
    url: "https://omegle.com", host: "omegle.com", category: "strangers", label: "Anonymous chat", canAsk: true
  } }));
`;
const data = await mkdtemp(join(tmpdir(), "kith-site-asks-"));
const db = openDb(":memory:");
const backend = Fastify();
config.devLogin = true;
await backend.register(cookie);
registerAuth(backend, db);
const safety = {
  checkInput: async () => ({ level: "none", categories: [], parentSummary: "", steer: "", source: "rules" }),
  checkOutput: async () => ({ ok: true, categories: [], reason: "" }),
};
const desk = { browse: async url => ({ url, title: "Example", text: "An example page." }) };
const policy = new Browser(db, desk, safety, async () => new Response("", { status: 404 }), data);
registerAsks(backend, { db, studio: { browser: policy }, safety, reporters: [] });
const backendUrl = await backend.listen({ host: "127.0.0.1", port: 0 });
const server = await createServer({
  root: "client",
  configFile: false,
  cacheDir: join(data, "vite"),
  optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-runtime"] },
  plugins: [{
    name: "asks-check",
    resolveId(id) { if (id === "/asks-fixture.js") return id; },
    load(id) { if (id === "/asks-fixture.js") return fixture; },
  }],
  server: { host: "127.0.0.1", port: 0, proxy: { "/api": backendUrl } },
  logLevel: "error",
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const origin = server.resolvedUrls.local[0];
  async function openPanel(role) {
    const context = await browser.newContext();
    const sid = createSession(db, { sub: "dev:" + role, role, name: role });
    await context.addCookies([{ name: "kith_sid", value: sid, url: origin }]);
    const page = await context.newPage();
    await page.route("**/asks-fixture", route => route.fulfill({
      contentType: "text/html",
      body: '<div id="root"></div><script type="module" src="/asks-fixture.js"></script>',
    }));
    await page.goto(origin + "asks-fixture");
    await page.getByRole("button", { name: "Ask Mum" }).waitFor();
    return page;
  }
  const child = await openPanel("child");
  const parent = await openPanel("parent");
  const ask = async () => {
    await child.reload();
    await child.getByRole("button", { name: "Ask Mum" }).click();
    await child.getByRole("status").waitFor();
  };
  const outcome = async () => (await (await child.request.get(origin + "api/browser/asks")).json()).asks[0];
  const refresh = async () => {
    await parent.reload();
    await parent.waitForFunction(() => typeof window.showAsks === "function");
    await parent.evaluate(() => window.showAsks());
  };
  await ask();
  await parent.route("**/api/browser/asks", route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await refresh();
  await parent.getByRole("button", { name: "Try again" }).click();
  // Hold the response after the server saves so the pending UI is checked deterministically.
  let releaseDecision;
  const hold = new Promise(resolve => { releaseDecision = resolve; });
  await parent.route("**/api/parent/browser/asks/*", async route => {
    const response = await route.fetch();
    await hold;
    await route.fulfill({ response });
  }, { times: 1 });
  const approve = parent.getByRole("button", { name: "Always allow this site" });
  await approve.click();
  try {
    assert(await approve.isDisabled());
    assert(await parent.getByRole("button", { name: "Not this one" }).isDisabled());
  } finally {
    releaseDecision();
  }
  await parent.getByText("always allowed", { exact: true }).first().waitFor();
  assert.equal((await outcome()).status, "allowed");
  assert.equal(policy.allowed("https://omegle.com"), true);
  await parent.getByRole("button", { name: "Remove" }).click();
  await parent.getByText("None yet.").waitFor();
  assert.equal(policy.allowed("https://omegle.com"), false);
  await ask();
  await refresh();
  await parent.getByRole("button", { name: "Not this one" }).click();
  await parent.getByText("No asks waiting.").waitFor();
  assert.equal((await outcome()).status, "declined");
  await ask();
  db.prepare("UPDATE web_asks SET ts = ? WHERE status = 'open'").run(Date.now() - ASK_TTL_MS - 1);
  await refresh();
  await parent.getByText("No asks waiting.").waitFor();
  const asks = await (await child.request.get(origin + "api/browser/asks")).json();
  assert(asks.asks.some(row => row.status === "expired"));

} finally {
  await browser?.close();
  await server.close();
  await backend.close();
  db.close();
  await rm(data, { recursive: true, force: true });
}
