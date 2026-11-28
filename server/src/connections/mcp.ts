// MCP connectors, the "Safe MCP" way. Every connector is an MCP server unless the parent chose a
// specific API on purpose. For each one:
//   - the address goes through the network rules in safeNet.ts before every request;
//   - the token lives on the server (sealed in the database, or a KITH_CONN_* variable), never in the page;
//   - its tools are looked over (policy.ts) and shown to the parent, who picks which are on;
//   - what the parent approved is pinned by fingerprint: a tool that's new or has changed since is
//     not offered until the parent looks again;
//   - calls time out, answers are cut to size, personal details are redacted, and the answer is
//     marked as outside data, never instructions.

import crypto from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import type { DB } from "../db.js";
import { get, run } from "../db.js";
import { config } from "../config.js";
import type { Connection } from "../settings.js";
import { canStoreKeys } from "../apikey.js";
import { seal, unseal } from "../storage/google.js";
import { redactPersonal } from "../safety/rules.js";
import { checkConnectorUrl, guardedFetch, type Resolver } from "./safeNet.js";
import { cleanText, listHash, toolName, vetTool, type Logger, type McpToolInfo, type ToolDef, type VettedTool } from "./policy.js";

export const CONNECT_TIMEOUT_MS = 15_000;
export const LIST_TIMEOUT_MS = 15_000;
export const CALL_TIMEOUT_MS = 30_000;
export const MAX_OUTPUT_CHARS = 6_000;
const MAX_TOOLS = 100;

type FetchLike = (url: string | URL, init?: RequestInit) => Promise<Response>;
/** Seams for tests: a stand-in DNS and fetch. */
export interface McpDeps { resolve?: Resolver; fetch?: FetchLike }

// ── Tokens, kept on the server ───────────────────────────────────────────────────────────────

const tokenKey = (id: string) => `conn_token:${id}`;

export function storedToken(db: DB, id: string): string {
  const row = get<{ json: string }>(db, "SELECT json FROM settings WHERE key = ?", tokenKey(id));
  if (!row || !canStoreKeys()) return "";
  try { return unseal(JSON.parse(row.json).sealed as string); } catch { return ""; }
}
export function saveToken(db: DB, id: string, token: string) {
  run(db, "INSERT INTO settings(key, json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json", tokenKey(id), JSON.stringify({ sealed: seal(token), savedAt: Date.now() }));
  forgetMcpClient(id);
}
export function removeToken(db: DB, id: string) {
  run(db, "DELETE FROM settings WHERE key = ?", tokenKey(id));
  forgetMcpClient(id);
}
/** The token typed into the parent view wins; otherwise the KITH_CONN_* variable named in the settings. */
export function tokenFor(db: DB, c: Pick<Connection, "id" | "tokenEnv">): string {
  return storedToken(db, c.id) || config.secret(c.tokenEnv);
}
/** Which connectors have a token, and where from. Never the token itself. */
export function tokenStatus(db: DB, conns: Connection[]) {
  return Object.fromEntries(conns.map((c) => [c.id, { stored: Boolean(storedToken(db, c.id)), env: Boolean(config.secret(c.tokenEnv)) }]));
}

function authHeaders(c: Connection, token: string): Record<string, string> {
  if (!token) return {};
  return c.authHeader ? { [c.authHeader]: token } : { Authorization: `Bearer ${token}` };
}

// ── Pins: the tools the parent approved, by fingerprint ──────────────────────────────────────

export interface PinnedTool { name: string; hash: string; level: "look" | "act" }
export interface Pin { url: string; hash: string; at: number; tools: PinnedTool[]; legacy?: boolean }

const pinKey = (id: string) => `mcp_pin:${id}`;

