// The scene composer: Pip and up to three of her characters on one stage, each with a mood, a
// gesture and a place from fixed poses (no touching or close-contact poses), a camera angle, a
// drawn backdrop and speech bubbles. Export a comic panel as a PNG (it stays on this device), or
// save it on the desk; every word in it is checked on the home server first. The pictures are
// procedural 3D, never photo-real.

import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Character, type Me, type OcWorld } from "../api";
import { loadEngine, prefersStill } from "../pip3d/Stage";
import type { Actor, StageWithActors, ViewAngle } from "../pip3d/engine";
import { DEFAULT_LOOK, MOOD_NAMES, normaliseLook, type Look } from "../pip3d/look";
import { lookForCharacter } from "../pip3d/characterLook";
import { fileName, savePng } from "../pip3d/Maker";
import {
  ANGLES, BACKDROPS, type Backdrop, type Bubble, bubblesSvg, drawBackdrop, type Facing, FACINGS, layoutBubbles, MAX_ACTORS, panelPicture, panelPng, placeBubble,
  SCENE_GESTURES, SCENE_MOODS, type SceneGesture, type SceneMood, slots, svgUrl,
} from "../pip3d/comic";
import { refreshCharacters } from "../lib/characters";

const W = 1200, H = 800;

// "Make a scene" from a world in the OC workshop: the character picker starts on that world.
let pendingWorld: number | null = null;
export function openSceneFor(worldId: number, go: (to: string) => void) {
  pendingWorld = worldId;
  go("/scene");
}
const GESTURE_NAMES: Record<SceneGesture, string> = { none: "None", wave: "Wave", nod: "Nod", clap: "Clap", shrug: "Shrug", think: "Think" };

interface Cast { key: string; name: string; look: Look; characterId: number | null; mood: SceneMood; gesture: SceneGesture; facing: Facing; say: string; thought: boolean }

