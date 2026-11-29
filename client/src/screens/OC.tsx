import { Icon, IL } from "../components/Icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pip3D, prefersStill } from "../pip3d/Stage";
import { api, OC_TRAITS, type Character, type Me, type Mood, type OcMap, type OcWorld, type Sheet, type Turn, type WorldEntry } from "../api";
import { ItemViewer, MakeSheet, useDesk } from "./Desk";
import { action } from "../lib/action";
import type { PipStage } from "../pip3d/engine";
import { describeLook, NEW_CHARACTER, normaliseLook, speciesGuess, type Look } from "../pip3d/look";
import { ago, DescribePanel, fileName, MakerStage, MakerTabs, savePng, SnapMenu, useSay, useStill } from "../pip3d/Maker";
import { Builder } from "../pip3d/Builder";
import { characterCard } from "../pip3d/card";
import { ensureThumb } from "../pip3d/thumbs";
import { refreshCharacters } from "../lib/characters";
import { CreditTag, Interview, YouWrote } from "./oc/Interview";
import { SheetView } from "./oc/SheetView";
import { History } from "./oc/History";
import { Moodboard, StorySeeds } from "./oc/Extras";
import { RelationshipWeb, Timeline } from "./oc/World";
import { MapEditor, PrintMap } from "./oc/MapEditor";
import { CharacterWorlds, countsLine, DeleteWorld, WorldForm, WorldsHome } from "./oc/Worlds";
import { SortCharacters } from "./oc/Sort";
import { openStory } from "./Stories";
import { openSceneFor } from "../lib/sceneFor";
import type { CreditField } from "../lib/authorship";
import { lookParts, reportRemark } from "../lib/remarks";

const EMPTY: Sheet = { name: "", icon: "⭐", look: "", personality: "", powers: "", backstory: "", likes: "", dislikes: "", palette: [], themeSong: "", relationships: [] };
const REL = ["friend", "best friend", "rival", "family", "mentor", "teammate", "nemesis", "pet", "sidekick"];

// "Open in the workshop" from a character card in chat: the workshop opens with them selected.
let pending: number | null = null;
export function openInWorkshop(id: number, go: (to: string) => void) {
  pending = id;
  go("/oc");
}
function takePending(): number | null {
  const fromUrl = Number(new URLSearchParams(location.search).get("c")) || null;
  const id = pending ?? fromUrl;
  pending = null;
  return id;
}

type MakerTab = "look" | "story" | "interview" | "sheet";
const thumbOk = (u?: string) => typeof u === "string" && u.startsWith("data:image/png;base64,");

/** A round picture of a character: their saved thumbnail, or their icon until one is made. */
export function CharacterThumb({ c, size = 44, thumb }: { c: Character; size?: number; thumb?: string | null }) {
  const src = thumb ?? c.sheet.thumb;
  return thumbOk(src ?? undefined)
    ? <img className="oc-thumb" src={src!} alt="" width={size} height={size} />
    : <span className="oc-thumb ph" style={{ width: size, height: size, fontSize: size * 0.45 }} aria-hidden>{c.sheet.icon}</span>;
}

/** "wolf girl · she/her" */
export const kindLine = (c: Character) =>
  [c.sheet.species || speciesGuess(normaliseLook(c.sheet.model ?? NEW_CHARACTER)), c.sheet.pronouns].filter(Boolean).join(" · ");

