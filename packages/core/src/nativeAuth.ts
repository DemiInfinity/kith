// Signing in from a native app (desktop or phone). The server side is server/src/auth-native.ts;
// docs/desktop.md ("Signing in") has the whole picture; the desktop app (desktop/, Rust) has its own
// port of this in desktop/core/src/auth.rs. In short:
//
//   1. The app makes a random verifier and sends only its SHA-256 (the challenge):
//      POST /auth/native/start {app, device, challenge} → {id, code, loginPath, callbackScheme}.
//   2. It opens <server><loginPath> in the system's sign-in sheet (ASWebAuthenticationSession on
//      Apple, a Custom Tab on Android). The person signs in with the provider (passkeys work there),
//      then sees "Finish signing in?" with the same 4-digit code the app shows, and presses Yes.
//   3. The sheet is sent to <callbackScheme>://signin?result=… which closes it. Nothing secret is in
//      that address: it only says "go and look".
//   4. The app collects its session with the verifier: POST /auth/native/token {id, verifier} →
//      {token, role, expiresAt}. The token goes in the Keychain and on every request as
//      `Authorization: Bearer <token>`.
//
// The verifier never leaves the app until step 4, and only over the app's own HTTPS request, so a
// handoff id seen in a log or a URL is no use to anyone else.

import { base64url, asciiBytes, sha256 } from "./sha256";
import { ApiError, OFFLINE_WORDS } from "./http";
import type { AppHint } from "./types";

export type NativeDevice = "mac" | "phone";
export type Role = "child" | "parent";

export interface NativeSignIn {
  id: string;
  /** The 4-digit code to show, the same as on the "Finish signing in?" page. */
  code: string;
  /** Kept in memory only, until the session is collected. */
  verifier: string;
  /** The page to open in the sign-in sheet. */
  loginUrl: string;
  /** The custom scheme that closes the sheet (kith, or kith-parent). */
  callbackScheme: string;
  expiresAt: number;
}
export interface NativeSession { token: string; role: Role; expiresAt: number }

export interface NativeAuthDeps {
  /** Cryptographically random bytes (SecRandomCopyBytes, expo-crypto…). */
  randomBytes: (n: number) => Promise<Uint8Array>;
  fetch?: typeof fetch;
  now?: () => number;
}

/** PKCE S256: base64url(SHA-256(verifier)). */
export function challengeFor(verifier: string): string {
  return base64url(sha256(asciiBytes(verifier)));
}

/** The words for a sign-in that didn't work, by the server's code. */
export function signInWords(code: string | undefined): string {
  switch (code) {
    case "use-parent-app": return "This is the kids’ Kith. Grown-ups use Kith Parent.";
    case "use-child-app": return "This is the grown-ups’ app. Kids use Kith.";
    case "not-allowed": return "That account isn’t one of the people this Kith is for.";
    case "cancelled": return "Signing in was cancelled.";
    case "expired": return "That took too long. Start again.";
    case "offline": return OFFLINE_WORDS;
    default: return "Signing in didn’t work. Try again.";
  }
}

async function post<T>(doFetch: typeof fetch, url: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: T }> {
  let res: Response;
  try {
    res = await doFetch(url, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json", "X-Kith": "1", ...headers },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(OFFLINE_WORDS, 0, "offline");
  }
  const json = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, json };
}

export async function startNativeSignIn(server: string, o: { app: AppHint; device: NativeDevice }, deps: NativeAuthDeps): Promise<NativeSignIn> {
  const bytes = await deps.randomBytes(32);
  if (bytes.length < 32) throw new Error("Not enough randomness for signing in.");
  const verifier = base64url(bytes);
  const r = await post<{ id?: string; code?: string; loginPath?: string; callbackScheme?: string; expiresIn?: number; error?: string }>(
    deps.fetch ?? fetch, `${server}/auth/native/start`, { app: o.app, device: o.device, challenge: challengeFor(verifier) },
  );
  const j = r.json;
  if (r.status !== 200 || !j.id || !j.code || !j.loginPath || !j.callbackScheme) {
    throw new ApiError(r.status === 404 ? "This Kith server needs updating before the app can sign in." : signInWords(j.error), r.status, j.error);
  }
  return {
    id: j.id, code: j.code, verifier, loginUrl: server + j.loginPath, callbackScheme: j.callbackScheme,
    expiresAt: (deps.now ?? Date.now)() + (j.expiresIn ?? 900) * 1000,
  };
}

/** One look: still waiting, or the session. Throws with friendly words when it ended without one. */
export async function collectNativeSession(server: string, s: Pick<NativeSignIn, "id" | "verifier">, deps: Pick<NativeAuthDeps, "fetch"> = {}): Promise<NativeSession | null> {
  const r = await post<{ pending?: boolean; token?: string; role?: Role; expiresAt?: number; error?: string }>(
    deps.fetch ?? fetch, `${server}/auth/native/token`, { id: s.id, verifier: s.verifier },
  );
  if (r.status === 200 && r.json.pending) return null;
  if (r.status === 200 && r.json.token && r.json.role && r.json.expiresAt) return { token: r.json.token, role: r.json.role, expiresAt: r.json.expiresAt };
  const code = r.status === 410 ? "expired" : r.json.error;
  throw new ApiError(signInWords(code), r.status, code);
}

/** Looks every so often until the sign-in finishes, ends, runs out of time, or `signal` stops it. */
export async function waitForNativeSession(server: string, s: NativeSignIn, o: { signal?: AbortSignal; everyMs?: number } & Pick<NativeAuthDeps, "fetch" | "now"> = {}): Promise<NativeSession> {
  const now = o.now ?? Date.now;
  for (;;) {
    if (o.signal?.aborted) throw new ApiError(signInWords("cancelled"), 0, "cancelled");
    if (now() > s.expiresAt) throw new ApiError(signInWords("expired"), 410, "expired");
    try {
      const got = await collectNativeSession(server, s, o);
      if (got) return got;
    } catch (e) {
      // A blip in the network isn't the end of a sign-in: keep looking until it runs out of time.
      if (!(e instanceof ApiError) || e.code !== "offline") throw e;
    }
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, o.everyMs ?? 1500);
      o.signal?.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
    });
  }
}

/** A local test server with KITH_DEV_LOGIN=true: sign in as the child or the parent, no provider. */
export async function devNativeSignIn(server: string, role: Role, deps: Pick<NativeAuthDeps, "fetch"> = {}): Promise<NativeSession> {
  const r = await post<NativeSession & { error?: string }>(deps.fetch ?? fetch, `${server}/auth/native/dev`, { role });
  if (r.status !== 200 || !r.json.token) throw new ApiError(signInWords(r.json.error), r.status, r.json.error);
  return { token: r.json.token, role: r.json.role, expiresAt: r.json.expiresAt };
}

/** Ends the session on the server. Returns the provider's sign-out page to open, if it has one. */
export async function nativeSignOut(server: string, token: string, deps: Pick<NativeAuthDeps, "fetch"> = {}): Promise<string | null> {
  try {
    const r = await post<{ redirect?: string | null }>(deps.fetch ?? fetch, `${server}/auth/logout`, {}, { Authorization: `Bearer ${token}` });
    return typeof r.json.redirect === "string" ? r.json.redirect : null;
  } catch {
    return null; // offline: the app forgets the token anyway
  }
}