export function Scene({ me }: { me: Me }) {
  const companion = me.profile.name;
  const canvas = useRef<HTMLCanvasElement>(null);
  const backdropCanvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<StageWithActors | null>(null);
  const actors = useRef(new Map<string, Actor>());
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [chars, setChars] = useState<Character[]>([]);
  const [worlds, setWorlds] = useState<OcWorld[]>([]);
  // Which world's characters to pick from: all, one world, or the unsorted ones (0).
  const [worldFilter, setWorldFilter] = useState<number | null>(() => { const w = pendingWorld; pendingWorld = null; return w; });
  const [cast, setCast] = useState<Cast[]>([]);
  const [angle, setAngle] = useState<ViewAngle>("front");
  const [backdrop, setBackdrop] = useState<Backdrop>("park");
  const [title, setTitle] = useState("");
  const [heads, setHeads] = useState<Record<string, { x: number; y: number }>>({});
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");

  // Pip, and her characters to pick from.
  useEffect(() => {
    void api<{ look: Look | null }>("/api/pip/look").catch(() => ({ look: null })).then((r) => {
      const look = { ...(r.look ? normaliseLook(r.look) : DEFAULT_LOOK), name: companion.slice(0, 20) };
      setCast((c) => c.length ? c : [{ key: "pip", name: companion, look, characterId: null, mood: "happy", gesture: "wave", facing: "front", say: "", thought: false }]);
    });
    void api<{ characters: Character[]; worlds?: OcWorld[] }>("/api/oc").then((r) => { setChars(r.characters); setWorlds((r.worlds ?? []).filter((w) => !w.archived)); }).catch(() => undefined);
  }, [companion]);

  // The stage (three.js loads on demand, so it's never in the main bundle).
  useEffect(() => {
    let gone = false;
    loadEngine().then((m) => {
      if (gone || !canvas.current) return;
      if (!m.webglAvailable()) { setFailed(true); return; }
      try {
        stage.current = m.createStage(canvas.current, { drag: false, still: prefersStill() });
        setReady(true);
      } catch { setFailed(true); }
    }).catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; stage.current?.dispose(); stage.current = null; actors.current.clear(); };
  }, []);

  // The cast on the stage: added, removed and posed from the fixed choices.
  useEffect(() => {
    const st = stage.current;
    if (!ready || !st) return;
    const want = new Set(cast.map((c) => c.key));
    for (const [k, a] of actors.current) if (!want.has(k)) { st.removeActor(a); actors.current.delete(k); }
    const xs = slots(cast.length);
    cast.forEach((c, i) => {
      let a = actors.current.get(c.key);
      const look = { ...c.look, mood: c.mood, activity: "none" as const };
      if (!a) { a = st.addActor(look); actors.current.set(c.key, a); } else a.setLook(look);
      a.pose(c.gesture === "none" ? null : c.gesture);
      a.place(xs[i], 0, FACINGS[c.facing]);
    });
    st.setView({ angle });
    // where each head is now, for the bubbles' tails
    const t = requestAnimationFrame(() => {
      const h: Record<string, { x: number; y: number }> = {};
      for (const c of cast) { const a = actors.current.get(c.key); const p = a && st.headOf(a); if (p) h[c.key] = p; }
      setHeads(h);
    });
    return () => cancelAnimationFrame(t);
  }, [ready, cast, angle]);

  // The backdrop, drawn behind the see-through 3D canvas.
  useEffect(() => {
    const cv = backdropCanvas.current, g = cv?.getContext("2d");
    if (cv && g) drawBackdrop(g, cv.width, cv.height, backdrop);
  }, [backdrop]);

  const bubbles: Bubble[] = useMemo(() => {
    const speaking = cast.filter((c) => c.say.trim() && heads[c.key]);
    return layoutBubbles(speaking.map((c, i) => placeBubble(c.say.trim(), c.thought ? "thought" : "speech", heads[c.key].x, heads[c.key].y, i, speaking.length)));
  }, [cast, heads]);

  const set = (key: string, patch: Partial<Cast>) => setCast((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  const move = (i: number, d: number) => setCast((cs) => { const n = [...cs]; const j = i + d; if (j < 0 || j >= n.length) return cs; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const addChar = async (ch: Character) => {
    if (cast.length >= MAX_ACTORS || cast.some((c) => c.characterId === ch.id)) return;
    setBusy("look"); setNote("");
    try {
      const had = !!ch.sheet.model;
      const look = await lookForCharacter(ch);
      if (!had) { refreshCharacters(); setNote(`${ch.sheet.name} didn’t have a 3D look yet, so they got one from their description. Change it in the OC workshop.`); }
      setCast((cs) => cs.length >= MAX_ACTORS ? cs : [...cs, { key: `oc-${ch.id}`, name: ch.sheet.name, look, characterId: ch.id, mood: "happy", gesture: "none", facing: "front", say: "", thought: false }]);
    } finally { setBusy(""); }
  };

  const picture = () => {
    const st = stage.current;
    if (!st) throw new Error("no stage");
    return panelPicture(backdrop, st.sceneSnapshot(W, H, true), W, H);
  };
  const download = async () => {
    setBusy("png"); setNote("");
    try { await savePng(await panelPng(picture(), bubbles), fileName(title, "comic", "panel")); }
    catch { setNote("Couldn’t make the picture here."); }
    finally { setBusy(""); }
  };
  const save = async () => {
    setBusy("save"); setNote("");
    try {
      const pic = picture();
      let image = pic.toDataURL("image/jpeg", 0.85);
      if (image.length > 350_000) image = pic.toDataURL("image/jpeg", 0.68);
      await api("/api/pip/panel", { body: { title: title.trim() || "A comic panel", width: W, height: H, image, bubbles, characterIds: cast.flatMap((c) => (c.characterId ? [c.characterId] : [])) } });
      setNote("Saved on the desk. Find it with your other things there.");
    } catch (e) {
      setNote((e as Error).message || "Couldn’t save it on the desk.");
    } finally { setBusy(""); }
  };

  const inWorld = (ch: Character) => worldFilter === null || (worldFilter === 0 ? !(ch.worldIds ?? []).length : (ch.worldIds ?? []).includes(worldFilter));
  const free = chars.filter((ch) => !cast.some((c) => c.characterId === ch.id) && inWorld(ch));
  return (
    <div className="screen">
      <div className="mk-head"><h2 className="screen-title">Make a scene</h2><span className="hand">{companion} and your characters in one comic panel</span></div>
      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 340px), 1fr))", alignItems: "start" }}>
        <section aria-label="The scene">
          <div style={{ position: "relative", width: "100%", aspectRatio: `${W} / ${H}`, borderRadius: 16, overflow: "hidden", border: "1px solid var(--line, #4A3046)" }}>
            <canvas ref={backdropCanvas} width={W / 2} height={H / 2} aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
            <div style={{ position: "absolute", inset: 0 }}>
              <canvas ref={canvas} role="img" aria-label={`The scene: ${cast.map((c) => `${c.name}, ${MOOD_NAMES[c.mood].toLowerCase()}`).join("; ")}`} style={{ width: "100%", height: "100%", display: "block" }} />
            </div>
            {bubbles.length > 0 && <img src={svgUrl(bubblesSvg(bubbles, W, H))} alt={bubbles.map((b) => b.text).join(" / ")} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }} />}
            {failed && <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: 24, textAlign: "center" }}><p>This device can’t draw 3D, so scenes can’t be made here.</p></div>}
          </div>
          <div className="row" style={{ flexWrap: "wrap", gap: 8, marginTop: 12 }}>
            <button className="btn primary" disabled={!ready || !!busy} onClick={save}>{busy === "save" ? "Checking and saving…" : "Save on the desk"}</button>
            <button className="btn ghost" disabled={!ready || !!busy} onClick={download}>{busy === "png" ? "Making…" : "Download PNG"}</button>
          </div>
          {note && <p className="small" role="status" style={{ marginTop: 8 }}>{note}</p>}
          <p className="small" style={{ marginTop: 8 }}>Downloads stay on this device. Saving puts the panel on the desk after every word in it is checked. Characters stand in their own spots and never touch.</p>
        </section>
        <section className="mk-panel" aria-label="Set the scene" style={{ padding: 16 }}>
          <label className="mk-lbl" htmlFor="scene-title">TITLE</label>
          <input id="scene-title" className="input" maxLength={60} value={title} placeholder="A day at the park" onChange={(e) => setTitle(e.target.value)} />
          <div className="mk-row" role="group" aria-label="Camera">
            <span className="mk-lbl">CAMERA</span>
            <div className="chips">{(Object.keys(ANGLES) as ViewAngle[]).map((a) => <button key={a} className={`chip ${angle === a ? "on" : ""}`} aria-pressed={angle === a} onClick={() => setAngle(a)}>{ANGLES[a]}</button>)}</div>
          </div>
          <div className="mk-row" role="group" aria-label="Backdrop">
            <span className="mk-lbl">BACKDROP</span>
            <div className="chips">{(Object.keys(BACKDROPS) as Backdrop[]).map((b) => <button key={b} className={`chip ${backdrop === b ? "on" : ""}`} aria-pressed={backdrop === b} onClick={() => setBackdrop(b)}>{BACKDROPS[b]}</button>)}</div>
          </div>
          {cast.map((c, i) => (
            <fieldset key={c.key} style={{ border: "1px solid var(--line, #4A3046)", borderRadius: 12, padding: 12, margin: "12px 0" }}>
              <legend style={{ padding: "0 6px", fontWeight: 800 }}>{c.name}</legend>
              <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                <button className="btn ghost small" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${c.name} left`}>←</button>
                <button className="btn ghost small" disabled={i === cast.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${c.name} right`}>→</button>
                {c.characterId && <button className="btn ghost small" onClick={() => setCast((cs) => cs.filter((x) => x.key !== c.key))}>Take out</button>}
              </div>
              <label className="mk-lbl" htmlFor={`mood-${c.key}`}>MOOD</label>
              <select id={`mood-${c.key}`} className="input" value={c.mood} onChange={(e) => set(c.key, { mood: e.target.value as SceneMood })}>
                {SCENE_MOODS.map((m) => <option key={m} value={m}>{MOOD_NAMES[m]}</option>)}
              </select>
              <div className="mk-row" role="group" aria-label={`${c.name}’s gesture`}>
                <span className="mk-lbl">GESTURE</span>
                <div className="chips">{SCENE_GESTURES.map((g) => <button key={g} className={`chip ${c.gesture === g ? "on" : ""}`} aria-pressed={c.gesture === g} onClick={() => set(c.key, { gesture: g })}>{GESTURE_NAMES[g]}</button>)}</div>
              </div>
              <div className="mk-row" role="group" aria-label={`Which way ${c.name} faces`}>
                <span className="mk-lbl">FACING</span>
                <div className="chips">{(Object.keys(FACINGS) as Facing[]).map((f) => <button key={f} className={`chip ${c.facing === f ? "on" : ""}`} aria-pressed={c.facing === f} onClick={() => set(c.key, { facing: f })}>{f === "front" ? "Front" : f === "left" ? "Turned left" : "Turned right"}</button>)}</div>
              </div>
              <label className="mk-lbl" htmlFor={`say-${c.key}`}>{c.thought ? "THINKS" : "SAYS"}</label>
              <input id={`say-${c.key}`} className="input" maxLength={140} value={c.say} placeholder={i === 0 ? "Race you to the swings!" : ""} onChange={(e) => set(c.key, { say: e.target.value })} />
              <label className="mk-toggle"><input type="checkbox" checked={c.thought} onChange={(e) => set(c.key, { thought: e.target.checked })} /> A thought bubble</label>
            </fieldset>
          ))}
          {cast.length < MAX_ACTORS && (
            <div className="mk-row" role="group" aria-label="Add a character">
              <span className="mk-lbl">ADD A CHARACTER ({MAX_ACTORS - cast.length} MORE)</span>
              {worlds.length > 0 && (
                <div className="chips" role="radiogroup" aria-label="From which world">
                  {[{ id: null as number | null, label: "All worlds" }, ...worlds.map((w) => ({ id: w.id as number | null, label: `${w.icon} ${w.name}` })), { id: 0, label: "Unsorted" }].map((o) => (
                    <button key={String(o.id)} role="radio" aria-checked={worldFilter === o.id} className={`chip ${worldFilter === o.id ? "on" : ""}`} onClick={() => setWorldFilter(o.id)}>{o.label}</button>
                  ))}
                </div>
              )}
              {free.length
                ? <div className="chips">{free.map((ch) => <button key={ch.id} className="chip" disabled={busy === "look"} onClick={() => void addChar(ch)}>{ch.sheet.icon} {ch.sheet.name}</button>)}</div>
                : <span className="small">{!chars.length ? "Make characters in the OC workshop to add them here." : chars.some(inWorld) ? "Everyone from here is in the scene." : "No characters in that world yet."}</span>}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
