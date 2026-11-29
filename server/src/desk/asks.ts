// Asking to visit a blocked site. When the desk browser stops her at a blocked site (or Pip's own
// read hits one), an "ask" can go to the parent: the site, its category, her reason, when, and a
// safe preview (title and description fetched server-side through the egress proxy, never shown to
// her). The parent answers: Allow once, Allow for a week, Always allow this site, or Not this one.
// Allowed sites go on a per-site allow list that beats every category except the primary priority
// ones (pornography; suicide, self-harm and eating-disorder promotion), which can't be asked about
// or allowed by anyone. In safe-list mode, an allowed site is added to what can be reached.
// Limits: at most `maxOpen` open asks (10 by default), one open ask per site, and asks expire after
// 7 days. Every ask and answer goes into the browsing log and today's activity, so she can see them.

import type { DB } from "../db.js";
import { all, get, run } from "../db.js";
import { config } from "../config.js";
import { loadProfile, type BrowserSettings } from "../settings.js";
import { logActivity } from "./activity.js";
import { categoryLabel, hostOf, isLocked, type AllowList, type AskCategory } from "./blocklist.js";

export const ASK_TTL_MS = 7 * 24 * 3_600_000;
export const WEEK_MS = 7 * 24 * 3_600_000;
export type AskStatus = "open" | "allowed" | "declined" | "expired";
export type AskChoice = "once" | "week" | "always" | "no";
export interface Ask {
  id: number; ts: number; host: string; url: string; category: string; reason: string; by: "child" | "companion";
  status: AskStatus; choice: AskChoice | null; decided_ts: number | null; until: number | null;
  title: string; description: string; job_id: number | null;
}
/** What she sees of an ask: never the preview. */
export type ChildAsk = Omit<Ask, "title" | "description"> & { label: string; outcome: string };

const parentLabel = () => config.people.parentLabel;

/** Open asks older than 7 days become "expired" (logged once, for her to see). */
export function expireAsks(db: DB, now = Date.now()): number {
  const old = all<Ask>(db, "SELECT * FROM web_asks WHERE status = 'open' AND ts < ?", now - ASK_TTL_MS);
  for (const a of old) {
    run(db, "UPDATE web_asks SET status = 'expired', decided_ts = ? WHERE id = ?", now, a.id);
    logActivity(db, "🙋", `Asked ${parentLabel()} about ${a.host}: no answer after a week, so the ask closed`);
  }
  run(db, "DELETE FROM web_allow WHERE until IS NOT NULL AND until < ?", now);
  return old.length;
}

/** The sites allowed right now: host → until (null = always). */
export function allowList(db: DB, now = Date.now()): AllowList {
  const rows = all<{ host: string; until: number | null }>(db, "SELECT host, until FROM web_allow WHERE until IS NULL OR until > ?", now);
  return new Map(rows.map((r) => [r.host, r.until]));
}
export function allowRows(db: DB, now = Date.now()) {
  return all<{ host: string; until: number | null; ask_id: number | null; ts: number }>(db, "SELECT * FROM web_allow WHERE until IS NULL OR until > ? ORDER BY ts DESC", now);
}

export type RaiseResult =
  | { ok: true; ask: Ask; duplicate: boolean }
  | { ok: false; code: "off" | "locked" | "not-askable" | "too-many" | "reason-needed" | "companion-off"; message: string };

/** Whether this category can be asked about under these settings (never a primary priority one). */
export function askable(category: string, s: BrowserSettings, by: "child" | "companion" = "child"): RaiseResult | null {
  const parent = parentLabel();
  if (isLocked(category) || category === "internal") return { ok: false, code: "locked", message: `That kind of site can't be unblocked, even by ${parent}. It's one of the few things that's always blocked.` };
  if (!s.asks.enabled) return { ok: false, code: "off", message: "That site's blocked." };
  if (by === "companion" && !s.asks.companion) return { ok: false, code: "companion-off", message: "Asking isn't switched on for me." };
  // In safe-list mode, any site off the list can be asked about (an answer adds it).
  if (category !== "safelist" && !s.asks.categories.includes(category as AskCategory)) return { ok: false, code: "not-askable", message: `That kind of site can't be asked about (${parent} chose that).` };
  return null;
}

