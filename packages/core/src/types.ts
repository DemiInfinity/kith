// The shapes the Kith server sends, shared by every app (the web client, the desktop app, the
// phone app). Moved here from client/src/api.ts; the web client re-exports them from there.
//
// Shapes that carry the 3D look (Sheet, Character, Described) stay in the web client for now: they
// depend on the three.js maker's Look type, which moves when the 3D engine does (see
// docs/react-native.md, "The 3D Pip").

export type Look = "buddy" | "fox" | "cat" | "dragon" | "robot" | "star" | "frog" | "owl" | "panda";
export type Mood = "happy" | "thinking" | "sleepy" | "resting" | "concerned";
export type Mode = "chat" | "talk" | "oc" | "study" | "art" | "story" | "language";
export interface ModeCtx { subjectId?: number; coursework?: boolean; storyId?: number; lang?: string; topic?: string; remarkId?: string }

/** Which app this is: Kith (the child's) or Kith Parent. */
export type AppHint = "child" | "parent";

export interface Profile {
  name: string; look: Look; traits: string[]; pronouns?: "it/its" | "she/her" | "he/him" | "they/them"; chatty: number; silly: number; detail: number; voice: string;
  helpWith: { homework: boolean; stories: boolean; music: boolean };
  checkins: { askHowThingsWent: boolean; morningHello: boolean; waterWhileRevising: boolean };
  notifications: { checkins: boolean; reminders: boolean; deskReady: boolean };
  /** Little comments while she creates: off, "now and then" (sometimes) or chatty. */
  remarks?: "off" | "sometimes" | "chatty";
  setupDone: boolean;
}
export interface Helpline { name: string; number: string; sub: string; kind: "helpline" | "emergency" }
export interface Me {
  role: "child" | "parent"; name: string; parentLabel: string; profile: Profile; helplines: Helpline[];
  quietHours: { start: string; end: string }; voices: string[]; kinds: string[]; looks: Look[];
  push: { ready: boolean; publicKey: string }; apiReady: boolean; drawingUploads: boolean;
  /**
   * Sharing in chat: documents always; photos only once a photo checker is set up on the server.
   * `photoApproval`: each photo then waits for the grown-up's OK before the companion sees it.
   */
  uploads?: { documents: boolean; images: boolean; imagesReason: string; photoApproval?: boolean; photosPerDay?: number };
  /** When the 3D Pip's chat picture last changed; null when there isn't one. */
  pipPicture?: number | null;
}
export interface Energy { mode: "full" | "low" | "resting"; percent: number; fullBackAt: number | null; weekResetsAt: number; limitedBy: string | null; windowPercent?: number; weekPercent?: number; windowHours?: number; windowFreesAt?: number | null }
export interface Job { id: number; ts: number; kind: string; title: string; status: "queued" | "working" | "done" | "failed"; progress: number; file_id: string | null; error: string | null }
export interface AppState { energy: Energy; desk: { percent: number; working: Job | null; browsing?: { title: string; by: string | null } | null }; profile: Profile; pipPicture?: number | null;
  /** What Pip is wearing now (its wardrobe routine), or null for its own look. */
  outfit?: { id: string; name: string; outfit: { clothes: Record<string, { id: string; c?: string; p?: string }>; hat?: { id: string; c?: string }; acc?: { id: string; c?: string }[] }; reason: string; holiday?: string } | null;
  /** What Pip is doing now (the app adds music and the screen she's on). */
  activity?: { activity: string; why: string } }
export interface Message { id: number; ts: number; role: "child" | "companion"; text: string; mode: Mode; meta: string | null }
export interface ReportInfo { level: "now" | "today" | "fyi"; childNotice: string; parentText: string }
export interface Turn {
  child: Message; reply: Message; mood: Mood; energy: Energy; report: ReportInfo | null; openHelp: boolean;
  /** A voice call: the companion said goodbye and hangs up once the reply has been spoken. */
  endCall?: boolean;
  /** The 3D companion's gesture for this reply, from the closed list in catalogue.json (nod, wave, clap, dance, cheer, bow…), if any. */
  gesture?: "nod" | "wave" | "clap" | "shrug" | "think" | "dance" | "cheer" | "thumbsup" | "facepalm" | "peek" | "spin" | "bow" | "salute" | null;
  effects: { memories: string[]; jobs: { id: number; title: string; kind: string }[]; characters: number[]; confirms?: GooglePending[]; changes?: number[] };
  /** A photo she shared that's now waiting for the grown-up's OK (its state is also on child.meta). */
  photo?: { id: string; state: "waiting" | "approved" | "declined" | "expired" };
}
/**
 * Something the companion asked to change about itself (its soul, a memory: waiting for her yes) or
 * changed (how it talks, check-ins: with Undo). Shown as a card under the reply, and on Personality.
 */
