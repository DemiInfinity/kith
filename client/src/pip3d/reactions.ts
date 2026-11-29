// Little reactions while the companion speaks, one per sentence, from the words alone: a question
// gets a head tilt and a raised brow, an exclamation a bounce, a "yes" a nod. And the gestures the
// server can ask for (a closed list, the same as server/src/pip/gesture.ts). None of them is
// affectionate or close-contact.

/** The closed gesture list (the same as catalogue.json and server/src/pip/gesture.ts; a test keeps them in step). */
export const GESTURES = ["nod", "wave", "clap", "shrug", "think", "dance", "cheer", "thumbsup", "facepalm", "peek", "spin", "bow", "salute"] as const;
export type Gesture = (typeof GESTURES)[number];
export type Reaction = "tilt" | "bounce" | "nod";

export const isGesture = (g: unknown): g is Gesture => typeof g === "string" && (GESTURES as readonly string[]).includes(g);

/** How a gesture shows in chat, under the reply (an emote reaction). */
export const EMOTES: Record<Gesture, string> = {
  nod: "🙂 nods", wave: "👋 waves", clap: "👏 claps", shrug: "🤷 shrugs", think: "🤔 has a think", dance: "💃 does a little dance", cheer: "🎉 cheers",
  thumbsup: "👍 thumbs up", facepalm: "🤦 facepalms", peek: "🙈 peeks", spin: "🌀 spins round", bow: "🙇 takes a little bow", salute: "🫡 salutes",
};
/** Tells the live 3D picture in the header to play a reply's gesture. */
export const GESTURE_EVENT = "kith-gesture";
export function playGesture(g: unknown) { if (isGesture(g)) window.dispatchEvent(new CustomEvent(GESTURE_EVENT, { detail: g })); }

/** The reply's sentences (split at . ! ? …, keeping the mark). */
export function sentences(text: string): string[] {
  return text.match(/[^.!?…]+(?:[.!?…]+["”’)\]]*|$)/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
}

const YES = /^(yes|yeah|yep|yup|sure|of course|definitely|absolutely|exactly|right|totally|okay|ok)\b/i;

/** The reaction a sentence gets, if any. */
export function reactionFor(sentence: string): Reaction | null {
  const s = sentence.trim();
  if (!s) return null;
  if (YES.test(s)) return "nod";
  if (/\?["”’)\]]*$/.test(s)) return "tilt";
  if (/!["”’)\]]*$/.test(s)) return "bounce";
  return null;
}

/**
 * When each sentence's reaction should play, in seconds from the start of the audio, sharing out
 * the audio's length by how long each sentence is. At most one reaction every 1.2 s.
 */
export function reactionTimeline(text: string, duration: number): { at: number; kind: Reaction }[] {
  const parts = sentences(text);
  const total = parts.reduce((n, p) => n + p.length, 0) || 1;
  const out: { at: number; kind: Reaction }[] = [];
  let pos = 0;
  for (const p of parts) {
    const kind = reactionFor(p);
    // a question tilts as it ends; a yes nods as it starts; a bounce lands on the end
    const at = (kind === "nod" ? pos : pos + p.length * 0.8) / total * duration;
    if (kind && (!out.length || at - out[out.length - 1].at >= 1.2)) out.push({ at, kind });
    pos += p.length;
  }
  return out;
}
