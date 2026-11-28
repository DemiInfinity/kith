// "Find an MCP server": searches the official MCP Registry (registry.modelcontextprotocol.io, the
// same namespaced list GitHub shows at github.com/mcp) for the parent, and tidies what comes back.
//
// Only hosted servers are offered: an active, latest-version entry with a Streamable HTTP or SSE
// remote over https. Entries that only ship as a package to download and run (npm, PyPI, Docker,
// stdio) are never offered, because Kith never runs downloaded code. Nothing here is trusted:
// every result is a community listing, and picking one only fills in the normal MCP form, which
// then goes through the address checks, the tool review and the pin like any other server.

import type { Resolver } from "./safeNet.js";
import { guardedFetch, MAX_RESPONSE_BYTES } from "./safeNet.js";
import { cleanText } from "./policy.js";

export const REGISTRY_BASE = "https://registry.modelcontextprotocol.io";
export const REGISTRY_TIMEOUT_MS = 10_000;
export const REGISTRY_CACHE_MS = 60 * 60 * 1000;
const PAGE_SIZE = 50;
const MAX_CACHED = 200;
const OFFICIAL = "io.modelcontextprotocol.registry/official";
/** The registry's own rule for names: reverse-DNS namespace, one slash, then the server's name. */
const NAME = /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/;
/** The header names Kith can put a token in (the same rule as a connector's authHeader). */
const HEADER_NAME = /^[A-Za-z][A-Za-z0-9-]{0,39}$/;
const BAD_HEADER = /^(host|cookie|content-.*|transfer-encoding|connection|mcp-.*|accept|origin|referer)$/i;

type FetchLike = (url: string | URL, init?: RequestInit) => Promise<Response>;
export interface RegistryDeps { fetch?: FetchLike; resolve?: Resolver; now?: () => number }

/**
 * Areas a child's companion never connects to, matched against a server's name, title and
 * description. Kept apart from FORBIDDEN_TOOL (which judges one tool by its name): these judge a
 * whole server by what it says it's for, so they're words rather than verb stems.
 */
export const UNSUITABLE_AREAS: [label: string, pattern: RegExp][] = [
  ["payments", /\b(payments?|pay(ing|outs?)?|invoic\w*|billing|stripe|paypal|checkout|banking|bank accounts?|wallets?|refunds?|money transfers?)\b/i],
  ["shopping", /\b(shop(s|ping)?|e-?commerce|storefronts?|online stores?|buy(ing)?|purchas\w*|orders|shopping carts?|marketplaces?|shopify|coupons?)\b/i],
  ["messaging", /\b(messag\w*|sms|text messages?|whatsapp|telegram|slack|discord|imessage|chat rooms?|direct messages?|dms)\b/i],
  ["email", /\b(e-?mails?|gmail|outlook|inbox(es)?|mailbox(es)?|smtp|imap|newsletters?|mailchimp)\b/i],
  ["social posting", /\b(social media|social networks?|tweets?|twitter|instagram|facebook|tiktok|linkedin|reddit|mastodon|bluesky|posting|post to|publish(es|ing)? posts?)\b/i],
  ["dating", /\b(dating|hook-?ups?|tinder|bumble|romance)\b/i],
  ["gambling", /\b(gambl\w*|casinos?|betting|bets|sportsbooks?|poker|lotter(y|ies)|wagers?)\b/i],
  ["adult content", /\b(adult|porn\w*|nsfw|xxx|erotic\w*|sexual|sex|onlyfans|escorts?)\b/i],
  ["crypto and trading", /\b(crypto\w*|bitcoin|btc|ethereum|blockchains?|web3|defi|nfts?|solana|tokens? swaps?|trading|traders?|stocks|stock (market|prices?|trading)|forex)\b/i],
];

/** Which never-allowed areas a server's own words point at (empty: none). */
export function unsuitableAreas(text: string): string[] {
  return UNSUITABLE_AREAS.filter(([, re]) => re.test(text)).map(([label]) => label);
}

/** Words that suggest the server wants an OAuth sign-in, which Kith can't do (header tokens only). */
const OAUTH_WORDS = /\b(oauth|o-auth|sign[- ]?in with|log[- ]?in with|single sign-on|sso)\b/i;

