// The server address a native app is pointed at. Same rule as the Tauri app's start page:
// https anywhere, plain http only on this computer or the home network (a home server without a
// certificate), never http across the internet.

import type { SignInInfo } from "./types";

export type ServerCheck = { ok: true; url: string } | { ok: false; error: string };

/** Whether a host is this computer or the home network (where plain http is allowed). */
export function isHomeHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  // The same set Apple's NSAllowsLocalNetworking lets through: .local, bare names and IP addresses.
  if (h === "localhost" || h === "::1" || h.endsWith(".local")) return true;
  if (!h.includes(".") && !h.includes(":")) return true; // a bare name on the home network, e.g. "kith"
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h); // IPv6 unique-local and link-local
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

/** Tidies what someone typed into an origin ("ai.example.com" → "https://ai.example.com"). */
export function normalizeServer(input: string): ServerCheck {
  const raw = input.trim();
  if (!raw) return { ok: false, error: "Type your Kith server’s address." };
  // Parsed by hand: React Native's URL has no protocol/host getters (they throw "not implemented").
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)/i.exec(withScheme);
  if (!m) return { ok: false, error: "That doesn’t look like an address." };
  const scheme = m[1].toLowerCase();
  if (scheme !== "https" && scheme !== "http") return { ok: false, error: "The address should start with https://." };
  if (m[2].includes("@")) return { ok: false, error: "Leave the name and password out of the address." };
  const hp = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?$/i.exec(m[2]);
  if (!hp || hp[1].startsWith(".") || hp[1].endsWith(".") || hp[1].includes("..") || (hp[2] && Number(hp[2]) > 65535)) {
    return { ok: false, error: "That doesn’t look like an address." };
  }
  const host = hp[1].toLowerCase();
  if (scheme === "http" && !isHomeHost(host)) {
    return { ok: false, error: "Use https:// for a server outside your home network." };
  }
  // Only the origin: Kith lives at the root of its address. (The default port is left out.)
  const port = hp[2] && !((scheme === "https" && hp[2] === "443") || (scheme === "http" && hp[2] === "80")) ? `:${Number(hp[2])}` : "";
  return { ok: true, url: `${scheme}://${host}${port}` };
}

/** Asks the server how it signs people in, which also shows it really is a Kith server. */
export async function checkServer(url: string, doFetch: typeof fetch = fetch, timeoutMs = 10_000): Promise<SignInInfo> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    let res: Response;
    try {
      res = await doFetch(`${url}/api/public/signin`, { credentials: "omit", signal: ctrl.signal });
    } catch {
      throw new Error("Can’t reach that address. Check it, and that you’re on the internet.");
    }
    const j = (await res.json().catch(() => null)) as Partial<SignInInfo> | null;
    if (!res.ok || !j || typeof j.oidc !== "boolean" || typeof j.dev !== "boolean") {
      throw new Error("That address answers, but it isn’t a Kith server.");
    }
    return { oidc: j.oidc, dev: j.dev, label: typeof j.label === "string" ? j.label : "" };
  } finally {
    clearTimeout(timer);
  }
}
