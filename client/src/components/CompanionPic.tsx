// The companion as a small picture: the chat picture made from the 3D Pip when there is one
// (My Pip saves it), otherwise the 2D avatar.
// - It follows Pip's mood: My Pip saves a still for each of happy, thinking, sleepy and listening.
// - It can come alive as the live 3D Pip: `live="on"` while it's shown (the header, at a low frame
//   rate; the profile panel), `live="hover"` only while a mouse is over it. Never with reduced motion.

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, type AppState, type Look, type Mood } from "../api";
import { Avatar } from "./Avatar";
import type { PipStage } from "../pip3d/engine";
import { type Activity, normaliseLook, type Look as Look3D, type Mood3D, type Outfit, wearOutfit } from "../pip3d/look";
import { useMusic } from "../lib/music";
import { GESTURE_EVENT, isGesture } from "../pip3d/reactions";

// When the saved picture last changed (null: there isn't one). Set from /api/me and /api/state,
// and straight away when My Pip saves.
let version: number | null = null;
const listeners = new Set<() => void>();
export function setPipPicture(v: number | null | undefined) {
  const next = v ?? null;
  if (next === version) return;
  version = next;
  look3d = null;
  for (const l of listeners) l();
}
export const pipPictureVersion = () => version;
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export function usePipPicture(): number | null {
  return useSyncExternalStore(subscribe, pipPictureVersion, pipPictureVersion);
}

/** The moods the saved stills cover (in step with PICTURE_MOODS in server/src/pip/look.ts). */
export const PICTURE_MOODS = ["happy", "thinking", "sleepy", "listening"] as const;
export type PictureMood = (typeof PICTURE_MOODS)[number];
const MOOD_PIC: Record<Mood, PictureMood> = { happy: "happy", thinking: "thinking", sleepy: "sleepy", resting: "sleepy", concerned: "listening" };
export const pipPictureUrl = (v: number, mood?: PictureMood) => `/api/pip/picture.png?v=${v}${mood ? `&mood=${mood}` : ""}`;

// The saved 3D look, fetched once (for the live picture).
let look3d: Promise<Look3D | null> | null = null;
/** The saved 3D look (null when there isn't one), fetched once and cached until My Pip saves again. */
export const savedLook = () => (look3d ??= api<{ look: unknown }>("/api/pip/look").then((r) => (r.look ? normaliseLook(r.look) : null)).catch(() => null));

const reducedMotion = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };

export function CompanionPic({ look, mood = "happy", size = 52, variant = "plain", laptop = false, alt = "", live = "off", outfit = null, activity = null }: {
  look: Look; mood?: Mood;
  /** What Pip is wearing now (its wardrobe routine): the live picture changes into it with the "poof". */
  outfit?: AppState["outfit"] | null;
  /** What Pip is really doing (lib/activity.ts): the live picture does it. */
  activity?: string | null; size?: number; variant?: "plain" | "ring" | "halo" | "side"; laptop?: boolean; alt?: string; live?: "off" | "hover" | "on";
}) {
  const v = usePipPicture();
  const [hover, setHover] = useState(false);
  if (v === null) return <Avatar look={look} mood={mood} size={size} variant={variant} laptop={laptop} />;
  const pm = MOOD_PIC[mood] ?? "happy";
  const alive = live === "on" || (live === "hover" && hover);
  return (
    <span className={`orb ${variant} pic`} style={{ width: size, height: size, position: "relative" }}
      onPointerEnter={live === "hover" ? (e) => { if (e.pointerType === "mouse") setHover(true); } : undefined}
      onPointerLeave={live === "hover" ? () => setHover(false) : undefined}>
      <img key={pm} className="pic-mood" src={pipPictureUrl(v, pm)} alt={alt} width={size} height={size} draggable={false}
        onError={() => setPipPicture(null)} />
      {alive && !reducedMotion() && <LivePic mood={pm} version={v} fps={size <= 72 ? 24 : 0} outfit={outfit ?? null} activity={activity ?? null} />}
    </span>
  );
}

