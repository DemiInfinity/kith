// More on a saved character's sheet: their moodboard (an SVG drawn from the sheet, kept on the desk).

import { useState } from "react";
import { api, type Character, type DeskItem } from "../../api";
import { IL } from "../../components/Icons";
import "./oc.css";

/** The moodboard: drawn on the server from the saved sheet, the same every time. */
export function Moodboard({ character, dirty, onOpenItem }: { character: Character; dirty: boolean; onOpenItem?: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [saved, setSaved] = useState<DeskItem | null>(null);
  const src = `/api/oc/characters/${character.id}/moodboard.svg?v=${character.updated}`;
  const keep = async () => {
    setBusy(true); setMsg("");
    try {
      const item = await api<DeskItem>(`/api/oc/characters/${character.id}/moodboard`, { body: {} });
      setSaved(item);
      setMsg("It’s on the desk, in the gallery with this character.");
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section className="oc-sh-sec oc-mood" aria-label="Moodboard">
      <h4>Moodboard</h4>
      <img className="oc-mood-img" src={src} alt={`${character.sheet.name}’s moodboard: their palette, traits and theme song`} width={800} height={600} />
      <span className="small">Made from their palette, traits, icon and theme song: change those and save, and it changes too. {dirty ? "Save first to see your latest changes here." : ""}</span>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <button className="btn ghost small" disabled={busy} onClick={keep}><IL i="desk">{busy ? "Saving…" : "Put it on the desk"}</IL></button>
        {saved && onOpenItem && <button className="btn ghost small" onClick={() => onOpenItem(saved.id)}>Open it</button>}
      </div>
      {msg && <span className="small" role="status">{msg}</span>}
    </section>
  );
}