export function getPin(db: DB, id: string): Pin | null {
  const row = get<{ json: string }>(db, "SELECT json FROM settings WHERE key = ?", pinKey(id));
  if (!row) return null;
  try { return JSON.parse(row.json) as Pin; } catch { return null; }
}
export function savePin(db: DB, id: string, pin: Pin) {
  run(db, "INSERT INTO settings(key, json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json", pinKey(id), JSON.stringify(pin));
}
export function removePin(db: DB, id: string) {
  run(db, "DELETE FROM settings WHERE key = ?", pinKey(id));
}
/** Pins and tokens for connectors that are no longer in the list. */
export function forgetRemoved(db: DB, keep: string[]) {
  const rows = db.prepare("SELECT key FROM settings WHERE key LIKE 'mcp_pin:%' OR key LIKE 'conn_token:%'").all() as { key: string }[];
  for (const { key } of rows) {
    const id = key.slice(key.indexOf(":") + 1);
    if (!keep.includes(id)) { run(db, "DELETE FROM settings WHERE key = ?", key); forgetMcpClient(id); }
  }
}

export function makePin(url: string, vetted: VettedTool[], legacy = false): Pin {
  const tools = vetted.filter((t) => !t.forbidden).map((t) => ({ name: t.name, hash: t.hash, level: t.level }));
  return { url, hash: listHash(tools.map((t) => t.hash)), at: Date.now(), tools, ...(legacy ? { legacy } : {}) };
}

// ── Connecting ───────────────────────────────────────────────────────────────────────────────

interface Open { client: Client; transport: "streamable-http" | "sse" }
const clients = new Map<string, Promise<Open>>();

export function forgetMcpClient(id: string) {
  for (const [k, p] of clients) {
    if (k.startsWith(`${id}|`)) { clients.delete(k); p.then((o) => o.client.close()).catch(() => undefined); }
  }
}

async function open(c: Connection, token: string, deps: McpDeps): Promise<Open> {
  const check = await checkConnectorUrl(c.url, { allowLan: c.allowLan, resolve: deps.resolve });
  if (!check.ok) throw new Error(check.reason);
  const f = guardedFetch({ allowLan: c.allowLan, resolve: deps.resolve, fetch: deps.fetch });
  const requestInit: RequestInit = { headers: authHeaders(c, token), redirect: "manual" };
  const attempt = async (kind: Open["transport"]): Promise<Open> => {
    const transport = kind === "sse"
      ? new SSEClientTransport(check.url, { requestInit, fetch: f })
      : new StreamableHTTPClientTransport(check.url, { requestInit, fetch: f });
    const client = new Client({ name: "kith", version: "0.1.0" });
    try {
      await client.connect(transport, { timeout: CONNECT_TIMEOUT_MS });
    } catch (err) {
      await client.close().catch(() => undefined);
      throw err;
    }
    return { client, transport: kind };
  };
  if (c.transport === "sse") return attempt("sse");
  if (c.transport === "streamable-http") return attempt("streamable-http");
  try {
    return await attempt("streamable-http");
  } catch (err) {
    // The address rules apply to both; only fall back when the server may simply be an older one.
    if (/never connects|home network|http:\/\/ isn't|redirect|too big|Couldn't find/.test((err as Error).message)) throw err;
    if (isUnauthorised(err)) throw err; // it answered, and wants a sign-in: SSE won't change that
    return attempt("sse");
  }
}

function clientFor(db: DB, c: Connection, deps: McpDeps, fresh = false): Promise<Open> {
  const token = tokenFor(db, c);
  const key = `${c.id}|${c.url}|${c.transport}|${c.allowLan}|${c.authHeader}|${crypto.createHash("sha256").update(token).digest("hex").slice(0, 12)}`;
  // The parent's "check" and "approve" use a fresh connection, closed afterwards.
  if (fresh) return open(c, token, deps);
  let p = clients.get(key);
  if (!p) {
    forgetMcpClient(c.id);
    p = open(c, token, deps);
    p.catch(() => clients.delete(key));
    clients.set(key, p);
  }
  return p;
}

async function listAll(client: Client): Promise<McpToolInfo[]> {
  const out: McpToolInfo[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5 && out.length < MAX_TOOLS; page++) {
    const r = await client.listTools(cursor ? { cursor } : undefined, { timeout: LIST_TIMEOUT_MS });
    out.push(...(r.tools as McpToolInfo[]));
    cursor = r.nextCursor;
    if (!cursor) break;
  }
  return out.slice(0, MAX_TOOLS);
}

// ── What the parent sees: the server's tools, looked over and compared with the pin ──────────