export interface PipChange {
  id: number; ts: number; kind: "soul" | "memory" | "personality" | "checkins";
  status: "pending" | "accepted" | "declined" | "expired" | "replaced" | "failed" | "applied" | "undone";
  title: string; lines: { op: "+" | "-" | "~" | "·"; text: string }[]; why: string; result: string; canUndo: boolean;
}
/** A Google change waiting for the child's yes, with a short diff-like summary (+ added, - removed, ~ changed, · note). */
export interface GooglePending { id: number; ts: number; kind: string; title: string; lines: { op: "+" | "-" | "~" | "·"; text: string }[]; status: string; result: string }
export interface Memory { id: number; ts: number; icon: string; text: string; about_date: string | null }
export interface DeskItem {
  id: string; kind: string; title: string; icon: string; format: "html" | "md" | "svg" | "json";
  summary: string; favourite: boolean; characterIds: number[]; version: number; createdAt: number; updatedAt: number;
}
export interface DeskView {
  reachable: boolean; items: DeskItem[]; status: { activity: string; progress: number; updatedAt: number };
  jobs: Job[]; journal: { day: string; text: string }[]; energy: { percent: number; canWork: boolean };
  links: CloudLink[];
}
export interface CloudLink { item_id: string; version: number; provider: string; url: string; extra: string | null }
export const OC_TRAITS = ["kind", "brave", "shy", "funny", "clever", "curious", "dreamy", "loyal", "calm", "chaotic", "stubborn", "grumpy", "creative", "sporty"] as const;
export type OcTrait = (typeof OC_TRAITS)[number];
// ── The OC workshop's worlds and maps (see docs/oc-workshop.md) ─────────────────────────────
export const PIN_ICONS = ["castle", "house", "school", "tower", "cave", "shop", "forest", "mountain", "lighthouse", "ship", "portal", "star", "ruin", "tree", "temple", "cafe"] as const;
export type PinIcon = (typeof PIN_ICONS)[number];
/** A place, event or group, in one world. Places have a pin (0–100 from the left and the top). */
export interface WorldEntry {
  id: number; worldId?: number | null; kind: "place" | "event" | "group"; name: string; note: string; when: string; x?: number; y?: number;
  pin?: { icon: PinIcon; color: string; size: 1 | 2 | 3 }; mapId?: number; placeId?: number; characterIds?: number[];
}
export interface OcWorld {
  id: number; name: string; icon: string; colour: string; premise: string; created: number; updated: number; archived: boolean;
  counts: { characters: number; places: number; events: number; groups: number; maps: number };
}
export const MAP_STYLES = ["parchment", "island", "space", "city", "forest", "snow", "desert", "sky", "underground", "grid"] as const;
export type MapStyle = (typeof MAP_STYLES)[number];
/** Terrain letters, one per grid cell, row by row: "." is unpainted. */
export const TERRAIN_KINDS = { l: "land", w: "water", f: "forest", m: "mountains", s: "sand", n: "snow", v: "lava", r: "roads" } as const;
export type TerrainLetter = keyof typeof TERRAIN_KINDS | ".";
export type MapPoint = [number, number];
export interface MapRegion { id: string; name: string; color: string; points: MapPoint[] }
export interface MapPath { id: string; name: string; kind: "road" | "river" | "route"; style: "solid" | "dashed"; color: string; width: number; points: MapPoint[]; from?: number; to?: number }
export interface MapLabel { id: string; text: string; x: number; y: number; size: number; color: string }
export interface MapDoc {
  style: MapStyle;
  terrain?: { cols: number; rows: number; cells: string };
  smooth: boolean;
  regions: MapRegion[]; paths: MapPath[]; labels: MapLabel[];
  decor: { compass: boolean; scale: boolean; cartouche: boolean; title: string; scaleText: string };
  layers: { terrain: boolean; regions: boolean; paths: boolean; pins: boolean; labels: boolean };
  snap: boolean;
}
export interface OcMap { id: number; worldId: number; name: string; created: number; updated: number; doc: MapDoc }
export const MAP_LIMITS = { cols: 64, rows: 44, regions: 24, paths: 48, labels: 48, points: 80, maps: 8, bytes: 64_000 } as const;
export interface Transparency {
  reports: { id: number; ts: number; level: string; childNotice: string; parentText: string; status: string }[];
  summaries: { week_start: string; text: string }[];
  toolLog: { id: number; ts: number; connection: string; tool: string; level: string; args: string; result: string; ok: number }[];
  retentionDays: number;
}
/** GET /api/public/signin: how this server signs people in. */
export interface SignInInfo { oidc: boolean; label: string; dev: boolean }
