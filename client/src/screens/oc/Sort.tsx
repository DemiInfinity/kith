// Sorting characters into worlds, several at once: tick the ones to move, pick a world (or make a
// new one right here), and move them. "Move" takes them out of every other world and makes the new
// one their home; "Also add" keeps them where they are and adds them to the new world too.

import { useMemo, useState } from "react";
import { api, type Character, type OcWorld } from "../../api";
import { Icon } from "../../components/Icons";
import "./oc.css";
import { reportRemark } from "../../lib/remarks";

const thumbOk = (u?: string) => typeof u === "string" && u.startsWith("data:image/png;base64,");

export function SortCharacters({ chars, worlds, thumbs, preselect = [], onDone, onClose }: {
  chars: Character[]; worlds: OcWorld[]; thumbs: Record<number, string>; preselect?: number[];
  onDone: () => void; onClose?: () => void;
}) {
  const [picked, setPicked] = useState<Set<number>>(() => new Set(preselect));
  const live = useMemo(() => worlds.filter((w) => !w.archived), [worlds]);
  const [target, setTarget] = useState<string>(live.length === 1 ? String(live[0].id) : "");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const worldName = (id: number) => worlds.find((w) => w.id === id);
  const toggle = (id: number) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const all = picked.size === chars.length && chars.length > 0;

  const go = async (action: "move" | "add") => {
    if (!picked.size) return setMsg("Tick at least one character first.");
    setBusy(true); setMsg("");
    try {
      let worldId: number;
      let label: string;
      if (target === "new") {
        const name = newName.trim();
        if (!name) { setBusy(false); return setMsg("Give the new world a name."); }
        const w = await api<OcWorld>("/api/oc/worlds", { body: { name } });
        worldId = w.id; label = w.name;
      } else {
        worldId = Number(target);
        if (!worldId) { setBusy(false); return setMsg("Pick a world to move them to."); }
        label = worldName(worldId)?.name ?? "that world";
      }
      let done = 0;
      const failed: string[] = [];
      for (const id of picked) {
        try { await api(`/api/oc/characters/${id}/worlds`, { body: { action, worldId } }); done++; reportRemark("oc", { kind: "oc.world", characterId: id, worldId }); }
        catch { failed.push(chars.find((c) => c.id === id)?.sheet.name ?? `#${id}`); }
      }
      setMsg(failed.length
        ? `${done} ${action === "move" ? "moved to" : "added to"} ${label}. Couldn’t move: ${failed.join(", ")}.`
        : `${done === 1 ? "1 character" : `${done} characters`} ${action === "move" ? "moved to" : "now also in"} ${label}.`);
      setPicked(new Set());
      setNewName("");
      onDone();
    } catch (e) {
      setMsg((e as Error).message || "That didn’t work. Try again?");
    } finally {
      setBusy(false);
    }
  };

  if (!chars.length) return <span className="small">No characters here to sort.</span>;
  return (
    <div className="oc-sort" role="group" aria-label="Move characters to a world">
      <div className="oc-sort-head">
        <b>Move characters to a world</b>
        <div className="row" style={{ gap: 6 }}>
          <button className="chip" onClick={() => setPicked(all ? new Set() : new Set(chars.map((c) => c.id)))}>{all ? "Untick all" : "Tick all"}</button>
          {onClose && <button className="chip" onClick={onClose} aria-label="Close"><Icon name="close" size={14} /></button>}
        </div>
      </div>
      <div className="oc-sort-list" role="list">
        {chars.map((c) => {
          const src = thumbs[c.id] ?? c.sheet.thumb;
          const where = (c.worldIds ?? []).map(worldName).filter(Boolean) as OcWorld[];
          const on = picked.has(c.id);
          return (
            <label key={c.id} role="listitem" className={`oc-sort-item ${on ? "on" : ""}`}>
              <input type="checkbox" checked={on} onChange={() => toggle(c.id)} />
              <span className="oc-sort-pic">{thumbOk(src) ? <img src={src} alt="" /> : <span aria-hidden>{c.sheet.icon}</span>}</span>
              <span className="oc-sort-name"><b>{c.sheet.name}</b><span className="small">{where.length ? where.map((w) => `${w.icon} ${w.name}`).join(" · ") : "In no world yet"}</span></span>
            </label>
          );
        })}
      </div>
      <div className="oc-sort-foot">
        <select className="select" aria-label="Which world" value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="" disabled>Pick a world…</option>
          {live.map((w) => <option key={w.id} value={w.id}>{w.icon} {w.name}</option>)}
          <option value="new">＋ A new world…</option>
        </select>
        {target === "new" && <input className="input" placeholder="New world’s name" value={newName} maxLength={60} onChange={(e) => setNewName(e.target.value)} />}
        <button className="btn small" disabled={busy || !picked.size} onClick={() => void go("move")}>Move {picked.size || ""}</button>
        <button className="btn ghost small" disabled={busy || !picked.size} onClick={() => void go("add")}>Also add</button>
      </div>
      <span className="small">“Move” makes that world their home and takes them out of the others. “Also add” keeps them where they are too. Nothing about the characters themselves changes.</span>
      {msg && <span className="small" role="status">{msg}</span>}
    </div>
  );
}
