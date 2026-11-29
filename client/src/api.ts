// The web client's API calls. The client itself (timeouts, friendly errors, "told your grown-up")
// lives in @kith/core, shared with the desktop and phone apps; here it's set up for the browser:
// same origin (or VITE_KITH_API when wrapped), the HttpOnly session cookie, and X-Kith-App from an
// installed app's hint. Changes carry the X-Kith header, which the server requires (it blocks
// cross-site form posts).

import { createApi, type OcTrait, type RequestOpts } from "@kith/core";
import { appHint } from "./lib/appHint";
import { announceToldGrownUp } from "./lib/worry";
import type { Look as Look3D } from "./pip3d/look";
import type { CreditField } from "./lib/authorship";

export { ApiError, OFFLINE_WORDS, timeoutFor, isAbort } from "@kith/core";

const BASE = (import.meta.env.VITE_KITH_API as string | undefined) ?? "";

const client = createApi({
  baseUrl: () => BASE,
  credentials: "include",
  // An installed app says which one it is, so the server only accepts its own person's session.
  headers: (): Record<string, string> => { const hint = appHint(); return hint ? { "X-Kith-App": hint } : {}; },
  // A worry typed outside chat: the grown-up has been told. Shown as a gentle sheet, not an error.
  onToldGrownUp: announceToldGrownUp,
});

export function api<T>(path: string, opts: Omit<RequestOpts, "raw"> & { raw?: BodyInit } = {}): Promise<T> {
  return client<T>(path, opts);
}

/**
 * A change that must reach the server even while the page is closing (leaving a screen, closing the
 * tab, the phone locking): a keepalive fetch, which the browser finishes after the page has gone.
 * Small bodies only (browsers cap keepalive at 64 KB). Fire and forget.
 */
export function apiKeepalive(path: string, method: "PUT" | "POST", body: unknown): void {
  const hint = appHint();
  try {
    void fetch(`${BASE}${path}`, {
      method, keepalive: true, credentials: "include", body: JSON.stringify(body),
      headers: { "content-type": "application/json", "X-Kith": "1", ...(hint ? { "X-Kith-App": hint } : {}) },
    }).catch(() => undefined);
  } catch { /* nothing more we can do while the page closes */ }
}

// ── Shapes shared with the server ───────────────────────────────────────────────────────────
// In @kith/core, shared with the native apps. The ones carrying the 3D look stay here, with the
// 3D engine.

export type {
  Look, Mood, Mode, ModeCtx, Profile, Helpline, Me, Energy, Job, AppState, Message, ReportInfo, Turn, PipChange,
  GooglePending, Memory, DeskItem, DeskView, CloudLink, OcTrait, WorldEntry, Transparency, OcWorld, OcMap, MapDoc, MapStyle, MapRegion, MapPath, MapLabel,
  MapPoint, PinIcon, TerrainLetter,
} from "@kith/core";
export { OC_TRAITS, MAP_STYLES, PIN_ICONS, TERRAIN_KINDS, MAP_LIMITS } from "@kith/core";

export interface Sheet {
  name: string; icon: string; look: string; personality: string; powers: string; backstory: string; likes: string; dislikes: string;
  palette: string[]; themeSong: string; relationships: { with: string; withId?: number; kind: string; note: string }[];
  // From the 3D maker (older characters don't have them).
  pronouns?: string; age?: string; species?: string; catchphrase?: string; traits?: OcTrait[];
  model?: Look3D;
  /** A small PNG data URL, made in the browser from the 3D look. */
  thumb?: string;
  /** Per written field: the companion's idea she took (see lib/authorship). */
  pipText?: Partial<Record<CreditField, string>>;
  /** Story hooks kept on the sheet. */
  hooks?: { title: string; pitch: string }[];
}
/** What "Describe" gives back. */
export interface Described { look: Look3D; understood: string[]; notYet: string[]; refused: boolean; source: "claude" | "words" }
/** `worldIds`: the OC worlds they're in (none: Unsorted); `homeWorldId`: the one they're from. */
export interface Character { id: number; ts: number; updated: number; sheet: Sheet; worldIds?: number[]; homeWorldId?: number | null }
