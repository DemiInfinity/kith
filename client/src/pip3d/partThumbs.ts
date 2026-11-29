// Little pictures of the builder's parts (a hat, an outfit, a tail…), drawn off screen on one
// still stage, one at a time, and kept: in memory for this visit and in localStorage (small WebP
// pictures, keyed by the part and the catalogue's version) so they're instant next time. Without
// WebGL there are none and the builder shows names only.

import { loadEngine } from "./Stage";
import { CAT } from "./catalogue";
import { NEW_CHARACTER, normaliseLook, type Look } from "./look";
import type { PipStage } from "./engine";

export type ThumbKind = "activity" | "top" | "bottom" | "outer" | "shoes" | "socks" | "hat" | "acc" | "ear" | "tail" | "mood" | "build" | "preset" | "hairStyle" | "eyeShape" | "pupil" | "brows" | "face";
const PX = 112;
const VERSION = `v${CAT.version}.4`;
/** The plain chibi every picture starts from, so pictures don't depend on her own look (and can be kept). */
const BASE: Look = { ...NEW_CHARACTER, name: "", kind: "chibi", hairStyle: "bob", hair: "brown", mood: "happy", ears: "none", wear: [], outfit: "lilac" };

const memory = new Map<string, string>();
const waiting = new Map<string, ((url: string | null) => void)[]>();
const queue: { key: string; kind: ThumbKind; id: string }[] = [];
let stage: PipStage | null = null, box: HTMLDivElement | null = null, running = false, idleTimer = 0, failed = false;

const storeKey = (key: string) => `kith-part:${VERSION}:${key}`;
function stored(key: string): string | null { try { return localStorage.getItem(storeKey(key)); } catch { return null; } }
function keep(key: string, url: string) { memory.set(key, url); try { localStorage.setItem(storeKey(key), url); } catch { /* full or blocked: memory only */ } }

/** The look a part's picture shows, and how it's framed. */
export function thumbLook(kind: ThumbKind, id: string): { look: Look; framing: "portrait" | "full" | "face"; yaw: number } {
  const b = { ...BASE } as Look;
  switch (kind) {
    case "top": case "bottom": case "outer": case "shoes": case "socks":
      return { look: { ...b, clothes: { top: { id: kind === "top" ? id : "tee" }, bottom: { id: kind === "bottom" ? id : kind === "top" ? "bare" : "shorts" }, outer: { id: kind === "outer" ? id : "none" }, shoes: { id: kind === "shoes" ? id : "trainers" }, socks: { id: kind === "socks" ? id : "ankle" } } }, framing: "full", yaw: -.3 };
    case "hat": return { look: { ...b, hat: { id } }, framing: "portrait", yaw: -.3 };
    case "acc": { const slot = CAT.accessories.find((a) => a.id === id)?.slot; return { look: { ...b, acc: [{ id }] }, framing: slot === "held" || slot === "back" ? "full" : "portrait", yaw: slot === "back" ? 2.4 : -.3 }; }
    case "ear": return { look: { ...b, ear: { id }, tail: { id: "none" } }, framing: "portrait", yaw: -.3 };
    case "tail": return { look: { ...b, tail: { id, ...(id === "kitsune" ? { n: 5 } : {}) } }, framing: "full", yaw: 2.5 };
    case "activity": return { look: { ...b, activity: id as Look["activity"] }, framing: "full", yaw: -.4 };
    case "mood": return { look: { ...b, mood: id as Look["mood"] }, framing: "face", yaw: 0 };
    case "build": { const d = CAT.builds.find((x) => x.id === id)?.defaults ?? {}; return { look: normaliseLook({ ...b, ...d, build: id }), framing: "full", yaw: -.2 }; }
    case "preset": { const p = CAT.presets.find((x) => x.id === id)?.look ?? {}; return { look: normaliseLook({ ...b, ...p }), framing: "full", yaw: -.2 }; }
    case "hairStyle": return { look: { ...b, hairStyle: id as Look["hairStyle"] }, framing: "portrait", yaw: -.4 };
    case "eyeShape": return { look: { ...b, mood: "listening", eyes: { shape: id } }, framing: "face", yaw: 0 };
    case "pupil": return { look: { ...b, mood: "listening", eyes: { pupil: id, shape: "sparkly" } }, framing: "face", yaw: 0 };
    case "brows": return { look: { ...b, mood: "listening", brows: id }, framing: "face", yaw: 0 };
    case "face": return { look: { ...b, face: [id] }, framing: "face", yaw: 0 };
  }
}

async function pump() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const job = queue.shift()!;
      let url: string | null = null;
      try {
        if (!stage && !failed) {
          const m = await loadEngine();
          if (!m.webglAvailable()) failed = true;
          else {
            box = document.createElement("div"); box.setAttribute("aria-hidden", "true");
            box.style.cssText = `position:fixed;left:-10000px;top:0;width:${PX}px;height:${PX}px;pointer-events:none;opacity:0`;
            const canvas = document.createElement("canvas"); box.appendChild(canvas); document.body.appendChild(box);
            stage = m.createPipStage(canvas, BASE, { still: true, active: false });
          }
        }
        if (stage) {
          const t = thumbLook(job.kind, job.id);
          stage.setLook(t.look); stage.place(0, 0, t.yaw);
          let c = stage.snapshot(t.framing === "face" ? "portrait" : t.framing, t.framing === "face" ? PX * 2 : PX, true);
          if (t.framing === "face") { // a close-up of the face: the top middle of a bigger head-and-shoulders picture
            const f = document.createElement("canvas"); f.width = f.height = PX;
            f.getContext("2d")!.drawImage(c, c.width * .2, c.height * .1, c.width * .6, c.height * .6, 0, 0, PX, PX); c = f;
          }
          url = c.toDataURL("image/webp", .82);
          if (!url.startsWith("data:image/webp")) url = c.toDataURL("image/png");
          keep(job.key, url);
        }
      } catch { url = null; }
      for (const f of waiting.get(job.key) ?? []) f(url);
      waiting.delete(job.key);
      await new Promise((r) => setTimeout(r, 0)); // let the page breathe between pictures
    }
  } finally {
    running = false;
    // the off-screen stage goes after a quiet minute (it holds a WebGL context)
    clearTimeout(idleTimer);
    idleTimer = window.setTimeout(() => { stage?.dispose(); stage = null; box?.remove(); box = null; }, 60_000);
  }
}

/** A part's picture now, if it's been made (memory or this device's store). */
export function thumbNow(kind: ThumbKind, id: string): string | null {
  const key = `${kind}:${id}`;
  const m = memory.get(key); if (m) return m;
  const s = stored(key); if (s) { memory.set(key, s); return s; }
  return null;
}
/** A part's picture, made when needed (null without WebGL). */
export function partThumb(kind: ThumbKind, id: string): Promise<string | null> {
  const now = thumbNow(kind, id);
  if (now) return Promise.resolve(now);
  if (failed) return Promise.resolve(null);
  const key = `${kind}:${id}`;
  return new Promise((res) => {
    const list = waiting.get(key);
    if (list) { list.push(res); return; }
    waiting.set(key, [res]);
    queue.push({ key, kind, id });
    void pump();
  });
}
