// Pictures of a character's 3D look drawn off screen, one at a time: round thumbnails for
// characters made without one (for example in chat, where the server can't draw 3D), turnarounds,
// and a look for a character that has none yet (made with the same maker parts, then saved on it).
//
// For other screens (the OC workshop, the scene composer):
//   renderThumb(look, px)        → PNG data URL of the head and shoulders, or null without WebGL
//   renderTurnaround(look, px)   → [front, three-quarter, side, back] canvases, or null without WebGL
//   lookForCharacter(character)  → its saved 3D look, or a new one from its description (saved on it)
//   ensureThumb(character)       → its thumbnail, made and saved once if it has none

import { api, type Character, type Described } from "../api";
import { loadEngine } from "./Stage";
import { normaliseLook, NEW_CHARACTER, type Look } from "./look";
import type { PipStage } from "./engine";

/** Thumbnails are capped on the server (about 120 kB); a smaller size is tried if one is too big. */
const MAX_CHARS = 155_000;

let queue: Promise<unknown> = Promise.resolve();

/** Runs `fn` with a still stage off screen (one at a time), or gives null when WebGL isn't there. */
function offscreen<T>(look: Look, px: number, fn: (stage: PipStage) => T): Promise<T | null> {
  const job = queue.then(async () => {
    const m = await loadEngine();
    if (!m.webglAvailable()) return null;
    const box = document.createElement("div");
    box.setAttribute("aria-hidden", "true");
    box.style.cssText = `position:fixed;left:-10000px;top:0;width:${px}px;height:${px}px;pointer-events:none;opacity:0`;
    const canvas = document.createElement("canvas");
    box.appendChild(canvas);
    document.body.appendChild(box);
    const stage = m.createPipStage(canvas, look, { still: true, active: false });
    try {
      return fn(stage);
    } finally {
      stage.dispose();
      box.remove();
    }
  });
  queue = job.catch(() => undefined);
  return job.catch(() => null);
}

/** A PNG data URL of the look's head and shoulders, or null when WebGL isn't there. */
export function renderThumb(look: Look, px = 200): Promise<string | null> {
  return offscreen(look, px, (stage) => {
    for (const size of [px, Math.round(px * 0.8), Math.round(px * 0.64)]) {
      const url = stage.snapshot("portrait", size, false).toDataURL("image/png");
      if (url.length <= MAX_CHARS) return url;
    }
    return null;
  });
}

/** Front, three-quarter, side and back (full body, see-through), or null when WebGL isn't there. */
export function renderTurnaround(look: Look, px = 400): Promise<HTMLCanvasElement[] | null> {
  return offscreen(look, px, (stage) => stage.turnaround([0, -Math.PI / 4, -Math.PI / 2, Math.PI], "full", px, true));
}

const tried = new Set<number>();
/** Makes and saves a thumbnail for a character that has none (once per visit). Returns it. */
export async function ensureThumb(c: Character): Promise<string | null> {
  if (c.sheet.thumb) return c.sheet.thumb;
  if (tried.has(c.id)) return null;
  tried.add(c.id);
  const thumb = await renderThumb(normaliseLook(c.sheet.model ?? { ...NEW_CHARACTER, name: c.sheet.name.slice(0, 20) }));
  if (!thumb) return null;
  try {
    await api(`/api/oc/characters/${c.id}`, { method: "PUT", body: { thumb } });
  } catch { /* shown this time; tried again next visit */ }
  return thumb;
}

/**
 * A character's 3D look: the saved one, or (when it has none) one made from the words on its
 * sheet with the same maker parts ("Describe", checked like everywhere else), saved on the
 * character with a thumbnail so it looks the same everywhere from now on.
 */
export async function lookForCharacter(c: Character): Promise<Look> {
  if (c.sheet.model) return normaliseLook(c.sheet.model);
  const base: Look = { ...NEW_CHARACTER, name: c.sheet.name.slice(0, 20) };
  let look = base;
  const words = [c.sheet.look, c.sheet.species].filter(Boolean).join(", ").trim();
  if (words) {
    try {
      const r = await api<Described>("/api/pip/describe", { body: { text: words.slice(0, 600), for: "oc", base } });
      if (!r.refused) look = normaliseLook({ ...r.look, name: base.name });
    } catch { /* the plain new-character look */ }
  }
  try {
    const thumb = c.sheet.thumb ? undefined : await renderThumb(look);
    await api(`/api/oc/characters/${c.id}`, { method: "PUT", body: { model: look, ...(thumb ? { thumb } : {}) } });
  } catch { /* shown this time; made again next visit */ }
  return look;
}
