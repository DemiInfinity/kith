// The companion looking things up on the web in a chat, when the parent has switched it on
// (parent view › Settings › Browser). It follows the same rules as Pip's desk browser, always:
//
// - "Only the favourite sites" (safe-list mode): Claude's own web search and web fetch tools,
//   limited with allowed_domains to the family's safe list (fetch: only entries without a path,
//   since fetch matches on the domain alone). Every source is checked against the safe list again
//   before it's shown.
// - "The whole web minus the block list" (the default), or engine "kith": Kith's own tools. Search
//   goes through the family's safe search, blocked results are dropped, and each page is opened by
//   the desk's read-only browser through the egress proxy and safety-checked before the companion
//   reads it. Claude's own tools aren't used here because a block list can't be handed to them: the
//   public lists run to hundreds of thousands of domains (the API refuses long domain lists), host
//   words like "porn" can't be expressed as domains, and their pages wouldn't go through the proxy
//   or be checked before the companion reads them.
//
// Either way: at most `maxPerTurn` searches (and, separately, pages) per reply, Full power only,
// every search and page is logged (tool log, browsing log, today's activity), the reply goes through
// the normal output check, and the pages used are shown under the reply as links that open in
// Pip's browser on the desk (under the same rules), never straight in the device's own browser.

import type Anthropic from "@anthropic-ai/sdk";
import type { DB } from "../db.js";
import { run } from "../db.js";
import type { BrowserSettings } from "../settings.js";
import { untrusted, untrustedResults, type Browser } from "../desk/browse.js";
import type { ToolDef } from "../connections/connections.js";
import { logActivity } from "../desk/activity.js";
import { redactPersonal } from "../safety/rules.js";

/** Shown in the tool log, next to the parent's connections. */
export const WEB_CONNECTION = "Web (in chat)";
const WHY = "a question in chat";

export type WebPlan =
  | { kind: "off"; why: string }
  | { kind: "claude"; max: number; search: string[]; fetch: string[] }
  | { kind: "kith"; max: number };

/**
 * A safe-list entry as a domain filter the API accepts: lower-case ASCII host (so look-alike
 * Unicode names can't slip through), no scheme, no wildcard, no IP address, an optional path.
 */
