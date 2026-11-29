// What Pip is doing right now, from what's really happening: a desk job, browsing, music on her Mac,
// study or languages, the art companion, quiet hours, Low power, the time of day and her school
// mornings, and, when Pip is free, now and then one of the hobbies she picked. A small pure function
// (no clock, no database), shared by the server (/api/state) and the web app (which adds what only it
// knows: music and the screen she's on). The activity ids are catalogue.json's.

/** What the mapping looks at. Times are the family's local time. */
export interface ActivityInput {
  /** A desk job being made now: its kind (story, comic, quiz…) and title. */
  deskJob?: { kind: string; title: string } | null;
  /** Pip's browser is open on the desk (someone may have taken it over). */
  browsing?: boolean;
  /** Music is playing on her Mac. */
  music?: boolean;
  /** Where she is in the app: study, languages and art have their own activities. */
  mode?: "chat" | "study" | "languages" | "art" | "other";
  quiet?: boolean;
  lowPower?: boolean;
  resting?: boolean;
  /** Local hour and minute, and the day number (for gentle rotations). */
  hour: number;
  minute?: number;
  day: number;
  /** A school day, and school's start ("08:00"). */
  schoolDay?: boolean;
  schoolStart?: string;
  /** Her picked hobbies (catalogue hobbies), for free time. */
  hobbies?: readonly string[];
  /** Which hobby activities exist, by hobby (from the catalogue). */
  hobbyActivities?: Readonly<Record<string, readonly string[]>>;
}
export interface ActivityNow { activity: string; why: string }

const MAGIC = /\b(magic|magical|spell|spells|potion|wizard|witch|fairy|dragon|enchanted|unicorn)\b/i;
/** A stable little number from a string (for "chosen deterministically by kind"). */
const hash = (s: string) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

/** The desk job's activity: writing for stories, drawing for comics and sketches, typing for quizzes, slides and games; magic things get a potion or a spell. */
export function deskActivity(kind: string, title: string): string {
  if (MAGIC.test(title)) return hash(`${kind}:${title}`) % 2 ? "spell" : "potion";
  if (["story", "adventure", "notes", "timeline", "playlist"].includes(kind)) return kind === "playlist" ? "music" : "notebook";
  if (["comic", "sketch", "poster", "card", "palette"].includes(kind)) return "sketchpad";
  if (kind === "map") return "map";
  if (kind === "flashcards") return "flashcards";
  return "laptop"; // quiz, slides, game, timer and anything new
}

export function activityFor(i: ActivityInput): ActivityNow {
  const mins = i.hour * 60 + (i.minute ?? 0);
  if (i.quiet) return { activity: "sleepy", why: "quiet hours" };
  if (i.resting) return { activity: "napping", why: "resting" };
  if (i.deskJob) return { activity: deskActivity(i.deskJob.kind, i.deskJob.title), why: "desk job" };
  if (i.browsing) return { activity: "tablet", why: "browsing" };
  if (i.music) return { activity: i.day % 3 === 0 ? "dancing" : "music", why: "music" };
  if (i.mode === "study") return { activity: "flashcards", why: "study" };
  if (i.mode === "languages") return { activity: "reading", why: "languages" };
  if (i.mode === "art") return { activity: "sketchpad", why: "art" };
  if (i.lowPower) return { activity: "napping", why: "low power" };
  const [sh, sm] = (i.schoolStart ?? "08:00").split(":").map(Number), start = sh * 60 + sm;
  if (i.schoolDay && mins >= start - 75 && mins < start) return { activity: "packing", why: "school morning" };
  if (mins >= 6 * 60 && mins < 8 * 60 + 30) return { activity: "waking", why: "early morning" };
  if (mins >= 18 * 60 && mins < 22 * 60) {
    const evening = i.hour >= 20 ? ["stargazing", "reading", "cocoa"] : ["cocoa", "reading", "stargazing"];
    return { activity: evening[i.day % 3], why: "evening" };
  }
  // free time: now and then (one in three ten-minute slots) one of her hobbies
  const slot = Math.floor(mins / 10);
  const picks = (i.hobbies ?? []).flatMap((h) => i.hobbyActivities?.[h] ?? []);
  if (picks.length && (slot + i.day) % 3 === 0) return { activity: picks[(slot + i.day * 7) % picks.length], why: "hobby" };
  return { activity: "none", why: "free" };
}

/** Hobby → its activities, from the catalogue's activities list. */
export function hobbyActivities(list: readonly { id: string; hobby?: string }[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const a of list) if (a.hobby && !["study", "writing", "art"].includes(a.id)) (out[a.hobby] ??= []).push(a.id);
  return out;
}
