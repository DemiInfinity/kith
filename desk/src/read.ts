// How Pip reads a page: the main text (like a browser's reader view) rather than every menu, footer
// and cookie notice, the links it could follow next, and plain words when something goes wrong.
// The parts that don't need a browser are pure, so they're testable without Chromium.

import { pageAllowed, type BrowseRules } from "./rules.js";

export interface PageLink { url: string; text: string }

/**
 * Cookie and consent pop-ups, hidden (never clicked: Pip doesn't click, and an answer to a consent
 * box is something only a person should give). Removing them from the page only changes what Pip
 * sees; nothing is sent anywhere.
 */
export const CONSENT_SELECTORS = [
  "#onetrust-consent-sdk", "#onetrust-banner-sdk", "#CybotCookiebotDialog", "#CybotCookiebotDialogBodyUnderlay",
  ".fc-consent-root", ".qc-cmp2-container", "#qc-cmp2-container", "[id^='sp_message_container']", ".truste_overlay", "#truste-consent-track",
  "#usercentrics-root", "#didomi-host", ".cc-window", ".cc-banner", "#cookie-law-info-bar", ".cookie-notice", "#cookie-notice",
  "#cookiebanner", ".cookie-banner", "#cookie-banner", ".cookie-consent", "#cookie-consent", "[aria-label*='cookie' i][role='dialog']",
  "[class*='cookie-banner' i]", "[class*='consent-banner' i]", "[id*='consent-banner' i]", "iframe[src*='consent']",
];

/** In the page: hides consent pop-ups and lets the page scroll again (they often lock it). */
export const HIDE_OVERLAYS = `(() => {
  const sel = ${JSON.stringify(CONSENT_SELECTORS)};
  let n = 0;
  for (const s of sel) { try { document.querySelectorAll(s).forEach((e) => { e.remove(); n++; }); } catch {} }
  // Big fixed boxes that talk about cookies or privacy, whatever they're called.
  for (const e of Array.from(document.querySelectorAll("body *")).slice(0, 4000)) {
    const st = getComputedStyle(e);
    if (st.position !== "fixed") continue;
    const r = e.getBoundingClientRect();
    if (r.width * r.height < innerWidth * innerHeight * 0.08) continue;
    if (/cookie|consent|gdpr/i.test((e.innerText || "").slice(0, 600))) { e.remove(); n++; }
  }
  for (const el of [document.documentElement, document.body]) if (el) { el.style.overflow = ""; el.classList.remove("no-scroll", "noscroll", "modal-open"); }
  return n;
})()`;

/**
 * In the page: the readable text and the links. Picks the main content (article, main, the block
 * with the most paragraph text), leaves out navigation, footers, side bars, forms and hidden parts,
 * and keeps a little structure: headings as "#", list items as "-", table cells split by "|".
 */
