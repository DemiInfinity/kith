// The shapes the Kith server sends, shared by every app (the web client, the desktop app, the
// phone app). Moved here from client/src/api.ts; the web client re-exports them from there.
//
// Shapes that carry the 3D look (Sheet, Character, Described) stay in the web client for now: they
// depend on the three.js maker's Look type, which moves when the 3D engine does (see
// docs/react-native.md, "The 3D Pip").

export type Look = "buddy" | "fox" | "cat" | "dragon" | "robot" | "star" | "frog" | "owl" | "panda";
export type Mood = "happy" | "thinking" | "sleepy" | "resting" | "concerned";
export type Mode = "chat" | "talk" | "oc" | "study" | "art" | "story" | "language";
export interface ModeCtx { subjectId?: number; coursework?: boolean; storyId?: number; lang?: string; topic?: string }

/** Which app this is: Kith (the child's) or Kith Parent. */
export type AppHint = "child" | "parent";

export interface Profile {
  name: string; look: Look; traits: string[]; pronouns?: "it/its" | "she/her" | "he/him" | "they/them"; chatty: number; silly: number; detail: number; voice: string;
  helpWith: { homework: boolean; stories: boolean; music: boolean };
  checkins: { askHowThingsWent: boolean; morningHello: boolean; waterWhileRevising: boolean };
  notifications: { checkins: boolean; reminders: boolean; deskReady: boolean };
  setupDone: boolean;
}
export interface Helpline { name: string; number: string; sub: string; kind: "helpline" | "emergency" }
export interface Me {
  role: "child" | "parent"; name: string; parentLabel: string; profile: Profile; helplines: Helpline[];
  quietHours: { start: string; end: string }; voices: string[]; kinds: string[]; looks: Look[];
  push: { ready: boolean; publicKey: string }; apiReady: boolean; drawingUploads: boolean;
  /** Sharing in chat: documents always; photos only once a child-safety image check is set up. */
  uploads?: { documents: boolean; images: boolean; imagesReason: string };
  /** When the 3D Pip's chat picture last changed; null when there isn't one. */
  pipPicture?: number | null;
}
export interface Energy { mode: "full" | "low" | "resting"; percent: number; fullBackAt: number | null; weekResetsAt: number; limitedBy: string | null; windowPercent?: number; weekPercent?: number; windowHours?: number; windowFreesAt?: number | null }
export interface Job { id: number; ts: number; kind: string; title: string; status: "queued" | "working" | "done" | "failed"; progress: number; file_id: string | null; error: string | null }
export interface AppState { energy: Energy; desk: { percent: number; working: Job | null; browsing?: { title: string; by: string | null } | null }; profile: Profile; pipPicture?: number | null }
export interface Message { id: number; ts: number; role: "child" | "companion"; text: string; mode: Mode; meta: string | null }
export interface ReportInfo { level: "now" | "today" | "fyi"; childNotice: string; parentText: string }
export interface Turn {
  child: Message; reply: Message; mood: Mood; energy: Energy; report: ReportInfo | null; openHelp: boolean;
  /** A voice call: the companion said goodbye and hangs up once the reply has been spoken. */
  endCall?: boolean;
  /** The 3D companion's gesture for this reply, from the closed list in catalogue.json (nod, wave, clap, dance, cheer, bow…), if any. */
  gesture?: "nod" | "wave" | "clap" | "shrug" | "think" | "dance" | "cheer" | "thumbsup" | "facepalm" | "peek" | "spin" | "bow" | "salute" | null;
  effects: { memories: string[]; jobs: { id: number; title: string; kind: string }[]; characters: number[]; confirms?: GooglePending[]; changes?: number[] };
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
export interface WorldEntry { id: number; kind: "place" | "event" | "group"; name: string; note: string; when: string; x?: number; y?: number }
export interface Transparency {
  reports: { id: number; ts: number; level: string; childNotice: string; parentText: string; status: string }[];
  summaries: { week_start: string; text: string }[];
  toolLog: { id: number; ts: number; connection: string; tool: string; level: string; args: string; result: string; ok: number }[];
  retentionDays: number;
}
/** GET /api/public/signin: how this server signs people in. */
export interface SignInInfo { oidc: boolean; label: string; dev: boolean }
