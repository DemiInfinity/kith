// The Pip builder: every part from the shared catalogue (catalogue.json), in tidy categories, with
// search and filters, presets, a randomiser with a lock per group, undo and redo, and a
// before-and-after peek. Pictures of the parts are drawn off screen and kept (partThumbs.ts).
// Used by My Pip and the OC workshop. Styles are presets, never locks: any part goes with any
// style, and there is nothing for body shape at all.

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CAT, HELD, type Part, SLOTS, type Slot } from "./catalogue";
import {
  applyBuild, applyPreset, HAIR, IRIS, type Look, MOOD_NAMES, MOODS, normaliseLook, OUTFIT, RANDOM_GROUPS, type RandomGroup, randomise, resolveLook,
  SKIN, syncLegacy, toBuilder, TUNE, tuneOf, type Activity, type Mood3D,
} from "./look";
import { partThumb, thumbNow, type ThumbKind } from "./partThumbs";
import { LookPanel, type MakerFor } from "./Maker";
import type { PipStage } from "./engine";
import { WardrobePanel } from "./Wardrobe";

const ColourWheel = lazy(() => import("./MakerExtras").then((m) => ({ default: m.ColourWheel })));
const DecalPainter = lazy(() => import("./DecalPainter").then((m) => ({ default: m.DecalPainter })));

export type Category = "style" | "face" | "hair" | "clothes" | "wardrobe" | "accessories" | "colours" | "stickers" | "mood" | "room";
const CATEGORIES: [Category, string][] = [
  ["style", "Style"], ["face", "Face and eyes"], ["hair", "Hair"], ["clothes", "Clothes"], ["wardrobe", "Wardrobe"], ["accessories", "Accessories"],
  ["colours", "Colours"], ["stickers", "Stickers"], ["mood", "Mood and animations"], ["room", "Room"],
];
const TAGS = ["everyday", "fantasy", "stylised", "cosy", "school", "sporty", "dress"] as const;
const SLOT_NAMES: Record<Slot, string> = { top: "Top or dress", bottom: "Bottom", outer: "Outer layer", shoes: "Shoes", socks: "Socks" };
const GROUP_NAMES: Record<RandomGroup, string> = { style: "Style", face: "Face", hair: "Hair", clothes: "Clothes", accessories: "Extras", ears: "Ears and tail", colours: "Colours", mood: "Mood" };
const ACC_SLOTS: [string, string][] = [["hair", "In the hair"], ["face", "On the face"], ["head", "On the head"], ["neck", "Round the neck"], ["back", "On the back"], ["held", "To hold (two at most)"]];
const SWATCHES = ["#FFF6EE", "#F4E9D8", "#F2A2C4", "#E25C6E", "#C2473F", "#F7A055", "#F4C542", "#8FD8CC", "#4FB27A", "#6C8FE6", "#3E4A7A", "#8E6CC9", "#CDA4E8", "#B07A4F", "#8A8FA0", "#3A3340", "#2A1C27"];
const ACTIVITY_NAMES: Record<Activity, string> = { none: "Nothing", study: "Studying", art: "Drawing", writing: "Writing", cocoa: "Cocoa break", sleepy: "Bedtime" };

/** Undo and redo for the look (up to 60 steps), and the look from before this visit. */
function useHistory(look: Look, setLook: (l: Look) => void) {
  const past = useRef<Look[]>([]), future = useRef<Look[]>([]);
  const [, bump] = useState(0);
  const change = useCallback((next: Look) => { past.current = [...past.current.slice(-59), look]; future.current = []; setLook(next); bump((n) => n + 1); }, [look, setLook]);
  const undo = useCallback(() => { const p = past.current.pop(); if (!p) return; future.current.push(look); setLook(p); bump((n) => n + 1); }, [look, setLook]);
  const redo = useCallback(() => { const f = future.current.pop(); if (!f) return; past.current.push(look); setLook(f); bump((n) => n + 1); }, [look, setLook]);
  return { change, undo, redo, canUndo: past.current.length > 0, canRedo: future.current.length > 0 };
}

/** A part's picture (made off screen once, then kept), or its name while there isn't one. */
function Thumb({ kind, id, label }: { kind: ThumbKind; id: string; label: string }) {
  const [url, setUrl] = useState<string | null>(() => thumbNow(kind, id));
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (url) return;
    let live = true;
    const go = () => { void partThumb(kind, id).then((u) => { if (live) setUrl(u); }); };
    // only the pictures on screen are made
    const io = typeof IntersectionObserver === "function" ? new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io?.disconnect(); go(); } }) : null;
    if (io && el.current) io.observe(el.current); else go();
    return () => { live = false; io?.disconnect(); };
  }, [kind, id, url]);
  return <span ref={el} className="bd-thumb" aria-hidden="true">{url ? <img src={url} alt="" width={72} height={72} /> : <span className="bd-thumb-wait">{label.slice(0, 1)}</span>}</span>;
}

