// A photo that passed the child-safety detector waits here, in memory only, until she sends the
// message it goes with (or for 15 minutes). It's never written to disk or the database, and it's
// gone once that one turn has used it: later turns see only "🖼️ name" in the chat.

import crypto from "node:crypto";

export interface HeldImage { name: string; jpeg: Buffer; width: number; height: number }

const TTL_MS = 15 * 60_000;
const PER_SESSION = 4;
const TOTAL = 40;

const held = new Map<string, HeldImage & { sid: string; at: number }>();

function sweep(now = Date.now()) {
  for (const [id, h] of held) if (now - h.at > TTL_MS) held.delete(id);
}

/** Keeps a cleaned photo for this session's next turn. Returns its id. */
export function holdImage(sid: string, img: HeldImage): string {
  sweep();
  // Oldest first: a session (or the whole server) holds only a few at once.
  const mine = [...held].filter(([, h]) => h.sid === sid);
  while (mine.length >= PER_SESSION) held.delete(mine.shift()![0]);
  while (held.size >= TOTAL) held.delete(held.keys().next().value!);
  const id = crypto.randomBytes(18).toString("base64url");
  held.set(id, { ...img, sid, at: Date.now() });
  return id;
}

/** The photo for this turn, removed as it's taken. Only the session that uploaded it can take it. */
export function takeImage(sid: string, id: string): HeldImage | null {
  sweep();
  const h = held.get(id);
  if (!h || h.sid !== sid) return null;
  held.delete(id);
  return { name: h.name, jpeg: h.jpeg, width: h.width, height: h.height };
}

/** Puts a taken photo back under its id (Claude's check couldn't run, so she can try again). */
export function restoreImage(sid: string, id: string, img: HeldImage): void {
  sweep();
  held.set(id, { ...img, sid, at: Date.now() });
}

/** For tests. */
export function heldCount(): number { sweep(); return held.size; }
export function clearHeld(): void { held.clear(); }
