// The proxy's rules, kept separate so they're easy to test. "blocklist" mode (the default): any public
// host except those in a blocked category (the server's category lists, as hashes, plus host words)
// or on the family's own list; sites the parent allowed beat those, but never the primary priority
// categories. "safelist" mode: listed hosts only (primary priority categories still never).
import net from "node:net";

/** "bbc.co.uk/bitesize" → host "bbc.co.uk". Paths are enforced by the desk browser; the proxy works on hosts. */
export function hostOf(entry: string): string {
  return entry.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/:].*$/, "").replace(/^\*\./, "");
}

/** Names that never belong to the public web (no dot, an IP address, .local and the like). */
export const isInternalName = (h: string) => internalName(h.toLowerCase());
/** A host is allowed if it is, or is under, a listed site (www. and other subdomains included). */
export function hostAllowed(host: string, list: string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (!h || net.isIP(h)) return false; // never raw IP addresses
  return list.map(hostOf).filter(Boolean).some((site) => h === site || h.endsWith("." + site));
}

/** "2001:db8::1" → its eight 16-bit groups (an IPv4 tail such as "::ffff:1.2.3.4" counts as two). */
export function ipv6Groups(ip: string): number[] | null {
  let v = ip.toLowerCase().replace(/%.*$/, "");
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

function privateV4(ip: string): boolean {
  const [a, b, c] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127) // carrier-grade NAT
    || (a === 198 && (b === 18 || b === 19)) // benchmarking 198.18.0.0/15
    || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) // special and documentation
    || a >= 224; // multicast and reserved
}

/**
 * Private, loopback, link-local and other internal addresses are never reachable, including
 * IPv6 forms that carry an IPv4 address inside (mapped, compatible, NAT64, 6to4, Teredo).
 */
