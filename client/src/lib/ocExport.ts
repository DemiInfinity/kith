// What leaves the OC workshop (a printed sheet, a PDF) carries no real names: her own name is
// taken out of every line, wherever she may have typed it.

const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The real names to keep out of exports (first names and full names, ignoring tiny ones). */
export function realNames(...names: (string | undefined | null)[]): string[] {
  const out = new Set<string>();
  for (const n of names) {
    const t = (n ?? "").trim();
    if (t.length < 2) continue;
    out.add(t);
    for (const part of t.split(/\s+/)) if (part.length >= 2) out.add(part);
  }
  // Longest first, so "Sam Lee" goes before "Sam".
  return [...out].sort((a, b) => b.length - a.length);
}

/** The text with each real name (as a whole word, any case) replaced by "…". */
export function scrubNames(text: string, names: string[]): string {
  let t = text;
  for (const n of names) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${reEscape(n)}(?![\\p{L}\\p{N}])`, "giu"), "…");
  return t;
}