/** One character in the 3D maker: Story, Describe, Look and Mood, then Save character. */
function CharacterMaker({ me, initial, all, worlds, newIn, onSaved, onDeleted, onMake, go }: {
  me: Me; initial: Character | null; all: Character[]; worlds: OcWorld[]; newIn: number | null; onSaved: (c: Character) => void; onDeleted: () => void; onMake: (id: number) => void; go: (to: string) => void;
}) {
  const companion = me.profile.name;
  const [sheet, setSheet] = useState<Sheet>(() => ({ ...EMPTY, ...(initial?.sheet ?? {}) }));
  const [look, setLookRaw] = useState<Look>(() => normaliseLook(initial?.sheet.model ?? { ...NEW_CHARACTER, name: initial?.sheet.name.slice(0, 20) ?? "" }));
  // A new character starts on Describe, so Pip can help straight away.
  const [tab, setTab] = useState<MakerTab>("look");
  // before and after: the look this visit started with, and a look shown on the stage for a moment
  const [startLook] = useState<Look>(() => look);
  const [peek, setPeek] = useState<Look | null>(null);
  const [still, setStill] = useStill();
  const [stage, setStage] = useState<PipStage | null>(null);
  const [say, setSay] = useSay();
  const [dirty, setDirty] = useState(!initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [writing, setWriting] = useState(false);
  const [before, setBefore] = useState<string | null>(null);
  const set = (patch: Partial<Sheet>) => { setSheet((s) => ({ ...s, ...patch })); setDirty(true); };
  const replaceSheet = (s: Sheet) => { setSheet(s); setDirty(true); };
  // A version put back from the history is already saved: the maker shows it as it is now.
  const restored = (c: Character) => {
    setSheet({ ...EMPTY, ...c.sheet });
    setLookRaw(normaliseLook(c.sheet.model ?? { ...NEW_CHARACTER, name: c.sheet.name.slice(0, 20) }));
    setBefore(null);
    setDirty(false);
    onSaved(c);
    setSay(`Put back ${c.sheet.name} as they were.`);
  };
  const setLook = (l: Look) => { setLookRaw(l); setDirty(true); };
  const title = sheet.name.trim() || "New character";

  useEffect(() => { setSay(initial ? `Hi! I’m ${initial.sheet.name}.` : `Tell me how they look, and I’ll make them!`); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Little comments (lib/remarks.ts): which part of the look changed, by category only.
  const lastLook = useRef(look);
  useEffect(() => {
    for (const part of lookParts(lastLook.current, look)) reportRemark("oc", { kind: "oc.look", part, characterId: initial?.id });
    lastLook.current = look;
  }, [look]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastSaved = useRef<Sheet | null>(initial?.sheet ?? null);

  const save = async () => {
    if (!sheet.name.trim()) { setErr("Give them a name first (it’s in Name and story)."); setTab("story"); return; }
    setBusy(true); setErr("");
    try {
      const model: Look = { ...look, name: sheet.name.trim().slice(0, 20) };
      let thumb: string | undefined;
      if (stage) {
        for (const px of [200, 160, 128]) { const u = stage.snapshot("portrait", px, false).toDataURL("image/png"); if (u.length <= 155_000) { thumb = u; break; } }
      }
      const body = { ...sheet, model, ...(thumb ? { thumb } : {}) };
      const c = initial
        ? await api<Character>(`/api/oc/characters/${initial.id}`, { method: "PUT", body })
        : await api<Character>("/api/oc/characters", { body: { ...body, ...(newIn ? { worldId: newIn } : {}) } });
      setDirty(false);
      onSaved(c);
      setSay(`Saved ${c.sheet.name}!`);
      // What happened, for the companion's little comments (ids only, never the words).
      const was = lastSaved.current;
      lastSaved.current = c.sheet;
      const characterId = c.id;
      if (!was) reportRemark("oc", { kind: "oc.created", characterId });
      else {
        if (was.name !== c.sheet.name) reportRemark("oc", { kind: "oc.renamed", characterId });
        if (c.sheet.relationships.length > was.relationships.length) reportRemark("oc", { kind: "oc.relationship", characterId });
        reportRemark("oc", { kind: "oc.saved", characterId });
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const helpWrite = async () => {
    setWriting(true); setErr("");
    const was = sheet.backstory;
    try {
      const r = await api<{ text: string }>("/api/oc/backstory", {
        body: {
          name: sheet.name, looks: describeLook(look), species: sheet.species ?? "", pronouns: sheet.pronouns ?? "", age: sheet.age ?? "",
          traits: sheet.traits ?? [], likes: sheet.likes, dislikes: sheet.dislikes, catchphrase: sheet.catchphrase ?? "", notes: was,
        },
      });
      setBefore(was);
      // The draft is the companion's idea: every word she changes after this counts as hers.
      const text = r.text.slice(0, 1200);
      setSheet((s) => ({ ...s, backstory: text, pipText: { ...(s.pipText ?? {}), backstory: text } })); setDirty(true);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setWriting(false);
    }
  };

  const card = stage ? () => characterCard(stage, look, sheet.name, { ...sheet, traits: sheet.traits }) : undefined;
  const credit = (k: string) => (["species", "catchphrase", "likes", "dislikes", "look", "personality", "powers"].includes(k) ? <> <CreditTag sheet={sheet} field={k as CreditField} companion={companion} /></> : null);
  const text = (k: "pronouns" | "age" | "species" | "catchphrase" | "likes" | "dislikes", label: string, max: number, placeholder: string) => (
    <label className="field"><span>{label}{credit(k)}</span>
      <input className="input" value={(sheet[k] as string | undefined) ?? ""} maxLength={max} placeholder={placeholder} onChange={(e) => set({ [k]: e.target.value } as Partial<Sheet>)} />
    </label>
  );
  const long = (k: "look" | "personality" | "powers", label: string, placeholder: string) => (
    <label className="field"><span>{label}{credit(k)}</span>
      <textarea className="textarea" value={sheet[k]} maxLength={400} placeholder={placeholder} onChange={(e) => set({ [k]: e.target.value } as Partial<Sheet>)} />
    </label>
  );
  const traits = sheet.traits ?? [];
  // Relationships with the others in their worlds come first (anyone can still be picked).
  const myWorlds = initial?.worldIds ?? (newIn ? [newIn] : []);
  const others = all.filter((c) => c.id !== initial?.id)
    .sort((a, b) => Number((b.worldIds ?? []).some((w) => myWorlds.includes(w))) - Number((a.worldIds ?? []).some((w) => myWorlds.includes(w))));

  return (
    <div className="maker">
      <MakerStage look={peek ?? look} before={{ peek: (on) => setPeek(on ? startLook : null) }} still={still} onStage={setStage} title={title} say={say}
        fallback={initial && thumbOk(initial.sheet.thumb) ? <img src={initial.sheet.thumb} alt={`${title}’s picture`} /> : <span className="oc-thumb ph" style={{ width: 160, height: 160, fontSize: 72 }}>{sheet.icon}</span>}
        menu={<SnapMenu stage={stage} name={sheet.name} fallbackName="character" card={card} />} />
      <section className="mk-panel" aria-label={`${title}’s details`}>
        <MakerTabs label="Character sections" tab={tab} setTab={setTab}
          tabs={[["look", "Look"], ["story", "Name and story"], ["interview", "Interview"], ["sheet", "Sheet"]]} />
        <div className="mk-body" role="tabpanel">
          {tab === "story" && (
            <div className="mk-pane">
              <label className="mk-lbl" htmlFor="oc-name">CHARACTER NAME</label>
              <input id="oc-name" className="input" maxLength={40} value={sheet.name} onChange={(e) => set({ name: e.target.value })} />
              <div className="mk-fields">
                {text("pronouns", "PRONOUNS", 40, "she/her, he/him, they/them…")}
                {text("age", "AGE", 40, "14, or 300 for a forest spirit")}
                {text("species", "SPECIES OR KIND", 60, speciesGuess(look))}
                {text("catchphrase", "CATCHPHRASE", 80, "Something they always say")}
                {text("likes", "LIKES", 300, "rainy days, drawing, ramen")}
                {text("dislikes", "DISLIKES", 300, "loud noises, mornings")}
              </div>
              <span className="mk-lbl">PERSONALITY</span>
              <div className="chips" role="group" aria-label="Personality">
                {OC_TRAITS.map((t) => {
                  const on = traits.includes(t);
                  return <button key={t} className={`chip ${on ? "on" : ""}`} aria-pressed={on} onClick={() => set({ traits: on ? traits.filter((x) => x !== t) : [...traits, t] })}>{t}</button>;
                })}
              </div>
              <label className="field"><span>BACKSTORY <CreditTag sheet={sheet} field="backstory" companion={companion} /></span>
                <textarea className="textarea" rows={6} value={sheet.backstory} maxLength={1200} placeholder="Where do they come from? What happened to them? What do they want?"
                  onChange={(e) => set({ backstory: e.target.value })} />
              </label>
              <div className="row" style={{ flexWrap: "wrap", alignItems: "center" }}>
                <button className="btn ghost small" disabled={writing} onClick={helpWrite}><Icon name="sparkle" size={16} /> {writing ? "Writing…" : `Help me write it with ${companion}`}</button>
                {before !== null && !writing && <button className="btn ghost small" onClick={() => { setSheet((s) => { const pipText = { ...(s.pipText ?? {}) }; delete pipText.backstory; return { ...s, backstory: before, pipText }; }); setDirty(true); setBefore(null); }}>Put back what I had</button>}
                <span className="small">{companion} suggests, you edit. It keeps stories kind.</span>
              </div>
              {long("powers", "POWERS OR TALENTS", "What can they do?")}
              {long("personality", "PERSONALITY, IN YOUR WORDS", "What are they like?")}
              {long("look", "LOOK NOTES", "Anything about how they look that the 3D parts can’t show")}
              <label className="field"><span>THEME SONG <CreditTag sheet={sheet} field="themeSong" companion={companion} /></span>
                <input className="input" value={sheet.themeSong} maxLength={200} placeholder="An idea, or a song you love" onChange={(e) => set({ themeSong: e.target.value })} />
              </label>
              <div className="stack">
                <span className="mk-lbl">PALETTE</span>
                <div className="row" style={{ flexWrap: "wrap" }}>
                  {sheet.palette.map((c, i) => (
                    <span key={i} className="row" style={{ gap: 4 }}>
                      <input type="color" aria-label={`Colour ${i + 1}`} value={c} onChange={(e) => set({ palette: sheet.palette.map((x, j) => (j === i ? e.target.value.toUpperCase() : x)) })} style={{ width: 44, height: 44, border: 0, background: "none" }} />
                      <button className="x" aria-label="Remove colour" onClick={() => set({ palette: sheet.palette.filter((_, j) => j !== i) })}><Icon name="close" size={16} /></button>
                    </span>
                  ))}
                  {sheet.palette.length < 6 && <button className="btn ghost small" onClick={() => set({ palette: [...sheet.palette, "#D9A3E0"] })}><IL i="plus">colour</IL></button>}
                </div>
              </div>
              <div className="stack">
                <span className="mk-lbl">RELATIONSHIPS</span>
                {sheet.relationships.map((r, i) => {
                  const change = (patch: Partial<Sheet["relationships"][number]>) => set({ relationships: sheet.relationships.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
                  const linked = r.withId ? others.find((o) => o.id === r.withId) : undefined;
                  return (
                    <div key={i} className="oc-rel">
                      <select className="select" aria-label="What they are" value={r.kind} onChange={(e) => change({ kind: e.target.value })}>{REL.map((k) => <option key={k}>{k}</option>)}</select>
                      {/* Another of her characters (linked, so it shows in the web), or someone else, in her words. */}
                      <select className="select" aria-label="Of whom" value={linked ? String(linked.id) : ""}
                        onChange={(e) => { const o = others.find((c) => c.id === Number(e.target.value)); change(o ? { withId: o.id, with: o.sheet.name } : { withId: undefined, with: "" }); }}>
                        <option value="">of someone else…</option>
                        {others.map((o) => <option key={o.id} value={o.id}>of {o.sheet.name}</option>)}
                      </select>
                      {!linked && <input className="input oc-rel-other" aria-label="Who" value={r.with} maxLength={40} placeholder="who" onChange={(e) => change({ with: e.target.value, withId: undefined })} />}
                      <button className="x" aria-label="Remove" onClick={() => set({ relationships: sheet.relationships.filter((_, j) => j !== i) })}><Icon name="close" size={16} /></button>
                    </div>
                  );
                })}
                {sheet.relationships.length < 12 && <button className="btn ghost small" onClick={() => set({ relationships: [...sheet.relationships, { with: "", kind: "friend", note: "" }] })}><IL i="plus">relationship</IL></button>}
              </div>
              <div className="row">
                <input className="input" aria-label="Icon" value={sheet.icon} onChange={(e) => set({ icon: e.target.value.slice(0, 4) })} style={{ width: 64, textAlign: "center", fontSize: "1.5rem" }} />
                <span className="small">Their icon, for lists and the desk</span>
              </div>
              {initial && <CharacterWorlds character={initial} worlds={worlds} onChanged={onSaved} />}
              {initial && (
                <div className="row" style={{ flexWrap: "wrap" }}>
                  <button className="btn ghost small" onClick={() => onMake(initial.id)}>Make something with {initial.sheet.name}</button>
                  <button className="btn ghost small" onClick={action(async () => { if (confirm(`Delete ${initial.sheet.name}?`)) { await api(`/api/oc/characters/${initial.id}`, { method: "DELETE" }); onDeleted(); } }, "delete that character")}>Delete</button>
                </div>
              )}
            </div>
          )}
          {tab === "interview" && <Interview sheet={sheet} setSheet={replaceSheet} companion={companion} onDone={() => setTab("sheet")} />}
          {tab === "sheet" && (
            <SheetView me={me} sheet={sheet} character={initial} all={all}
              printExtra={initial?.homeWorldId ? { label: `their world’s map (${worlds.find((w) => w.id === initial.homeWorldId)?.name ?? "home"})`, node: <PrintMap worldId={initial.homeWorldId} /> } : undefined}>
              {initial && <StorySeeds character={initial} sheet={sheet} companion={companion} keep={(hooks) => set({ hooks })} go={go} />}
              {initial && <Moodboard character={initial} dirty={dirty} />}
              {initial && <History character={initial} dirty={dirty} onRestored={restored} />}
            </SheetView>
          )}
          {tab === "look" && <Builder forWhat="oc" look={look} setLook={setLook} companion={companion} stage={stage} still={still} setStill={setStill} owner={initial?.id ?? null}
            describe={<DescribePanel forWhat="oc" look={look} setLook={setLook} say={setSay} companion={companion} />}
            save={{ label: "Save character", onSave: save, dirty, busy, status: dirty ? "Not saved yet" : initial ? `Saved · ${ago(initial.updated)}` : "Not saved yet" }} />}
        </div>
        {err && <span className="small mk-err" role="alert">{err}</span>}
        {tab !== "look" && <div className="mk-foot">
          <span className="mk-status" role="status">{dirty ? "Not saved yet" : initial ? `Saved · ${ago(initial.updated)}` : ""}</span>
          <YouWrote sheet={sheet} />
          {card && <button className="btn ghost" onClick={action(async () => savePng(await card(), fileName(sheet.name, "character", "card")), "make the card")}>Character card</button>}
          <button className="btn primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save character"}</button>
        </div>}
      </section>
    </div>
  );
}

/**
 * Her characters as cards: still pictures, with the one under the pointer (or pressed, or focused)
 * coming alive. One shared 3D view moves between cards; the engine loads on the first hover.
 * Reduced motion: always still.
 */
function CharGrid({ chars, thumbs, onPick, onNew, newHint }: { chars: Character[]; thumbs: Record<number, string>; onPick: (id: number) => void; onNew: () => void; newHint: string }) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [live, setLive] = useState<{ look: Look; x: number; y: number } | null>(null);
  const reduced = useMemo(prefersStill, []);
  const wake = (c: Character, card: HTMLElement) => {
    if (reduced || !gridRef.current) return;
    const thumb = card.querySelector(".oc-thumb");
    if (!thumb) return;
    const g = gridRef.current.getBoundingClientRect(), t = thumb.getBoundingClientRect();
    setLive({ look: normaliseLook(c.sheet.model ?? { ...NEW_CHARACTER, name: c.sheet.name.slice(0, 20) }), x: t.left - g.left, y: t.top - g.top });
    setHover(c.id);
  };
  const sleep = (id: number) => setHover((h) => (h === id ? null : h));
  return (
    <div className="oc-grid" role="list" ref={gridRef}>
      {chars.map((c) => (
        <button key={c.id} role="listitem" className="oc-card" onClick={() => onPick(c.id)} aria-label={`Open ${c.sheet.name}`}
          onPointerEnter={(e) => wake(c, e.currentTarget)} onPointerDown={(e) => wake(c, e.currentTarget)} onFocus={(e) => wake(c, e.currentTarget)}
          onPointerLeave={() => sleep(c.id)} onBlur={() => sleep(c.id)}>
          <CharacterThumb c={c} size={88} thumb={thumbs[c.id]} />
          <b>{c.sheet.name}</b>
          <span>{kindLine(c)}</span>
        </button>
      ))}
      {live && (
        <div className="oc-live" aria-hidden style={{ left: live.x, top: live.y, visibility: hover !== null ? "visible" : "hidden" }}>
          <Pip3D look={live.look} still={false} active={hover !== null} framing="portrait" label="" fallback={null} />
        </div>
      )}
      <button role="listitem" className="oc-card new" onClick={onNew}>
        <span className="oc-thumb ph" style={{ width: 88, height: 88 }} aria-hidden><Icon name="plus" size={30} /></span>
        <b>New character</b>
        <span>{newHint}</span>
      </button>
    </div>
  );
}

type WorldTab = "web" | "maps" | "timeline" | "gallery";
interface WorldData { world: OcWorld; characters: Character[]; entries: WorldEntry[]; maps: OcMap[] }

/** One world: its characters, who knows who, its maps, its timeline and groups, and what's been made with them. */
function WorldView({ id, me, all, thumbs, worlds, onPick, onNew, onBack, onChanged, go, openItem }: {
  id: number; me: Me; all: Character[]; thumbs: Record<number, string>; worlds: OcWorld[]; onPick: (id: number) => void; onNew: () => void; onBack: () => void;
  onChanged: () => void; go: (to: string) => void; openItem: (id: string) => void;
}) {
  const [data, setData] = useState<WorldData | null>(null);
  const [tab, setTab] = useState<WorldTab>("web");
  const [form, setForm] = useState<"edit" | "delete" | null>(null);
  const [adding, setAdding] = useState(false);
  const { desk } = useDesk(15000);
  const load = useCallback(() => api<WorldData>(`/api/oc/worlds/${id}`).then(setData).catch(() => onBack()), [id, onBack]);
  useEffect(() => { void load(); }, [load, all]);
  const changed = () => { void load(); onChanged(); };
  if (!data) return <span className="small">…</span>;
  const { world: w, characters, entries, maps } = data;
  const name = me.profile.name;
  const memberIds = new Set(characters.map((c) => c.id));
  const gallery = (desk?.items ?? []).filter((i) => i.characterIds.some((c) => memberIds.has(c)));
  const outside = all.filter((c) => !memberIds.has(c.id));
  const archive = action(async () => { await api(`/api/oc/worlds/${w.id}`, { method: "PUT", body: { archived: !w.archived } }); changed(); }, "change that");
  const story = action(async () => {
    const s = await api<{ id: number }>(`/api/oc/worlds/${w.id}/story`, { body: {} });
    openStory(s.id, go);
  }, "start that story");
  const bring = action(async (cid: number) => { await api(`/api/oc/characters/${cid}/worlds`, { body: { action: "add", worldId: w.id } }); setAdding(false); changed(); refreshCharacters(); reportRemark("oc", { kind: "oc.world", characterId: cid, worldId: w.id }); }, "add them");
  return (
    <div className="stack ocw-view" style={{ ["--ocw" as string]: w.colour }}>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <button className="btn ghost small" onClick={onBack}><Icon name="back" size={16} /> All worlds</button>
      </div>
      <header className="ocw-banner">
        <img src={`/api/oc/worlds/${w.id}/cover.svg?v=${w.updated}`} alt="" width={400} height={240} />
        <div className="ocw-banner-text">
          <span className="mk-lbl">WORLD{w.archived ? " · ARCHIVED" : ""}</span>
          <h3><span aria-hidden>{w.icon}</span> {w.name}</h3>
          {w.premise && <span className="ocw-premise">{w.premise}</span>}
          <span className="ocw-counts">{countsLine(w)} · edited {ago(w.updated)}</span>
        </div>
      </header>
      <div className="row ocw-actions">
        <button className="btn ghost small" onClick={() => setForm(form === "edit" ? null : "edit")}><IL i="pencil">Rename or change</IL></button>
        <button className="btn ghost small" onClick={story}><IL i="stories">Write a story here</IL></button>
        <button className="btn ghost small" onClick={() => openSceneFor(w.id, go)}><IL i="art">Make a scene</IL></button>
        <button className="btn ghost small" onClick={archive}><IL i="archive">{w.archived ? "Bring back" : "Archive"}</IL></button>
        <button className="btn ghost small" onClick={() => setForm(form === "delete" ? null : "delete")}><IL i="trash">Delete</IL></button>
      </div>
      {form === "edit" && <WorldForm world={w} onClose={() => setForm(null)} onSaved={() => { setForm(null); changed(); }} />}
      {form === "delete" && <DeleteWorld world={w} characters={characters} onClose={() => setForm(null)} onDone={() => { onChanged(); refreshCharacters(); onBack(); }} />}

      <span className="mk-lbl">CHARACTERS IN {w.name.toUpperCase()}</span>
      <CharGrid chars={characters} thumbs={thumbs} onPick={onPick} onNew={onNew} newHint={`${name} helps you make them`} />
      {outside.length > 0 && (adding
        ? <div className="chips" role="group" aria-label={`Bring a character into ${w.name}`}>{outside.map((c) => <button key={c.id} className="chip" onClick={() => bring(c.id)}>{c.sheet.icon} {c.sheet.name}</button>)}<button className="chip" onClick={() => setAdding(false)}>Done</button></div>
        : <button className="btn ghost small" style={{ alignSelf: "flex-start" }} onClick={() => setAdding(true)}><IL i="people">Bring in someone from another world</IL></button>)}

      <section className="oc-world" aria-label={`${w.name}: who knows who, maps and timeline`}>
        <div className="chips" role="tablist" aria-label={w.name}>
          {([["web", "Who knows who"], ["maps", `Maps (${maps.length})`], ["timeline", "Timeline & groups"], ["gallery", `Gallery (${gallery.length})`]] as const).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={`chip ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
        {tab === "web" && <RelationshipWeb chars={characters} thumbs={thumbs} onOpen={onPick} />}
        {tab === "maps" && <MapEditor worldId={w.id} maps={maps} places={entries.filter((e) => e.kind === "place")} events={entries.filter((e) => e.kind === "event")} characters={characters} onChanged={changed} openCharacter={onPick} />}
        {tab === "timeline" && <Timeline world={entries} worldId={w.id} characters={characters} onChanged={changed} />}
        {tab === "gallery" && (
          gallery.length ? <div className="grid2">{gallery.map((it) => <button key={it.id} className="made" onClick={() => openItem(it.id)}><span className="ic">{it.icon}</span><b>{it.title}</b><span>{it.summary}</span></button>)}</div>
            : <span className="small">Sketches, moodboards, comics and stories with {w.name}’s characters show up here (and on {name}’s desk). Story seeds and moodboards are on each character’s Sheet.</span>
        )}
      </section>
      <span className="small">Worlds keep the workshop tidy. Stories (in Create) are where you write with a friend; “Write a story here” starts one with this world’s cast. {worlds.length > 1 ? "" : "Make another world from the home of the workshop."}</span>
    </div>
  );
}

/**
 * OC workshop: her worlds as cards (each its own story or universe), and Unsorted. Opening one
 * shows its characters, relationship web, maps, timeline and groups; picking a character opens
 * the 3D maker with their whole story.
 */
export function OC({ me, go }: { me: Me; onTurn: (t: Turn) => void; onMood: (m: Mood) => void; openHelp: () => void; go: (to: string) => void }) {
  const [chars, setChars] = useState<Character[] | null>(null);
  const [worlds, setWorlds] = useState<OcWorld[]>([]);
  const [picked, setPicked] = useState<number | "new" | null>(() => takePending());
  const [where, setWhere] = useState<number | "unsorted" | null>(() => Number(new URLSearchParams(location.search).get("w")) || null);
  const [newIn, setNewIn] = useState<number | null>(null);
  const [making, setMaking] = useState<number[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<Record<number, string>>({});
  const [form, setForm] = useState(false);
  const [sorting, setSorting] = useState(false);
  const { desk, reload } = useDesk(10000);
  const load = useCallback(() => api<{ characters: Character[]; worlds: OcWorld[] }>("/api/oc").then((r) => { setChars(r.characters); setWorlds(r.worlds ?? []); }).catch(() => { setChars((c) => c ?? []); }), []);
  useEffect(() => { void load(); }, [load]);
  const name = me.profile.name;
  const home = useCallback(() => setWhere(null), []);

  // Characters made in chat have no picture yet: draw each one once, here.
  useEffect(() => {
    let gone = false;
    (async () => {
      for (const c of chars ?? []) {
        if (c.sheet.thumb || gone) continue;
        const t = await ensureThumb(c);
        if (t && !gone) setThumbs((x) => ({ ...x, [c.id]: t }));
      }
    })();
    return () => { gone = true; };
  }, [chars]);

  const current = useMemo(() => (typeof picked === "number" ? chars?.find((c) => c.id === picked) ?? null : null), [chars, picked]);
  const inMaker = picked === "new" || !!current;
  const worldName = typeof where === "number" ? worlds.find((w) => w.id === where)?.name : where === "unsorted" ? "Unsorted" : null;
  const head = (
    <div className="mk-head">
      <h2 className="screen-title">OC workshop</h2>
      <span className="hand">your characters in 3D, in worlds of their own. {name} isn’t one of them.</span>
    </div>
  );
  const unsorted = (chars ?? []).filter((c) => !(c.worldIds ?? []).length);
  const newCharacter = (worldId: number | null) => { setNewIn(worldId); setPicked("new"); };

  if (inMaker) {
    return (
      <div className="screen oc-screen">
        {head}
        <div className="row" style={{ flexWrap: "wrap" }}>
          <button className="btn ghost small" onClick={() => setPicked(null)}><Icon name="back" size={16} /> {worldName ?? "My worlds"}</button>
        </div>
        <CharacterMaker key={picked === "new" ? "new" : current!.id} me={me} initial={picked === "new" ? null : current} all={chars ?? []} worlds={worlds} newIn={newIn}
          onSaved={(c) => { void load(); setPicked(c.id); refreshCharacters(); }}
          onDeleted={() => { setPicked(null); void load(); refreshCharacters(); }}
          onMake={(id) => setMaking([id])} go={go} />
        {making && <MakeSheet me={me} characterIds={making} onClose={() => setMaking(null)} onStarted={reload} />}
      </div>
    );
  }

  const gallery = (desk?.items ?? []).filter((i) => i.characterIds.length > 0);
  return (
    <div className="screen oc-screen">
      {head}
      {typeof where === "number" ? (
        <WorldView id={where} me={me} all={chars ?? []} thumbs={thumbs} worlds={worlds} onPick={setPicked} onNew={() => newCharacter(where)} onBack={home} onChanged={load} go={go} openItem={setOpen} />
      ) : where === "unsorted" ? (
        <div className="stack">
          <div className="row"><button className="btn ghost small" onClick={home}><Icon name="back" size={16} /> All worlds</button></div>
          <span className="mk-lbl">UNSORTED: IN NO WORLD YET</span>
          <CharGrid chars={unsorted} thumbs={thumbs} onPick={setPicked} onNew={() => newCharacter(null)} newHint="in no world yet" />
          {unsorted.length > 0 && <SortCharacters chars={unsorted} worlds={worlds} thumbs={thumbs} preselect={unsorted.map((c) => c.id)} onDone={() => { void load(); refreshCharacters(); }} />}
        </div>
      ) : (
        <>
          {/* Characters made before worlds existed (or outside one) are found here, ready to sort. */}
          {unsorted.length > 0 && !sorting && (
            <div className="oc-sort-banner" role="status">
              <span><b>{unsorted.length === 1 ? "1 character isn’t" : `${unsorted.length} characters aren’t`} in a world yet</b>: {unsorted.slice(0, 4).map((c) => c.sheet.name).join(", ")}{unsorted.length > 4 ? "…" : ""}</span>
              <button className="btn small" onClick={() => setSorting(true)}>Sort them</button>
            </div>
          )}
          {sorting && (
            <SortCharacters chars={[...unsorted, ...(chars ?? []).filter((c) => (c.worldIds ?? []).length)]} worlds={worlds} thumbs={thumbs}
              preselect={unsorted.map((c) => c.id)} onClose={() => setSorting(false)} onDone={() => { void load(); refreshCharacters(); }} />
          )}
          <WorldsHome worlds={worlds} unsorted={unsorted.length} onOpen={setWhere} onUnsorted={() => setWhere("unsorted")} onNew={() => setForm(true)} />
          {!sorting && (chars ?? []).length > 0 && worlds.length > 0 && <div className="row"><button className="chip" onClick={() => setSorting(true)}>Move characters between worlds</button></div>}
          {form && <WorldForm world={null} onClose={() => setForm(false)} onSaved={(w) => { setForm(false); void load(); setWhere(w.id); }} />}
          {chars !== null && chars.length === 0 && worlds.length === 0 && <span className="small">Start with a world (a story or universe for your characters), then make characters in it with {name} helping.</span>}
          <b>Gallery</b>
          {gallery.length === 0 && <span className="small">Sketches, palettes, comics and stories starring your OCs will show up here (and on {name}’s desk).</span>}
          <div className="grid2">
            {gallery.map((it) => <button key={it.id} className="made" onClick={() => setOpen(it.id)}><span className="ic">{it.icon}</span><b>{it.title}</b><span>{it.summary}</span></button>)}
          </div>
        </>
      )}
      <span className="small">Friendships, rivalries and adventures: yes. Romance: not here. Places stay made up. Pictures you take download to this device; uploading your own drawings isn’t switched on yet, as it needs an extra safety check first.</span>
      {open && <ItemViewer id={open} canEdit onClose={() => setOpen(null)} onChanged={reload} />}
    </div>
  );
}