export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return privateV4(ip);
  const g = ipv6Groups(ip);
  if (!g) return true; // can't read it: not reachable
  const zeros = (n: number) => g.slice(0, n).every((x) => x === 0);
  if (zeros(5) && g[5] === 0xffff) return privateV4(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`); // ::ffff:a.b.c.d
  if (zeros(6)) return true; // ::, ::1 and IPv4-compatible ::a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b) return true; // NAT64 64:ff9b::/96 (and 64:ff9b:1::/48)
  if (g[0] === 0x2002) return true; // 6to4
  if (g[0] === 0x2001 && g[1] === 0) return true; // Teredo
  if (g[0] === 0x2001 && g[1] === 0xdb8) return true; // documentation
  if (g[0] === 0x100 && zeros(4)) return true; // discard 100::/64
  if ((g[0] & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true; // link-local, old site-local
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  return false;
}

function internalName(h: string) {
  return !h.includes(".") || net.isIP(h) !== 0 || /\.(local|lan|home|internal|intranet|corp|localhost|home\.arpa|onion)$/.test(h);
}

// ── Category lists, as hashes ───────────────────────────────────────────────────────────────
/**
 * A domain as a 53-bit number (two 32-bit FNV-style hashes). Must match the server's domainHash
 * (server/src/desk/blocklist.ts) exactly: both test suites pin the same values.
 */
export function domainHash(d: string): number {
  let a = 0x811c9dc5, b = 0x9747b28c;
  for (let i = 0; i < d.length; i++) {
    const c = d.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 15;
  }
  return (a >>> 0) * 0x200000 + ((b >>> 0) >>> 11);
}

/** Domain hash → category index, sorted for binary search. Small: 9 bytes a domain. */
export interface CategoryMap { get(hash: number): number; readonly size: number }
export const EMPTY_MAP: CategoryMap = { get: () => -1, size: 0 };

/**
 * Reads the server's binary list: entries of [8-byte hash, float64 little-endian][1-byte category
 * index], primary priority categories first (the first entry for a hash wins). Anything that
 * isn't a whole number of entries is refused, so a cut-off download never half-loads.
 */
export function parseCategoryList(buf: Uint8Array): CategoryMap {
  if (buf.length % 9 !== 0) throw new Error("the list is cut off");
  const n = buf.length / 9;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const hs = new Float64Array(n), cs = new Uint8Array(n);
  for (let i = 0; i < n; i++) { hs[i] = view.getFloat64(i * 9, true); cs[i] = view.getUint8(i * 9 + 8); }
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((x, y) => (hs[x] - hs[y]) || (x - y));
  const h = new Float64Array(n), c = new Uint8Array(n);
  let m = 0;
  for (const i of order) {
    if (m && h[m - 1] === hs[i]) continue; // the earlier entry (primary first) wins
    h[m] = hs[i]; c[m] = cs[i]; m++;
  }
  const hh = h.slice(0, m), cc = c.slice(0, m);
  return {
    size: m,
    get(x: number) {
      let lo = 0, hi = m - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        if (hh[mid] === x) return cc[mid];
        if (hh[mid] < x) lo = mid + 1; else hi = mid - 1;
      }
      return -1;
    },
  };
}

export interface ProxyRules {
  mode: "blocklist" | "safelist";
  /** Safe-list mode: the only hosts (the safe list, asset hosts and sites the parent allowed). */
  hosts: string[];
  /** Favourites beat every category except the primary priority ones (as on the server). */
  favourites?: string[];
  /** Sites the parent allowed (approved asks): beat categories and the family's list, never primary priority ones. */
  allow?: { host: string; until: number | null }[];
  /** Support services: always reachable. */
  support?: string[];
  /** The family's own blocked sites. */
  family?: string[];
  /** Host words, each with its category. */
  words: { w: string; c: string }[];
  /** Primary priority categories: never allowed, by anyone. */
  locked?: string[];
  /** Category index → key, for the list's 1-byte categories. */
  categories?: string[];
  /** The hashed lists. */
  list?: CategoryMap;
}

const under = (h: string, site: string) => h === site || h.endsWith("." + site);
const wordHit = (h: string, w: string) => h.split(/[.-]/).some((p) => p === w || (w.length >= 5 && p.includes(w)));

/** The categories a host is in (lists, built-ins and words), primary priority ones first. */
export function hostCategories(host: string, r: ProxyRules): string[] {
  const h = host.toLowerCase().replace(/\.$/, "");
  const labels = h.split(".");
  const out = new Set<string>();
  for (let i = 0; i < labels.length - 1; i++) {
    const ci = r.list?.get(domainHash(labels.slice(i).join("."))) ?? -1;
    if (ci >= 0) out.add(r.categories?.[ci] ?? String(ci));
  }
  for (const w of r.words) if (wordHit(h, w.w)) out.add(w.c);
  const locked = new Set(r.locked ?? []);
  return [...out].sort((a, b) => Number(locked.has(b)) - Number(locked.has(a)));
}

/**
 * Whether the proxy lets a host through. In order: internal names (never); support services
 * (always); primary priority categories (never, whatever is allowed); safe-list mode: listed hosts
 * only; sites the parent allowed; the family's blocked list; favourites; the other categories.
 */
export function proxyAllows(host: string, r: ProxyRules, now = Date.now()): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (internalName(h)) return false;
  if ((r.support ?? []).some((s) => under(h, s))) return true;
  const cats = hostCategories(h, r);
  const locked = new Set(r.locked ?? []);
  if (cats.some((c) => locked.has(c))) return false;
  if (r.mode === "safelist") return hostAllowed(h, r.hosts);
  if ((r.allow ?? []).some((a) => under(h, a.host) && (a.until === null || a.until > now))) return true;
  if ((r.family ?? []).some((f) => under(h, hostOf(f)))) return false;
  if ((r.favourites ?? []).some((f) => under(h, hostOf(f)))) return true;
  return cats.length === 0;
}

/** Plain HTTP goes to port 80 only (as CONNECT goes to 443 only). Anything else is refused. */
export function plainHttpAllowed(url: URL): boolean {
  return url.protocol === "http:" && (url.port === "" || url.port === "80");
}

/** What the log keeps of a request: the method and host, never the path or query (they can hold what she searched for). */
export function logLine(method: string, host: string): string {
  return `${method} ${host}`;
}
