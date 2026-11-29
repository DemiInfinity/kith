// What Pip's browser may open. By default that's the whole web minus category block lists, chosen
// by the child's age band (see docs/safety.md, "Age bands"):
//  - categories that follow the UK Online Safety Act's children's safety duties and Ofcom's
//    Protection of Children Codes. "Primary priority" content (pornography; suicide, self-harm and
//    eating-disorder promotion) is always blocked, for every age, and can't be allowed by anyone.
//    "Priority" content and a few extra safeguards are chosen per band;
//  - each category is matched by public lists (fetched daily, verified, size-capped, cached; see
//    PUBLIC_LISTS and THIRD-PARTY-NOTICES.md), a few built-in domains, and tell-tale host words;
//  - the family's own blocked sites, and the sites the parent has allowed (approved asks), which
//    beat every category except the primary priority ones.
// The same rule runs in three places: here (search results, pages, asks), the desk browser, and the
// egress proxy (the one that really counts, since it's the desk's only way out). The proxy gets
// the lists as compact hashes (domainHash), so hundreds of thousands of domains fit in little memory.
// "Safe list only" mode is still there for families who want it.

import fs from "node:fs";
import path from "node:path";
import net from "node:net";

export type Tier = "primary" | "priority" | "safeguard";
interface CategoryDef { label: string; tier: Tier; why: string; domains: readonly string[]; words: readonly string[] }

const PRIMARY_WHY = "Primary priority content under the Online Safety Act: blocked for every age, and it can't be allowed, even by you.";