/** The live 3D Pip over the still picture: loads the engine on first use and fades in when ready. */
const SEEN = "kith-outfit-seen";
const seenOutfit = () => { try { return localStorage.getItem(SEEN); } catch { return null; } };
const markSeen = (id: string) => { try { localStorage.setItem(SEEN, id); } catch { /* fine */ } };
function LivePic({ mood, version: v, fps, outfit, activity }: { mood: Mood3D; version: number; fps: number; outfit: AppState["outfit"] | null; activity: string | null }) {
  const activityRef = useRef(activity); activityRef.current = activity;
  const base = useRef<Look3D | null>(null);
  const outfitRef = useRef(outfit); outfitRef.current = outfit;
  const ref = useRef<HTMLCanvasElement>(null);
  const stage = useRef<PipStage | null>(null);
  const [ready, setReady] = useState(false);
  const first = useRef(mood);
  // Music playing on her Mac: headphones on, for now (never saved).
  const music = useMusic().playing;
  const firstMusic = useRef(music);
  firstMusic.current = music;
  useEffect(() => {
    let gone = false;
    let io: IntersectionObserver | null = null;
    void (async () => {
      const l = await savedLook();
      if (gone || !l || !ref.current) return;
      base.current = l;
      const { createPipStage, webglAvailable } = await import("../pip3d/engine");
      if (gone || !ref.current || !webglAvailable()) return;
      // Starts in the outfit she last saw; if it has changed since (the routine moved on while she was
      // away), the change plays once now.
      const now = outfitRef.current, nowId = now?.id ?? "own", seen = seenOutfit();
      const startLook = seen === nowId || seen === null ? wearOutfit(l, now?.outfit as Outfit | undefined) : l;
      try { stage.current = createPipStage(ref.current, startLook, { framing: "portrait", mood: first.current, maxFps: fps, active: false, music: firstMusic.current }); setReady(true); } catch { /* the still stays */ return; }
      if (seen !== null && seen !== nowId) setTimeout(() => stage.current?.changeOutfit(wearOutfit(l, now?.outfit as Outfit | undefined)), 600);
      markSeen(nowId); shownId.current = nowId;
      if (activityRef.current) stage.current.setActivity(activityRef.current as Activity);
      // Only moves while it can be seen (the phone and computer headers are both on the page; one is hidden).
      io = new IntersectionObserver(([e]) => stage.current?.setActive(!!e?.isIntersecting));
      io.observe(ref.current);
    })();
    return () => { gone = true; io?.disconnect(); stage.current?.dispose(); stage.current = null; };
  }, [v]);
  useEffect(() => { stage.current?.setMood(mood); }, [mood]);
  useEffect(() => { stage.current?.setMusic(music); }, [music]);
  useEffect(() => { if (activity) stage.current?.setActivity(activity as Activity); }, [activity]);
  // the outfit changes while she's here (scheduled, picked or "wear this today"): the wardrobe and the poof
  const shownId = useRef<string | null>(null);
  useEffect(() => {
    const id = outfit?.id ?? "own";
    if (!stage.current || !base.current || shownId.current === null || shownId.current === id) return;
    shownId.current = id; markSeen(id);
    stage.current.changeOutfit(wearOutfit(base.current, outfit?.outfit as Outfit | undefined));
  }, [outfit]);
  // a reply's gesture (an emote in chat) plays here too
  useEffect(() => {
    const on = (e: Event) => { const g = (e as CustomEvent).detail; if (isGesture(g)) stage.current?.gesture(g); };
    window.addEventListener(GESTURE_EVENT, on);
    return () => window.removeEventListener(GESTURE_EVENT, on);
  }, []);
  return <canvas ref={ref} className={`pic-live ${ready ? "on" : ""}`} aria-hidden="true" />;
}
