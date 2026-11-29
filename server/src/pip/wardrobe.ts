// Pip's wardrobe and weekly routine. An outfit is only clothes, a hat and accessories (never face,
// hair, body or species), so changing outfit never changes who Pip is. The routine says which
// outfit Pip wears when: school days and hours, after school, bedtime, weekends, her term holidays,
// UK bank holidays (from GOV.UK), summer and winter variants, and "wear this today". todaysOutfit is a
// small pure function, worked out in the family's time zone.
//
// Characters (OCs) have wardrobes too (no routine). Everything here is hers to edit; the parent can
// view it. Outfit names are checked like other text, and a school's name is refused: uniforms have
// no text at all (no names, crests, badges or logos).

import { z } from "zod";
import type { DB } from "../db.js";
import { get, run } from "../db.js";
import { localParts, hm } from "../budget/time.js";
import { Acc, CATALOGUE, Clothes, HATS, HEX, pngFromDataUrl } from "./look.js";
import CAT from "./catalogue.json" with { type: "json" };

export const WARDROBE_VERSION = 1 as const;
export const ROUTINE_VERSION = 1 as const;
const W = CAT.wardrobe;
export const MAX_OUTFITS = W.max;
export const OUTFIT_THUMB_MAX_BYTES = 40_000;
const hex = z.string().transform((s) => s.toUpperCase()).pipe(z.string().regex(HEX));

/** The clothes part of a look: the only things an outfit holds. */
export const Outfit = z.object({
  clothes: Clothes,
  hat: z.object({ id: z.enum(HATS), c: hex.optional() }).strict().optional(),
  acc: Acc.optional(),
}).strict();
export type Outfit = z.infer<typeof Outfit>;

/**
 * A school's name (a personal detail) in an outfit's name: a capitalised word followed by School,
 * Academy, College and the like, or "St … School". "School", "School day" and "PE kit" are fine.
 */
export const SCHOOL_NAME = /\b(?:St\.?\s+)?[A-Z][\w'’-]+(?:\s+[A-Z][\w'’-]+)*\s+(?:School|Academy|College|Primary|Grammar|High|Secondary|Prep|Comprehensive)\b|\b(?:School|Academy|College)\s+of\s+[A-Z]/;
const name = z.string().trim().min(1).max(W.nameMax);
export const SavedOutfit = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,24}$/),
  name,
  outfit: Outfit,
  /** A small picture of it (PNG data URL), made in the browser. */
  thumb: z.string().max(Math.ceil((OUTFIT_THUMB_MAX_BYTES * 4) / 3) + 30).optional(),
  /** A school uniform made in the designer: only uniform pieces, and never any text. */
  uniform: z.boolean().optional(),
}).strict();
export type SavedOutfit = z.infer<typeof SavedOutfit>;
export const Wardrobe = z.object({
  v: z.literal(WARDROBE_VERSION).default(WARDROBE_VERSION),
  outfits: z.array(SavedOutfit).max(MAX_OUTFITS)
    .refine((o) => new Set(o.map((x) => x.id)).size === o.length, "outfit ids must be different"),
}).strict();
export type Wardrobe = z.infer<typeof Wardrobe>;

/** Problems with a wardrobe that the schema can't see: a school's name, a uniform with non-uniform pieces, a bad picture. */
export function wardrobeProblems(w: Wardrobe): string | null {
  for (const o of w.outfits) {
    if (SCHOOL_NAME.test(o.name)) return "Leave out your school’s name: call it something like “School” instead.";
    if (o.thumb && !pngFromDataUrl(o.thumb, OUTFIT_THUMB_MAX_BYTES, 256)) return "That outfit’s picture didn’t come through.";
    if (o.uniform) for (const [slot, list] of Object.entries(W.uniform) as [keyof typeof W.uniform, string[]][]) {
      const id = o.outfit.clothes[slot as "top"]?.id;
      if (id && !list.includes(id)) return "A uniform only uses uniform pieces.";
    }
  }
  return null;
}