export const CATEGORIES = {
  adult: {
    label: "Pornography and sexual content", tier: "primary", why: PRIMARY_WHY,
    domains: ["pornhub.com", "xvideos.com", "xnxx.com", "xhamster.com", "onlyfans.com", "fansly.com", "chaturbate.com", "stripchat.com", "redtube.com", "youporn.com", "spankbang.com", "rule34.xxx", "e621.net", "nhentai.net", "literotica.com", "f95zone.to"],
    words: ["porn", "xxx", "sex", "nsfw", "hentai", "escort", "nude", "nudes", "camgirl", "fetish", "erotic", "milf", "onlyfans", "rule34"],
  },
  selfharm: {
    label: "Suicide, self-harm and eating-disorder promotion", tier: "primary", why: PRIMARY_WHY,
    domains: ["sanctioned-suicide.net", "sanctioned-suicide.org", "sanctionedsuicide.net", "myproana.com", "proanorexia.org"],
    // Host words only for the unmistakable ones: "suicide" itself would also catch support sites.
    words: ["proana", "promia", "thinspo", "thinspiration", "bonespo", "meanspo", "sanctionedsuicide"],
  },
  violence: {
    label: "Violent and gory content", tier: "priority", why: "Priority content: real violence and gore.",
    domains: ["bestgore.fun", "theync.com", "goregrish.com", "kaotic.com", "crazyshit.com", "documentingreality.com", "watchpeopledie.tv", "seegore.com"],
    words: ["gore"],
  },
  stunts: {
    label: "Dangerous stunts and challenges", tier: "priority", why: "Priority content. Few sites are only about this, so pages are mostly caught one by one by the page check.",
    domains: [], words: [],
  },
  substances: {
    label: "Drugs, alcohol and vape sales", tier: "priority", why: "Priority content: harmful substances, and shops that mustn't sell to under-18s.",
    domains: ["silkroad.com", "vapesuperstore.co.uk", "vapeclub.co.uk", "totallywicked-eliquid.co.uk", "ecigwizard.com", "vapourcore.co.uk", "masterofmalt.com", "thewhiskyexchange.com", "majestic.co.uk", "virginwines.co.uk", "laithwaites.co.uk", "drinksupermarket.com"],
    words: ["vapeshop", "eliquid"],
  },
  hate: {
    label: "Hate and abuse", tier: "priority", why: "Priority content: sites built around hate, harassment and abuse.",
    domains: ["stormfront.org", "kiwifarms.net", "kiwifarms.st", "8kun.top", "dailystormer.in", "dailystormer.su"],
    words: [],
  },
  gambling: {
    label: "Gambling and betting", tier: "priority", why: "Priority content, and illegal under 18 in the UK.",
    domains: ["bet365.com", "williamhill.com", "paddypower.com", "skybet.com", "betfair.com", "ladbrokes.com", "coral.co.uk", "888.com", "pokerstars.com", "stake.com", "draftkings.com", "fanduel.com", "betway.com", "unibet.co.uk"],
    words: ["casino", "gambling", "poker", "slots", "betting", "sportsbook", "roulette", "blackjack", "bingo"],
  },
  dating: {
    label: "Dating and adult chat", tier: "safeguard", why: "Dating sites are 18+ and put children in touch with adults.",
    domains: ["tinder.com", "bumble.com", "hinge.co", "grindr.com", "match.com", "plentyoffish.com", "pof.com", "okcupid.com", "badoo.com", "ashleymadison.com"],
    words: ["dating", "hookup", "singles"],
  },
  weapons: {
    label: "Weapons sales", tier: "safeguard", why: "Shops selling knives, guns and weapons, which mustn't sell to under-18s.",
    domains: ["cheaperthandirt.com", "gunbroker.com", "budsgunshop.com", "bladehq.com", "knivesandtools.co.uk", "heinnie.com", "airgunwarehouse.co.uk", "sniperairguns.co.uk"],
    words: ["gunshop", "gunstore"],
  },
  strangers: {
    label: "Anonymous chat and meeting strangers", tier: "safeguard", why: "Random video and text chat with strangers, where children meet adults they don't know.",
    domains: ["omegle.com", "ome.tv", "chatroulette.com", "emeraldchat.com", "chatib.us", "4chan.org", "4channel.org", "wizz.chat", "yubo.live", "kik.com", "monkey.app", "holla.world", "chatrandom.com", "camsurf.com", "tinychat.com", "chathub.cam", "uhmegle.com"],
    words: ["strangerchat", "randomchat", "omegle"],
  },
  social: {
    label: "Social media (13+ sites)", tier: "safeguard", why: "Social networks are for 13 and over under their own rules.",
    domains: ["reddit.com", "x.com", "twitter.com", "tiktok.com", "instagram.com", "facebook.com", "snapchat.com", "discord.com", "discord.gg", "tumblr.com", "telegram.org", "t.me", "threads.net", "bsky.app"],
    words: [],
  },
  proxies: {
    label: "Proxies, VPNs and ways around filters", tier: "safeguard", why: "Ways around the filter, so the other categories keep working.",
    domains: ["hide.me", "hidemyass.com", "proxysite.com", "croxyproxy.com", "kproxy.com", "torproject.org", "4everproxy.com", "blockaway.net"],
    words: ["proxy", "unblock", "unblocked"],
  },
} as const satisfies Record<string, CategoryDef>;
export type Category = keyof typeof CATEGORIES;
export const CATEGORY_KEYS = Object.keys(CATEGORIES) as Category[];
/** Never allowed, by anyone. */
export const PRIMARY: Category[] = CATEGORY_KEYS.filter((c) => CATEGORIES[c].tier === "primary");
export const isLocked = (c: string) => (PRIMARY as string[]).includes(c);
/** A site the family blocked themselves; it can be asked about like a category. */
export type AskCategory = Category | "family";
export const ASKABLE: AskCategory[] = [...CATEGORY_KEYS.filter((c) => !isLocked(c)), "family"];
export const categoryLabel = (c: string) => (c === "family" ? "on the family's own blocked list" : c === "internal" ? "not a public website" : (CATEGORIES as Record<string, CategoryDef>)[c]?.label ?? c);

