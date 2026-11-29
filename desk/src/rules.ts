// What the desk browser may load. Pure, so it's testable without a browser.
// "blocklist" (the default): the whole web over https, minus blocked sites and host words.
// "safelist": only the listed sites. The egress proxy applies the big public block list on top.
// Sites the parent allowed (approved asks) beat `blocked` and `words`, but never the primary
// priority ones (`hardBlocked`, `hardWords`: pornography; suicide, self-harm and eating-disorder
// promotion), which no one can allow. Support services are always reachable.

export interface BrowseRules {
  mode?: "blocklist" | "safelist";
  sites: string[];
  assetHosts: string[];
  blocked?: string[];
  words?: string[];
  allow?: string[];
  support?: string[];
  hardBlocked?: string[];
  hardWords?: string[];
}

const strip = (s: string) => s.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
const hostOf = (s: string) => strip(s).replace(/[/:?#].*$/, "").replace(/^\*\./, "");

function internalName(h: string) {
  return !h.includes(".") || /^[\d.]+$/.test(h) || h.includes(":") || /\.(local|lan|home|internal|intranet|corp|localhost|home\.arpa|onion)$/.test(h);
}

function listedOrWord(h: string, domains: string[] = [], words: string[] = []): boolean {
  const blocked = new Set(domains.map(hostOf));
  const labels = h.split(".");
  for (let i = 0; i < labels.length - 1; i++) if (blocked.has(labels.slice(i).join("."))) return true;
  const parts = h.split(/[.-]/);
  return words.some((w) => parts.some((p) => p === w || (w.length >= 5 && p.includes(w))));
}
const under = (h: string, sites: string[] = []) => sites.map(hostOf).some((s) => h === s || h.endsWith("." + s));

/** Blocked for everyone, always: internal names, and primary priority domains and words (support services excepted). */
export function hardBlocked(host: string, rules: BrowseRules): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (internalName(h)) return true;
  if (under(h, rules.support)) return false;
  return listedOrWord(h, rules.hardBlocked, rules.hardWords);
}

export function hostBlocked(host: string, rules: BrowseRules): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (hardBlocked(h, rules)) return true;
  if (under(h, rules.support) || under(h, rules.allow)) return false;
  return listedOrWord(h, rules.blocked, rules.words);
}

function onList(u: URL, sites: string[]): boolean {
  const host = u.hostname.toLowerCase();
  const path = u.pathname.toLowerCase();
  return sites.map(strip).some((entry) => {
    const [h, ...rest] = entry.split("/");
    const prefix = rest.length ? "/" + rest.join("/") : "";
    const hostOk = host === h || host.endsWith("." + h) || (h.startsWith("www.") && host === h.slice(4));
    return hostOk && (!prefix || path === prefix || path.startsWith(prefix + "/") || path.startsWith(prefix));
  });
}

/** Page navigations: https only; then the safe list, or "not blocked". */
export function pageAllowed(url: string, rules: BrowseRules): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  if (hardBlocked(u.hostname, rules)) return false;
  if ((rules.mode ?? "safelist") === "safelist") return onList(u, [...rules.sites, ...(rules.allow ?? []), ...(rules.support ?? [])]);
  if (onList(u, rules.sites) && !onList(u, rules.blocked ?? [])) return true;
  return !hostBlocked(u.hostname, rules);
}

/**
 * Everything a page loads (scripts, data, images, fonts, sockets) must come from a host that's
 * allowed, over https or wss. Which methods may be used is decided by the browser (Pip only reads).
 */
export function resourceAllowed(url: string, type: string, _method: string, rules: BrowseRules): boolean {
  if (type === "document") return pageAllowed(url, rules);
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol === "data:" || u.protocol === "blob:") return true;
  if (u.protocol === "wss:") u = new URL(url.replace(/^wss:/, "https:"));
  if (u.protocol !== "https:") return false;
  if ((rules.mode ?? "safelist") === "blocklist") return pageAllowed(u.href, rules);
  if (pageAllowed(u.href, { sites: rules.sites.map((s) => strip(s).split("/")[0]), assetHosts: [] })) return true;
  const host = u.hostname.toLowerCase();
  return rules.assetHosts.map(strip).some((h) => host === h || host.endsWith("." + h));
}

/** A robot check (CAPTCHA, "are you human?") instead of the page. Pip stops; it never tries to pass one. */
const ROBOT = /captcha|are you (a )?(human|robot)|verify (that )?you('| a)re (a )?human|unusual traffic|checking your browser|just a moment\.\.\.|attention required|press (&|and) hold|bots use duckduckgo/i;
export function looksLikeRobotCheck(title: string, text: string, frames: string[] = [], status = 200): boolean {
  if (frames.some((f) => /recaptcha|hcaptcha\.com|challenges\.cloudflare\.com|arkoselabs|funcaptcha|geo\.captcha-delivery/i.test(f))) return true;
  const head = `${title}\n${text.slice(0, 1500)}`;
  if (ROBOT.test(head) && (text.length < 4000 || status === 403 || status === 429 || status === 503)) return true;
  return false;
}