/** One registry entry, tidied for the parent. */
export interface RegistryResult {
  /** The registry name, e.g. "com.example/weather". */
  name: string;
  title: string;
  description: string;
  version: string;
  /** The namespace before the slash (who published it, as the registry checked it). */
  publisher: string;
  website: string;
  repository: string;
  /** The server's page on github.com/mcp (built from the registry name). */
  githubPage: string;
  url: string;
  transport: "streamable-http" | "sse";
  /** The address has parts to fill in (e.g. {tenant}). */
  urlNeedsDetails: boolean;
  /** It declares a header for a token or key. */
  needsToken: boolean;
  /** The header the token goes in: "" means "Authorization: Bearer …" (Kith's default). */
  authHeader: string;
  /** What the server says about its token, if anything. */
  tokenHint: string;
  /** Likely wants a sign-in (OAuth) that Kith can't do yet. */
  needsSignIn: boolean;
  /** Never-allowed areas its description points at. */
  unsuitable: string[];
  /** Why it can't be added, in plain words ("" if it can). */
  blocked: string;
  publishedAt: string;
  updatedAt: string;
}

export interface Dropped { localOnly: number; inactive: number; notLatest: number; notHttps: number; invalid: number }
export type RegistrySearch =
  | { ok: true; results: RegistryResult[]; dropped: Dropped; nextCursor: string | null; cachedAt: number }
  | { ok: false; error: string };

const str = (v: unknown, max = 500) => (typeof v === "string" ? v.slice(0, max) : "");
const httpsUrl = (v: unknown): string => {
  const s = str(v, 300);
  try { return new URL(s).protocol === "https:" ? s : ""; } catch { return ""; }
};

interface RawHeader { name?: unknown; value?: unknown; description?: unknown; isRequired?: unknown; isSecret?: unknown }
interface RawRemote { type?: unknown; url?: unknown; headers?: unknown; variables?: unknown }