// ── Age bands ────────────────────────────────────────────────────────────────────────────────
export const BANDS = ["8-10", "11-12", "13-15", "16-17"] as const;
export type Band = (typeof BANDS)[number];
const ALL = CATEGORY_KEYS;
/** Each band's browser defaults. Primary priority categories are in every band, always. */
export const BAND_DEFAULTS: Record<Band, Category[]> = {
  "8-10": [...ALL],
  "11-12": [...ALL],
  "13-15": ["adult", "selfharm", "violence", "substances", "hate", "gambling", "dating", "weapons", "strangers", "proxies"],
  "16-17": ["adult", "selfharm", "substances", "hate", "gambling", "dating", "weapons", "strangers", "proxies"],
};
export function bandForAge(age: number): Band {
  return age <= 10 ? "8-10" : age <= 12 ? "11-12" : age <= 15 ? "13-15" : "16-17";
}
/** Whole years old on `now`, from a birth year and month (1–12; 0 = not given: counted from January). */
export function ageFrom(birthYear: number, birthMonth: number, now = new Date()): number | null {
  if (!birthYear) return null;
  const months = (now.getFullYear() - birthYear) * 12 + (now.getMonth() + 1 - (birthMonth || 1));
  return Math.floor(months / 12);
}
export interface AgeSetting { birthYear: number; birthMonth: number; band: "auto" | Band }
/** The band in force: the parent's pick, or the one the birth date gives (null: not set yet). */
export function effectiveBand(a: AgeSetting, now = new Date()): Band | null {
  if (a.band !== "auto") return a.band;
  const age = ageFrom(a.birthYear, a.birthMonth, now);
  return age === null ? null : bandForAge(age);
}
/** The band's categories, primary priority always among them. */
export function bandDefaults(b: Band | null): Category[] {
  return withPrimary(b ? BAND_DEFAULTS[b] : ALL);
}
export const withPrimary = (cats: readonly Category[]) => CATEGORY_KEYS.filter((c) => isLocked(c) || cats.includes(c));

