// The companion's gesture for a reply: one from a closed list, picked here next to its mood (in
// takeTurn), from the reply's own words. It's checked against the list like the moods are, so the
// app only ever gets one of these. Nothing affectionate or close-contact is on the list (no hugs,
// no hearts, no kisses), and a turn that raised a worry, or a resting or held reply, gets none.
// The list is the builder's (catalogue.json, shared with client/src/pip3d/reactions.ts and the
// desktop app); the rules below pick from it.

import { z } from "zod";
import CATALOGUE from "./catalogue.json" with { type: "json" };

export const GESTURES = CATALOGUE.gestures.map((g) => g.id) as [string, ...string[]];
export const Gesture = z.enum(GESTURES);
export type Gesture = z.infer<typeof Gesture>;

const RULES: [RegExp, Gesture][] = [
  // hello and goodbye
  [/^(hi|hey|hello|hiya|morning|good (morning|afternoon|evening))\b|\b(bye|goodbye|good ?night|night night|see you|see ya|talk (to you )?(soon|later))\b/i, "wave"],
  // a big win
  [/\b(woo+hoo+|yay+|hooray|hurray|let'?s go+)\b/i, "cheer"],
  // party time
  [/\b(dance party|let'?s dance|happy birthday|time to celebrate|party time)\b/i, "dance"],
  // well done
  [/\b(well done|amazing|brilliant|congrat(ulation)?s|you did it|great job|nailed it|so proud of you|fantastic)\b/i, "clap"],
  // a good plan
  [/\b(good idea|great idea|nice one|sounds good|good plan|love that idea)\b/i, "thumbsup"],
  // on it
  [/^(on it|aye aye|roger( that)?|yes,? captain|reporting for duty)\b/i, "salute"],
  // ta-da
  [/^(ta-?da+|behold)\b/i, "spin"],
  // a little thank-you bow
  [/^(you'?re (very )?welcome|my pleasure|thank you( so much)?( for (sharing|telling me))?)\b/i, "bow"],
  // oops
  [/\b(oops|whoops|my bad|silly me|i got that wrong|i made a mistake)\b/i, "facepalm"],
  // a surprise
  [/^(guess what|psst|peekaboo|surprise)\b/i, "peek"],
  // thinking it over
  [/^(hmm+|let me think|let's see|good question|ooh,? good question)\b|\bthinking about it\b/i, "think"],
  // not sure
  [/\b(i'?m not (totally |really )?sure|no idea|hard to say|who knows|it depends|could go either way)\b/i, "shrug"],
  // yes
  [/^(yes|yeah|yep|yup|of course|definitely|absolutely|exactly|totally|sure)\b/i, "nod"],
];

/** The gesture for a reply, or null. Concerned, resting and held replies never get one. */
export function gestureFor(reply: string, mood: string): Gesture | null {
  if (mood === "concerned" || mood === "resting") return null;
  const text = reply.trim().slice(0, 600);
  for (const [re, g] of RULES) if (re.test(text)) return Gesture.parse(g);
  return null;
}

/** Anything claimed to be a gesture, checked against the list (null when it isn't one). */
export function checkGesture(v: unknown): Gesture | null {
  const r = Gesture.safeParse(v);
  return r.success ? r.data : null;
}
