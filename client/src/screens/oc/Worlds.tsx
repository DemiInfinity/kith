// Her OC worlds: the workshop's home lists them as cards (each a story or universe of its own),
// with Unsorted for characters in no world. Here too: making, renaming, archiving and deleting a
// world, and putting a character in, moving or copying them between worlds. In the app they're
// called Worlds, so they're never mixed up with Stories (writing with a friend, in Create).

import { useState } from "react";
import { api, type Character, type OcWorld } from "../../api";
import { Icon, IL } from "../../components/Icons";
import { action } from "../../lib/action";
import { ago } from "../../pip3d/Maker";
import "./oc.css";
import { reportRemark } from "../../lib/remarks";

export const WORLD_COLOURS = ["#7FB3D5", "#D9A3E0", "#F59646", "#7FD8A4", "#E8C547", "#E2557A", "#9C8FE0", "#8A6A4F"];
export const WORLD_ICONS = ["🌍", "🏰", "🌙", "🌊", "🌲", "🚀", "🐉", "🏫", "🏙️", "❄️", "🌋", "✨"];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const countsLine = (w: OcWorld) =>
  [plural(w.counts.characters, "character"), plural(w.counts.places, "place"), plural(w.counts.events, "event")].join(" · ");

/** The home of the workshop: a card for each world, Unsorted, and a new one. */
export function WorldsHome({ worlds, unsorted, onOpen, onUnsorted, onNew }: {
  worlds: OcWorld[]; unsorted: number; onOpen: (id: number) => void; onUnsorted: () => void; onNew: () => void;
}) {
  const [archived, setArchived] = useState(false);
  const live = worlds.filter((w) => !w.archived), old = worlds.filter((w) => w.archived);
  const card = (w: OcWorld) => (
    <button key={w.id} role="listitem" className={`ocw-card ${w.archived ? "archived" : ""}`} onClick={() => onOpen(w.id)} aria-label={`Open ${w.name}`} style={{ ["--ocw" as string]: w.colour }}>
      <img className="ocw-cover" src={`/api/oc/worlds/${w.id}/cover.svg?v=${w.updated}`} alt="" width={400} height={240} loading="lazy" />
      <span className="ocw-body">
        <b><span aria-hidden>{w.icon}</span> {w.name}</b>
        {w.premise && <span className="ocw-premise">{w.premise}</span>}
        <span className="ocw-counts">{countsLine(w)}</span>
        <span className="ocw-when">edited {ago(w.updated)}</span>
      </span>
    </button>
  );
  return (
    <div className="stack">
      <span className="mk-lbl">MY WORLDS</span>
      <div className="ocw-grid" role="list">
        {live.map(card)}
        <button role="listitem" className="ocw-card ocw-unsorted" onClick={onUnsorted} aria-label={`Unsorted: ${plural(unsorted, "character")} in no world`}>
          <span className="ocw-cover ph" aria-hidden><Icon name="folder" size={34} /></span>
          <span className="ocw-body"><b>Unsorted</b><span className="ocw-counts">{plural(unsorted, "character")} in no world yet</span></span>
        </button>
        <button role="listitem" className="ocw-card ocw-new" onClick={onNew}>
          <span className="ocw-cover ph" aria-hidden><Icon name="plus" size={34} /></span>
          <span className="ocw-body"><b>New world</b><span className="ocw-counts">a story or universe of its own</span></span>
        </button>
      </div>
      {old.length > 0 && (
        <div className="stack">
          <button className="btn ghost small" style={{ alignSelf: "flex-start" }} aria-expanded={archived} onClick={() => setArchived(!archived)}>
            <IL i="archive">{archived ? "Hide archived worlds" : `Archived worlds (${old.length})`}</IL>
          </button>
          {archived && <div className="ocw-grid" role="list">{old.map(card)}</div>}
        </div>
      )}
    </div>
  );
}