export function domainEntry(entry: string): { host: string; path: string } | null {
  const e = entry.trim().toLowerCase().replace(/^https:\/\//, "").replace(/\/+$/, "");
  if (!e || /^http:/.test(e) || /[*\s]/.test(e)) return null;
  const [host, ...rest] = e.split("/");
  if (!/^(?=.{4,200}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(xn--[a-z0-9-]{2,59}|[a-z]{2,63})$/.test(host)) return null;
  const path = rest.length ? "/" + rest.join("/") : "";
  if (path && !/^\/[\x21-\x7e]{1,200}$/.test(path)) return null;
  return { host, path };
}

/** Which kind of web access the companion gets in chat this turn, from the parent's settings. */
export function webPlan(b: BrowserSettings, power: "full" | "low" | "resting" = "full"): WebPlan {
  if (!b.chat.enabled) return { kind: "off", why: "not switched on" };
  if (!b.enabled) return { kind: "off", why: "browsing is switched off" };
  if (power !== "full") return { kind: "off", why: "only on Full power" };
  const max = b.chat.maxPerTurn;
  if (b.mode === "blocklist" || b.chat.engine === "kith") return { kind: "kith", max };
  // Entries that can't be written as a filter are left out: that only narrows the list.
  const entries = b.sites.map(domainEntry).filter((x): x is { host: string; path: string } => !!x);
  if (!entries.length) return { kind: "off", why: "the safe list is empty" };
  const search = [...new Set(entries.map((x) => x.host + x.path))].slice(0, 60);
  const fetch = [...new Set(entries.filter((x) => !x.path).map((x) => x.host))].slice(0, 60);
  return { kind: "claude", max, search, fetch };
}

/**
 * Claude's own web tools for a "claude" plan, with `left` uses each. The basic versions, called
 * directly by the model: the newer "dynamic filtering" versions run model-written code over the
 * results, which a child's companion doesn't need (and they're not available on every model).
 */
export function claudeWebTools(plan: Extract<WebPlan, { kind: "claude" }>, left: number, timezone: string): Anthropic.ToolUnion[] {
  if (left <= 0) return [];
  const tools: Anthropic.ToolUnion[] = [{
    type: "web_search_20250305", name: "web_search", max_uses: left, allowed_domains: plan.search,
    user_location: { type: "approximate", timezone, ...(timezone === "Europe/London" ? { country: "GB" } : {}) },
  }];
  if (plan.fetch.length) {
    tools.push({ type: "web_fetch_20250910", name: "web_fetch", max_uses: left, allowed_domains: plan.fetch, max_content_tokens: 8000, citations: { enabled: true } });
  }
  return tools;
}

/** What the prompt says about the web this turn (empty when there's no web access). */
export function webNote(plan: WebPlan, left: number): string {
  if (plan.kind === "off" || left <= 0) return "";
  const how = plan.kind === "claude"
    ? "web_search (and web_fetch to read a page from the results), limited to the family's safe sites"
    : "search_web, then read_web_page to read a result (pages are opened by your desk browser and checked first; you can follow a page's links with read_web_page)";
  return `You can look things up on the web with ${how}, at most ${left} of each for this reply. Only do it when it really helps (something current, or a fact you're not sure of), not for chat, feelings or stories. Say briefly which sites you used. If nothing suitable turns up, say so and answer as best you can.`;
}

export interface Source { url: string; title: string }

/** Everything web-related in one chat turn: uses so far (across a redo too), what was read, sources. */
export class WebTurn {
  searches = 0;
  pages = 0;
  sources: Source[] = [];
  private pending = new Map<string, { name: string; input: string }>();
  /** `outside` collects words from the web (titles, snippets, page text): never a memory directly. */
  constructor(private db: DB, public plan: WebPlan, readonly outside: string[] = []) {}

  /** A redo of the reply starts its sources again (the counts carry on: the cap is per reply). */
  startAttempt() { this.sources = []; this.pending.clear(); }

  get max() { return this.plan.kind === "off" ? 0 : this.plan.max; }
  /** Uses left for Claude's own tools (searches and pages share one count there, per tool). */
  left() { return Math.max(0, this.max - Math.max(this.searches, this.pages)); }

  private tool(tool: string, input: string, ok: boolean, result: string) {
    run(this.db, "INSERT INTO tool_log(ts, connection, tool, level, args, result, ok) VALUES (?,?,?,?,?,?,?)",
      Date.now(), WEB_CONNECTION, tool, "look", redactPersonal(input).text.slice(0, 400), result.slice(0, 400), ok ? 1 : 0);
  }
  private browse(url: string, title: string, outcome: string) {
    run(this.db, "INSERT INTO browse_log(ts, url, title, why, job_id, outcome) VALUES (?,?,?,?,NULL,?)", Date.now(), url.slice(0, 500), title.slice(0, 200), WHY, outcome.slice(0, 200));
  }
  addSource(url: string, title: string) {
    if (this.sources.some((s) => s.url === url)) return;
    this.sources.push({ url, title });
  }

  /**
   * Claude's own web tools, from one response: each search and page is logged, words from the web
   * are kept aside, and the pages cited or read become sources. A call whose result comes in the
   * next response (mixed with Kith's tools) is remembered until then.
   */
  fromResponse(msg: Anthropic.Message) {
    for (const b of msg.content) {
      if (b.type === "server_tool_use" && (b.name === "web_search" || b.name === "web_fetch")) {
        const input = b.input as { query?: string; url?: string };
        this.pending.set(b.id, { name: b.name, input: String(input.query ?? input.url ?? "") });
        if (b.name === "web_search") this.searches++; else this.pages++;
      } else if (b.type === "web_search_tool_result") {
        const call = this.pending.get(b.tool_use_id);
        this.pending.delete(b.tool_use_id);
        const q = call?.input ?? "";
        if (Array.isArray(b.content)) {
          for (const r of b.content) this.outside.push(r.title);
          this.tool("web_search", q, true, `${b.content.length} results: ${b.content.map((r) => hostOf(r.url)).join(", ")}`);
          this.browse(`search: ${q}`, `${b.content.length} results (Claude's web search)`, "searched");
          logActivity(this.db, "🔎", `Looked up “${q}” on the web for ${WHY}`);
        } else {
          this.tool("web_search", q, false, `didn't work: ${b.content.error_code}`);
        }
      } else if (b.type === "web_fetch_tool_result") {
        const call = this.pending.get(b.tool_use_id);
        this.pending.delete(b.tool_use_id);
        if (b.content.type === "web_fetch_result") {
          const title = b.content.content.title ?? hostOf(b.content.url);
          const data = b.content.content.source;
          if (data.type === "text") this.outside.push(data.data.slice(0, 8000));
          this.outside.push(title);
          this.addSource(b.content.url, title);
          this.tool("web_fetch", b.content.url, true, `read “${title.slice(0, 120)}”`);
          this.browse(b.content.url, title, "read (Claude's web fetch)");
          logActivity(this.db, "🧭", `Read “${title}” (${hostOf(b.content.url)}) for ${WHY}`);
        } else {
          this.tool("web_fetch", call?.input ?? "", false, `didn't work: ${b.content.error_code}`);
        }
      } else if (b.type === "text" && b.citations) {
        for (const c of b.citations) {
          if (c.type === "web_search_result_location") {
            this.addSource(c.url, c.title ?? hostOf(c.url));
            this.outside.push(c.cited_text);
          }
        }
      }
    }
  }

  /** Kith's own tools for a "kith" plan: search through the safe search, read through the desk. */
  kithTools(browser: Browser): ToolDef[] {
    if (this.plan.kind !== "kith") return [];
    const max = this.plan.max;
    const none = (what: string) => `You've used all ${max} ${what} for this reply. Answer with what you have.`;
    return [
      {
        name: "search_web", connection: "web-chat", level: "look",
        description: "Search the web (safe search, through the family's block list). Returns titles, links and snippets; use read_web_page to read one. Only when it really helps.",
        input_schema: { type: "object", additionalProperties: false, required: ["query"], properties: { query: { type: "string", description: "A short search, like you'd type into a search engine." } } },
        run: async (input) => {
          const q = String(input.query ?? "").slice(0, 120);
          if (this.searches >= max) return none("web searches");
          this.searches++;
          const results = await browser.searchResults(q, WHY, null, 5);
          for (const r of results) this.outside.push(r.title, r.snippet);
          this.tool("search_web", q, true, results.length ? `${results.length} results: ${results.map((r) => hostOf(r.url)).join(", ")}` : "no results the family's rules allow");
          logActivity(this.db, "🔎", `Looked up “${q}” on the web for ${WHY}`);
          return untrustedResults(q, results);
        },
      },
      {
        name: "read_web_page", connection: "web-chat", level: "look",
        description: "Read one web page (from search_web, or a link on a page you read). It's opened by your desk's read-only browser, through the family's rules, and safety-checked first.",
        input_schema: { type: "object", additionalProperties: false, required: ["url"], properties: { url: { type: "string" } } },
        run: async (input) => {
          const url = String(input.url ?? "").slice(0, 500);
          if (this.pages >= max) return none("web pages");
          this.pages++;
          const r = await browser.readPage(url, WHY, null);
          this.tool("read_web_page", url, r.ok, r.ok ? `read “${r.page.title.slice(0, 120)}”` : r.reason);
          if (!r.ok) return `Couldn't read that page: ${r.reason}`;
          this.outside.push(r.page.title, r.page.text);
          this.addSource(r.page.url, r.page.title);
          // Room for the links too, inside what a tool result can hold.
          return untrusted({ ...r.page, text: r.page.text.slice(0, 6000), links: r.page.links?.slice(0, 20) });
        },
      },
    ];
  }

  /**
   * The sources to show under the reply: pages the family's rules still allow, at most five, each
   * title checked (one that doesn't pass shows only the site's name).
   */
  async shown(browser: Browser): Promise<Source[]> {
    const out: Source[] = [];
    for (const s of this.sources) {
      if (out.length >= 5) break;
      if (!browser.allowed(s.url)) continue;
      out.push({ url: s.url.slice(0, 500), title: (await browser.safeTitle(s.title, s.url)).slice(0, 120) });
    }
    return out;
  }
}

function hostOf(url: string): string {
  try { return new URL(url).hostname; } catch { return ""; }
}
