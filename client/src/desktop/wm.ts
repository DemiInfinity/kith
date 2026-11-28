// The desktop's window manager, as a pure reducer (no React), so it's tested and the React Native
// app can reuse it: windows open, move, resize, minimise, maximise and stack; the layout is saved
// per person (PUT /api/desk/desktop) and comes back after a reload.

export type AppId = "browser" | "files" | "todo" | "journal" | "item" | "about";
export type WinState = "normal" | "min" | "max";
export interface Win { id: string; app: AppId; item?: string; title?: string; x: number; y: number; w: number; h: number; z: number; state: WinState }
export interface WM { windows: Win[]; focused: string | null }
export interface Bounds { w: number; h: number }
export interface Layout { v: 1; windows: Win[]; focused?: string | null }

export const MIN = { w: 280, h: 180 };
/** Below this width the desktop works like a phone: every window fills the screen. */
export const NARROW = 640;
const TITLE = 36; // the title bar must stay reachable

const SIZE: Record<AppId, { w: number; h: number }> = {
  browser: { w: 900, h: 580 }, files: { w: 560, h: 420 }, todo: { w: 380, h: 480 },
  journal: { w: 440, h: 460 }, item: { w: 680, h: 500 }, about: { w: 420, h: 320 },
};

export const empty: WM = { windows: [], focused: null };
export const winId = (app: AppId, item?: string) => (app === "item" ? `item:${item}` : app);

const topZ = (s: WM) => s.windows.reduce((m, w) => Math.max(m, w.z), 0);

/** Keeps a window on the desktop with its title bar reachable, and at least the minimum size. */
export function clampWin(w: Win, b: Bounds): Win {
  const width = Math.max(MIN.w, Math.min(w.w, Math.max(MIN.w, b.w)));
  const height = Math.max(MIN.h, Math.min(w.h, Math.max(MIN.h, b.h)));
  const x = Math.max(-(width - 80), Math.min(w.x, b.w - 80));
  const y = Math.max(0, Math.min(w.y, b.h - TITLE));
  return { ...w, w: Math.round(width), h: Math.round(height), x: Math.round(x), y: Math.round(y) };
}

export type Action =
  | { type: "open"; app: AppId; item?: string; title?: string; bounds: Bounds; focus?: boolean }
  | { type: "close"; id: string }
  | { type: "focus"; id: string }
  | { type: "move"; id: string; x: number; y: number; bounds: Bounds }
  | { type: "resize"; id: string; w: number; h: number; bounds: Bounds }
  | { type: "minimise"; id: string }
  | { type: "toggleMax"; id: string }
  | { type: "restore"; id: string }
  | { type: "title"; id: string; title: string }
  | { type: "fit"; bounds: Bounds }
  | { type: "load"; layout: unknown; bounds: Bounds }
  | { type: "keep"; ids: (id: string) => boolean };

