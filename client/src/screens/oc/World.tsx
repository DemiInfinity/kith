// One world's characters: who knows whom (a relationship web, drawn from the links on each sheet)
// and a timeline of events in order of when they happen, with its groups. She adds, changes and
// removes places and events here; the companion can add them from chat too. The maps are in
// MapEditor.tsx.

import { useMemo, useState } from "react";
import { api, type Character, type WorldEntry } from "../../api";
import { Icon, IL } from "../../components/Icons";
import { action } from "../../lib/action";
import { timelineOrder, webLayout, webLinks } from "../../lib/world";
import "./oc.css";

const thumbOk = (u?: string) => typeof u === "string" && u.startsWith("data:image/png;base64,");
const SIZE = 400;

/** The relationship web: every character round a circle, lines for the links between them. */
export function RelationshipWeb({ chars, thumbs, onOpen }: { chars: Character[]; thumbs: Record<number, string>; onOpen: (id: number) => void }) {
  const nodes = useMemo(() => webLayout(chars.map((c) => c.id), SIZE, chars.length > 8 ? SIZE * 0.38 : SIZE * 0.32), [chars]);
  const { edges, leaves } = useMemo(() => webLinks(chars.map((c) => ({ id: c.id, name: c.sheet.name, relationships: c.sheet.relationships })), nodes, SIZE), [chars, nodes]);
  if (!chars.length) return <span className="small">Make a character or two, then link them in Story › Relationships to see the web.</span>;
  const at = new Map(nodes.map((n) => [n.id, n]));
  const r = chars.length > 8 ? 22 : 30;
  const byId = new Map(chars.map((c) => [c.id, c]));
  return (
    <div className="oc-web">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={`Relationship web: ${edges.length ? edges.map((e) => `${byId.get(e.from)?.sheet.name} and ${byId.get(e.to)?.sheet.name}: ${e.kinds.join(", ")}`).join("; ") : "no links yet"}`}>
        <defs>
          {nodes.map((n) => <clipPath key={n.id} id={`ocw-clip-${n.id}`}><circle cx={n.x} cy={n.y} r={r} /></clipPath>)}
        </defs>
        {edges.map((e) => {
          const a = at.get(e.from)!, b = at.get(e.to)!;
          return (
            <g key={`${e.from}-${e.to}`} className="oc-web-edge">
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
              <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 4} textAnchor="middle">{e.kinds.join(" · ")}</text>
            </g>
          );
        })}
        {leaves.map((l, i) => {
          const a = at.get(l.from)!;
          return (
            <g key={`leaf-${i}`} className="oc-web-leaf">
              <line x1={a.x} y1={a.y} x2={l.x} y2={l.y} />
              <circle cx={l.x} cy={l.y} r={5} />
              <text x={l.x} y={l.y + 16} textAnchor="middle">{l.name.slice(0, 16)}</text>
            </g>
          );
        })}
        {nodes.map((n) => {
          const c = byId.get(n.id)!;
          const src = thumbs[c.id] ?? c.sheet.thumb;
          return (
            <g key={n.id} className="oc-web-node" role="button" tabIndex={0} aria-label={`Open ${c.sheet.name}`}
              onClick={() => onOpen(c.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(c.id); } }}>
              <circle cx={n.x} cy={n.y} r={r + 3} className="ring" />
              {thumbOk(src)
                ? <image href={src} x={n.x - r} y={n.y - r} width={r * 2} height={r * 2} clipPath={`url(#ocw-clip-${n.id})`} preserveAspectRatio="xMidYMid slice" />
                : <><circle cx={n.x} cy={n.y} r={r} className="ph" /><text x={n.x} y={n.y + r * 0.34} textAnchor="middle" fontSize={r}>{c.sheet.icon}</text></>}
              <text x={n.x} y={n.y + r + 16} textAnchor="middle" className="name">{c.sheet.name.slice(0, 18)}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export type Draft = {
  id?: number; kind: WorldEntry["kind"]; name: string; note: string; when: string; x?: number; y?: number;
  mapId?: number; placeId?: number; characterIds?: number[]; pin?: WorldEntry["pin"];
};

/** Adding or changing one place, event or group in a world: its words, where it happens and who's in it. */
export function EntryEditor({ draft, worldId, places = [], characters = [], onClose, onSaved }: {
  draft: Draft; worldId: number; places?: WorldEntry[]; characters?: Character[]; onClose: () => void; onSaved: () => void;
}) {
  const [d, setD] = useState(draft);
  const [err, setErr] = useState("");
  const who = d.characterIds ?? [];
  const save = async () => {
    setErr("");
    try {
      const body = {
        kind: d.kind, name: d.name.trim(), note: d.note, when: d.when, characterIds: who,
        ...(d.kind === "place" && d.x !== undefined ? { x: d.x, y: d.y } : {}),
        ...(d.kind === "place" && !d.id && d.mapId ? { mapId: d.mapId } : {}),
        ...(d.kind === "event" ? { placeId: d.placeId ?? null } : {}),
      };
      if (d.id) await api(`/api/oc/world/${d.id}`, { method: "PUT", body });
      else await api("/api/oc/world", { body: { ...body, worldId, placeId: d.placeId } });
      onSaved();
    } catch (e) { setErr((e as Error).message); }
  };
  const what = d.kind === "place" ? "place" : d.kind === "event" ? "event" : "group";
  return (
    <div className="oc-wedit" role="group" aria-label={d.id ? `Change this ${what}` : `A new ${what}`}>
      <div className="spread"><b>{d.id ? `Change this ${what}` : `A new ${what}`}</b><button className="x" aria-label="Close" onClick={onClose}><Icon name="close" size={16} /></button></div>
      {d.kind === "event" && (
        <label className="field">WHEN<input className="input" value={d.when} maxLength={40} placeholder="Year 1, Day 3, the night of the storm" onChange={(e) => setD({ ...d, when: e.target.value })} /></label>
      )}
      <label className="field">NAME<input className="input" value={d.name} maxLength={60} placeholder={d.kind === "place" ? "Lantern Bay" : d.kind === "event" ? "The Great Kite Race" : "The Night Owls"} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
      <label className="field">{d.kind === "place" ? "DESCRIPTION" : "NOTE"}<textarea className="textarea" rows={2} value={d.note} maxLength={400} placeholder="What happens there, or why it matters" onChange={(e) => setD({ ...d, note: e.target.value })} /></label>
      {d.kind === "event" && places.length > 0 && (
        <label className="field">WHERE
          <select className="select" value={d.placeId ?? ""} onChange={(e) => setD({ ...d, placeId: e.target.value ? Number(e.target.value) : undefined })}>
            <option value="">Nowhere in particular</option>
            {places.filter((p) => p.kind === "place").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      {characters.length > 0 && (
        <div className="stack">
          <span className="mk-lbl">WHO’S PART OF IT</span>
          <div className="chips">
            {characters.map((c) => {
              const on = who.includes(c.id);
              return <button key={c.id} className={`chip ${on ? "on" : ""}`} aria-pressed={on} onClick={() => setD({ ...d, characterIds: on ? who.filter((x) => x !== c.id) : [...who, c.id].slice(0, 12) })}>{c.sheet.icon} {c.sheet.name}</button>;
            })}
          </div>
        </div>
      )}
      <span className="small">Places stay made up: no real addresses or schools.</span>
      {err && <span className="small mk-err" role="alert">{err}</span>}
      <div className="row" style={{ flexWrap: "wrap" }}>
        <button className="btn primary small" disabled={!d.name.trim()} onClick={save}>Save</button>
        {d.id && <button className="btn ghost small" onClick={action(async () => { if (confirm(`Remove ${d.name}?`)) { await api(`/api/oc/world/${d.id}`, { method: "DELETE" }); onSaved(); } }, "remove that")}>Remove</button>}
      </div>
    </div>
  );
}

/** The timeline: one world's events in order of when they happen, and its groups. */
export function Timeline({ world, worldId, characters, onChanged }: { world: WorldEntry[]; worldId: number; characters: Character[]; onChanged: () => void }) {
  const [edit, setEdit] = useState<Draft | null>(null);
  const events = timelineOrder(world.filter((w) => w.kind === "event"));
  const groups = world.filter((w) => w.kind === "group");
  const placeName = new Map(world.filter((w) => w.kind === "place").map((p) => [p.id, p.name]));
  return (
    <div className="stack">
      {events.length ? (
        <ol className="oc-tl">
          {events.map((e) => (
            <li key={e.id}>
              <button className="oc-tl-item" onClick={() => setEdit({ ...e })}>
                <span className="oc-tl-when">{e.when || "When?"}{e.placeId && placeName.get(e.placeId) ? ` · ${placeName.get(e.placeId)}` : ""}</span>
                <b>{e.name}</b>
                {e.note && <span className="small">{e.note}</span>}
              </button>
            </li>
          ))}
        </ol>
      ) : <span className="small">No events yet. Add one, or ask in chat (“add the storm to the timeline”).</span>}
      <div className="row" style={{ flexWrap: "wrap" }}>
        <button className="btn ghost small" onClick={() => setEdit({ kind: "event", name: "", note: "", when: "" })}><IL i="scroll">Add an event</IL></button>
        <button className="btn ghost small" onClick={() => setEdit({ kind: "group", name: "", note: "", when: "" })}><IL i="people">Add a group</IL></button>
      </div>
      {groups.length > 0 && (
        <div className="stack">
          <span className="mk-lbl">GROUPS</span>
          <div className="chips">{groups.map((g) => <button key={g.id} className="chip" onClick={() => setEdit({ ...g })}>{g.name}</button>)}</div>
        </div>
      )}
      {edit && <EntryEditor key={edit.id ?? `new-${edit.kind}`} draft={edit} worldId={worldId} places={world} characters={characters} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged(); }} />}
    </div>
  );
}
