// One world's characters: who knows whom (a relationship web, drawn from the links on each sheet)
// and a timeline of events in order of when they happen, with its groups. She adds, changes and
// removes places and events here; the companion can add them from chat too. The maps are in
// MapEditor.tsx.

import { useMemo, useState } from "react";
import { api, type Character, type WorldEntry } from "../../api";
import { Icon, IL } from "../../components/Icons";
import { action } from "../../lib/action";
import { relationshipTree, timelineOrder } from "../../lib/world";
import "./oc.css";
import { reportRemark } from "../../lib/remarks";

const thumbOk = (u?: string) => typeof u === "string" && u.startsWith("data:image/png;base64,");
const SIZE = 400;

/**
 * Who knows who, branching out from one character: they sit at the top, everyone they're linked to
 * hangs underneath (the kind of link on each line), and those OCs' own links a level further down.
 * Tapping someone in the tree puts them at the top; "Open" opens the top one's sheet.
 */
export function RelationshipWeb({ chars, thumbs, onOpen }: { chars: Character[]; thumbs: Record<number, string>; onOpen: (id: number) => void }) {
  const web = useMemo(() => chars.map((c) => ({ id: c.id, name: c.sheet.name, relationships: c.sheet.relationships })), [chars]);
  // Start with whoever has the most links (theirs, and others' to them), so the first tree says the most.
  const busiest = useMemo(() => {
    const n = new Map<number, number>();
    for (const c of web) for (const r of c.relationships) {
      n.set(c.id, (n.get(c.id) ?? 0) + 1);
      if (r.withId && r.withId !== c.id) n.set(r.withId, (n.get(r.withId) ?? 0) + 1);
    }
    return [...web].sort((a, b) => (n.get(b.id) ?? 0) - (n.get(a.id) ?? 0))[0]?.id ?? null;
  }, [web]);
  const [picked, setRoot] = useState<number | null>(null);
  const rootId = picked !== null && chars.some((c) => c.id === picked) ? picked : busiest;
  const tree = useMemo(() => (rootId === null ? null : relationshipTree(web, rootId)), [web, rootId]);
  if (!chars.length || rootId === null || !tree) return <span className="small">Make a character or two, then link them in Story › Relationships to see who knows who.</span>;
  const byId = new Map(chars.map((c) => [c.id, c]));
  const at = new Map(tree.nodes.map((n) => [n.key, n]));
  const radius = (d: number) => (d === 0 ? 34 : d === 1 ? 26 : 20);
  const W = Math.max(tree.width, 340), H = tree.height + 10, dx = (W - tree.width) / 2;
  const root = byId.get(rootId)!;
  const linked = tree.nodes.length - 1;
  return (
    <div className="oc-web oc-tree">
      <div className="oc-tree-pick" role="group" aria-label="Whose links to show">
        {chars.map((c) => (
          <button key={c.id} className={`chip ${c.id === rootId ? "on" : ""}`} aria-pressed={c.id === rootId} onClick={() => setRoot(c.id)}>
            <span aria-hidden="true">{c.sheet.icon}</span> {c.sheet.name}
          </button>
        ))}
      </div>
      <div className="oc-tree-scroll">
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: W, maxWidth: "none" }} role="img"
          aria-label={`${root.sheet.name}'s links: ${linked ? tree.nodes.filter((n) => n.parent).map((n) => `${at.get(n.parent!)?.name} to ${n.name}${n.kind ? ` (${n.kind})` : ""}`).join("; ") : "none yet"}`}>
          <defs>
            {tree.nodes.filter((n) => n.charId !== null).map((n) => <clipPath key={n.key} id={`ocw-clip-${n.key}`}><circle cx={n.x + dx} cy={n.y} r={radius(n.depth)} /></clipPath>)}
          </defs>
          {tree.nodes.filter((n) => n.parent).map((n) => {
            const p = at.get(n.parent!)!;
            const x1 = p.x + dx, y1 = p.y + radius(p.depth), x2 = n.x + dx, y2 = n.y - radius(n.depth) - (n.charId === null ? -radius(n.depth) + 6 : 0);
            const my = (y1 + y2) / 2;
            return (
              <g key={`e-${n.key}`} className={n.charId === null ? "oc-web-leaf" : "oc-web-edge"}>
                <path d={`M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}`} fill="none" />
                {/* The kind of link sits just above the person it describes, so labels never crowd the one at the top. */}
                {n.kind && <text x={x2} y={(n.charId === null ? n.y - 10 : y2 - 7)} textAnchor="middle">{n.kind.slice(0, 22)}</text>}
              </g>
            );
          })}
          {tree.nodes.map((n) => {
            const x = n.x + dx, r = radius(n.depth);
            if (n.charId === null) {
              return (
                <g key={n.key} className="oc-web-leaf">
                  <circle cx={x} cy={n.y} r={6} />
                  <text x={x} y={n.y + 20} textAnchor="middle">{n.name.slice(0, 16)}</text>
                </g>
              );
            }
            const c = byId.get(n.charId)!;
            const src = thumbs[c.id] ?? c.sheet.thumb;
            const top = n.depth === 0;
            const act = () => (top ? onOpen(c.id) : setRoot(c.id));
            return (
              <g key={n.key} className={`oc-web-node ${top ? "root" : ""}`} role="button" tabIndex={0}
                aria-label={top ? `Open ${c.sheet.name}'s sheet` : `Show ${c.sheet.name}'s links`}
                onClick={act} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); act(); } }}>
                <circle cx={x} cy={n.y} r={r + 3} className="ring" />
                {thumbOk(src)
                  ? <image href={src} x={x - r} y={n.y - r} width={r * 2} height={r * 2} clipPath={`url(#ocw-clip-${n.key})`} preserveAspectRatio="xMidYMid slice" />
                  : <><circle cx={x} cy={n.y} r={r} className="ph" /><text x={x} y={n.y + r * 0.34} textAnchor="middle" fontSize={r}>{c.sheet.icon}</text></>}
                <text x={x} y={n.y + r + 16} textAnchor="middle" className="name">{c.sheet.name.slice(0, 18)}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="oc-tree-foot">
        <span className="small">{linked ? `Tap someone to see who ${root.sheet.name.split(" ")[0]}’s friends know.` : `${root.sheet.name} isn’t linked to anyone yet: add links in Story › Relationships.`}</span>
        <button className="chip" onClick={() => onOpen(root.id)}>Open {root.sheet.name}</button>
      </div>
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
      else {
        await api("/api/oc/world", { body: { ...body, worldId, placeId: d.placeId } });
        // A new pin on a map, or a new moment in the timeline: for the companion's little comments.
        if (d.kind === "place" && d.x !== undefined) reportRemark("map", { kind: "map.pin", worldId, mapId: d.mapId });
        else if (d.kind === "event") reportRemark("oc", { kind: "oc.timeline", worldId });
      }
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
