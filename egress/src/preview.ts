// The title and description out of a page's head, for the parent's safe preview of an asked-about
// site. Plain text only, short; Kith checks it again before the parent sees it.

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const text = (s: string) => s.replace(/<[^>]*>/g, "").replace(/&(#?\w+);/g, (m, e: string) => {
  if (ENT[e.toLowerCase()]) return ENT[e.toLowerCase()];
  const n = e.startsWith("#x") ? parseInt(e.slice(2), 16) : e.startsWith("#") ? parseInt(e.slice(1), 10) : NaN;
  return Number.isFinite(n) && n > 31 && n < 0x110000 ? String.fromCodePoint(n) : m;
}).replace(/\s+/g, " ").trim();

function meta(html: string, names: string[]): string {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = /\b(?:name|property)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    if (key && names.includes(key)) {
      const c = /\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i.exec(tag);
      const v = c?.[1] ?? c?.[2];
      if (v) return text(v);
    }
  }
  return "";
}

export function previewOf(html: string): { title: string; description: string } {
  const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "";
  return {
    title: (text(t) || meta(html, ["og:title", "twitter:title"])).slice(0, 200),
    description: meta(html, ["description", "og:description", "twitter:description"]).slice(0, 400),
  };
}
