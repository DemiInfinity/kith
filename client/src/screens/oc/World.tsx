// Her characters' world: who knows whom (a relationship web, drawn from the links on each sheet),
// a map with a pin for every place, and a timeline of events in order of when they happen. She
// adds, changes and removes places and events here; the companion can add them from chat too.

import { useMemo, useRef, useState } from "react";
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

type Draft = { id?: number; kind: WorldEntry["kind"]; name: string; note: string; when: string; x?: number; y?: number };

/** Adding or changing one place, event or group. */
function EntryEditor({ draft, onClose, onSaved }: { draft: Draft; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState(draft);
  const [err, setErr] = useState("");
  const save = async () => {
    setErr("");
    try {
      const body = { kind: d.kind, name: d.name.trim(), note: d.note, when: d.when, ...(d.kind === "place" && d.x !== undefined ? { x: d.x, y: d.y } : {}) };
      if (d.id) await api(`/api/oc/world/${d.id}`, { method: "PUT", body });
      else await api("/api/oc/world", { body });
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
      <label className="field">NOTE<textarea className="textarea" rows={2} value={d.note} maxLength={400} placeholder="What happens there, or why it matters" onChange={(e) => setD({ ...d, note: e.target.value })} /></label>
      {err && <span className="small mk-err" role="alert">{err}</span>}
      <div className="row" style={{ flexWrap: "wrap" }}>
        <button className="btn primary small" disabled={!d.name.trim()} onClick={save}>Save</button>
        {d.id && <button className="btn ghost small" onClick={action(async () => { if (confirm(`Remove ${d.name}?`)) { await api(`/api/oc/world/${d.id}`, { method: "DELETE" }); onSaved(); } }, "remove that")}>Remove</button>}
      </div>
    </div>
  );
}

/** The world map: tap the map to add a place there; tap a pin to change it. */
export function WorldMap({ world, onChanged }: { world: WorldEntry[]; onChanged: () => void }) {
  const [edit, setEdit] = useState<Draft | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const places = world.filter((w) => w.kind === "place");
  const tapMap = (e: React.MouseEvent<SVGSVGElement>) => {
    const b = svg.current?.getBoundingClientRect();
    if (!b) return;
    const x = Math.round(((e.clientX - b.left) / b.width) * 1000) / 10, y = Math.round(((e.clientY - b.top) / b.height) * 1000) / 10;
    setEdit({ kind: "place", name: "", note: "", when: "", x: Math.min(100, Math.max(0, x)), y: Math.min(100, Math.max(0, y)) });
  };
  return (
    <div className="stack">
      <div className="oc-map">
        <svg ref={svg} viewBox="0 0 100 70" preserveAspectRatio="none" role="img" aria-label={`World map: ${places.map((p) => p.name).join(", ") || "no places yet"}`} onClick={tapMap}>
          <rect x="0" y="0" width="100" height="70" className="sea" />
          <path className="land" d="M8 20 C14 6 34 4 44 12 C54 3 74 6 82 16 C95 22 96 40 86 50 C80 63 60 66 48 60 C36 67 16 64 10 52 C2 44 3 30 8 20 Z" />
          <path className="land2" d="M30 30 C36 24 48 26 50 33 C53 40 44 46 36 44 C29 42 26 36 30 30 Z" />
          {places.map((p) => {
            const x = p.x ?? 50, y = ((p.y ?? 50) / 100) * 70;
            return (
              <g key={p.id} className="oc-pin" onClick={(e) => { e.stopPropagation(); setEdit({ ...p }); }}>
                <path d={`M${x} ${y} l-2.2 -4.4 a2.6 2.6 0 1 1 4.4 0 Z`} />
                <circle cx={x} cy={y - 5.6} r="1" className="dot" />
              </g>
            );
          })}
        </svg>
        {/* The names sit over the drawing as ordinary text, so they stay readable at any size. */}
        {places.map((p) => (
          <button key={p.id} className="oc-pinlabel" style={{ left: `${p.x ?? 50}%`, top: `${p.y ?? 50}%` }} onClick={() => setEdit({ ...p })}>{p.name}</button>
        ))}
      </div>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <button className="btn ghost small" onClick={() => setEdit({ kind: "place", name: "", note: "", when: "" })}><IL i="pin">Add a place</IL></button>
        <span className="small">Tap the map to put a place exactly there.</span>
      </div>
      {edit && <EntryEditor key={`${edit.id ?? "new"}-${edit.x}-${edit.y}`} draft={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged(); }} />}
    </div>
  );
}

/** The timeline: events in order of when they happen, and the groups in her world. */
export function Timeline({ world, onChanged }: { world: WorldEntry[]; onChanged: () => void }) {
  const [edit, setEdit] = useState<Draft | null>(null);
  const events = timelineOrder(world.filter((w) => w.kind === "event"));
  const groups = world.filter((w) => w.kind === "group");
  return (
    <div className="stack">
      {events.length ? (
        <ol className="oc-tl">
          {events.map((e) => (
            <li key={e.id}>
              <button className="oc-tl-item" onClick={() => setEdit({ ...e })}>
                <span className="oc-tl-when">{e.when || "When?"}</span>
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
      {edit && <EntryEditor key={edit.id ?? `new-${edit.kind}`} draft={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged(); }} />}
    </div>
  );
}
