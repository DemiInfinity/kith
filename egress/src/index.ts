// Egress proxy for the desk's browser. The desk sits on a network with no internet; this proxy is
// its only way out. It lets through HTTPS (CONNECT) and HTTP GETs to public hosts that aren't in a
// blocked category (or, in "safelist" mode, only to listed hosts), never to private addresses. The
// rules come from the Kith server (the parent edits them in the parent view) and refresh every 30
// seconds; the category lists (as compact hashes) are fetched again whenever they change, and the
// last good copy stays in use if a fetch fails. Every request is logged to stdout (method and host
// only, never the path).
//
// It also answers one request of Kith's own: GET /preview?url=… (with the desk token), the title
// and description of a site the child asked to visit, for the parent's safe preview. That's the
// only fetch that may reach a blocked (but never a primary priority) site, it reads the page's
// head only, and nothing from it ever reaches the desk.

import http from "node:http";
import https from "node:https";
import net from "node:net";
import dns from "node:dns/promises";
import crypto from "node:crypto";
import { EMPTY_MAP, hostCategories, isInternalName, isPrivateAddress, logLine, parseCategoryList, plainHttpAllowed, proxyAllows, type CategoryMap, type ProxyRules } from "./allow.js";
import { previewOf } from "./preview.js";

const PORT = Number(process.env.EGRESS_PORT ?? 3128);
const KITH = (process.env.KITH_INTERNAL_URL ?? "http://kith:8787").replace(/\/$/, "");
const TOKEN = process.env.KITH_DESK_TOKEN ?? "";
if (!TOKEN) { console.error("KITH_DESK_TOKEN is not set"); process.exit(1); }

let rules: ProxyRules = { mode: "safelist", hosts: [], words: [] };
let enabled = false;
let loaded = false;
let listVersion = "";
let list: CategoryMap = EMPTY_MAP;

interface FromKith {
  enabled: boolean; mode?: "blocklist" | "safelist"; hosts: string[]; favourites?: string[]; allow?: { host: string; until: number | null }[];
  support?: string[]; family?: string[]; words?: { w: string; c: string }[]; locked?: string[]; categories?: string[]; listVersion?: string;
}

