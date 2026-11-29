import { describe, expect, it } from "vitest";
import { domainHash, hostAllowed, hostCategories, hostOf, isPrivateAddress, logLine, parseCategoryList, plainHttpAllowed, proxyAllows, type ProxyRules } from "../src/allow.js";
import { previewOf } from "../src/preview.js";

const CATS = ["adult", "selfharm", "violence", "stunts", "substances", "hate", "gambling", "dating", "weapons", "strangers", "social", "proxies"];
/** The server's binary list format: [float64 LE hash][u8 category], primary priority first. */
function binary(entries: [string, string][]): Uint8Array {
  const buf = Buffer.alloc(entries.length * 9);
  entries.forEach(([d, c], i) => { buf.writeDoubleLE(domainHash(d), i * 9); buf.writeUInt8(CATS.indexOf(c), i * 9 + 8); });
  return buf;
}
const rulesWith = (entries: [string, string][], extra: Partial<ProxyRules> = {}): ProxyRules => ({
  mode: "blocklist", hosts: [], favourites: ["en.wikipedia.org"], words: [{ w: "porn", c: "adult" }, { w: "casino", c: "gambling" }],
  locked: ["adult", "selfharm"], categories: CATS, list: parseCategoryList(binary(entries)), support: ["samaritans.org"], ...extra,
});

describe("hashes match the server's", () => {
  it("pins the same values as server/test/blocklist.test.ts", () => {
    expect(domainHash("example.com")).toBe(domainHash("example.com"));
    expect(domainHash("example.com")).toBe(2361327466091400);
    expect(domainHash("bet365.com")).toBe(2857915010059138);
    expect(Number.isSafeInteger(domainHash("a-very-long-subdomain.of.some.example.co.uk"))).toBe(true);
  });
});

describe("links Pip follows from a page go through the same proxy rules", () => {
  // Following a link (read_web_page on a link from a page, or a chat source opened on the desk) is
  // just another page load, so the proxy decides it exactly as it decides any other.
  const block = rulesWith([["bet365.com", "gambling"], ["pornhub.com", "adult"]]);
  it("lets ordinary links through in block-list mode", () => {
    expect(proxyAllows("www.nhm.ac.uk", block)).toBe(true);
    expect(proxyAllows("en.wikipedia.org", block)).toBe(true);
  });
  it("stops blocked domains, their subdomains and host words, wherever the link came from", () => {
    expect(proxyAllows("www.bet365.com", block)).toBe(false);
    expect(proxyAllows("free-porn.example", block)).toBe(false);
    expect(proxyAllows("bigcasino.example", block)).toBe(false);
    expect(proxyAllows("printer.local", block)).toBe(false);
    expect(proxyAllows("10.0.0.1", block)).toBe(false);
    expect(proxyAllows("kith", block)).toBe(false);
  });
  it("in safe-list mode, only listed hosts (so a search engine isn't reachable unless it's listed)", () => {
    const safe = rulesWith([], { mode: "safelist", hosts: ["en.wikipedia.org"] });
    expect(proxyAllows("en.wikipedia.org", safe)).toBe(true);
    expect(proxyAllows("www.bing.com", safe)).toBe(false);
  });
});

describe("category lists", () => {
  const r = rulesWith([["pornhub.com", "adult"], ["bet365.com", "gambling"], ["omegle.com", "strangers"], ["both.example", "adult"], ["both.example", "gambling"]]);
  it("matches a domain and its subdomains to its category", () => {
    expect(hostCategories("www.bet365.com", r)).toEqual(["gambling"]);
    expect(hostCategories("cdn.pornhub.com", r)).toEqual(["adult"]);
    expect(hostCategories("www.nhm.ac.uk", r)).toEqual([]);
    expect(hostCategories("notbet365.com", r)).toEqual([]);
  });
  it("keeps the first category the server sent for a domain (primary priority first)", () => {
    expect(hostCategories("both.example", r)).toEqual(["adult"]);
  });
  it("refuses a cut-off list, so the last good one stays in use", () => {
    const good = binary([["bet365.com", "gambling"]]);
    expect(() => parseCategoryList(good.subarray(0, 5))).toThrow(/cut off/);
    expect(parseCategoryList(good).size).toBe(1);
    expect(parseCategoryList(new Uint8Array()).size).toBe(0);
  });
});

