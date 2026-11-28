// Where a connector may reach ("Safe MCP" network rules), checked on the server every time:
//   - https only. Plain http only to a home-network (LAN) address, and only when the parent ticked
//     "this is on our home network" for that connector.
//   - No loopback or private addresses unless that same LAN box is ticked.
//   - Never link-local, cloud metadata, multicast, unspecified or reserved addresses, whatever is ticked.
//   - The name is looked up and every address it resolves to is checked, before every request
//     (so a name that later points somewhere else is caught), and redirects are never followed.

import net from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import { Agent, fetch as undiciFetch } from "undici";

export type AddressClass = "public" | "lan" | "blocked";
export type Resolver = (host: string) => Promise<string[]>;

export const systemResolver: Resolver = async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

/** "2001:db8::1" → its eight 16-bit groups (an IPv4 tail such as "::ffff:1.2.3.4" counts as two). */
function ipv6Groups(ip: string): number[] | null {
  let v = ip.toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (v4) {
    if (!net.isIPv4(v4[1])) return null;
    const [a, b, c, d] = v4[1].split(".").map(Number);
    v = v.slice(0, -v4[1].length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = v.split("::");
  if (halves.length > 2) return null;
  const part = (h: string) => (h ? h.split(":").map((x) => parseInt(x, 16)) : []);
  const head = part(halves[0]);
  const tail = halves.length === 2 ? part(halves[1]) : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? fill !== 0 : fill < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? fill : 0).fill(0), ...tail];
  return groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

function classifyV4(ip: string): AddressClass {
  const [a, b, c] = ip.split(".").map(Number);
  // Never: "this network", link-local (incl. the 169.254.169.254 metadata service), Alibaba's
  // 100.100.100.200 metadata, multicast/reserved, broadcast, benchmarking and documentation ranges.
  if (a === 0 || (a === 169 && b === 254) || a >= 224) return "blocked";
  if (a === 100 && b === 100 && c === 100) return "blocked";
  if ((a === 198 && (b === 18 || b === 19)) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return "blocked";
  // Home network (only with the parent's LAN box ticked): loopback, RFC 1918, carrier-grade NAT (Tailscale).
  if (a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return "lan";
  return "public";
}

/** Sorts one address into public, home network (LAN) or never-reachable. */
export function classifyAddress(ip: string): AddressClass {
  const bare = ip.replace(/^\[|\]$/g, "");
  if (net.isIPv4(bare)) return classifyV4(bare);
  const g = ipv6Groups(bare);
  if (!g) return "blocked"; // can't read it: not reachable
  const zeros = (n: number) => g.slice(0, n).every((x) => x === 0);
  if (zeros(5) && g[5] === 0xffff) return classifyV4(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`); // ::ffff:a.b.c.d
  if (zeros(7) && g[7] === 1) return "lan"; // ::1 loopback
  if (zeros(6)) return "blocked"; // :: and IPv4-compatible
  if (g[0] === 0xfd00 && g[1] === 0xec2 && g.slice(2, 7).every((x) => x === 0) && g[7] === 0x254) return "blocked"; // AWS metadata fd00:ec2::254
  if (g[0] === 0x64 && g[1] === 0xff9b) return "blocked"; // NAT64
  if (g[0] === 0x2002) return "blocked"; // 6to4
  if (g[0] === 0x2001 && g[1] === 0) return "blocked"; // Teredo
  if (g[0] === 0x2001 && g[1] === 0xdb8) return "blocked"; // documentation
  if (g[0] === 0x100 && zeros(4)) return "blocked"; // discard
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return "blocked"; // link-local, old site-local
  if ((g[0] & 0xff00) === 0xff00) return "blocked"; // multicast
  if ((g[0] & 0xfe00) === 0xfc00) return "lan"; // unique local fc00::/7
  return "public";
}

/** Names that only mean something on a home network. */
export function lanName(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return h === "localhost" || !h.includes(".") || /\.(local|lan|home|internal|localhost|home\.arpa)$/.test(h);
}

export type UrlCheck = { ok: true; url: URL; lan: boolean; addrs: string[] } | { ok: false; reason: string };

/**
 * May a connector reach this address? Resolves the name and checks every address it gives.
 * `allowLan` is the parent's "this is on our home network" box for that connector.
 */
export async function checkConnectorUrl(raw: string, opts: { allowLan: boolean; resolve?: Resolver }): Promise<UrlCheck> {
  let u: URL;
  try { u = new URL(raw); } catch { return { ok: false, reason: "That isn't a web address." }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, reason: "Only https:// addresses can be used." };
  if (u.username || u.password) return { ok: false, reason: "Put the token in the token box, not in the address." };
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!host) return { ok: false, reason: "That address has no server name." };
  let addrs: string[];
  if (net.isIP(host)) addrs = [host];
  else {
    try { addrs = await (opts.resolve ?? systemResolver)(host); } catch { return { ok: false, reason: `Couldn't find ${host}.` }; }
    if (!addrs.length) return { ok: false, reason: `Couldn't find ${host}.` };
  }
  const classes = addrs.map(classifyAddress);
  if (classes.includes("blocked")) return { ok: false, reason: `${host} points at an address Kith never connects to (link-local, cloud metadata or reserved).` };
  const lan = classes.includes("lan") || (lanName(host) && !classes.includes("public"));
  if (lan && !opts.allowLan) return { ok: false, reason: `${host} is on a home network. Tick “This is on our home network” for this connector if you meant that.` };
  if (u.protocol === "http:") {
    if (!opts.allowLan) return { ok: false, reason: "Plain http:// isn't allowed. Use https://, or tick “This is on our home network” for a server at home." };
    if (classes.includes("public")) return { ok: false, reason: "Plain http:// is only allowed to a server on your home network. Use https:// for anything on the internet." };
  }
  return { ok: true, url: u, lan, addrs };
}

/** Responses bigger than this are refused before they're read. */
export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

type FetchLike = (url: string | URL, init?: RequestInit) => Promise<Response>;

/**
 * A dispatcher that only ever connects to the addresses that were just checked, so a name can't be
 * switched to another address between the check and the connection (DNS rebinding). TLS still
 * checks the certificate against the real server name. Kept per host + addresses, a few at a time.
 */
const pinned = new Map<string, Agent>();
export function pinnedDispatcher(addrs: string[]): Agent {
  const key = addrs.join(",");
  let a = pinned.get(key);
  if (!a) {
    const list = addrs.map((address) => ({ address, family: net.isIP(address) as 4 | 6 }));
    a = new Agent({
      connect: {
        lookup: ((_host: string, options: { all?: boolean }, cb: (...args: unknown[]) => void) => {
          if (options?.all) cb(null, list);
          else cb(null, list[0].address, list[0].family);
        }) as never,
      },
    });
    if (pinned.size >= 32) { const [k, old] = pinned.entries().next().value as [string, Agent]; pinned.delete(k); void old.close().catch(() => undefined); }
    pinned.set(key, a);
  }
  return a;
}

/**
 * A fetch for one connector: checks the address before every request, connects only to the
 * addresses it checked, never follows a redirect, and refuses responses that say they're huge.
 */
export function guardedFetch(opts: { allowLan: boolean; resolve?: Resolver; fetch?: FetchLike }): FetchLike {
  return async (url, init) => {
    const check = await checkConnectorUrl(String(url), opts);
    if (!check.ok) throw new Error(check.reason);
    const r = opts.fetch
      ? await opts.fetch(url, { ...init, redirect: "manual" })
      : (await undiciFetch(String(url), { ...(init as object), redirect: "manual", dispatcher: pinnedDispatcher(check.addrs) } as never)) as unknown as Response;
    if (r.status >= 300 && r.status < 400) throw new Error(`The server tried to send Kith somewhere else (${r.status}); redirects aren't followed.`);
    const len = Number(r.headers.get("content-length") ?? 0);
    if (len > MAX_RESPONSE_BYTES) throw new Error("The server's answer was too big.");
    return r;
  };
}
