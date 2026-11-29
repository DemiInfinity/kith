// Secondary motion: damped springs for the hair locks, ears and tail. Each one lags behind the head
// as it turns and bounces with the hops, then settles. Plain maths, so it can be tested.

export interface SpringSpec {
  /** How hard it pulls back to rest (1/s²). */
  stiffness: number;
  /** How quickly it stops wobbling (1/s). Critical damping is 2·√stiffness. */
  damping: number;
  /** How far it lags per rad/s of head turn (rad), once settled. */
  turn: number;
  /** How far it swings per unit of hop acceleration (rad per unit/s²). */
  hop: number;
  /** The largest swing either way (rad). */
  max: number;
}

/** Per part: hair is soft and slow, ears are quick and stiff, tails heavy and bouncy. */
export const SPRINGS = {
  front: { stiffness: 90, damping: 9, turn: 0.15, hop: 0.012, max: 0.22 },
  back: { stiffness: 45, damping: 6, turn: 0.3, hop: 0.02, max: 0.32 },
  tail: { stiffness: 55, damping: 5, turn: 0.3, hop: 0.02, max: 0.35 },
  ear: { stiffness: 160, damping: 12, turn: 0.12, hop: 0.012, max: 0.25 },
  /** Floppy ears (dog, lop bunny, sheep): soft and bouncy. */
  floppyEar: { stiffness: 50, damping: 4.5, turn: 0.3, hop: 0.03, max: 0.45 },
  animalTail: { stiffness: 60, damping: 5.5, turn: 0.35, hop: 0.025, max: 0.4 },
} as const satisfies Record<string, SpringSpec>;

export interface Spring { x: number; vx: number; z: number; vz: number }
export const spring = (): Spring => ({ x: 0, vx: 0, z: 0, vz: 0 });

/**
 * One step. `turnX` and `turnY` are how fast the head is turning (rad/s) about x (nodding) and y
 * (shaking); `lift` is the hop's vertical acceleration. x is the swing forward/back, z side to side.
 */
export function stepSpring(s: Spring, spec: SpringSpec, dt: number, turnX: number, turnY: number, lift: number): Spring {
  // Small steps keep it stable whatever the frame rate.
  const n = Math.max(1, Math.ceil(dt / (1 / 120)));
  const h = Math.min(dt, 0.1) / n;
  let { x, vx, z, vz } = s;
  for (let i = 0; i < n; i++) {
    const fx = -spec.stiffness * (x + spec.turn * turnX + spec.hop * lift) - spec.damping * vx;
    const fz = -spec.stiffness * (z - spec.turn * turnY) - spec.damping * vz;
    vx += fx * h; x += vx * h; vz += fz * h; z += vz * h;
  }
  const c = (v: number) => Math.max(-spec.max, Math.min(spec.max, v));
  return { x: c(x), vx: Math.abs(x) > spec.max ? 0 : vx, z: c(z), vz: Math.abs(z) > spec.max ? 0 : vz };
}

/** Squash and stretch from a hop's vertical speed: taller going up or down fast, squashed on landing. */
export function squashStretch(vy: number, landing: number): number {
  const s = 1 + Math.max(-0.12, Math.min(0.12, Math.abs(vy) * 0.05)) - Math.min(0.14, landing);
  return Math.max(0.84, Math.min(1.14, s));
}
