// US dollars per million tokens, from Anthropic's price list (checked November 2026).
// Update these if prices change: the energy bar and the parent's money view both come from here.

export interface Price { input: number; output: number; cacheRead: number; cacheWrite: number }

export const PRICES: Record<string, Price> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

// Claude's own web search, per search (on top of the tokens its results add). Web fetch has no
// charge of its own beyond the tokens of what it reads.
export const WEB_SEARCH_USD = 10 / 1000;

// Used for an unknown model so spending is over-counted rather than under-counted.
const FALLBACK: Price = { input: 4, output: 20, cacheRead: 0.4, cacheWrite: 5 };

export interface UsageLike {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
}

export function costUsd(model: string, usage: UsageLike): number {
  const p = PRICES[model] ?? FALLBACK;
  const m = 1_000_000;
  return (
    ((usage.input_tokens ?? 0) * p.input) / m +
    ((usage.output_tokens ?? 0) * p.output) / m +
    ((usage.cache_read_input_tokens ?? 0) * p.cacheRead) / m +
    ((usage.cache_creation_input_tokens ?? 0) * p.cacheWrite) / m +
    (usage.server_tool_use?.web_search_requests ?? 0) * WEB_SEARCH_USD
  );
}

/**
 * A rough upper estimate of a call's cost before it's made: the request's size in characters / 3 as
 * input tokens (generous: English is ~4 characters a token), images at ~1,600 tokens each, and
 * every allowed output token, plus every web search Claude's own web search tool may make (its
 * max_uses; 10 if it has none) with up to ~10,000 tokens of results each.
 */
export function estimateCostUsd(params: { model: string; max_tokens?: number; [k: string]: unknown }): number {
  const { model, max_tokens, ...rest } = params;
  let images = 0;
  const json = JSON.stringify(rest, (k, v) => {
    if (k === "data" && typeof v === "string" && v.length > 1000) { images++; return ""; }
    return v;
  });
  const tools = Array.isArray(rest.tools) ? (rest.tools as { type?: string; max_uses?: number | null }[]) : [];
  const searches = tools.filter((t) => typeof t.type === "string" && t.type.startsWith("web_search_")).reduce((n, t) => n + (t.max_uses ?? 10), 0);
  const fetches = tools.filter((t) => typeof t.type === "string" && t.type.startsWith("web_fetch_")).reduce((n, t) => n + (t.max_uses ?? 10), 0);
  return costUsd(model, {
    input_tokens: Math.ceil(json.length / 3) + images * 1600 + (searches + fetches) * 10_000,
    output_tokens: max_tokens ?? 4096,
    server_tool_use: { web_search_requests: searches },
  });
}