/** A new world, or changing one: name, icon, colour and a line on what it is. */
export function WorldForm({ world, onClose, onSaved }: { world: OcWorld | null; onClose: () => void; onSaved: (w: OcWorld) => void }) {
  const [d, setD] = useState({ name: world?.name ?? "", icon: world?.icon ?? "🌍", colour: world?.colour ?? WORLD_COLOURS[0], premise: world?.premise ?? "" });
  const [err, setErr] = useState("");
  const save = async () => {
    setErr("");
    try {
      const w = world ? await api<OcWorld>(`/api/oc/worlds/${world.id}`, { method: "PUT", body: d }) : await api<OcWorld>("/api/oc/worlds", { body: d });
      onSaved(w);
    } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="oc-wedit ocw-form" role="group" aria-label={world ? `Change ${world.name}` : "A new world"}>
      <div className="spread"><b>{world ? `Change ${world.name}` : "A new world"}</b><button className="x" aria-label="Close" onClick={onClose}><Icon name="close" size={16} /></button></div>
      <label className="field">NAME<input className="input" value={d.name} maxLength={40} placeholder="Skyhold, The Moonlit School, Underdeep" onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
      <label className="field">WHAT IT IS<input className="input" value={d.premise} maxLength={200} placeholder="cosy fantasy: a floating school for sky pirates" onChange={(e) => setD({ ...d, premise: e.target.value })} /></label>
      <span className="mk-lbl">ICON</span>
      <div className="ocw-icons" role="radiogroup" aria-label="Icon">
        {WORLD_ICONS.map((i) => <button key={i} role="radio" aria-checked={d.icon === i} className={`ocw-icon ${d.icon === i ? "on" : ""}`} onClick={() => setD({ ...d, icon: i })}>{i}</button>)}
        <input className="input ocw-iconin" aria-label="Or any emoji" value={d.icon} maxLength={8} onChange={(e) => setD({ ...d, icon: e.target.value.slice(0, 8) })} />
      </div>
      <span className="mk-lbl">COLOUR</span>
      <div className="ocm-swatches" role="radiogroup" aria-label="Colour">
        {WORLD_COLOURS.map((c) => <button key={c} role="radio" aria-checked={d.colour === c} aria-label={c} className="ocm-sw" style={{ background: c }} onClick={() => setD({ ...d, colour: c })} />)}
      </div>
      {err && <span className="small mk-err" role="alert">{err}</span>}
      <div className="row"><button className="btn primary small" disabled={!d.name.trim()} onClick={save}>{world ? "Save" : "Make this world"}</button></div>
    </div>
  );
}