describe("precedence: allowed sites beat categories, never the primary priority ones", () => {
  const now = 1_000_000;
  const base = rulesWith([["pornhub.com", "adult"], ["bet365.com", "gambling"], ["omegle.com", "strangers"], ["proana.example", "selfharm"]]);
  it("an allowed site gets past its category, and its subdomains too", () => {
    const r = { ...base, allow: [{ host: "omegle.com", until: null }] };
    expect(proxyAllows("omegle.com", r, now)).toBe(true);
    expect(proxyAllows("www.omegle.com", r, now)).toBe(true);
  });
  it("an allowance that has run out doesn't", () => {
    const r = { ...base, allow: [{ host: "bet365.com", until: now - 1 }] };
    expect(proxyAllows("bet365.com", r, now)).toBe(false);
    expect(proxyAllows("bet365.com", { ...base, allow: [{ host: "bet365.com", until: now + 60_000 }] }, now)).toBe(true);
  });
  it("never over a primary priority category, by list or by word", () => {
    const r = { ...base, allow: [{ host: "pornhub.com", until: null }, { host: "proana.example", until: null }, { host: "free-porn.example", until: null }] };
    expect(proxyAllows("pornhub.com", r, now)).toBe(false);
    expect(proxyAllows("proana.example", r, now)).toBe(false);
    expect(proxyAllows("free-porn.example", r, now)).toBe(false);
  });
  it("never in safe-list mode either", () => {
    const r = { ...base, mode: "safelist" as const, hosts: ["pornhub.com", "bet365.com"] };
    expect(proxyAllows("pornhub.com", r, now)).toBe(false);
    expect(proxyAllows("bet365.com", r, now)).toBe(true);
  });
  it("the family's own list beats favourites; allowed sites beat the family's list", () => {
    expect(proxyAllows("en.wikipedia.org", { ...base, family: ["en.wikipedia.org"] }, now)).toBe(false);
    expect(proxyAllows("en.wikipedia.org", { ...base, family: ["en.wikipedia.org"], allow: [{ host: "en.wikipedia.org", until: null }] }, now)).toBe(true);
  });
  it("favourites beat ordinary categories, and support services are always open", () => {
    expect(proxyAllows("bet365.com", { ...base, favourites: ["bet365.com"] }, now)).toBe(true);
    expect(proxyAllows("www.samaritans.org", { ...base, mode: "safelist", hosts: [] }, now)).toBe(true);
  });
});

describe("the parent's preview", () => {
  it("takes the title and description from a page's head, as plain text", () => {
    const p = previewOf(`<html><head><title> Fun &amp; games </title><meta name="description" content="A site with &quot;games&quot;"></head>`);
    expect(p).toEqual({ title: "Fun & games", description: 'A site with "games"' });
    expect(previewOf(`<meta property="og:title" content='OG'><meta property="og:description" content='D'>`)).toEqual({ title: "OG", description: "D" });
  });
});

const list = ["en.wikipedia.org", "bbc.co.uk/bitesize", "https://www.thenational.academy/"];
describe("safe list", () => {
  it("allows listed hosts and their subdomains", () => {
    expect(hostAllowed("en.wikipedia.org", list)).toBe(true);
    expect(hostAllowed("www.bbc.co.uk", list)).toBe(true);
    expect(hostAllowed("www.thenational.academy", list)).toBe(true);
  });
  it("refuses everything else", () => {
    expect(hostAllowed("evil.com", list)).toBe(false);
    expect(hostAllowed("wikipedia.org.evil.com", list)).toBe(false);
    expect(hostAllowed("notbbc.co.uk", list)).toBe(false);
    expect(hostAllowed("de.wikipedia.org", list)).toBe(false);
  });
  it("never allows raw IP addresses", () => {
    expect(hostAllowed("192.168.1.50", ["192.168.1.50"])).toBe(false);
  });
  it("reads entries with paths and schemes", () => {
    expect(hostOf("https://www.bbc.co.uk/bitesize/x")).toBe("www.bbc.co.uk");
  });
  it("spots private addresses", () => {
    for (const ip of ["10.0.0.1", "127.0.0.1", "192.168.1.50", "172.20.1.1", "169.254.1.1", "::1", "fd00::1", "::ffff:192.168.1.1"]) expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ["208.80.154.224", "151.101.0.81", "2a00:1450::1"]) expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe("addresses that hide a private one", () => {
  it("blocks NAT64, 6to4, IPv4-compatible, site-local, multicast and benchmarking ranges", () => {
    for (const ip of [
      "64:ff9b::a00:1", "64:ff9b::10.0.0.1", "2002:c0a8:101::1", "::10.0.0.1", "::a00:1", "::", "0:0:0:0:0:0:0:1",
      "fec0::1", "ff02::1", "ff00::", "198.18.0.1", "198.19.255.255", "2001::1", "2001:db8::1", "fe80::1%eth0", "::ffff:7f00:1", "not-an-ip",
    ]) expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["198.20.0.1", "2a00:1450:4009:81f::200e", "2606:4700::6810:84e5", "::ffff:8.8.8.8"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });
});

describe("plain HTTP", () => {
  it("goes to port 80 only, as CONNECT goes to 443 only", () => {
    expect(plainHttpAllowed(new URL("http://example.com/page"))).toBe(true);
    expect(plainHttpAllowed(new URL("http://example.com:80/page"))).toBe(true);
    expect(plainHttpAllowed(new URL("http://example.com:8080/"))).toBe(false);
    expect(plainHttpAllowed(new URL("http://example.com:22/"))).toBe(false);
    expect(plainHttpAllowed(new URL("http://example.com:443/"))).toBe(false);
    expect(plainHttpAllowed(new URL("ftp://example.com/"))).toBe(false);
  });
  it("logs the host only, never the path or query", () => {
    const url = new URL("http://example.com/search?q=something+private");
    const line = logLine("GET", url.hostname);
    expect(line).toBe("GET example.com");
    expect(line).not.toMatch(/search|private/);
  });
});
