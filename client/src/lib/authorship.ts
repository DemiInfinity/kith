// Who wrote each part of a character sheet. For every written field the sheet keeps the companion's
// idea she took (`pipText`). The words of the field that still follow that idea, in order, are the
// companion's; every other word is hers. So taking an idea as it is credits the companion, and
// each word she changes or adds moves the credit to her. Lists she picks (traits, palette) and
// fields with no idea taken are all hers.

export const CREDIT_FIELDS = ["species", "look", "personality", "powers", "likes", "dislikes", "catchphrase", "backstory", "themeSong"] as const;
export type CreditField = (typeof CREDIT_FIELDS)[number];

export const words = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];

/** The length of the longest common subsequence of two word lists. */
export function lcs(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  return prev[b.length];
}

/** Words in one field: hers and the companion's. */
export function fieldShare(text: string, pipIdea?: string): { child: number; pip: number } {
  const w = words(text);
  const pip = pipIdea ? lcs(w, words(pipIdea)) : 0;
  return { child: w.length - pip, pip };
}

export type Credit = "you" | "pip" | "both";
/** The credit a field shows: all hers, all the companion's idea, or both of them. Null when empty. */
export function fieldCredit(text: string, pipIdea?: string): Credit | null {
  const s = fieldShare(text, pipIdea);
  if (s.child + s.pip === 0) return null;
  return s.pip === 0 ? "you" : s.child === 0 ? "pip" : "both";
}

type Credited = Partial<Record<CreditField, string>> & { pipText?: Partial<Record<CreditField, string>> };

/** "You wrote N%": her share of all the words on the sheet's written fields (null with no words yet). */
export function youWrote(sheet: Credited): number | null {
  let child = 0, pip = 0;
  for (const f of CREDIT_FIELDS) {
    const s = fieldShare(sheet[f] ?? "", sheet.pipText?.[f]);
    child += s.child; pip += s.pip;
  }
  return child + pip === 0 ? null : Math.round((child / (child + pip)) * 100);
}

/** Taking an idea into a field: it's kept as the companion's part of that field. */
export function takeIdea<T extends Credited>(sheet: T, field: CreditField, idea: string): T {
  return { ...sheet, [field]: idea, pipText: { ...(sheet.pipText ?? {}), [field]: idea } };
}

/** Writing her own answer from scratch: the field is all hers again. */
export function ownAnswer<T extends Credited>(sheet: T, field: CreditField, text: string): T {
  const pipText = { ...(sheet.pipText ?? {}) };
  delete pipText[field];
  return { ...sheet, [field]: text, pipText };
}