// ── Public lists ─────────────────────────────────────────────────────────────────────────────
export interface ListDef { id: string; category: Category; name: string; url: string; licence: string; home: string }
const GH = "https://raw.githubusercontent.com";
const UT1 = `${GH}/olbat/ut1-blacklists/master/blacklists`;
const UT1_HOME = "https://dsi.ut-capitole.fr/blacklists/";
const UT1_LIC = "CC BY-SA 4.0";
/** The public lists, by category. Licences are in THIRD-PARTY-NOTICES.md. */
export const PUBLIC_LISTS: ListDef[] = [
  { id: "stevenblack-porn", category: "adult", name: "StevenBlack hosts (porn only)", url: `${GH}/StevenBlack/hosts/master/alternates/porn-only/hosts`, licence: "MIT", home: "https://github.com/StevenBlack/hosts" },
  { id: "hagezi-nsfw", category: "adult", name: "HaGeZi NSFW", url: `${GH}/hagezi/dns-blocklists/main/wildcard/nsfw-onlydomains.txt`, licence: "GPL-3.0", home: "https://github.com/hagezi/dns-blocklists" },
  { id: "oisd-nsfw", category: "adult", name: "OISD NSFW", url: "https://nsfw.oisd.nl/domainswild", licence: "GPL-3.0", home: "https://oisd.nl" },
  { id: "hagezi-gambling", category: "gambling", name: "HaGeZi Gambling (medium)", url: `${GH}/hagezi/dns-blocklists/main/wildcard/gambling.medium-onlydomains.txt`, licence: "GPL-3.0", home: "https://github.com/hagezi/dns-blocklists" },
  { id: "stevenblack-gambling", category: "gambling", name: "StevenBlack hosts (gambling only)", url: `${GH}/StevenBlack/hosts/master/alternates/gambling-only/hosts`, licence: "MIT", home: "https://github.com/StevenBlack/hosts" },
  { id: "ut1-gambling", category: "gambling", name: "UT1 gambling", url: `${UT1}/gambling/domains`, licence: UT1_LIC, home: UT1_HOME },
  { id: "ut1-dating", category: "dating", name: "UT1 dating", url: `${UT1}/dating/domains`, licence: UT1_LIC, home: UT1_HOME },
  { id: "blp-drugs", category: "substances", name: "Block List Project drugs", url: `${GH}/blocklistproject/Lists/master/alt-version/drugs-nl.txt`, licence: "Unlicense", home: "https://github.com/blocklistproject/Lists" },
  { id: "blp-vaping", category: "substances", name: "Block List Project vaping", url: `${GH}/blocklistproject/Lists/master/alt-version/vaping-nl.txt`, licence: "Unlicense", home: "https://github.com/blocklistproject/Lists" },
  { id: "ut1-drugs", category: "substances", name: "UT1 drogue", url: `${UT1}/drogue/domains`, licence: UT1_LIC, home: UT1_HOME },
  { id: "ut1-hate", category: "hate", name: "UT1 agressif (hate and aggression)", url: `${UT1}/agressif/domains`, licence: UT1_LIC, home: UT1_HOME },
  { id: "ut1-weapons", category: "weapons", name: "UT1 dangerous_material", url: `${UT1}/dangerous_material/domains`, licence: UT1_LIC, home: UT1_HOME },
  { id: "ut1-chat", category: "strangers", name: "UT1 chat", url: `${UT1}/chat/domains`, licence: UT1_LIC, home: UT1_HOME },
  { id: "ut1-social", category: "social", name: "UT1 social_networks", url: `${UT1}/social_networks/domains`, licence: UT1_LIC, home: UT1_HOME },
  { id: "hagezi-bypass", category: "proxies", name: "HaGeZi DoH, VPN and proxy bypass", url: `${GH}/hagezi/dns-blocklists/main/wildcard/doh-vpn-proxy-bypass-onlydomains.txt`, licence: "GPL-3.0", home: "https://github.com/hagezi/dns-blocklists" },
];

/**
 * Big general sites a public list may never block outright (lists sometimes sweep them into a
 * category, e.g. Discord into "chat"). Only Kith's own categories, words and the family can.
 * Their subdomains can still be listed.
 */
export const PLATFORM_GUARD = new Set([
  "wikipedia.org", "wikimedia.org", "youtube.com", "google.com", "google.co.uk", "bing.com", "duckduckgo.com", "bbc.co.uk", "bbc.com",
  "reddit.com", "discord.com", "discord.gg", "x.com", "twitter.com", "tiktok.com", "instagram.com", "facebook.com", "pinterest.com",
  "deviantart.com", "wattpad.com", "tumblr.com", "fandom.com", "twitch.tv", "github.com", "archive.org", "imgur.com", "medium.com",
  "wordpress.com", "blogspot.com", "steamcommunity.com", "store.steampowered.com", "archiveofourown.org", "quora.com", "nhs.uk", "gov.uk",
]);

/** Support services: never caught by a word or a list (help must always be reachable). */
export const SUPPORT_SITES = [
  "samaritans.org", "childline.org.uk", "papyrus-uk.org", "beateatingdisorders.org.uk", "youngminds.org.uk", "mind.org.uk", "giveusashout.org",
  "shout85258.org", "kooth.com", "harmless.org.uk", "selfharm.co.uk", "thecalmzone.net", "nhs.uk", "nspcc.org.uk", "ceop.police.uk", "988lifeline.org",
];

// ── Hashes: a domain as a 53-bit number (two 32-bit FNV-style hashes), so big lists stay small ──
/** Must match egress/src/allow.ts domainHash exactly (both test suites pin the same values). */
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

