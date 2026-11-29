// The server's side of "what Pip is doing" (activity.ts): the desk, quiet hours, Low power, the time
// and her school mornings, and her hobbies from the saved look. For /api/state.

import type { DB } from "../db.js";
import { config } from "../config.js";
import { inQuietHours, localParts } from "../budget/time.js";
import { loadParentSettings } from "../settings.js";
import { activityFor, hobbyActivities, type ActivityNow } from "./activity.js";
import { loadPipLook } from "./look.js";
import { loadRoutine } from "./wardrobe.js";
import CAT from "./catalogue.json" with { type: "json" };

const HOBBY_ACTS = hobbyActivities(CAT.activities);
const dayNumber = (y: number, m: number, d: number) => Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);

export function currentActivity(db: DB, s: { working: { kind: string; title: string } | null; browsing: boolean; mode: "full" | "low" | "resting" }, now = Date.now()): ActivityNow {
  const tz = config.timezone, p = localParts(now, tz), r = loadRoutine(db);
  const quiet = inQuietHours(now, tz, loadParentSettings(db).quietHours);
  return activityFor({
    deskJob: s.working, browsing: s.browsing, quiet, lowPower: s.mode === "low", resting: s.mode === "resting",
    hour: p.hour, minute: p.minute, day: dayNumber(p.year, p.month, p.day),
    schoolDay: r.schoolDays.includes(p.weekday), schoolStart: r.schoolStart,
    hobbies: loadPipLook(db)?.look.hobbies ?? [], hobbyActivities: HOBBY_ACTS,
  });
}
