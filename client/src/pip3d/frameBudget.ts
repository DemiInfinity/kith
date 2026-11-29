// How often the 3D stage draws. Full speed only while something is happening (a drag, talking, a
// mood change, an activity starting, a blink); a calmer rate while it idles; and nothing at all
// after a quiet while, until the next blink or event. Plain maths, so it can be tested.

/** After an event, this long at full speed. */
export const HOT_MS = 1500;
/** After this long with no event, drawing stops until the next blink or event. */
export const QUIET_MS = 20_000;
/** The idle rate. */
export const IDLE_FPS = 30;

export interface BudgetState {
  now: number;
  /** When the last event happened (performance.now() time). */
  lastEvent: number;
  /** Something is moving right now: a drag, the turn still spinning down, talking, a blink. */
  busy: boolean;
  /** Still Pip, or the browser asks for less motion: draw on events only. */
  calm: boolean;
  /** The tab is hidden or the stage isn't on screen. */
  hidden: boolean;
  /** A cap for small pictures (0 = none). */
  maxFps?: number;
}

/**
 * Milliseconds to wait before the next frame: 0 means the very next animation frame, null means stop
 * (until something wakes it: see wakeAt).
 */
export function frameDelay(s: BudgetState): number | null {
  if (s.hidden) return null;
  const since = s.now - s.lastEvent;
  const cap = s.maxFps && s.maxFps > 0 ? 1000 / s.maxFps : 0;
  if (s.busy || since < HOT_MS) return s.calm && !s.busy ? null : cap;
  if (s.calm) return null;
  if (since < QUIET_MS) return Math.max(cap, 1000 / IDLE_FPS);
  return null;
}

/** When a stopped stage should wake by itself (the next blink), or null to wait for an event. */
export function wakeAt(s: BudgetState, nextBlink: number): number | null {
  if (s.hidden || s.calm) return null;
  return Math.max(s.now, nextBlink);
}

/** Rounds gaze and lid values so the face is only redrawn when it would really look different. */
export function faceStep(gx: number, gy: number, lid: number): [number, number, number] {
  const q = (v: number, step: number) => Math.round(v / step) * step;
  return [q(gx, 0.05), q(gy, 0.05), q(lid, 0.1)];
}
