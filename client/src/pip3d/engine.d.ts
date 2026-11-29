import type { Gesture, Reaction } from "./reactions";
import type { Viseme } from "../lib/visemes";
import type { Activity, Look, Mood3D } from "./look";

export type Framing = "portrait" | "full";

export interface StageOptions {
  /** No movement at all (reduced motion, or "Still Pip"). */
  still?: boolean;
  /** Start with this mood or activity instead of the look's own. */
  mood?: Mood3D;
  activity?: Activity;
  /** False draws one frame and then waits (a preview that isn't on screen). Default true. */
  active?: boolean;
  /**
   * "portrait" frames the live view on the head and shoulders (small previews); "full" frames the whole
   * character standing, filling the view (the call screen). Default: the whole stage.
   */
  framing?: Framing;
  /** Draw at most this many frames a second (small pictures, to save battery). The frame budget applies on top. */
  maxFps?: number;
  /** Start with music playing (see setMusic). */
  music?: boolean;
  /** Pip's room behind the character (see setRoom). */
  room?: RoomSpec | null;
}

/** Pip's room: the light follows `hour` (default: the local clock); dim on Low power; up to two pictures on the wall (image URLs). */
export interface RoomSpec { hour?: number; lowPower?: boolean; pictures?: string[] }

/** One character on a stage (createStage().addActor). PipStage is a stage with one of these. */
export interface Actor {
  setLook(look: Look): void;
  setMood(mood: Mood3D): void;
  setActivity(activity: Activity): void;
  /** A held pose for a picture: one of the gestures at its peak (no touching or close-contact poses exist), or null. */
  pose(name: Gesture | null): void;
  /** Where it stands on the stage (x across, z towards you) and which way it faces (yaw, radians). */
  place(x?: number, z?: number, facing?: number): void;
  /** A little reaction to a sentence: a head tilt and raised brow, a bounce, or a nod. Not with still or reduced motion. */
  react(kind: Reaction): void;
  /** A gesture from the reply, from the closed list (reactions.ts GESTURES: nod, wave, clap, dance, cheer, bow…). Anything else is ignored. */
  gesture(name: Gesture): void;
  /** A new outfit with the wardrobe and "poof" show (about 2.6 s); `animate: false` (or Still, reduced motion, a blob) just changes it. */
  changeOutfit(look: Look, opts?: { animate?: boolean }): void;
  /** The outfit change held at a point (0 to 1), drawn once: for frame strips. */
  poofAt(look: Look, p: number): void;
  /** An idle animation now (the maker's preview): one of catalogue.json's idles. */
  idle(name: string): void;
  /** A gesture or idle held at a point in it (0 to 1), drawn once: for frame strips. */
  frameAt(name: string, p: number): void;
  /** Talking: how open the mouth is, 0 to 1 (0 = the mood’s own mouth), and its shape (a viseme) when known. */
  setMouth(open: number | { open: number; shape?: Viseme }): void;
  /**
   * Music is playing on her Mac: headphones, floating notes and a head-bob, on top of the look.
   * Only shown: pictures (snapshot, moodPictures) and the look itself never include it.
   */
  setMusic(on: boolean): void;
  /** A picture of the character: "portrait" is square on the head and shoulders, "full" is 4:5. */
  snapshot(framing?: Framing, px?: number, clear?: boolean): HTMLCanvasElement;
  /**
   * Pictures from several angles (yaw in radians: 0 faces you, π/2 shows the left side, π the back),
   * posed with no movement and framed the same, so they line up as a turnaround or a turntable.
   */
  turnaround(yaws: readonly number[], framing?: Framing, px?: number, clear?: boolean): HTMLCanvasElement[];
  /** The character as a 3D file to keep: "glb" (glTF) or "usdz" (iPhone AR Quick Look), made on the device. */
  exportModel(format?: "glb" | "usdz"): Promise<Blob>;
  /** The look being shown (its own things only, never the music headphones). */
  getLook(): Look;
  /** A still head-and-shoulders PNG (data URL) for each mood, posed with no movement. */
  moodPictures<M extends Mood3D>(moods: readonly M[], px?: number): Record<M, string>;
}

export interface PipStage extends Actor {
  setStill(still: boolean): void;
  setRoom(room: RoomSpec | null): void;
  setActive(active: boolean): void;
  /** Frees every GL resource and stops listening. The stage can't be used afterwards. */
  dispose(): void;
}

export type ViewAngle = "front" | "above" | "below" | "close" | "wide";

export interface StageWithActors {
  /** Puts a character on the stage (its own look, face, materials and motion). */
  addActor(look?: Look, opts?: { mood?: Mood3D; activity?: Activity; yaw?: number; music?: boolean }): Actor;
  removeActor(actor: Actor): void;
  readonly actors: Actor[];
  /** The scene camera: every actor in view, from a fixed angle. Null goes back to single-character framing. */
  setView(view: { angle: ViewAngle } | null): void;
  setStill(still: boolean): void;
  setActive(active: boolean): void;
  setRoom(room: RoomSpec | null): void;
  /** Where the top of an actor
’s head is on screen, as fractions (x from the left, y from the top). */
  headOf(actor: Actor): { x: number; y: number } | null;
  /** The scene as the scene camera sees it, w × h, see-through by default (for drawing over a backdrop). */
  sceneSnapshot(w: number, h: number, clear?: boolean): HTMLCanvasElement;
  dispose(): void;
}

/** Throws when WebGL can't be started. `drag: false` turns off drag-to-turn. */
export function createStage(canvas: HTMLCanvasElement, opts?: StageOptions & { drag?: boolean }): StageWithActors;
/** Throws when WebGL can't be started. */
export function createPipStage(canvas: HTMLCanvasElement, look?: Look, opts?: StageOptions): PipStage;

export function webglAvailable(): boolean;