async function refresh() {
  try {
    const auth = { Authorization: `Bearer ${TOKEN}` };
    const r = await fetch(`${KITH}/internal/egress`, { headers: auth, signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(String(r.status));
    const j = (await r.json()) as FromKith;
    const mode = j.mode ?? "safelist";
    if (j.listVersion !== listVersion) {
      try {
        const l = await fetch(`${KITH}/internal/egress/list`, { headers: auth, signal: AbortSignal.timeout(30_000) });
        if (!l.ok) throw new Error(`list ${l.status}`);
        list = parseCategoryList(new Uint8Array(await l.arrayBuffer()));
        listVersion = j.listVersion ?? "";
        console.log(`[egress] category lists loaded: ${list.size} domains`);
      } catch (err) {
        // The last good lists stay in use (and the rules below still apply).
        console.warn(`[egress] kept the last category lists: ${(err as Error).message}`);
      }
    }
    rules = {
      mode, hosts: j.hosts, favourites: j.favourites ?? [], allow: j.allow ?? [], support: j.support ?? [], family: j.family ?? [],
      words: j.words ?? [], locked: j.locked ?? ["adult", "selfharm"], categories: j.categories ?? [], list,
    };
    enabled = j.enabled;
    loaded = true;
  } catch (err) {
    // Keep the last rules; if we never got any, nothing is allowed.
    console.warn(`[egress] couldn't refresh the rules: ${(err as Error).message}`);
  }
}
// Until the first rules arrive (Kith may still be starting), try every 3 seconds; then every 30.
void refresh();
const early = setInterval(() => (loaded ? clearInterval(early) : void refresh()), 3_000);
setInterval(refresh, 30_000);

async function resolvePublic(host: string): Promise<string | null> {
  try {
    const addrs = await dns.lookup(host, { all: true });
    const ok = addrs.find((a) => !isPrivateAddress(a.address));
    return addrs.every((a) => !isPrivateAddress(a.address)) && ok ? ok.address : null;
  } catch {
    return null;
  }
}

function deny(what: string, why: string) {
  console.log(JSON.stringify({ ts: Date.now(), allowed: false, what, why }));
}

function tokenOk(header: string | undefined) {
  const got = Buffer.from(header ?? "");
  const want = Buffer.from(`Bearer ${TOKEN}`);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/** The head of one https page (for the parent's preview): public addresses only, 3 redirects at most, 256 KB. */
async function fetchHead(url: string, hops = 3): Promise<string> {
  const u = new URL(url);
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) throw new Error("https only");
  if (isInternalName(u.hostname)) throw new Error("not a public site");
  if (hostCategories(u.hostname, rules).some((c) => (rules.locked ?? []).includes(c))) throw new Error("always blocked");
  const ip = await resolvePublic(u.hostname);
  if (!ip) throw new Error("private or unknown address");
  return new Promise((resolve, reject) => {
    const req = https.request({ host: ip, servername: u.hostname, port: 443, path: u.pathname + u.search, method: "GET", timeout: 8000,
      headers: { host: u.host, "user-agent": "Mozilla/5.0 (compatible; Kith/0.1; parent preview)", accept: "text/html", "accept-language": "en-GB" } }, (res) => {
      const loc = res.headers.location;
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && loc && hops > 0) {
        res.resume();
        fetchHead(new URL(loc, u).href, hops - 1).then(resolve, reject);
        return;
      }
      let n = 0;
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => { n += c.length; chunks.push(c); if (n > 256 * 1024 || /<\/head>/i.test(c.toString("latin1"))) res.destroy(); });
      res.on("close", () => resolve(Buffer.concat(chunks).toString("utf8")));
      res.on("error", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
    req.end();
  });
}

const server = http.createServer(async (req, res) => {
  // The container's health check (a plain path, not a proxied URL).
  if (req.url === "/health") { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, loaded, domains: list.size })); return; }
  // Kith's safe preview of an asked-about site (token only; never reachable from the desk's pages,
  // which can't hold the token).
  if (req.url?.startsWith("/preview?")) {
    if (!tokenOk(req.headers.authorization)) { res.writeHead(401).end(); return; }
    const target = new URL(req.url, "http://egress").searchParams.get("url") ?? "";
    try {
      const html = await fetchHead(target);
      console.log(JSON.stringify({ ts: Date.now(), allowed: true, what: `PREVIEW ${new URL(target).hostname}` }));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(previewOf(html)));
    } catch (err) {
      res.writeHead(422, { "content-type": "application/json" }).end(JSON.stringify({ error: (err as Error).message }));
    }
    return;
  }
  // Plain HTTP through the proxy: GET/HEAD only, allowed hosts only.
  try {
    const url = new URL(req.url ?? "");
    if (!enabled || !proxyAllows(url.hostname, rules)) { deny(url.host, "blocked"); res.writeHead(403).end("Blocked"); return; }
    if (req.method !== "GET" && req.method !== "HEAD") { deny(url.host, `method ${req.method}`); res.writeHead(405).end("Read-only"); return; }
    if (!plainHttpAllowed(url)) { deny(url.host, "only port 80"); res.writeHead(403).end("Blocked"); return; }
    const ip = await resolvePublic(url.hostname);
    if (!ip) { deny(url.host, "private or unknown address"); res.writeHead(403).end("Blocked"); return; }
    // The host only: paths and queries can hold what she searched for, and the log isn't the place.
    console.log(JSON.stringify({ ts: Date.now(), allowed: true, what: logLine(req.method, url.hostname) }));
    const up = http.request({ host: ip, port: 80, path: url.pathname + url.search, method: req.method, headers: { ...req.headers, host: url.host, cookie: "" } }, (r) => {
      res.writeHead(r.statusCode ?? 502, { ...r.headers, "set-cookie": [] });
      r.pipe(res);
    });
    up.on("error", () => res.writeHead(502).end());
    up.end();
  } catch {
    res.writeHead(400).end();
  }
});

// HTTPS: a CONNECT tunnel to port 443 of an allowed host only.
server.on("connect", async (req, client: net.Socket, head) => {
  const [host, portStr] = (req.url ?? "").split(":");
  const port = Number(portStr || 443);
  const refuse = (why: string) => { deny(req.url ?? "", why); client.end("HTTP/1.1 403 Forbidden\r\n\r\n"); };
  if (!enabled) return refuse("browsing is switched off");
  if (port !== 443) return refuse("only https");
  if (!proxyAllows(host, rules)) return refuse(rules.mode === "safelist" ? "not on the safe list" : `blocked: ${hostCategories(host, rules)[0] ?? "family list"}`);
  const ip = await resolvePublic(host);
  if (!ip) return refuse("private or unknown address");
  console.log(JSON.stringify({ ts: Date.now(), allowed: true, what: `CONNECT ${host}` }));
  const up = net.connect(port, ip, () => {
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) up.write(head);
    up.pipe(client);
    client.pipe(up);
  });
  up.setTimeout(60_000, () => up.destroy());
  up.on("error", () => client.destroy());
  client.on("error", () => up.destroy());
});

server.listen(PORT, () => console.log(`egress proxy on ${PORT} (category lists or safe list, from Kith)`));

// docker compose down / upgrades: stop taking new connections and go.
process.once("SIGTERM", () => {
  server.close();
  setTimeout(() => process.exit(0), 2_000).unref();
});
