// The one way every Kith app talks to its server. Moved from client/src/api.ts so the web client,
// the desktop app and the phone app behave the same: the same timeouts, the same friendly words
// when home can't be reached, the same handling of "told your grown-up".
//
// What differs per app is passed in:
//   - the web client: same origin (or VITE_KITH_API), the HttpOnly session cookie (credentials
//     "include"), X-Kith-App from the installed app's hint;
//   - the native apps: the server address the person typed, no cookies (credentials "omit"), and
//     `Authorization: Bearer <session>` from the Keychain (see nativeAuth.ts).
// Every change carries X-Kith: 1 either way (the server requires it on anything but GET).

import { parseToldGrownUp, type ToldGrownUp } from "./worry";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

/** What a child sees when home can't be reached (the network, the server, or a timeout). */
export const OFFLINE_WORDS = "Can’t reach home right now. Try again in a moment.";

// Anything that waits on Claude, the voice servers, Google or an upload gets about a minute;
// everything else 15 seconds, so a hung request never leaves a spinner going for ever.
const SLOW = /^\/api\/(chat|voice\/|uploads\/|parent\/(test-chat|test-report|apikey)|desk\/make|pip\/describe|oc\/backstory|languages\/(ask|[^/]+\/(starter|cards\/generate))|study\/(cards\/generate|practice)|stories\/[^/]+\/(suggest|passages|import-google)|google\/(read-picked|picked|actions\/))/;
export function timeoutFor(path: string, method: string): number {
  return method !== "GET" && SLOW.test(path.split("?")[0]) ? 60_000 : 15_000;
}

/** True when the request was stopped on purpose (the caller's signal), not by a failure. */
export function isAbort(e: unknown): boolean {
  return (e as { name?: string })?.name === "AbortError";
}

export interface RequestOpts {
  method?: string;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as it is (audio, a file), with `type` as its Content-Type. */
  raw?: unknown;
  type?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface ApiConfig {
  /** The server's address, without a trailing slash ("" for the page's own origin). Read per request. */
  baseUrl: () => string;
  /** Extra headers per request: X-Kith-App, Authorization. */
  headers?: () => Record<string, string>;
  /** "include" for the web app's cookie; "omit" for native apps, which use a bearer token. */
  credentials?: "omit" | "same-origin" | "include";
  fetch?: typeof fetch;
  /**
   * A worry typed outside chat: the app shows its sheet and returns the words the caller's own
   * error should still carry (none when the sheet shows them). Default: all of them.
   */
  onToldGrownUp?: (t: ToldGrownUp) => string;
  /** A 401: the session ended (signed out elsewhere, expired, taken out of the config). */
  onSignedOut?: () => void;
}

export type Api = <T>(path: string, opts?: RequestOpts) => Promise<T>;

export function createApi(cfg: ApiConfig): Api {
  return async function api<T>(path: string, opts: RequestOpts = {}): Promise<T> {
    const doFetch = cfg.fetch ?? fetch;
    const method = opts.method ?? (opts.body !== undefined || opts.raw ? "POST" : "GET");
    const headers: Record<string, string> = { ...(cfg.headers?.() ?? {}) };
    if (method !== "GET") headers["X-Kith"] = "1";
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    if (opts.raw) headers["Content-Type"] = opts.type ?? "application/octet-stream";
    // One controller for both the caller's signal (End call, leaving a screen) and the timeout.
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, opts.timeoutMs ?? timeoutFor(path, method));
    const onAbort = () => ctrl.abort();
    if (opts.signal?.aborted) ctrl.abort();
    else opts.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      let res: Response;
      try {
        res = await doFetch(cfg.baseUrl() + path, {
          method,
          headers,
          credentials: cfg.credentials ?? "include",
          body: (opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined)) as never,
          signal: ctrl.signal,
        });
      } catch (e) {
        // Stopped on purpose: pass the AbortError on so the caller can tell it apart.
        if (!timedOut && opts.signal?.aborted) throw e;
        throw new ApiError(OFFLINE_WORDS, 0, timedOut ? "timeout" : "offline");
      }
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
        // A worry typed outside chat: the grown-up has been told. Shown as a gentle sheet, not an error.
        const told = parseToldGrownUp(res.status, j);
        if (told) throw new ApiError(cfg.onToldGrownUp ? cfg.onToldGrownUp(told) : told.message, res.status, "told-grown-up");
        // A gateway in front of Kith answering for it means home itself isn't there.
        if (!j.error && [502, 503, 504].includes(res.status)) throw new ApiError(OFFLINE_WORDS, res.status, "offline");
        if (res.status === 401) cfg.onSignedOut?.();
        throw new ApiError(j.error ?? `Something went wrong (${res.status}).`, res.status, j.code);
      }
      const ct = res.headers.get("content-type") ?? "";
      try {
        return (await (ct.includes("application/json") ? res.json() : res.blob())) as T;
      } catch (e) {
        if (!timedOut && opts.signal?.aborted) throw e;
        throw new ApiError(OFFLINE_WORDS, 0, timedOut ? "timeout" : "offline");
      }
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
    }
  };
}