// ── The routine ──────────────────────────────────────────────────────────────────────────────

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const outfitId = z.string().regex(/^[a-z0-9-]{1,24}$/);
const rotation = z.array(outfitId).max(7).default([]);
export const REGIONS = ["england-and-wales", "scotland", "northern-ireland"] as const;
export const Routine = z.object({
  v: z.literal(ROUTINE_VERSION).default(ROUTINE_VERSION),
  /** On or off: off means Pip always wears its own look. */
  on: z.boolean().default(false),
  /** School days, 0 = Sunday … 6 = Saturday. */
  schoolDays: z.array(z.number().int().min(0).max(6)).max(7).default([1, 2, 3, 4, 5]),
  schoolStart: time.default("08:00"),
  schoolEnd: time.default("15:30"),
  school: outfitId.nullable().default(null),
  /** After school (and any time nothing else applies on a school day). */
  home: outfitId.nullable().default(null),
  /** Pyjamas from her quiet hours' start (optional). */
  bedtime: z.boolean().default(false),
  pyjamas: outfitId.nullable().default(null),
  /** Weekends: one outfit, or several in turn (one a day). */
  weekend: rotation,
  /** Her term holidays as date ranges, each with an outfit or a rotation. */
  holidays: z.array(z.object({ name: z.string().trim().min(1).max(40), from: ymd, to: ymd, outfits: rotation }).strict()).max(16).default([]),
  /** UK bank holidays (GOV.UK), for her part of the UK, with an outfit or a rotation. */
  bankHolidays: z.object({ region: z.enum(REGIONS).default("england-and-wales"), outfits: rotation }).strict().default({ region: "england-and-wales", outfits: [] }),
  /** Summer (June to August) and winter (December to February) variants of the home and weekend outfits. */
  seasonal: z.object({ summer: outfitId.nullable().default(null), winter: outfitId.nullable().default(null) }).strict().default({ summer: null, winter: null }),
  /** "Wear this today": until midnight on that date. */
  override: z.object({ outfit: outfitId, date: ymd }).strict().nullable().default(null),
}).strict();
export type Routine = z.infer<typeof Routine>;

export type OutfitReason = "override" | "bedtime" | "school" | "after-school" | "weekend" | "holiday" | "bank-holiday" | "season" | "none";
export interface TodaysOutfit { outfit: string | null; reason: OutfitReason; holiday?: string }

const pad = (n: number) => String(n).padStart(2, "0");
/** Days since 1970-01-01 for a local date (for rotations: the same outfit all day, the next one tomorrow). */
const dayNumber = (y: number, m: number, d: number) => Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
const pick = (list: string[], day: number) => (list.length ? list[((day % list.length) + list.length) % list.length] : null);

/**
 * Which outfit Pip wears at `now`, in time zone `tz`. Pure: the routine, the wardrobe's outfit ids,
 * the bank holiday dates for her region and her quiet hours' start come in; nothing is looked up.
 * Order: today's override, bedtime, a term holiday, a bank holiday, the weekend, school hours, after
 * school; summer and winter variants replace the home and weekend outfits; an outfit no longer in the
 * wardrobe is skipped.
 */
export function todaysOutfit(now: number, tz: string, r: Routine, have: ReadonlySet<string>, bankHolidays: readonly string[], quietStart: string | null): TodaysOutfit {
  if (!r.on) return { outfit: null, reason: "none" };
  const p = localParts(now, tz);
  const date = `${p.year}-${pad(p.month)}-${pad(p.day)}`, mins = p.hour * 60 + p.minute, day = dayNumber(p.year, p.month, p.day);
  const ok = (id: string | null | undefined) => (id && have.has(id) ? id : null);
  const rot = (list: string[]) => pick(list.filter((x) => have.has(x)), day);
  if (r.override && r.override.date === date && ok(r.override.outfit)) return { outfit: r.override.outfit, reason: "override" };
  if (r.bedtime && quietStart && ok(r.pyjamas) && hm(quietStart) > 12 * 60 && (mins >= hm(quietStart) || mins < 6 * 60)) return { outfit: r.pyjamas, reason: "bedtime" };
  const season = [6, 7, 8].includes(p.month) ? ok(r.seasonal.summer) : [12, 1, 2].includes(p.month) ? ok(r.seasonal.winter) : null;
  const holiday = r.holidays.find((h) => h.from <= date && date <= h.to);
  if (holiday) { const o = rot(holiday.outfits) ?? season ?? rot(r.weekend) ?? ok(r.home); if (o) return { outfit: o, reason: "holiday", holiday: holiday.name }; }
  if (bankHolidays.includes(date)) { const o = rot(r.bankHolidays.outfits) ?? season ?? rot(r.weekend) ?? ok(r.home); if (o) return { outfit: o, reason: "bank-holiday" }; }
  const schoolDay = r.schoolDays.includes(p.weekday);
  if (!schoolDay) { const o = season ?? rot(r.weekend) ?? ok(r.home); return o ? { outfit: o, reason: season ? "season" : "weekend" } : { outfit: null, reason: "none" }; }
  if (mins >= hm(r.schoolStart) - 60 && mins < hm(r.schoolEnd) && ok(r.school)) return { outfit: r.school, reason: "school" };
  const o = season ?? ok(r.home);
  return o ? { outfit: o, reason: season ? "season" : "after-school" } : { outfit: null, reason: "none" };
}