/** Deleting a world says exactly what happens to its characters, and asks which. */
export function DeleteWorld({ world, characters, onClose, onDone }: { world: OcWorld; characters: Character[]; onClose: () => void; onDone: () => void }) {
  const [how, setHow] = useState<"keep" | "delete" | null>(null);
  const onlyHere = characters.filter((c) => (c.worldIds ?? []).length === 1);
  const elsewhere = characters.length - onlyHere.length;
  const things = [plural(world.counts.places, "place"), plural(world.counts.events, "event"), plural(world.counts.groups, "group"), plural(world.counts.maps, "map")].join(", ");
  const go = action(async () => {
    if (!how) return;
    await api(`/api/oc/worlds/${world.id}?characters=${how}`, { method: "DELETE" });
    onDone();
  }, "delete that world");
  return (
    <div className="oc-wedit ocw-delete" role="alertdialog" aria-label={`Delete ${world.name}?`}>
      <div className="spread"><b>Delete {world.name}?</b><button className="x" aria-label="Close" onClick={onClose}><Icon name="close" size={16} /></button></div>
      <span className="small">Its {things} go for good. What about its {plural(characters.length, "character")}?</span>
      <label className="ocw-choice"><input type="radio" name="how" checked={how === "keep"} onChange={() => setHow("keep")} />
        <span><b>Keep them</b><br />{onlyHere.length ? `${plural(onlyHere.length, "character")} move${onlyHere.length === 1 ? "s" : ""} to Unsorted` : "No one moves to Unsorted"}{elsewhere ? `; ${elsewhere} stay${elsewhere === 1 ? "s" : ""} in ${elsewhere === 1 ? "their" : "their"} other worlds` : ""}.</span>
      </label>
      <label className="ocw-choice danger"><input type="radio" name="how" checked={how === "delete"} onChange={() => setHow("delete")} />
        <span><b>Delete them too</b><br />{onlyHere.length ? `${onlyHere.map((c) => c.sheet.name).join(", ")} ${onlyHere.length === 1 ? "is" : "are"} deleted for good, with their history.` : "No one is deleted."}{elsewhere ? ` ${plural(elsewhere, "character")} in another world too just leave${elsewhere === 1 ? "s" : ""} this one.` : ""}</span>
      </label>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <button className="btn primary small danger" disabled={!how} onClick={go}>
          {how === "delete" && onlyHere.length ? `Delete ${world.name} and ${plural(onlyHere.length, "character")}` : `Delete ${world.name}`}
        </button>
        <button className="btn ghost small" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

/** On a character's Story tab: their worlds (home marked), and moving or copying them. */
export function CharacterWorlds({ character, worlds, onChanged }: { character: Character; worlds: OcWorld[]; onChanged: (c: Character) => void }) {
  const ids = character.worldIds ?? [];
  const mine = worlds.filter((w) => ids.includes(w.id));
  const others = worlds.filter((w) => !ids.includes(w.id) && !w.archived);
  const [msg, setMsg] = useState("");
  const change = (body: { action: string; worldId: number; fromWorldId?: number }, said: string) => action(async () => {
    const c = await api<Character>(`/api/oc/characters/${character.id}/worlds`, { body });
    setMsg(said);
    onChanged(body.action === "duplicate" ? character : c);
    if (body.action !== "remove") reportRemark("oc", { kind: "oc.world", characterId: character.id, worldId: body.worldId });
  }, "change that");
  const pick = (verb: "add" | "move" | "duplicate") => (e: React.ChangeEvent<HTMLSelectElement>) => {
    const w = worlds.find((x) => x.id === Number(e.target.value));
    e.target.value = "";
    if (!w) return;
    const name = character.sheet.name;
    void change({ action: verb, worldId: w.id }, verb === "add" ? `${name} is in ${w.name} too.` : verb === "move" ? `${name} moved to ${w.name}.` : `A separate copy of ${name} is in ${w.name}.`)();
  };
  return (
    <div className="stack ocw-member">
      <span className="mk-lbl">WORLDS</span>
      {mine.length ? (
        <div className="chips">
          {mine.map((w) => (
            <span key={w.id} className="chip ocw-chip">
              <span aria-hidden>{w.icon}</span> {w.name}
              {character.homeWorldId === w.id
                ? <span className="ocw-home" title="Where they’re from">home</span>
                : <button className="ocw-mini" onClick={change({ action: "home", worldId: w.id }, `${character.sheet.name} is from ${w.name} now.`)}>make home</button>}
              <button className="x" aria-label={`Take out of ${w.name}`} onClick={change({ action: "remove", worldId: w.id }, `${character.sheet.name} left ${w.name}.`)}><Icon name="close" size={14} /></button>
            </span>
          ))}
        </div>
      ) : <span className="small">In no world yet (Unsorted).</span>}
      {others.length > 0 && (
        <div className="ocw-moves">
          <select className="select" aria-label="Also in another world" defaultValue="" onChange={pick("add")}><option value="" disabled>Also in…</option>{others.map((w) => <option key={w.id} value={w.id}>{w.icon} {w.name}</option>)}</select>
          <select className="select" aria-label="Move to another world" defaultValue="" onChange={pick("move")}><option value="" disabled>Move to…</option>{others.map((w) => <option key={w.id} value={w.id}>{w.icon} {w.name}</option>)}</select>
          <select className="select" aria-label="Copy into another world" defaultValue="" onChange={pick("duplicate")}><option value="" disabled>Copy into…</option>{others.map((w) => <option key={w.id} value={w.id}>{w.icon} {w.name}</option>)}</select>
        </div>
      )}
      <span className="small">“Also in” keeps one character in both worlds; “Copy into” makes a separate copy you can change on its own.</span>
      {msg && <span className="small" role="status">{msg}</span>}
    </div>
  );
}
