// Little comments while she creates: the client hub. The creative and study screens report small,
// meaningful events here (a character saved, a new tail, a pin on the map, a quiz score; never
// keystrokes or anything she typed). The hub batches them, waits for a quiet moment (debounce) and
// asks the server (POST /api/pip/remark), which usually says nothing. When it does say something,
// the header's speech bubble shows it (components/RemarkBubble.tsx). See docs/remarks.md.

export type RemarkScreen = "oc" | "pip" | "map" | "study" | "art" | "stories" | "languages";
export type RemarkKind =
  | "oc.created" | "oc.saved" | "oc.renamed" | "oc.world" | "oc.look" | "oc.relationship" | "oc.timeline"
  | "map.pin" | "map.region" | "map.path" | "map.renamed"
  | "study.flashcards" | "study.quiz" | "lang.flashcards" | "art.piece" | "story.chapter" | "idle";
export type LookPart = "hair" | "tail" | "ears" | "eyes" | "face" | "outfit" | "hat" | "accessories" | "colours" | "body" | "sticker";
export interface RemarkEvent {
  kind: RemarkKind; part?: LookPart;
  characterId?: number; worldId?: number; mapId?: number; storyId?: number; subjectId?: number;
  n?: number; of?: number;
}
export type RemarkLevel = "off" | "sometimes" | "chatty";
export interface Remark { id: string; text: string; mood?: "happy" | "thinking"; gesture?: string | null }
export interface RemarkBatch { screen: RemarkScreen; events: RemarkEvent[] }

/** After the last event, wait this long for more before asking. */
export const DEBOUNCE_MS = 4000;
/** …but never longer than this after the first one. */
export const MAX_WAIT_MS = 15_000;
/** Don't ask the server more often than this (it has its own, stricter limits). */
export const MIN_ASK_MS = 20_000;
/** At most this many events in one ask (the newest). */
export const MAX_EVENTS = 10;

type Timer = unknown;
export interface HubDeps {
  send: (b: RemarkBatch) => Promise<Remark | null>;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => Timer;
  clearTimer?: (t: Timer) => void;
}

const same = (a: RemarkEvent, b: RemarkEvent) =>
  a.kind === b.kind && a.part === b.part && a.characterId === b.characterId && a.worldId === b.worldId && a.mapId === b.mapId
  && a.storyId === b.storyId && a.subjectId === b.subjectId;

export class RemarkHub {
  private screen: RemarkScreen | null = null;
  private events: RemarkEvent[] = [];
  private first = 0;
  private timer: Timer | null = null;
  private lastAsk = -Infinity;
  private asking = false;
  private level: RemarkLevel = "sometimes";
  private busy = false;
  private listeners = new Set<(r: Remark) => void>();
  private held = new Map<string, Remark>();
  constructor(private deps: HubDeps) {}
  private get now() { return (this.deps.now ?? Date.now)(); }
  private set(fn: () => void, ms: number) { return (this.deps.setTimer ?? ((f, m) => setTimeout(f, m)))(fn, ms); }
  private clear(t: Timer) { (this.deps.clearTimer ?? ((x) => clearTimeout(x as ReturnType<typeof setTimeout>)))(t); }

  setSender(send: HubDeps["send"]) { this.deps = { ...this.deps, send }; }
  /** Her setting: off sends nothing at all. */
  setLevel(l: RemarkLevel | undefined) { this.level = l ?? "sometimes"; if (this.level === "off") this.drop(); }
  /** A chat reply is on its way: hold off (the server checks too). */
  setBusy(b: boolean) { this.busy = b; }
  /** Leaving the screen (or for chat): forget what was waiting. */
  drop() { if (this.timer) this.clear(this.timer); this.timer = null; this.events = []; this.screen = null; }

  report(screen: RemarkScreen, e: RemarkEvent) {
    if (this.level === "off") return;
    // A different screen starts a new batch.
    if (this.screen !== screen) { this.drop(); this.screen = screen; }
    if (!this.events.length) this.first = this.now;
    // The same thing again (her fiddling with the tail) counts once, as the newest.
    this.events = [...this.events.filter((x) => !same(x, e)), e].slice(-MAX_EVENTS);
    this.schedule();
  }
  pending() { return this.events.length; }

  private schedule() {
    if (this.timer) this.clear(this.timer);
    const now = this.now;
    const wait = Math.max(0, Math.min(DEBOUNCE_MS, this.first + MAX_WAIT_MS - now), this.lastAsk + MIN_ASK_MS - now);
    this.timer = this.set(() => { this.timer = null; void this.flush(); }, wait);
  }

  /** Ask now (the timer calls this). Returns the remark, if any. */
  async flush(): Promise<Remark | null> {
    if (!this.events.length || !this.screen || this.level === "off") return null;
    if (this.asking || this.busy || this.now - this.lastAsk < MIN_ASK_MS) { this.schedule(); return null; }
    const batch: RemarkBatch = { screen: this.screen, events: this.events };
    this.events = [];
    this.asking = true;
    this.lastAsk = this.now;
    try {
      const r = await this.deps.send(batch);
      if (r?.text && !this.busy) {
        this.held.set(r.id, r);
        if (this.held.size > 10) this.held.delete(this.held.keys().next().value!);
        for (const l of this.listeners) l(r);
      }
      return r;
    } catch {
      return null; // quietly: a remark is never worth an error
    } finally { this.asking = false; }
  }

  subscribe(fn: (r: Remark) => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  /** A remark shown lately (for the "replying to" chip). */
  get(id: string) { return this.held.get(id) ?? null; }
}

/** The app's one hub. The app sets its sender (POST /api/pip/remark) when it starts. */
export const remarks = new RemarkHub({ send: async () => null });
export const reportRemark = (screen: RemarkScreen, e: RemarkEvent) => remarks.report(screen, e);

// ── Look changes, by category only ──────────────────────────────────────────────────────────

const PART_OF: Record<string, LookPart> = {
  hair: "hair", hairStyle: "hair", ahoge: "hair", hairHex: "hair",
  tail: "tail",
  ears: "ears", ear: "ears",
  eyesC: "eyes", eyesHex: "eyes", eyes: "eyes", brows: "eyes",
  face: "face",
  outfit: "outfit", outfitStyle: "outfit", outfitHex: "outfit", outfitPattern: "outfit", clothes: "outfit",
  hat: "hat", beanie: "hat",
  acc: "accessories", wear: "accessories",
  palette: "colours", pattern: "colours", skin: "colours",
  kind: "body", style: "body", build: "body", tune: "body",
  decal: "sticker",
};
/** Which parts of a look changed (not the name, mood or what it's doing). */
export function lookParts(before: object | null | undefined, after: object | null | undefined): LookPart[] {
  if (!before || !after) return [];
  const a = before as Record<string, unknown>, b = after as Record<string, unknown>;
  const out = new Set<LookPart>();
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const p = PART_OF[k];
    if (p && JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.add(p);
  }
  return [...out];
}

/** How long on a screen with nothing reported before it counts as idling. */
export const IDLE_MS = 5 * 60_000;