export function reduce(s: WM, a: Action): WM {
  switch (a.type) {
    case "open": {
      const id = winId(a.app, a.item);
      const have = s.windows.find((w) => w.id === id);
      if (have) {
        if (a.focus === false) return { ...s, windows: s.windows.map((w) => (w.id === id && w.state === "min" ? { ...w, state: "normal" } : w)) };
        return focus({ ...s, windows: s.windows.map((w) => (w.id === id ? { ...w, state: w.state === "min" ? "normal" : w.state, title: a.title ?? w.title } : w)) }, id);
      }
      const size = SIZE[a.app];
      const n = s.windows.filter((w) => w.state !== "min").length;
      const w = Math.min(size.w, Math.round(a.bounds.w * 0.92)), h = Math.min(size.h, Math.round(a.bounds.h * 0.9));
      const step = (n % 7) * 28;
      const x = Math.max(8, Math.round((a.bounds.w - w) / 2) - 84 + step), y = Math.max(8, Math.round((a.bounds.h - h) / 3) + step);
      const win = clampWin({ id, app: a.app, item: a.item, title: a.title, x, y, w, h, z: topZ(s) + 1, state: a.bounds.w < NARROW ? "max" : "normal" }, a.bounds);
      const windows = [...s.windows, win];
      if (a.focus === false) return { ...s, windows: windows.map((x) => (x.id === id ? { ...x, z: 0 } : x)) };
      return { windows, focused: id };
    }
    case "close": {
      const windows = s.windows.filter((w) => w.id !== a.id);
      return { windows, focused: s.focused === a.id ? topVisible(windows) : s.focused };
    }
    case "focus": return focus(s, a.id);
    case "move": return update(s, a.id, (w) => (w.state === "max" ? w : clampWin({ ...w, x: a.x, y: a.y }, a.bounds)));
    case "resize": return update(s, a.id, (w) => (w.state === "max" ? w : clampWin({ ...w, w: a.w, h: a.h }, a.bounds)));
    case "minimise": {
      const windows = s.windows.map((w) => (w.id === a.id ? { ...w, state: "min" as const } : w));
      return { windows, focused: s.focused === a.id ? topVisible(windows) : s.focused };
    }
    case "toggleMax": return focus(update(s, a.id, (w) => ({ ...w, state: w.state === "max" ? "normal" : "max" })), a.id);
    case "restore": return focus(update(s, a.id, (w) => ({ ...w, state: w.state === "min" ? "normal" : w.state })), a.id);
    case "title": return update(s, a.id, (w) => ({ ...w, title: a.title.slice(0, 120) }));
    case "fit": return { ...s, windows: s.windows.map((w) => clampWin(w, a.bounds)) };
    case "load": {
      const l = parseLayout(a.layout);
      if (!l) return s;
      const windows = l.windows.map((w) => clampWin(w, a.bounds));
      const focused = l.focused && windows.some((w) => w.id === l.focused && w.state !== "min") ? l.focused : topVisible(windows);
      return { windows, focused };
    }
    case "keep": {
      const windows = s.windows.filter((w) => a.ids(w.id));
      return windows.length === s.windows.length ? s : { windows, focused: windows.some((w) => w.id === s.focused) ? s.focused : topVisible(windows) };
    }
  }
}

function update(s: WM, id: string, f: (w: Win) => Win): WM {
  return { ...s, windows: s.windows.map((w) => (w.id === id ? f(w) : w)) };
}
function focus(s: WM, id: string): WM {
  const w = s.windows.find((x) => x.id === id);
  if (!w) return s;
  const z = w.z === topZ(s) && s.focused === id ? w.z : topZ(s) + 1;
  return renumber({ windows: s.windows.map((x) => (x.id === id ? { ...x, z, state: x.state === "min" ? "normal" : x.state } : x)), focused: id });
}
/** Keeps z small (1…n) so it never grows without end. */
function renumber(s: WM): WM {
  const order = [...s.windows].sort((a, b) => a.z - b.z).map((w) => w.id);
  return { ...s, windows: s.windows.map((w) => ({ ...w, z: order.indexOf(w.id) + 1 })) };
}
function topVisible(ws: Win[]): string | null {
  const v = ws.filter((w) => w.state !== "min").sort((a, b) => b.z - a.z);
  return v[0]?.id ?? null;
}

/** Windows in stacking order, bottom first (how they're drawn). */
export const stacked = (s: WM) => [...s.windows].sort((a, b) => a.z - b.z);

const APPS = new Set<AppId>(["browser", "files", "todo", "journal", "item", "about"]);
/** A saved layout, checked (anything odd is dropped rather than trusted). */
export function parseLayout(raw: unknown): Layout | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { v?: unknown; windows?: unknown; focused?: unknown };
  if (r.v !== 1 || !Array.isArray(r.windows)) return null;
  const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  const windows: Win[] = [];
  for (const w of r.windows.slice(0, 24)) {
    if (!w || typeof w !== "object") continue;
    const x = w as Record<string, unknown>;
    if (typeof x.id !== "string" || !APPS.has(x.app as AppId) || ![x.x, x.y, x.w, x.h, x.z].every(num)) continue;
    if (x.app === "item" && typeof x.item !== "string") continue;
    if (windows.some((o) => o.id === x.id)) continue;
    windows.push({
      id: x.id, app: x.app as AppId, ...(typeof x.item === "string" ? { item: x.item } : {}), ...(typeof x.title === "string" ? { title: x.title.slice(0, 120) } : {}),
      x: x.x as number, y: x.y as number, w: x.w as number, h: x.h as number, z: Math.max(0, Math.round(x.z as number)),
      state: x.state === "min" || x.state === "max" ? x.state : "normal",
    });
  }
  return { v: 1, windows, focused: typeof r.focused === "string" ? r.focused : null };
}

export function toLayout(s: WM): Layout {
  return { v: 1, windows: s.windows.map((w) => ({ ...w, w: Math.max(120, w.w), h: Math.max(80, w.h) })), focused: s.focused };
}