/** A grid of parts as picture cards. */
function Cards({ kind, items, on, pick, label }: { kind: ThumbKind; items: { id: string; name: string }[]; on: (id: string) => boolean; pick: (id: string) => void; label: string }) {
  if (!items.length) return <p className="small">Nothing matches.</p>;
  return (
    <div className="bd-cards" role="group" aria-label={label}>
      {items.map((it) => (
        <button key={it.id} className="bd-card" aria-pressed={on(it.id)} onClick={() => pick(it.id)} title={it.name}>
          <Thumb kind={kind} id={it.id} label={it.name} />
          <span className="bd-name">{it.name}</span>
        </button>
      ))}
    </div>
  );
}
const Chips = <T extends string>({ label, items, on, pick }: { label: string; items: { id: T; name: string }[]; on: (id: T) => boolean; pick: (id: T) => void }) => (
  <div className="mk-row" role="group" aria-label={label}>
    <span className="mk-lbl">{label.toUpperCase()}</span>
    <div className="chips">{items.map((o) => <button key={o.id} className={`chip ${on(o.id) ? "on" : ""}`} aria-pressed={on(o.id)} onClick={() => pick(o.id)}>{o.name}</button>)}</div>
  </div>
);
/** A row of colour swatches, plus any colour from the wheel. */
function Colour({ label, value, pick, swatches: list = SWATCHES }: { label: string; value: string | undefined; pick: (hex: string | undefined) => void; swatches?: string[] }) {
  const swatches = [...new Set(list.map((s) => s.toUpperCase()))];
  return (
    <div className="mk-row" role="group" aria-label={label}>
      <span className="mk-lbl">{label.toUpperCase()}</span>
      <div className="mk-swatches">
        {swatches.map((c) => <button key={c} className="mk-swatch bd-sw" aria-pressed={value?.toUpperCase() === c} aria-label={`${label}: ${c}`} title={c} style={{ background: c }} onClick={() => pick(c)} />)}
      </div>
      <Suspense fallback={null}><ColourWheel label={`Any colour for ${label.toLowerCase()}`} value={value && !swatches.includes(value.toUpperCase()) ? value : undefined} onPick={pick} /></Suspense>
    </div>
  );
}
function Slider({ label, value, range, step = .01, set }: { label: string; value: number; range: [number, number]; step?: number; set: (v: number) => void }) {
  return <label className="small bd-slider">{label}<input type="range" min={range[0]} max={range[1]} step={step} value={value} onChange={(e) => set(Number(e.target.value))} /></label>;
}
/** A size slider with kind words at its ends (and the middle), e.g. "Build: slim · medium · round". */
function SizeSlider({ label, ends, value, range, set }: { label: string; ends: string[]; value: number; range: [number, number]; set: (v: number) => void }) {
  return (
    <label className="small bd-size"><span><b>{label}</b> <span className="bd-ends">{ends.join(" · ")}</span></span>
      <input type="range" min={range[0]} max={range[1]} step={0.01} value={value} aria-valuetext={`${label}: ${value < 0.95 ? ends[0] : value > 1.05 ? ends[ends.length - 1] : ends.length > 2 ? ends[1] : "middle"}`} onChange={(e) => set(Number(e.target.value))} />
    </label>
  );
}
const match = (p: Part, q: string, tag: string) => (!tag || (p.tags ?? []).includes(tag) || p.group === tag) && (!q || `${p.name} ${(p.words ?? []).join(" ")} ${(p.tags ?? []).join(" ")}`.toLowerCase().includes(q));

export interface BuilderProps {
  forWhat: MakerFor;
  look: Look;
  setLook: (l: Look) => void;
  companion: string;
  stage: PipStage | null;
  still: boolean;
  setStill: (s: boolean) => void;
  /** Show another look on the stage for a moment (before and after), or null to go back. */
  peek: (l: Look | null) => void;
  /** The look before this visit's changes (for before and after). */
  before: Look;
  name?: { value: string; set: (v: string) => void };
  /** My Pip: Pip's room behind the stage. */
  room?: { on: boolean; toggle: () => void };
  pronouns?: string;
  /** Whose wardrobe: Pip's, or a saved character's (none before it's saved). */
  owner?: "pip" | number | null;
}