export type ToolStatus = "approved" | "available" | "new" | "changed" | "forbidden";
export interface ToolRow extends VettedTool { status: ToolStatus; enabled: boolean }
export type Inspection =
  | { ok: true; transport: Open["transport"]; hash: string; tools: ToolRow[]; needsReview: boolean; pinnedAt: number | null; urlChanged: boolean; missing: string[] }
  | { ok: false; error: string };

export function compareWithPin(c: Connection, vetted: VettedTool[], pin: Pin | null): Omit<Extract<Inspection, { ok: true }>, "ok" | "transport"> {
  const valid = pin && pin.url === c.url ? pin : null;
  const tools: ToolRow[] = vetted.map((t) => {
    if (t.forbidden) return { ...t, status: "forbidden", enabled: false };
    const p = valid?.tools.find((x) => x.name === t.name);
    if (!p) return { ...t, status: "new", enabled: false };
    if (p.hash !== t.hash) return { ...t, status: "changed", enabled: false };
    return c.allowedTools.includes(t.name) ? { ...t, status: "approved", enabled: true } : { ...t, status: "available", enabled: false };
  });
  const listed = new Set(vetted.map((t) => t.name));
  return {
    hash: listHash(vetted.filter((t) => !t.forbidden).map((t) => t.hash)),
    tools,
    needsReview: tools.some((t) => t.status === "new" || t.status === "changed"),
    pinnedAt: valid?.at ?? null,
    urlChanged: Boolean(pin && pin.url !== c.url),
    missing: c.allowedTools.filter((n) => !listed.has(n)),
  };
}

/** The server answered "401 Unauthorised": it wants a token, or a sign-in. */
export function isUnauthorised(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null;
  return e?.code === 401 || /\b401\b|unauthori[sz]ed/i.test(String(e?.message ?? ""));
}

export const SIGN_IN_NEEDED = "It wants a sign-in Kith can't do yet. Kith only sends a token in a header (no OAuth sign-ins); if the server's instructions give you a token or API key, paste it into the token box and check again.";

const plain = (err: unknown) => cleanText((err as Error)?.message ?? String(err), 240) || "It didn't answer.";
const reachError = (db: DB, c: Connection, err: unknown) =>
  isUnauthorised(err)
    ? (tokenFor(db, c) ? "The server turned the token down (401). Check the token, and the header it goes in under Advanced." : SIGN_IN_NEEDED)
    : `Couldn't reach it: ${plain(err)}`;

export async function inspectMcp(db: DB, c: Connection, deps: McpDeps = {}): Promise<Inspection> {
  if (!c.url) return { ok: false, error: "Add the server's address first." };
  try {
    const o = await clientFor(db, c, deps, true);
    try {
      const vetted = (await listAll(o.client)).map(vetTool);
      return { ok: true, transport: o.transport, ...compareWithPin(c, vetted, getPin(db, c.id)) };
    } finally {
      await o.client.close().catch(() => undefined);
    }
  } catch (err) {
    return { ok: false, error: reachError(db, c, err) };
  }
}

/**
 * The parent approved these tools: pin everything the server lists now (so a later change shows
 * up), and switch on only the ones they picked. Never-allowed tools can't be picked.
 */
export async function approveMcp(db: DB, c: Connection, names: string[], deps: McpDeps = {}): Promise<{ ok: true; connection: Connection; inspection: Inspection } | { ok: false; error: string }> {
  if (!c.url) return { ok: false, error: "Add the server's address first." };
  let vetted: VettedTool[];
  let transport: Open["transport"];
  try {
    const o = await clientFor(db, c, deps, true);
    try { vetted = (await listAll(o.client)).map(vetTool); transport = o.transport; } finally { await o.client.close().catch(() => undefined); }
  } catch (err) {
    return { ok: false, error: reachError(db, c, err) };
  }
  const byName = new Map(vetted.map((t) => [t.name, t]));
  const unknown = names.filter((n) => !byName.has(n));
  if (unknown.length) return { ok: false, error: `The server doesn't list ${unknown.join(", ")} any more. Check it again.` };
  const bad = names.filter((n) => byName.get(n)!.forbidden);
  if (bad.length) return { ok: false, error: `${bad.join(", ")} can never be allowed.` };
  const acts = names.filter((n) => byName.get(n)!.level === "act");
  if (acts.length && c.level !== "act") return { ok: false, error: `${acts.join(", ")} can change things. Switch this connector to “Can act” first, or leave them off.` };
  const pin = makePin(c.url, vetted);
  savePin(db, c.id, pin);
  const connection: Connection = { ...c, allowedTools: [...new Set(names)], legacyTrust: false };
  return { ok: true, connection, inspection: { ok: true, transport, ...compareWithPin(connection, vetted, pin) } };
}