// ── Storage ──────────────────────────────────────────────────────────────────────────────────

const put = (db: DB, key: string, json: string) => run(db, "INSERT INTO settings(key, json) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json", key, json);
/** "pip", or a character's id. */
export type Owner = "pip" | number;
const wardrobeKey = (o: Owner) => (o === "pip" ? "pip_wardrobe" : `oc_wardrobe_${o}`);

export function loadWardrobe(db: DB, owner: Owner): Wardrobe {
  const row = get<{ json: string }>(db, "SELECT json FROM settings WHERE key = ?", wardrobeKey(owner));
  const p = Wardrobe.safeParse(row ? JSON.parse(row.json) : { outfits: [] });
  return p.success ? p.data : { v: WARDROBE_VERSION, outfits: [] };
}
export function saveWardrobe(db: DB, owner: Owner, w: Wardrobe): Wardrobe { put(db, wardrobeKey(owner), JSON.stringify(w)); return w; }

export function loadRoutine(db: DB): Routine {
  const row = get<{ json: string }>(db, "SELECT json FROM settings WHERE key = 'pip_routine'");
  const p = Routine.safeParse(row ? JSON.parse(row.json) : {});
  return p.success ? p.data : Routine.parse({});
}
export function saveRoutine(db: DB, r: Routine): Routine { put(db, "pip_routine", JSON.stringify(r)); return r; }

// ── UK bank holidays, from GOV.UK (fetched by the server once a day, sending nothing) ─────────────

export const BANK_HOLIDAYS_URL = "https://www.gov.uk/bank-holidays.json";
interface BankCache { fetched: number; dates: Record<string, string[]> }
const BankJson = z.record(z.string(), z.object({ events: z.array(z.object({ date: ymd })) }).passthrough());

export function bankHolidayDates(db: DB, region: (typeof REGIONS)[number]): string[] {
  const row = get<{ json: string }>(db, "SELECT json FROM settings WHERE key = 'bank_holidays'");
  if (!row) return [];
  try { return (JSON.parse(row.json) as BankCache).dates[region] ?? []; } catch { return []; }
}

/**
 * Refreshes the cached bank holidays when they're a day old: a plain GET to gov.uk only, with no
 * cookies or data sent. On any failure the cached list stays (or there are none).
 */
export async function refreshBankHolidays(db: DB, fetchFn: typeof fetch = fetch, now = Date.now()): Promise<boolean> {
  const row = get<{ json: string }>(db, "SELECT json FROM settings WHERE key = 'bank_holidays'");
  if (row) { try { if (now - (JSON.parse(row.json) as BankCache).fetched < 86_400_000) return false; } catch { /* refetch */ } }
  try {
    const res = await fetchFn(BANK_HOLIDAYS_URL, { method: "GET", redirect: "error", credentials: "omit", headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return false;
    const body = BankJson.parse(await res.json());
    const dates: Record<string, string[]> = {};
    for (const r of REGIONS) dates[r] = (body[r]?.events ?? []).map((e) => e.date).slice(-200);
    put(db, "bank_holidays", JSON.stringify({ fetched: now, dates } satisfies BankCache));
    return true;
  } catch { return false; }
}

/** Today's outfit for /api/state: the saved outfit (and why), or null when the routine says none. */
export function currentOutfit(db: DB, tz: string, quietStart: string | null, now = Date.now()) {
  const r = loadRoutine(db);
  const w = loadWardrobe(db, "pip");
  const t = todaysOutfit(now, tz, r, new Set(w.outfits.map((o) => o.id)), bankHolidayDates(db, r.bankHolidays.region), quietStart);
  const o = t.outfit ? w.outfits.find((x) => x.id === t.outfit) : null;
  return o ? { id: o.id, name: o.name, outfit: o.outfit, reason: t.reason, ...(t.holiday ? { holiday: t.holiday } : {}) } : null;
}

/** A light line for the prompt and briefing ("today Pip's in their Saturday hoodie"), or "". */
export function outfitLine(cur: ReturnType<typeof currentOutfit>, name: string): string {
  if (!cur) return "";
  const when = { override: "today", bedtime: "for bed", school: "for school", "after-school": "after school", weekend: "this weekend", holiday: "for the holidays", "bank-holiday": "for the bank holiday", season: "today", none: "today" }[cur.reason];
  return `${name} is wearing its “${cur.name}” outfit ${when} (picked by her wardrobe routine). Mention it only if it fits naturally; never push.`;
}
export { CATALOGUE };
