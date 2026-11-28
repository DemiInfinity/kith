// The rules every connector tool goes through, whatever the connector says about itself: what is
// never offered, how "look" and "act" are worked out, and the fingerprint a tool is pinned by.

import crypto from "node:crypto";

export interface ToolDef {
  name: string;
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean };
  connection: string;
  level: "look" | "act";
  run(input: Record<string, unknown>): Promise<string>;
}

export type Logger = (c: { name: string }, tool: string, level: "look" | "act", fn: (input: Record<string, unknown>) => Promise<string>) => (input: Record<string, unknown>) => Promise<string>;

/** Never offered, whatever a connection says it can do. */
export const FORBIDDEN_TOOL = /(send|post|publish|message|messag|email|sms|text_?to|notify|announce|broadcast|tweet|share|purchase|buy|pay|order|checkout|transfer|subscribe|invite|call_?phone|delete_?account)/i;

export function isForbiddenTool(name: string) {
  return FORBIDDEN_TOOL.test(name);
}

export const READ_ONLY_NAME = /^(get|list|search|read|find|lookup|query|describe|show|view)[_A-Z-]|^GetLiveContext$/;
/** Names that suggest a tool removes, overwrites or unlocks something. */
export const DESTRUCTIVE_NAME = /(delete|remove|destroy|drop|erase|wipe|purge|reset|format|overwrite|kill|shutdown|reboot|unlock|disarm|open_?(door|garage|gate)|uninstall)/i;

export const toolName = (conn: string, tool: string) => `${conn}__${tool}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);

/** A tool as an MCP server lists it. */
export interface McpToolInfo {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
}

/** A tool after Kith has looked it over, as the parent sees it. */
export interface VettedTool {
  name: string;
  title: string;
  description: string;
  level: "look" | "act";
  forbidden: boolean;
  destructive: boolean;
  openWorld: boolean;
  /** Why Kith judged it this way, in plain words. */
  why: string[];
  /** Ticked by default: read-only and allowed. */
  suggested: boolean;
  /** Fingerprint of everything the server says about it (name, description, inputs, hints). */
  hash: string;
}

export const MAX_SCHEMA_CHARS = 16_000;

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}

export function toolHash(t: McpToolInfo): string {
  return crypto.createHash("sha256").update(stable({ name: t.name, title: t.title ?? null, description: t.description ?? null, inputSchema: t.inputSchema ?? null, annotations: t.annotations ?? null })).digest("hex");
}

/** One fingerprint for a whole list of tools (order doesn't matter). */
export function listHash(hashes: string[]): string {
  return crypto.createHash("sha256").update([...hashes].sort().join("\n")).digest("hex");
}

/** A server's own words, made safe to show and to hand to the model as a short description. */
export function cleanText(s: string | undefined, max = 300): string {
  return (s ?? "").replace(/<[^>]*>/g, " ").replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Looks one tool over: never-allowed, look or act, and the warnings the parent should see. */
export function vetTool(t: McpToolInfo): VettedTool {
  const a = t.annotations ?? {};
  const title = cleanText(t.title ?? a.title ?? "", 80);
  const why: string[] = [];
  const schemaChars = JSON.stringify(t.inputSchema ?? {}).length;
  const forbiddenName = isForbiddenTool(t.name) || isForbiddenTool(title);
  const tooBig = schemaChars > MAX_SCHEMA_CHARS;
  const forbidden = forbiddenName || tooBig || !/^[A-Za-z0-9_.-]{1,64}$/.test(t.name);
  if (forbiddenName) why.push("Never allowed: it could send, post, share, buy or message.");
  else if (tooBig) why.push("Never allowed: its inputs are too complicated to check.");
  else if (forbidden) why.push("Never allowed: its name has characters Kith won't use.");
  const nameRead = READ_ONLY_NAME.test(t.name);
  const nameDestructive = DESTRUCTIVE_NAME.test(t.name);
  let level: "look" | "act";
  if (a.readOnlyHint === true && a.destructiveHint !== true && !nameDestructive) { level = "look"; why.push("The server marks it read-only."); }
  else if (a.readOnlyHint === false) { level = "act"; why.push("The server says it changes things."); }
  else if (a.readOnlyHint === undefined && nameRead && !nameDestructive) { level = "look"; why.push("Its name suggests it only reads (the server doesn't say)."); }
  else { level = "act"; why.push("It might change things."); }
  // In MCP a tool that isn't read-only is assumed destructive unless it says otherwise.
  const destructive = nameDestructive || a.destructiveHint === true || (level === "act" && a.destructiveHint !== false);
  if (destructive && level === "act") {
    why.push(nameDestructive || a.destructiveHint === true
      ? "It may delete, overwrite or unlock things."
      : "The server doesn't say it's harmless, so Kith treats it as one that could overwrite things.");
  }
  const openWorld = a.openWorldHint === true;
  if (openWorld) why.push("It reaches beyond this server (for example the wider internet).");
  return {
    name: t.name, title, description: cleanText(t.description), level, forbidden, destructive, openWorld, why,
    suggested: !forbidden && level === "look", hash: toolHash(t),
  };
}