/**
 * A new ask (or the open one for the same site). Checked: the category is askable, a reason is
 * there when the parent wants one, and no more than `maxOpen` are open. The caller has already
 * checked the reason against the safety rules, and confirmed the site is blocked.
 */
export function raiseAsk(db: DB, s: BrowserSettings, a: { url: string; category: string; reason?: string; by: "child" | "companion"; jobId?: number | null }, now = Date.now()): RaiseResult {
  expireAsks(db, now);
  const no = askable(a.category, s, a.by);
  if (no) return no;
  const host = hostOf(a.url).replace(/^www\./, ""); // "www." is the same site (and allowing it covers subdomains)
  const reason = (a.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (a.by === "child" && s.asks.reasonRequired && !reason) return { ok: false, code: "reason-needed", message: `${parentLabel()} would like a short reason with each ask.` };
  const open = get<Ask>(db, "SELECT * FROM web_asks WHERE status = 'open' AND host = ?", host);
  if (open) {
    // Her reason is added to one Pip raised, so the parent sees it.
    if (a.by === "child" && reason && !open.reason) run(db, "UPDATE web_asks SET reason = ?, by = 'child' WHERE id = ?", reason, open.id);
    return { ok: true, ask: get<Ask>(db, "SELECT * FROM web_asks WHERE id = ?", open.id)!, duplicate: true };
  }
  // Pip doesn't ask again about a site the parent said no to in the last day.
  if (a.by === "companion" && get(db, "SELECT id FROM web_asks WHERE host = ? AND status = 'declined' AND decided_ts > ?", host, now - 86_400_000)) {
    return { ok: false, code: "not-askable", message: `${parentLabel()} already said not this one.` };
  }
  const n = get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM web_asks WHERE status = 'open'")!.n;
  if (n >= s.asks.maxOpen) return { ok: false, code: "too-many", message: `There are already ${n} asks waiting for ${parentLabel()}. Once they've answered some, you can ask again.` };
  const id = Number(run(db, "INSERT INTO web_asks(ts, host, url, category, reason, by, job_id) VALUES (?,?,?,?,?,?,?)",
    now, host, a.url.slice(0, 500), a.category, reason, a.by, a.jobId ?? null).lastInsertRowid);
  const who = a.by === "child" ? "" : "(for something it was reading) ";
  logActivity(db, "🙋", `${a.by === "child" ? "Asked" : `${loadProfile(db).name} asked`} ${parentLabel()} ${who}about ${host}`);
  run(db, "INSERT INTO browse_log(ts, url, title, why, job_id, outcome) VALUES (?,?,?,?,?,?)", now, a.url.slice(0, 500), host, reason || "asked to visit", a.jobId ?? null, `asked ${parentLabel()}`.slice(0, 200));
  return { ok: true, ask: get<Ask>(db, "SELECT * FROM web_asks WHERE id = ?", id)!, duplicate: false };
}

export function setPreview(db: DB, id: number, title: string, description: string) {
  run(db, "UPDATE web_asks SET title = ?, description = ? WHERE id = ?", title.slice(0, 200), description.slice(0, 400), id);
}

/** In plain words, for her and the logs: "allowed for a week". */
export function outcomeWords(a: Pick<Ask, "status" | "choice" | "until">, onceMinutes = 60): string {
  if (a.status === "open") return "waiting for an answer";
  if (a.status === "expired") return "no answer after a week";
  if (a.status === "declined") return "not this one";
  if (a.choice === "always") return "always allowed";
  if (a.choice === "week") return "allowed for a week";
  return onceMinutes >= 1440 ? "allowed for a day" : onceMinutes >= 60 ? "allowed for an hour" : `allowed for ${onceMinutes} minutes`;
}

/** The parent's answer. Only for open asks; a primary priority category can never be allowed. */
export function decideAsk(db: DB, s: BrowserSettings, id: number, choice: AskChoice, now = Date.now()): { ok: true; ask: Ask; words: string } | { ok: false; message: string } {
  expireAsks(db, now);
  const a = get<Ask>(db, "SELECT * FROM web_asks WHERE id = ?", id);
  if (!a) return { ok: false, message: "That ask isn't there any more." };
  if (a.status !== "open") return { ok: false, message: `That ask was already answered (${outcomeWords(a, s.asks.onceMinutes)}).` };
  if (choice !== "no" && isLocked(a.category)) return { ok: false, message: "That category is always blocked and can't be allowed." };
  const until = choice === "once" ? now + s.asks.onceMinutes * 60_000 : choice === "week" ? now + WEEK_MS : null;
  if (choice === "no") {
    run(db, "UPDATE web_asks SET status = 'declined', choice = 'no', decided_ts = ? WHERE id = ?", now, id);
  } else {
    run(db, "UPDATE web_asks SET status = 'allowed', choice = ?, decided_ts = ?, until = ? WHERE id = ?", choice, now, until, id);
    run(db, "INSERT INTO web_allow(host, until, ask_id, ts) VALUES (?,?,?,?) ON CONFLICT(host) DO UPDATE SET until = excluded.until, ask_id = excluded.ask_id, ts = excluded.ts", a.host, until, id, now);
    // Any other open ask for the same site is answered too.
    run(db, "UPDATE web_asks SET status = 'allowed', choice = ?, decided_ts = ?, until = ? WHERE status = 'open' AND host = ?", choice, now, until, a.host);
  }
  const done = get<Ask>(db, "SELECT * FROM web_asks WHERE id = ?", id)!;
  const words = outcomeWords(done, s.asks.onceMinutes);
  logActivity(db, choice === "no" ? "🙅" : "✅", `Asked ${parentLabel()} about ${a.host}, ${words}`);
  run(db, "INSERT INTO browse_log(ts, url, title, why, job_id, outcome) VALUES (?,?,?,?,?,?)", now, a.url, a.host, "an ask", a.job_id, `${parentLabel()}: ${words}`.slice(0, 200));
  return { ok: true, ask: done, words };
}

export function removeAllowed(db: DB, host: string): boolean {
  const h = hostOf(host);
  const r = run(db, "DELETE FROM web_allow WHERE host = ?", h);
  if (r.changes) logActivity(db, "🚫", `${parentLabel()} took ${h} off the allowed sites`);
  return r.changes > 0;
}

export function listAsks(db: DB, now = Date.now(), limit = 50): Ask[] {
  expireAsks(db, now);
  return all<Ask>(db, "SELECT * FROM web_asks ORDER BY (status = 'open') DESC, ts DESC LIMIT ?", limit);
}

/** Her view: the site, category, her reason and the outcome, in kind words. No preview. */
export function childAsks(db: DB, s: BrowserSettings, now = Date.now()): ChildAsk[] {
  return listAsks(db, now, 30).map(({ title: _t, description: _d, ...a }) => ({ ...a, label: categoryLabel(a.category), outcome: answerForChild(a, s) }));
}

export function answerForChild(a: Pick<Ask, "status" | "choice" | "until" | "host">, s: BrowserSettings): string {
  const p = parentLabel();
  if (a.status === "open") return `Waiting for ${p} to have a look.`;
  if (a.status === "expired") return `${p} didn't get to this one. You can ask again.`;
  if (a.status === "declined") return `${p} said not this one, this time. Thanks for asking first — that was the right thing to do.`;
  return `${p} said yes: ${a.host} is ${outcomeWords(a, s.asks.onceMinutes)}.`;
}