export const READER_SCRIPT = `(() => {
  const body = document.body;
  if (!body) return { text: "", links: [], reader: false };
  const len = (el) => ((el.innerText || "").trim().length);
  let root = null, best = 0;
  for (const c of document.querySelectorAll("article, main, [role=main], #mw-content-text, #content, #main-content, #main, .entry-content, .post-content, .article-body")) {
    const n = len(c);
    if (n > best) { best = n; root = c; }
  }
  if (!root || best < 400) {
    const score = new Map();
    for (const p of document.querySelectorAll("p")) {
      const t = (p.innerText || "").trim();
      if (t.length < 40 || !p.parentElement) continue;
      score.set(p.parentElement, (score.get(p.parentElement) || 0) + t.length);
    }
    let top = null, s = 0;
    for (const [el, v] of score) if (v > s) { s = v; top = el; }
    if (top && s > best) { root = top; best = s; }
  }
  const reader = !!root && best >= 200;
  const src = reader ? root : body;
  // Hidden parts are marked on the real page (a copy has no layout), then left out of the copy.
  let i = 0;
  for (const e of src.querySelectorAll("*")) {
    if (++i > 6000) break;
    const st = getComputedStyle(e);
    if (st.display === "none" || st.visibility === "hidden") e.setAttribute("data-kith-hidden", "");
  }
  const copy = src.cloneNode(true);
  for (const e of src.querySelectorAll("[data-kith-hidden]")) e.removeAttribute("data-kith-hidden");
  copy.querySelectorAll("[data-kith-hidden], script, style, noscript, template, svg, canvas, iframe, object, embed, form, button, input, select, textarea, nav, footer, aside, dialog, [role=navigation], [role=contentinfo], [role=complementary], [role=dialog], [aria-hidden=true], .mw-editsection, sup.reference, .navbox, .catlinks, .printfooter, #toc, .toc, [class*=cookie i], [id*=cookie i], [class*=consent i], [class*=newsletter i], [class*=advert i], [id*=advert i], [class*=social-share i]").forEach((e) => e.remove());
  if (!reader) copy.querySelectorAll("header, [role=banner]").forEach((e) => e.remove());
  const out = [];
  const BLOCK = /^(P|DIV|SECTION|ARTICLE|MAIN|HEADER|LI|H[1-6]|TR|BLOCKQUOTE|PRE|DD|DT|DL|FIGURE|FIGCAPTION|TABLE|THEAD|TBODY|UL|OL|CAPTION|DETAILS|SUMMARY)$/;
  const walk = (n) => {
    if (n.nodeType === 3) { out.push(n.nodeValue); return; }
    if (n.nodeType !== 1) return;
    const tag = n.tagName;
    if (tag === "BR") { out.push("\\n"); return; }
    if (tag === "IMG") { const alt = (n.getAttribute("alt") || "").trim(); if (alt.length > 3) out.push(" [picture: " + alt.slice(0, 120) + "] "); return; }
    const block = BLOCK.test(tag);
    if (block) out.push("\\n");
    if (/^H[1-6]$/.test(tag)) out.push("#".repeat(Number(tag[1])) + " ");
    else if (tag === "LI") out.push("- ");
    else if (tag === "TD" || tag === "TH") out.push(" | ");
    for (const c of n.childNodes) walk(c);
    if (block) out.push("\\n");
  };
  walk(copy);
  const links = [];
  for (const a of src.querySelectorAll("a[href]")) {
    if (links.length >= 300) break;
    links.push({ url: a.href, text: ((a.innerText || a.getAttribute("title") || "").trim()).slice(0, 100) });
  }
  return { text: out.join(""), links, reader };
})()`;

/** Lines that are about cookies or the page's own furniture, not what it says. */
const FURNITURE = /^(accept( all)?( cookies)?|reject( all)?|manage (cookies|preferences|options)|cookie (settings|policy|preferences)|we use cookies\b.*|this (web)?site uses cookies\b.*|skip to (main )?content|jump to (navigation|search)|share( this)?( on \w+)?|advertisement|sign in|log in|subscribe|menu|close)$/i;