export function Builder(props: BuilderProps) {
  const { forWhat, look, setLook, companion, stage, still, setStill, peek, before, name, room } = props;
  const [cat, setCat] = useState<Category>("style");
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [slot, setSlot] = useState<Slot>("top");
  const [locks, setLocks] = useState<Set<RandomGroup>>(new Set());
  const [showLocks, setShowLocks] = useState(false);
  const [matchTail, setMatchTail] = useState(true);
  const [hairTag, setHairTag] = useState<string>("");
  const hist = useHistory(look, setLook);
  const chibi = look.kind === "chibi";
  const R = useMemo(() => resolveLook(look), [look]);
  const query = q.trim().toLowerCase();

  /** Any change made here: the builder's fields made explicit first, checked, and the old fields kept in step. */
  const set = useCallback((patch: Partial<Look> | ((l: Look) => Partial<Look>)) => {
    const base = toBuilder(look);
    const p = typeof patch === "function" ? patch(base) : patch;
    hist.change(syncLegacy(normaliseLook({ ...base, ...p }, look)));
  }, [look, hist]);
  const setPiece = (s: Slot, patch: Partial<{ id: string; c: string | undefined; p: string | undefined }>) =>
    set((b) => ({ clothes: { ...b.clothes, [s]: { ...(b.clothes?.[s] ?? { id: R.clothes[s].id }), ...patch } } }));

  // keyboard: undo and redo
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
      const t = e.target as HTMLElement; if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      e.preventDefault(); if (e.shiftKey) hist.redo(); else hist.undo();
    };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [hist]);

  const cats = CATEGORIES.filter(([c]) => (c !== "room" || !!room) && (c !== "wardrobe" || props.owner != null));
  const top = (
    <div className="bd-bar">
      <div className="bd-tools" role="toolbar" aria-label="Builder tools">
        <button className="btn ghost small" onClick={hist.undo} disabled={!hist.canUndo} aria-label="Undo">↶ Undo</button>
        <button className="btn ghost small" onClick={hist.redo} disabled={!hist.canRedo} aria-label="Redo">↷ Redo</button>
        <button className="btn ghost small" aria-label="Before (hold to compare)" onPointerDown={() => peek(before)} onPointerUp={() => peek(null)} onPointerLeave={() => peek(null)}
          onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") peek(before); }} onKeyUp={() => peek(null)}>Before</button>
        <button className="btn ghost small" onClick={() => hist.change(randomise(look, locks))}>🎲 Randomise</button>
        <button className="btn ghost small" aria-expanded={showLocks} onClick={() => setShowLocks(!showLocks)}>🔒 Locks{locks.size ? ` (${locks.size})` : ""}</button>
      </div>
      {showLocks && (
        <div className="chips bd-locks" role="group" aria-label="Keep these when randomising">
          {RANDOM_GROUPS.map((g) => <button key={g} className={`chip ${locks.has(g) ? "on" : ""}`} aria-pressed={locks.has(g)} onClick={() => setLocks((s) => { const n = new Set(s); if (n.has(g)) n.delete(g); else n.add(g); return n; })}>{locks.has(g) ? "🔒 " : ""}{GROUP_NAMES[g]}</button>)}
        </div>
      )}
      <div className="bd-search">
        <input className="input" type="search" placeholder="Search parts (wizard, fox, boots…)" aria-label="Search parts" value={q} onChange={(e) => setQ(e.target.value)} />
        {(query || cat === "clothes" || cat === "accessories") && <div className="chips bd-tags" role="group" aria-label="Filter">
          <button className={`chip ${tag ? "" : "on"}`} aria-pressed={!tag} onClick={() => setTag("")}>All</button>
          {TAGS.map((t) => <button key={t} className={`chip ${tag === t ? "on" : ""}`} aria-pressed={tag === t} onClick={() => setTag(tag === t ? "" : t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
        </div>}
      </div>
      <div className="bd-cats" role="tablist" aria-label="Builder sections">
        {cats.map(([c, n]) => <button key={c} role="tab" aria-selected={cat === c} className={cat === c ? "on" : ""} onClick={() => { setCat(c); setQ(""); }}>{n}</button>)}
      </div>
    </div>
  );

  // searching shows matching parts from every section at once
  if (query) {
    const hits: [ThumbKind, string, Part[], (id: string) => void, (id: string) => boolean][] = [
      ...SLOTS.map((s) => [s, SLOT_NAMES[s], CAT.clothes[s].filter((p) => match(p, query, tag)), (id: string) => setPiece(s, { id }), (id: string) => R.clothes[s].id === id] as [ThumbKind, string, Part[], (id: string) => void, (id: string) => boolean]),
      ["hairStyle", "Hair", CAT.hairStyles.filter((p) => match(p, query, tag)), (id) => set({ hairStyle: id }), (id) => look.hairStyle === id],
      ["hat", "Hats", CAT.hats.filter((p) => match(p, query, tag)), (id) => set({ hat: { id } }), (id) => R.hat?.id === id],
      ["acc", "Accessories", CAT.accessories.filter((p) => match(p, query, tag)), (id) => toggleAcc(id), (id) => R.acc.some((a) => a.id === id)],
      ["ear", "Ears", CAT.ears.filter((p) => match(p, query, tag)), (id) => pickEar(id), (id) => R.ear?.id === id],
      ["tail", "Tails", CAT.tails.filter((p) => match(p, query, tag)), (id) => set({ tail: { id } }), (id) => R.tail?.id === id],
      ["preset", "Presets", CAT.presets.filter((p) => p.name.toLowerCase().includes(query)) as unknown as Part[], (id) => hist.change(applyPreset(look, id)), () => false],
      ["mood", "Moods", CAT.moods.filter((p) => match(p, query, "")), (id) => set({ mood: id as Mood3D }), (id) => look.mood === id],
    ];
    const any = hits.some(([, , items]) => items.length);
    return (
      <div className="mk-pane bd">
        {top}
        {!any && <p className="small">No parts match “{q}”. Try fox, wizard, boots or freckles.</p>}
        {hits.filter(([, , items]) => items.length).map(([kind, title, items, pick, on]) => (
          <section key={title}><h3 className="bd-h">{title}</h3><Cards kind={kind} items={items} on={on} pick={pick} label={title} /></section>
        ))}
      </div>
    );
  }

  function toggleAcc(id: string) {
    set((b) => {
      const cur = b.acc ?? [];
      if (cur.some((a) => a.id === id)) return { acc: cur.filter((a) => a.id !== id) };
      let next = [...cur, { id }];
      if (HELD.has(id)) { const held = next.filter((a) => HELD.has(a.id)); if (held.length > CAT.limits.held) next = next.filter((a) => a.id !== held[0].id); }
      return { acc: next.slice(-CAT.limits.acc) };
    });
  }
  function pickEar(id: string) {
    const ear = CAT.ears.find((e) => e.id === id);
    set((b) => ({ ear: { ...(b.ear?.id === id ? b.ear : {}), id }, ...(matchTail ? { tail: { id: ear?.tail ?? "none", ...(ear?.tail === "kitsune" ? { n: b.tail?.n ?? 3 } : {}) } } : {}) }));
  }

  const needChibi = !chibi && cat !== "style" && cat !== "mood" && cat !== "room" && cat !== "stickers" && cat !== "colours";
  const chibiNote = needChibi ? (
    <div className="bd-note"><span>These parts are for the anime chibi.</span><button className="btn small primary" onClick={() => set({ kind: "chibi" })}>Make it a chibi</button></div>
  ) : null;

  let body: React.ReactNode = null;
  if (cat === "style") body = (
    <>
      {name && chibi && <><label className="mk-lbl" htmlFor={`bd-name-${forWhat}`}>{forWhat === "pip" ? "NAME" : "CHARACTER NAME"}</label>
        <input id={`bd-name-${forWhat}`} className="input" maxLength={40} value={name.value} onChange={(e) => name.set(e.target.value)} /></>}
      {!name && chibi && <><label className="mk-lbl" htmlFor={`bd-name-${forWhat}`}>NAME</label>
        <input id={`bd-name-${forWhat}`} className="input" maxLength={20} value={look.name} onChange={(e) => setLook({ ...look, name: e.target.value })} />
        <span className="small">{companion}’s real name is set in Personality; this is just for the 3D look.</span></>}
      {chibi && <Chips label="Kind" items={[{ id: "chibi", name: "Anime chibi" }, { id: "blob", name: "Creature" }]} on={(v) => look.kind === v} pick={(v) => set({ kind: v as Look["kind"] })} />}
      {chibi ? (<>
        <h3 className="bd-h">Style</h3>
        <p className="mk-sub">A starting point for the face, hair and clothes. It’s a preset, not a lock: every part goes with every style, and proportions stay chibi for all of them.{forWhat === "pip" ? ` Pronouns are separate (${props.pronouns ?? "it/its"}, in Personality).` : " Pronouns are separate, on the character’s sheet."}</p>
        <Cards kind="build" items={CAT.builds} on={(id) => look.build === id} pick={(id) => hist.change(applyBuild(look, id))} label="Style" />
        <h3 className="bd-h">Size</h3>
        <p className="mk-sub">Overall size only: every build stays a cartoon chibi.</p>
        <SizeSlider label="Build" ends={["slim", "medium", "round"]} value={tuneOf(look).round} range={[TUNE.round.min, TUNE.round.max]} set={(v) => set({ tune: { ...tuneOf(look), round: v } })} />
        <SizeSlider label="Height" ends={["short", "tall"]} value={tuneOf(look).height} range={[TUNE.height.min, TUNE.height.max]} set={(v) => set({ tune: { ...tuneOf(look), height: v } })} />
        <h3 className="bd-h">Presets</h3>
        <Cards kind="preset" items={CAT.presets} on={() => false} pick={(id) => hist.change(applyPreset(look, id))} label="Presets" />
      </>) : <LookPanel forWhat={forWhat} look={look} setLook={hist.change} companion={companion} name={name} />}
    </>
  );
  if (cat === "face" && chibi) {
    const E = CAT.eyes, ev = R.eyes, same = !look.eyes?.left && !look.eyes?.right;
    const setEyes = (p: Record<string, string | undefined>) => set((b) => ({ eyes: { ...b.eyes, ...p } }));
    body = (<>
      <h3 className="bd-h">Eye shape</h3>
      <Cards kind="eyeShape" items={E.shapes} on={(id) => ev.shape === id} pick={(id) => setEyes({ shape: id })} label="Eye shape" />
      <h3 className="bd-h">Pupils</h3>
      <Cards kind="pupil" items={E.pupils} on={(id) => ev.pupil === id} pick={(id) => setEyes({ pupil: id })} label="Pupils" />
      <Chips label="Iris" items={E.irises} on={(v) => ev.iris === v} pick={(v) => setEyes({ iris: v })} />
      <Chips label="Shine" items={E.shines} on={(v) => ev.shine === v} pick={(v) => setEyes({ shine: v })} />
      <Chips label="Lashes" items={E.lashes} on={(v) => ev.lashes === v} pick={(v) => setEyes({ lashes: v })} />
      <Chips label="Glow" items={E.glows} on={(v) => ev.glow === v} pick={(v) => setEyes({ glow: v })} />
      <label className="mk-toggle"><input type="checkbox" checked={!same} onChange={(e) => setEyes(e.target.checked ? { left: ev.left, right: ev.left === "#E0A030" ? "#4A8FE0" : "#E0A030" } : { left: undefined, right: undefined })} /> A different colour for each eye</label>
      {same ? <Colour label="Eye colour" value={look.eyesHex ?? IRIS[look.eyesC]} pick={(c) => set({ eyesHex: c })} swatches={Object.values(IRIS)} />
        : <><Colour label="Left eye" value={ev.left} pick={(c) => setEyes({ left: c })} swatches={Object.values(IRIS)} /><Colour label="Right eye" value={ev.right} pick={(c) => setEyes({ right: c })} swatches={Object.values(IRIS)} /></>}
      <h3 className="bd-h">Brows</h3>
      <Cards kind="brows" items={CAT.brows} on={(id) => R.brows === id} pick={(id) => set({ brows: id })} label="Brows" />
      <h3 className="bd-h">Freckles, blush and face paint ({CAT.limits.face} at most)</h3>
      <Cards kind="face" items={CAT.faceMarks} on={(id) => R.face.includes(id)} pick={(id) => set((b) => ({ face: (b.face ?? []).includes(id) ? (b.face ?? []).filter((x) => x !== id) : [...(b.face ?? []), id].slice(-CAT.limits.face) }))} label="Face marks" />
      <div className="mk-row"><span className="mk-lbl">SKIN</span><div className="mk-swatches">{(Object.keys(SKIN) as Look["skin"][]).map((k) => <button key={k} className="mk-swatch" aria-pressed={look.skin === k} aria-label={`Skin: ${k}`} style={{ background: SKIN[k] }} onClick={() => set({ skin: k })} />)}</div></div>
      <div className="bd-sliders">
        {(["eyes", "eyeShape", "head"] as const).map((k) => <Slider key={k} label={TUNE[k].label} value={tuneOf(look)[k]} range={[TUNE[k].min, TUNE[k].max]} set={(v) => set({ tune: { ...tuneOf(look), [k]: v } })} />)}
      </div>
    </>);
  }
  if (cat === "hair" && chibi) {
    const groups = [["", "All"], ["boy", "Boy and short"], ["girl", "Girl"], ["any", "Any"], ["fantasy", "Fantasy"]] as const;
    const ho = look.hairOpts ?? {};
    const setHo = (p: Partial<NonNullable<Look["hairOpts"]>>) => set((b) => ({ hairOpts: { ...b.hairOpts, ...p } }));
    const styleP = CAT.hairStyles.find((h) => h.id === look.hairStyle);
    const fringeDefault = (styleP?.draw?.fringe ?? "full") !== "none";
    body = (<>
      <div className="chips bd-tags" role="group" aria-label="Hair styles">
        {groups.map(([g, n]) => <button key={g} className={`chip ${hairTag === g ? "on" : ""}`} aria-pressed={hairTag === g} onClick={() => setHairTag(g)}>{n}</button>)}
      </div>
      <Cards kind="hairStyle" items={CAT.hairStyles.filter((h) => !hairTag || (h.tags ?? []).includes(hairTag))} on={(id) => look.hairStyle === id} pick={(id) => set({ hairStyle: id })} label="Hairstyle" />
      <Colour label="Hair colour" value={look.hairHex ?? HAIR[look.hair]} pick={(c) => set({ hairHex: c })} swatches={Object.values(HAIR)} />
      <label className="mk-toggle"><input type="checkbox" checked={ho.fringe ?? fringeDefault} onChange={(e) => setHo({ fringe: e.target.checked })} /> Fringe</label>
      <Chips label="Parting" items={CAT.hairOptions.part.map((x) => ({ id: x, name: x[0].toUpperCase() + x.slice(1) }))} on={(v) => (ho.part ?? "right") === v} pick={(v) => setHo({ part: v })} />
      <label className="mk-toggle"><input type="checkbox" checked={!!ho.hl} onChange={(e) => setHo({ hl: e.target.checked ? "#F2A2C4" : undefined })} /> A second colour</label>
      {ho.hl && <><Chips label="As" items={[{ id: "streak", name: "Streaks" }, { id: "tips", name: "Tips" }, { id: "ombre", name: "Ombre" }]} on={(v) => (ho.hlMode ?? "streak") === v} pick={(v) => setHo({ hlMode: v })} />
        <Colour label="Second colour" value={ho.hl} pick={(c) => setHo({ hl: c })} /></>}
      <label className="mk-toggle"><input type="checkbox" checked={look.ahoge} onChange={(e) => set({ ahoge: e.target.checked })} /> Ahoge (one cheeky strand on top)</label>
      <Slider label={TUNE.hair.label} value={tuneOf(look).hair} range={[TUNE.hair.min, TUNE.hair.max]} set={(v) => set({ tune: { ...tuneOf(look), hair: v } })} />
    </>);
  }
  if (cat === "clothes" && chibi) {
    const p = R.clothes[slot], item = CAT.clothes[slot].find((x) => x.id === p.id);
    body = (<>
      <div className="chips bd-slots" role="tablist" aria-label="Clothes">
        {SLOTS.map((s) => <button key={s} role="tab" aria-selected={slot === s} className={`chip ${slot === s ? "on" : ""}`} onClick={() => setSlot(s)}>{SLOT_NAMES[s]}</button>)}
      </div>
      {slot === "bottom" && CAT.clothes.top.find((t) => t.id === R.clothes.top.id)?.draw?.full ? <p className="small">The {CAT.clothes.top.find((t) => t.id === R.clothes.top.id)?.name.toLowerCase()} covers this: pick a top to wear a bottom.</p> : null}
      <Cards kind={slot} items={CAT.clothes[slot].filter((x) => match(x, "", tag))} on={(id) => p.id === id} pick={(id) => setPiece(slot, { id })} label={SLOT_NAMES[slot]} />
      {p.id !== "none" && p.id !== "bare" && (<>
        <Colour label={`${item?.name ?? "Piece"} colour`} value={look.clothes?.[slot]?.c ?? p.c} pick={(c) => setPiece(slot, { c })} />
        {slot !== "shoes" && slot !== "socks" && <Chips label="Pattern" items={CAT.patterns} on={(v) => p.p === v} pick={(v) => setPiece(slot, { p: v === "plain" ? undefined : v })} />}
      </>)}
      <p className="small">Everything here is modest and cosy: there are no revealing styles, and the server checks every piece against the list.</p>
    </>);
  }
  if (cat === "accessories" && chibi) {
    const earP = R.ear, tailP = R.tail, rt = CAT.ranges.tail, re = CAT.ranges.ear;
    const groupTag = tag === "fantasy" ? "fantasy" : tag === "everyday" ? "animal" : "";
    body = (<>
      <h3 className="bd-h">Hats</h3>
      <Cards kind="hat" items={CAT.hats.filter((x) => match(x, "", tag) || x.id === "none")} on={(id) => (R.hat?.id ?? "none") === id} pick={(id) => set({ hat: { id } })} label="Hats" />
      {R.hat && <Colour label="Hat colour" value={look.hat?.c ?? R.hat.c} pick={(c) => set((b) => ({ hat: { id: b.hat?.id ?? R.hat!.id, c } }))} />}
      {ACC_SLOTS.map(([s, title]) => (
        <section key={s}><h3 className="bd-h">{title}</h3>
          <Cards kind="acc" items={CAT.accessories.filter((a) => a.slot === s)} on={(id) => R.acc.some((a) => a.id === id)} pick={toggleAcc} label={title} />
        </section>
      ))}
      {R.acc.length > 0 && (
        <div className="mk-row"><span className="mk-lbl">EXTRA COLOURS</span>
          {R.acc.map((a) => { const it = CAT.accessories.find((x) => x.id === a.id); return (
            <div key={a.id} className="bd-acccol"><span className="small">{it?.name}</span>
              <div className="mk-swatches">{SWATCHES.slice(0, 12).map((c) => <button key={c} className="mk-swatch bd-sw sm" aria-pressed={a.c === c} aria-label={`${it?.name}: ${c}`} style={{ background: c }} onClick={() => set((b) => ({ acc: (b.acc ?? []).map((x) => (x.id === a.id ? { id: x.id, c } : x)) }))} />)}</div>
            </div>); })}
        </div>
      )}
      <h3 className="bd-h">Ears</h3>
      <label className="mk-toggle"><input type="checkbox" checked={matchTail} onChange={(e) => setMatchTail(e.target.checked)} /> Match ears and tail</label>
      <Cards kind="ear" items={CAT.ears.filter((x) => !groupTag || x.group === groupTag || x.group === "human")} on={(id) => (earP?.id ?? "human") === id} pick={pickEar} label="Ears" />
      {earP && (<>
        <Colour label="Ear colour" value={look.ear?.c ?? earP.c ?? undefined} pick={(c) => set((b) => ({ ear: { ...(b.ear ?? { id: earP.id }), c } }))} />
        <Colour label="Inside of the ear" value={look.ear?.inner} pick={(c) => set((b) => ({ ear: { ...(b.ear ?? { id: earP.id }), inner: c } }))} swatches={["#F7C9DD", "#FFF6EE", "#F2A2C4", "#3A3340", "#B6F0DA"]} />
        <Colour label="Ear tips" value={look.ear?.tip} pick={(c) => set((b) => ({ ear: { ...(b.ear ?? { id: earP.id }), tip: c } }))} swatches={["#FFF6EE", "#2A1C27", "#3A3340", "#F4C542", "#E25C6E"]} />
        <div className="bd-sliders">
          <Slider label="Ear size" value={earP.size} range={re.size} set={(v) => set((b) => ({ ear: { ...(b.ear ?? { id: earP.id }), size: v } }))} />
          <Slider label="Ear angle" value={earP.angle} range={re.angle} set={(v) => set((b) => ({ ear: { ...(b.ear ?? { id: earP.id }), angle: v } }))} />
          <Slider label="Droop" value={earP.droop} range={re.droop} set={(v) => set((b) => ({ ear: { ...(b.ear ?? { id: earP.id }), droop: v } }))} />
        </div>
      </>)}
      <h3 className="bd-h">Tails</h3>
      <Cards kind="tail" items={CAT.tails.filter((x) => !groupTag || x.group === groupTag || x.group === "none")} on={(id) => (tailP?.id ?? "none") === id} pick={(id) => set((b) => ({ tail: { ...(b.tail?.id === id ? b.tail : {}), id, ...(id === "kitsune" ? { n: b.tail?.n ?? 3 } : {}) } }))} label="Tails" />
      {tailP && (<>
        <Colour label="Tail colour" value={look.tail?.c ?? undefined} pick={(c) => set((b) => ({ tail: { ...(b.tail ?? { id: tailP.id }), c } }))} />
        <Colour label="Tail tip" value={look.tail?.tip ?? undefined} pick={(c) => set((b) => ({ tail: { ...(b.tail ?? { id: tailP.id }), tip: c } }))} swatches={["#FFF6EE", "#2A1C27", "#F4C542", "#E25C6E", "#8FD8CC", "#B6A2F0"]} />
        <div className="bd-sliders">
          {tailP.id === "kitsune" && <Slider label={`How many tails (${tailP.n})`} value={tailP.n} step={1} range={CAT.limits.tailCount} set={(v) => set((b) => ({ tail: { ...(b.tail ?? { id: "kitsune" }), n: v } }))} />}
          <Slider label="Fluff (sleek to extra fluffy)" value={tailP.fluff ?? Number(CAT.tails.find((x) => x.id === tailP.id)?.draw?.fluff ?? .5)} range={rt.fluff} set={(v) => set((b) => ({ tail: { ...(b.tail ?? { id: tailP.id }), fluff: v } }))} />
          <Slider label="Length" value={tailP.len} range={rt.len} set={(v) => set((b) => ({ tail: { ...(b.tail ?? { id: tailP.id }), len: v } }))} />
          <Slider label="Thickness" value={tailP.thick} range={rt.thick} set={(v) => set((b) => ({ tail: { ...(b.tail ?? { id: tailP.id }), thick: v } }))} />
          <Slider label="Curl" value={tailP.curl >= 0 ? tailP.curl : Number(CAT.tails.find((x) => x.id === tailP.id)?.draw?.curl ?? .3)} range={rt.curl} set={(v) => set((b) => ({ tail: { ...(b.tail ?? { id: tailP.id }), curl: v } }))} />
          <Slider label="Angle" value={tailP.angle} range={rt.angle} set={(v) => set((b) => ({ tail: { ...(b.tail ?? { id: tailP.id }), angle: v } }))} />
        </div>
      </>)}
      <p className="small">Props are cartoon and fantasy only (a wooden sword, a magic staff, a toy shield): no real weapons.</p>
    </>);
  }
  if (cat === "colours") body = chibi ? (<>
    <p className="mk-sub">Every colour in one place.</p>
    <Colour label="Hair" value={look.hairHex ?? HAIR[look.hair]} pick={(c) => set({ hairHex: c })} swatches={Object.values(HAIR)} />
    <Colour label="Eyes" value={look.eyesHex ?? IRIS[look.eyesC]} pick={(c) => set({ eyesHex: c, eyes: { ...look.eyes, left: undefined, right: undefined } })} swatches={Object.values(IRIS)} />
    {SLOTS.filter((s) => R.clothes[s].id !== "none" && R.clothes[s].id !== "bare").map((s) => (
      <Colour key={s} label={CAT.clothes[s].find((x) => x.id === R.clothes[s].id)?.name ?? SLOT_NAMES[s]} value={look.clothes?.[s]?.c ?? R.clothes[s].c} pick={(c) => setPiece(s, { c })} swatches={[...Object.values(OUTFIT), ...SWATCHES.slice(0, 8)]} />
    ))}
  </>) : <LookPanel forWhat={forWhat} look={look} setLook={hist.change} companion={companion} name={name} />;
  if (cat === "stickers") body = (
    <Suspense fallback={null}>
      {(!chibi || R.clothes.top.id === "hoodie") ? <DecalPainter decal={look.decal} onChange={(decal) => set({ decal })} where={chibi ? "the hoodie" : "the tummy"} />
        : <div className="bd-note"><span>Stickers go on the hoodie (or a creature’s tummy).</span><button className="btn small primary" onClick={() => setPiece("top", { id: "hoodie" })}>Wear the hoodie</button></div>}
    </Suspense>
  );
  if (cat === "mood") body = (<>
    <p className="mk-sub">{forWhat === "pip" ? `In chat, ${companion}’s mood follows the conversation. Pick one here to see how it looks.` : "Pick how they look in their pictures."}</p>
    <h3 className="bd-h">Mood</h3>
    <Cards kind="mood" items={MOODS.map((m) => ({ id: m, name: MOOD_NAMES[m] }))} on={(id) => look.mood === id} pick={(id) => setLook({ ...look, mood: id as Mood3D })} label="Mood" />
    <h3 className="bd-h">Idle animations ({CAT.limits.idles} at most)</h3>
    <p className="small">Now and then, while it’s awake, it plays one of these. Tap ▶ to see one now.</p>
    <div className="bd-anims">
      {CAT.idles.map((i) => { const on = (look.idles ?? []).includes(i.id); return (
        <span key={i.id} className="bd-anim">
          <button className={`chip ${on ? "on" : ""}`} aria-pressed={on} onClick={() => set((b) => ({ idles: on ? (b.idles ?? []).filter((x) => x !== i.id) : [...(b.idles ?? []), i.id].slice(-CAT.limits.idles) }))}>{i.name}</button>
          <button className="chip" aria-label={`Play ${i.name}`} disabled={!stage || still} onClick={() => stage?.idle(i.id)}>▶</button>
        </span>); })}
    </div>
    <h3 className="bd-h">Gestures and emotes</h3>
    <p className="small">The ones it can do in chat and calls. None of them touch anyone.</p>
    <div className="chips">{CAT.gestures.map((g) => <button key={g.id} className="chip" disabled={!stage || still} onClick={() => stage?.gesture(g.id as never)}>▶ {g.name}</button>)}</div>
    <Chips label={chibi ? "Doing" : "Doing (anime chibi only)"} items={(Object.keys(ACTIVITY_NAMES) as Activity[]).map((a) => ({ id: a, name: ACTIVITY_NAMES[a] }))} on={(v) => look.activity === v} pick={(v) => setLook({ ...look, activity: v })} />
    <label className="mk-toggle"><input type="checkbox" checked={still} onChange={(e) => setStill(e.target.checked)} /> Still {forWhat === "pip" ? companion : "character"} (no movement)</label>
    <p className="small">Chibis keep chibi proportions, wear cosy outfits from a set list and are never romantic. {companion} is still an AI and says so.</p>
  </>);
  if (cat === "wardrobe" && chibi && props.owner != null) body = <WardrobePanel owner={props.owner} look={look} setLook={(l) => hist.change(l)} stage={stage} companion={companion} />;
  if (cat === "room" && room) body = (<>
    <p className="mk-sub">{companion}’s room sits behind the 3D view on My Pip: the light follows the time of day, and up to two of your comic panels hang on the wall.</p>
    <label className="mk-toggle"><input type="checkbox" checked={room.on} onChange={room.toggle} /> Show {companion}’s room</label>
  </>);

  return (
    <div className="mk-pane bd">
      {top}
      {chibiNote}
      {!needChibi && body}
    </div>
  );
}