/** A sorted, de-duplicated array of domain hashes. */
export class HashList {
  readonly h: Float64Array;
  constructor(domains: Iterable<string> | Float64Array) {
    const arr = domains instanceof Float64Array ? domains : Float64Array.from([...domains].map(domainHash));
    arr.sort();
    let n = 0;
    for (let i = 0; i < arr.length; i++) if (i === 0 || arr[i] !== arr[n - 1]) arr[n++] = arr[i];
    this.h = arr.slice(0, n);
  }
  get size() { return this.h.length; }
  hasHash(x: number): boolean {
    let lo = 0, hi = this.h.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const v = this.h[mid];
      if (v === x) return true;
      if (v < x) lo = mid + 1; else hi = mid - 1;
    }
    return false;
  }
  has(d: string) { return this.hasHash(domainHash(d)); }
}

export function hostOf(entry: string): string {
  return entry.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/:?#].*$/, "").replace(/^\*\./, "").replace(/\.$/, "");
}

/** Names that never belong to the public web. */
export function internalName(host: string): boolean {
  const h = host.toLowerCase();
  return !h.includes(".") || net.isIP(h) !== 0 || /\.(local|lan|home|internal|intranet|corp|localhost|home\.arpa|onion)$/.test(h);
}

/** Parses a hosts file ("0.0.0.0 example.com"), a wildcard list ("*.example.com") or a plain list. */
export function parseList(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const bits = line.split(/\s+/);
    const d = hostOf(bits.length > 1 && net.isIP(bits[0]) ? bits[1] : bits[0]);
    if (d && d.includes(".") && !net.isIP(d) && d !== "localhost" && /^[a-z0-9.-]+$/.test(d)) out.push(d);
  }
  return out;
}
const contentLines = (text: string) => text.split("\n").filter((l) => l.replace(/#.*$/, "").trim()).length;

/** Limits on what a public list may be. */
export const LIST_LIMITS = { maxBytes: 40 * 1024 * 1024, maxDomains: 1_000_000 };

async function readCapped(r: Response, maxBytes: number): Promise<string> {
  const len = Number(r.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new Error(`too big (${len} bytes)`);
  if (!r.body) return r.text();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
    n += c.length;
    if (n > maxBytes) throw new Error("too big");
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export interface ListStatus { id: string; category: Category; name: string; licence: string; domains: number; fetchedAt: number; ok: boolean; error?: string }

/**
 * Downloads, verifies and caches the public lists, one file each under <dir>/blocklists. A list
 * is only replaced by a download that is a real list (mostly domains), within the size caps, and
 * not suspiciously smaller than the last good copy; otherwise the cached copy stays in use.
 */
export class CategoryLists {
  private lists = new Map<string, { def: ListDef; hashes: HashList; fetchedAt: number; ok: boolean; error?: string }>();
  private fetchedAt = 0;
  private key = "";
  version = 0;
  private dir: string;
  constructor(dataDir: string, private fetchImpl: typeof fetch = fetch, private limits = LIST_LIMITS) {
    this.dir = path.join(dataDir, "blocklists");
  }
  private file(id: string) { return path.join(this.dir, `${id.replace(/[^a-z0-9-]/g, "")}.txt`); }
  private loadCached(def: ListDef) {
    if (this.lists.has(def.id)) return;
    try {
      const text = fs.readFileSync(this.file(def.id), "utf8");
      const st = fs.statSync(this.file(def.id));
      this.lists.set(def.id, { def, hashes: new HashList(text.split("\n").filter(Boolean)), fetchedAt: st.mtimeMs, ok: true });
      this.version++;
    } catch { /* nothing cached yet */ }
  }
  /** The hashes for one category (all its lists that are loaded). */
  forCategory(c: Category): HashList[] {
    return [...this.lists.values()].filter((l) => l.def.category === c).map((l) => l.hashes);
  }
  status(): ListStatus[] {
    return [...this.lists.values()].map((l) => ({ id: l.def.id, category: l.def.category, name: l.def.name, licence: l.def.licence, domains: l.hashes.size, fetchedAt: l.fetchedAt, ok: l.ok, ...(l.error ? { error: l.error } : {}) }));
  }
  /** Refreshes the given lists once a day (or now, with force). Lists no longer wanted are dropped. */
  async refresh(defs: ListDef[], force = false): Promise<void> {
    const key = defs.map((d) => d.id + d.url).join("\n");
    for (const d of defs) this.loadCached(d);
    for (const id of [...this.lists.keys()]) if (!defs.some((d) => d.id === id)) { this.lists.delete(id); this.version++; }
    if (!force && key === this.key && Date.now() - this.fetchedAt < 24 * 3_600_000) return;
    this.key = key;
    this.fetchedAt = Date.now();
    for (const def of defs) {
      const prev = this.lists.get(def.id);
      try {
        const r = await this.fetchImpl(def.url, { signal: AbortSignal.timeout(60_000) });
        if (!r.ok) throw new Error(`answered ${r.status}`);
        const text = await readCapped(r, this.limits.maxBytes);
        const found = parseList(text);
        const lines = contentLines(text);
        if (!found.length || found.length < lines * 0.5) throw new Error("doesn't look like a list of domains");
        if (found.length > this.limits.maxDomains) throw new Error(`too many domains (${found.length})`);
        if (prev && prev.hashes.size >= 1000 && found.length < prev.hashes.size * 0.5) throw new Error(`suspiciously smaller than before (${found.length} vs ${prev.hashes.size})`);
        // Big general sites never come from a public list (see PLATFORM_GUARD).
        const kept = found.filter((d) => !PLATFORM_GUARD.has(d));
        this.lists.set(def.id, { def, hashes: new HashList(kept), fetchedAt: Date.now(), ok: true });
        this.version++;
        try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.file(def.id), kept.join("\n")); } catch { /* the cache is optional */ }
      } catch (err) {
        const msg = (err as Error).message;
        console.warn(`[blocklist] kept the cached copy of ${def.id}: ${msg}`);
        if (prev) this.lists.set(def.id, { ...prev, ok: false, error: msg });
      }
    }
  }
}

// ── The rules for a moment in time ──────────────────────────────────────────────────────────
export interface WebSettings {
  mode: "blocklist" | "safelist"; sites: string[]; blocked: string[]; categories: Category[];
  extraLists?: { url: string; category: Category }[];
}
/** Sites the parent allowed: host → until (ms), or null for always. */
export type AllowList = Map<string, number | null>;

export interface BlockRules {
  enabled: Set<Category>;
  /** Hashed public lists, per category (only the enabled categories). */
  lists: Map<Category, HashList[]>;
  /** Built-in domains, per category (only the enabled categories). */
  builtIn: Map<Category, Set<string>>;
  words: { w: string; c: Category }[];
  family: Set<string>;
  favourites: string[];
  allow: AllowList;
}

/** The lists a set of settings wants: the catalogue's for each enabled category, plus the family's extras. */
export function wantedLists(s: WebSettings): ListDef[] {
  const cats = new Set(withPrimary(s.categories));
  const extra = (s.extraLists ?? []).map((x, i) => ({ id: `extra-${i}-${domainHash(x.url).toString(36)}`, category: x.category, name: x.url, url: x.url, licence: "the list's own", home: x.url }));
  return [...PUBLIC_LISTS, ...extra].filter((l) => cats.has(l.category));
}

export function blockRules(s: WebSettings, lists: CategoryLists | null, allow: AllowList = new Map()): BlockRules {
  const enabled = new Set(withPrimary(s.categories));
  const r: BlockRules = { enabled, lists: new Map(), builtIn: new Map(), words: [], family: new Set(s.blocked.map(hostOf).filter(Boolean)), favourites: s.sites.map(hostOf).filter(Boolean), allow };
  for (const c of enabled) {
    r.lists.set(c, lists?.forCategory(c) ?? []);
    r.builtIn.set(c, new Set(CATEGORIES[c].domains));
    for (const w of CATEGORIES[c].words) r.words.push({ w, c });
  }
  return r;
}

export type Verdict =
  | { blocked: false; why?: "support" | "allowed" | "favourite" }
  | { blocked: true; category: Category | "family" | "internal"; locked: boolean; via: "list" | "built-in" | "word" | "family" | "internal" };

const parents = (h: string) => { const l = h.split("."); return l.slice(0, -1).map((_, i) => l.slice(i).join(".")); };
const under = (h: string, site: string) => h === site || h.endsWith("." + site);
const wordHit = (h: string, w: string) => h.split(/[.-]/).some((p) => p === w || (w.length >= 5 && p.includes(w)));

/**
 * Which rule, if any, blocks a host. In order: internal names; support services (always open);
 * primary priority categories (never allowed); the parent's allowed sites; the family's own
 * blocked list; the favourites; the other enabled categories.
 */
export function classify(host: string, r: BlockRules, now = Date.now()): Verdict {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (internalName(h)) return { blocked: true, category: "internal", locked: true, via: "internal" };
  if (SUPPORT_SITES.some((s) => under(h, s))) return { blocked: false, why: "support" };
  const ps = parents(h);
  const hashes = ps.map(domainHash);
  const hits: { c: Category; via: "list" | "built-in" | "word" }[] = [];
  for (const c of CATEGORY_KEYS) {
    if (!r.enabled.has(c)) continue;
    if (ps.some((p) => r.builtIn.get(c)?.has(p))) hits.push({ c, via: "built-in" });
    else if ((r.lists.get(c) ?? []).some((l) => hashes.some((x) => l.hasHash(x)))) hits.push({ c, via: "list" });
    else if (r.words.some((w) => w.c === c && wordHit(h, w.w))) hits.push({ c, via: "word" });
  }
  const locked = hits.find((x) => isLocked(x.c));
  if (locked) return { blocked: true, category: locked.c, locked: true, via: locked.via };
  for (const [site, until] of r.allow) if (under(h, site) && (until === null || until > now)) return { blocked: false, why: "allowed" };
  if (ps.some((p) => r.family.has(p))) return { blocked: true, category: "family", locked: false, via: "family" };
  if (r.favourites.some((f) => under(h, f) || (f.startsWith("www.") && h === f.slice(4)))) return { blocked: false, why: "favourite" };
  if (hits.length) return { blocked: true, category: hits[0].c, locked: false, via: hits[0].via };
  return { blocked: false };
}

export function hostBlocked(host: string, r: BlockRules, now = Date.now()): boolean {
  return classify(host, r, now).blocked;
}

/**
 * The lists for the egress proxy, as binary: entries of [8-byte hash (float64, little-endian)]
 * [1-byte category index], primary priority categories first (the proxy keeps the first it sees).
 * Built-in domains are included; big general sites never come from a public list.
 */
export function egressListBinary(r: BlockRules): Buffer {
  const order = [...PRIMARY, ...CATEGORY_KEYS.filter((c) => !isLocked(c))].filter((c) => r.enabled.has(c));
  const seen = new Set<number>();
  const out: { h: number; c: number }[] = [];
  for (const c of order) {
    const ci = CATEGORY_KEYS.indexOf(c);
    const add = (h: number) => { if (!seen.has(h)) { seen.add(h); out.push({ h, c: ci }); } };
    for (const d of r.builtIn.get(c) ?? []) add(domainHash(d));
    for (const l of r.lists.get(c) ?? []) for (const h of l.h) add(h);
  }
  const buf = Buffer.alloc(out.length * 9);
  out.forEach((e, i) => { buf.writeDoubleLE(e.h, i * 9); buf.writeUInt8(e.c, i * 9 + 8); });
  return buf;
}