/** Tidies extracted text: one space between words, short blank gaps, no furniture lines, capped. */
export function tidyText(raw: string, max = 20_000): string {
  const lines = raw.replace(/\r/g, "").replace(/ /g, " ").split("\n").map((l) => l.replace(/[ \t\f\v]+/g, " ").trim());
  const kept: string[] = [];
  for (const l of lines) {
    if (l !== "" && l !== "-" && /^[|\s-]*$/.test(l)) continue;
    if (FURNITURE.test(l)) continue;
    const line = l.replace(/^\|\s*/, "").replace(/(\s\|\s*)+$/, "");
    if (!line && (!kept.length || kept[kept.length - 1] === "")) continue;
    // A heading or bullet with nothing after it on the same line joins the next line.
    if (kept.length && /^(#+|-)$/.test(kept[kept.length - 1])) { kept[kept.length - 1] += " " + line; continue; }
    kept.push(line);
  }
  while (kept.length && kept[kept.length - 1] === "") kept.pop();
  const text = kept.join("\n");
  return text.length > max ? text.slice(0, max).replace(/\s+\S*$/, "") + " …" : text;
}

/** A page that's only a "choose your cookies" wall, with nothing to read until someone answers it. */
export function looksLikeConsentWall(title: string, text: string, url = ""): boolean {
  if (/^https:\/\/consent\.(google|youtube)\.[a-z.]+\//i.test(url)) return true;
  const head = `${title}\n${text.slice(0, 1200)}`;
  const asks = /before you continue|we value your privacy|your privacy choices|cookie(s)? (consent|preferences)|manage (your )?(cookie|consent)|consent to (the use of )?cookies|agree to (our|the) (use of )?cookies|accept (all )?cookies to continue/i.test(head);
  return asks && text.length < 1500;
}

/**
 * Links worth offering: the family's rules allow them, https, not the page itself (or an anchor
 * on it), each once, with words that say where they go. At most `max`.
 */
export function keepLinks(links: PageLink[], rules: BrowseRules, pageUrl: string, max = 40): PageLink[] {
  let here: URL | null = null;
  try { here = new URL(pageUrl); } catch { /* no base */ }
  const seen = new Set<string>();
  const out: PageLink[] = [];
  for (const l of links) {
    let u: URL;
    try { u = new URL(l.url, here ?? undefined); } catch { continue; }
    u.hash = "";
    const href = u.href;
    if (here && u.origin === here.origin && u.pathname === here.pathname && u.search === here.search) continue;
    if (seen.has(href) || !pageAllowed(href, rules)) continue;
    const text = l.text.replace(/\s+/g, " ").trim();
    if (text.length < 2 || /^(more|here|click here|read more|link|\d+)$/i.test(text)) continue;
    seen.add(href);
    out.push({ url: href.slice(0, 400), text: text.slice(0, 100) });
    if (out.length >= max) break;
  }
  return out;
}

/** An answer code in plain words. */
export function statusMessage(status: number): string {
  if (status === 404 || status === 410) return `That page doesn't exist any more (${status}).`;
  if (status === 401 || status === 403) return `That site wouldn't let the desk browser in (${status}).`;
  if (status === 429) return "That site says it's had too many visits for now (429). Try again later.";
  if (status >= 500) return `That site is having problems right now (${status}).`;
  return `The page answered ${status}.`;
}

/** Playwright and Chromium errors in plain words. Messages that are already plain pass through. */
export function friendlyError(message: string): string {
  const m = message || "";
  if (/ERR_NAME_NOT_RESOLVED|ENOTFOUND/i.test(m)) return "That site doesn't seem to exist (its name couldn't be found).";
  if (/ERR_BLOCKED_BY_CLIENT/i.test(m)) return "That page is blocked by the family's rules.";
  if (/ERR_TUNNEL_CONNECTION_FAILED|ERR_PROXY_CONNECTION_FAILED/i.test(m)) return "The desk's way out to the web said no (the site is blocked, or the proxy isn't running).";
  if (/ERR_CONNECTION_(REFUSED|RESET|CLOSED)|ERR_EMPTY_RESPONSE/i.test(m)) return "That site didn't answer properly. It may be down.";
  if (/ERR_CERT|SSL|certificate/i.test(m)) return "That site's security certificate isn't right, so the desk browser didn't open it.";
  if (/ERR_TOO_MANY_REDIRECTS/i.test(m)) return "That page kept sending the browser round in circles.";
  if (/Download is starting|ERR_ABORTED.*download|net::ERR_ABORTED/i.test(m)) return "That link is a file to download (like a PDF), and the desk browser doesn't download files.";
  if (/Timeout|timed out|ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT/i.test(m)) return "That page took too long to load, so I gave up on it.";
  if (/Target (page, context or browser )?closed|browser has been closed/i.test(m)) return "The desk browser closed while it was reading. Try again.";
  if (/Executable doesn't exist|browserType\.launch/i.test(m)) return "The desk browser isn't installed or couldn't start.";
  return m.length > 200 ? m.slice(0, 200) : m;
}

/** Only real pages are read: files (PDFs, pictures, downloads) aren't. */
export function readableType(contentType: string | undefined): boolean {
  if (!contentType) return true;
  return /^(text\/(html|plain)|application\/(xhtml\+xml|xml))\b/i.test(contentType.trim());
}