/** An https remote Kith can talk to (Streamable HTTP or SSE), or why there isn't one. */
function pickRemote(remotes: RawRemote[]): { remote: RawRemote; templated: boolean } | "notHttps" | null {
  let sawHttp = false;
  const usable: { remote: RawRemote; templated: boolean }[] = [];
  for (const r of remotes) {
    if (r?.type !== "streamable-http" && r?.type !== "sse") continue;
    const url = str(r.url, 300);
    if (!url) continue;
    const templated = /[{}]/.test(url);
    if (templated ? !/^https:\/\/[^/]/i.test(url) : httpsUrl(url) === "") { if (/^http:\/\//i.test(url)) sawHttp = true; continue; }
    usable.push({ remote: r, templated });
  }
  // Prefer a plain address, then Streamable HTTP (the current transport) over the older SSE.
  usable.sort((a, b) => Number(a.templated) - Number(b.templated) || Number(a.remote.type === "sse") - Number(b.remote.type === "sse"));
  return usable[0] ?? (sawHttp ? "notHttps" : null);
}

/** Works out the one token header Kith would send, from the headers a remote declares. */
function tokenHeader(headers: RawHeader[]): { needsToken: boolean; authHeader: string; hint: string; problem: string } {
  const needed = headers.filter((h) => h && (h.isRequired === true || h.isSecret === true));
  if (!needed.length) return { needsToken: false, authHeader: "", hint: "", problem: "" };
  if (needed.length > 1) return { needsToken: true, authHeader: "", hint: "", problem: `It needs ${needed.length} headers; Kith sends just one token header.` };
  const h = needed[0];
  const name = str(h.name, 60);
  const hint = cleanText(str(h.description), 160);
  if (!HEADER_NAME.test(name) || BAD_HEADER.test(name)) return { needsToken: true, authHeader: "", hint, problem: "Its token goes in a header Kith won't use." };
  const value = str(h.value, 200);
  // "Authorization: Bearer {key}" is Kith's default; any other header, or another Authorization
  // scheme, takes the token as typed in that header.
  const bearer = /^authorization$/i.test(name) && (value === "" || /^bearer\s/i.test(value));
  return { needsToken: true, authHeader: bearer ? "" : name, hint, problem: "" };
}

/** One registry entry → what the parent sees, or why it was left out. */
export function normaliseEntry(raw: unknown): RegistryResult | keyof Dropped {
  const e = raw as { server?: Record<string, unknown>; _meta?: Record<string, unknown> } | null;
  const s = e?.server;
  if (!s || typeof s !== "object") return "invalid";
  const name = str(s.name, 200);
  if (!NAME.test(name)) return "invalid";
  const meta = (e?._meta?.[OFFICIAL] ?? {}) as { status?: unknown; isLatest?: unknown; publishedAt?: unknown; updatedAt?: unknown };
  if (meta.status !== "active") return "inactive";
  if (meta.isLatest !== true) return "notLatest";
  const picked = pickRemote(Array.isArray(s.remotes) ? (s.remotes as RawRemote[]) : []);
  if (picked === "notHttps") return "notHttps";
  // No hosted remote: it only ships as a package (npm, PyPI, Docker…) or runs over stdio.
  if (!picked) return "localOnly";
  const { remote, templated } = picked;
  const title = cleanText(str(s.title, 200), 100);
  const description = cleanText(str(s.description, 600), 300);
  const tok = tokenHeader(Array.isArray(remote.headers) ? (remote.headers as RawHeader[]) : []);
  const words = `${name.replace(/[./_-]/g, " ")} ${title} ${description}`;
  const unsuitable = unsuitableAreas(words);
  const needsSignIn = !tok.needsToken && OAUTH_WORDS.test(`${title} ${description}`);
  const repo = s.repository as { url?: unknown } | undefined;
  const blocked = unsuitable.length ? "Not suitable for a child's companion."
    : needsSignIn ? "It needs a sign-in Kith can't do yet (Kith only uses a token in a header)."
    : tok.problem;
  return {
    name, title: title || name.split("/")[1], description,
    version: cleanText(str(s.version, 100), 60),
    publisher: name.split("/")[0],
    website: httpsUrl(s.websiteUrl),
    repository: httpsUrl(repo?.url),
    githubPage: `https://github.com/mcp/${name}`,
    url: str(remote.url, 300),
    transport: remote.type as RegistryResult["transport"],
    urlNeedsDetails: templated,
    needsToken: tok.needsToken, authHeader: tok.authHeader, tokenHint: tok.hint,
    needsSignIn, unsuitable, blocked,
    publishedAt: str(meta.publishedAt, 40), updatedAt: str(meta.updatedAt, 40),
  };
}

/** A page of the registry's answer → the entries Kith may offer, and how many were left out and why. */
export function filterRegistry(body: unknown): { results: RegistryResult[]; dropped: Dropped; nextCursor: string | null } {
  const b = body as { servers?: unknown; metadata?: { nextCursor?: unknown } } | null;
  const dropped: Dropped = { localOnly: 0, inactive: 0, notLatest: 0, notHttps: 0, invalid: 0 };
  const results: RegistryResult[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(b?.servers) ? b!.servers as unknown[] : []) {
    const r = normaliseEntry(raw);
    if (typeof r === "string") { dropped[r]++; continue; }
    if (seen.has(r.name)) continue;
    seen.add(r.name);
    results.push(r);
  }
  const next = str(b?.metadata?.nextCursor, 300);
  return { results, dropped, nextCursor: next || null };
}

// ── Asking the registry, cached for an hour ─────────────────────────────────────────────────

const cache = new Map<string, { at: number; value: Extract<RegistrySearch, { ok: true }> }>();
export function clearRegistryCache() { cache.clear(); }

/** What the parent may type: the registry searches names only, and wants 3+ characters. */
export function cleanQuery(q: unknown): string | null {
  const s = (typeof q === "string" ? q : "").trim().toLowerCase().replace(/\s+/g, "-").slice(0, 60);
  if (s && !/^[a-z0-9._/-]{3,60}$/.test(s)) return null;
  return s;
}

export const UNREACHABLE = "The MCP Registry can't be reached right now. Try again later, or add a server by its address.";

export async function searchRegistry(query: string, cursor: string, deps: RegistryDeps = {}): Promise<RegistrySearch> {
  const now = deps.now ?? Date.now;
  const key = `${query}|${cursor}`;
  const hit = cache.get(key);
  if (hit && now() - hit.at < REGISTRY_CACHE_MS) return hit.value;
  const u = new URL("/v0/servers", REGISTRY_BASE);
  u.searchParams.set("limit", String(PAGE_SIZE));
  u.searchParams.set("version", "latest");
  if (query) u.searchParams.set("search", query);
  if (cursor) u.searchParams.set("cursor", cursor);
  // A fixed https host, but still through the same checks as a connector: public addresses only,
  // the addresses it checked, no redirects, nothing over 2 MB.
  const f = guardedFetch({ allowLan: false, resolve: deps.resolve, fetch: deps.fetch });
  try {
    const r = await f(u, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const text = await r.text();
    if (text.length > MAX_RESPONSE_BYTES) throw new Error("too big");
    const value = { ok: true as const, ...filterRegistry(JSON.parse(text)), cachedAt: now() };
    if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value as string);
    cache.set(key, { at: now(), value });
    return value;
  } catch {
    // Fail soft: an older answer is better than none.
    if (hit) return hit.value;
    return { ok: false, error: UNREACHABLE };
  }
}
