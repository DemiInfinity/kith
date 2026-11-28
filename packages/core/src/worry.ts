// When something typed outside chat sounds like a worry, the server tells the grown-up and answers
// 422 with code "told-grown-up" instead of doing it. Every app shows that as Pip's kind words and
// the helplines, not as a red error. (Moved from client/src/lib/worry.ts, which re-exports it.)

export interface ToldGrownUp {
  message: string;
  level: "fyi" | "today" | "now";
  childNotice: string;
  helplines: { name: string; number: string }[];
  openChat: boolean;
}

/** The told-grown-up answer in a failed response, or null if it isn't one. */
export function parseToldGrownUp(status: number, body: unknown): ToldGrownUp | null {
  const b = body as Record<string, unknown> | null;
  if (status !== 422 || !b || b.code !== "told-grown-up") return null;
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const level = b.level === "now" || b.level === "today" ? b.level : "fyi";
  const helplines = Array.isArray(b.helplines)
    ? b.helplines.filter((h): h is { name: string; number: string } => Boolean(h) && typeof h.name === "string" && typeof h.number === "string")
    : [];
  return { message: text(b.message) || text(b.error), level, childNotice: text(b.childNotice), helplines, openChat: b.openChat !== false };
}