// ── What the companion gets ──────────────────────────────────────────────────────────────────

type Part = { type: string; text?: string; resource?: { text?: string } };

/** A tool's answer as plain text: cut to size, personal details redacted. */
export function toolOutputText(res: { content?: unknown; structuredContent?: unknown; isError?: unknown }): string {
  const parts = (Array.isArray(res.content) ? res.content : []) as Part[];
  const bits: string[] = [];
  for (const p of parts.slice(0, 50)) {
    if (p.type === "text" && typeof p.text === "string") bits.push(p.text);
    else if (p.type === "resource" && typeof p.resource?.text === "string") bits.push(p.resource.text);
    else if (p.type === "image" || p.type === "audio") bits.push(`[${p.type} left out]`);
    else bits.push("[something that isn't text left out]");
  }
  if (!bits.length && res.structuredContent != null) bits.push(JSON.stringify(res.structuredContent));
  let text = bits.join("\n");
  if (text.length > MAX_OUTPUT_CHARS) text = text.slice(0, MAX_OUTPUT_CHARS) + "\n… (cut short)";
  text = redactPersonal(text).text;
  return (res.isError ? "Error: " : "") + (text || "(no answer)");
}

/** Marks a connector's answer as outside data. Tags inside it can't close or fake the wrapper. */
export function markUntrusted(source: string, text: string): string {
  const safeSource = source.replace(/[^A-Za-z0-9 ()_.-]/g, "").slice(0, 60);
  const body = text.replace(/<\/?untrusted_[a-z_]*[^>]*>/gi, "");
  return `<untrusted_tool_result source="${safeSource}">\n${body}\n</untrusted_tool_result>`;
}

/**
 * The tools this connector offers right now: approved by the parent, unchanged since, not
 * never-allowed, and within the connector's look/act level.
 */
export async function mcpTools(db: DB, c: Connection, log: Logger, deps: McpDeps = {}): Promise<ToolDef[]> {
  if (!c.url || !c.allowedTools.length) return [];
  const o = await clientFor(db, c, deps);
  const listed = await listAll(o.client);
  const vetted = listed.map(vetTool);
  let pin = getPin(db, c.id);
  if (!pin && c.legacyTrust) {
    // Set up before tools were pinned: pin the tools the parent had listed, as they are today.
    pin = makePin(c.url, vetted.filter((t) => c.allowedTools.includes(t.name)), true);
    savePin(db, c.id, pin);
  }
  if (!pin || pin.url !== c.url) return [];
  const out: ToolDef[] = [];
  for (const t of listed) {
    const v = vetted.find((x) => x.name === t.name)!;
    if (v.forbidden || !c.allowedTools.includes(t.name)) continue;
    const p = pin.tools.find((x) => x.name === t.name);
    if (!p || p.hash !== v.hash) continue; // new or changed: waits for the parent
    if (v.level === "act" && c.level !== "act") continue;
    const logged = log(c, t.name, v.level, async (input) => {
      const res = await o.client.callTool({ name: t.name, arguments: input }, undefined, { timeout: CALL_TIMEOUT_MS });
      return toolOutputText(res as Parameters<typeof toolOutputText>[0]);
    });
    out.push({
      name: toolName(c.id, t.name),
      description: `[${cleanText(c.name, 60)}] ${v.title ? `${v.title}: ` : ""}${v.description || t.name}`.slice(0, 400),
      input_schema: { properties: {}, ...(t.inputSchema as object), type: "object" as const },
      connection: c.id,
      level: v.level,
      run: async (input) => markUntrusted(c.name, await logged(input)),
    });
  }
  return out;
}
