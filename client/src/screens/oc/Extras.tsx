// More on a saved character's sheet: their moodboard (an SVG drawn from the sheet, kept on the
// desk) and story seeds (three ideas from the companion; one tap starts a story with them in it).

import { useState } from "react";
import { api, type Character, type DeskItem, type Sheet } from "../../api";
import { IL } from "../../components/Icons";
import { openStory } from "../Stories";
import "./oc.css";

type Seed = { title: string; pitch: string };

/** A new story starring the character, from a seed: the cast and the bible are filled in. */
export function storyFromSeed(c: Character, seed: Seed) {
  const kind = [c.sheet.species, c.sheet.pronouns].filter(Boolean).join(", ");
  return {
    title: seed.title.slice(0, 80),
    friendLabel: "my friend",
    characterIds: [c.id],
    bible: `Cast: ${c.sheet.name}${kind ? ` (${kind})` : ""}\nThe idea: ${seed.pitch}`.slice(0, 4000),
  };
}

/** "Three story seeds for Luna": kept on the sheet as story hooks, or straight into Stories. */
export function StorySeeds({ character, sheet, companion, keep, go }: {
  character: Character; sheet: Sheet; companion: string; keep: (hooks: Seed[]) => void; go: (to: string) => void;
}) {
  const [seeds, setSeeds] = useState<Seed[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const name = character.sheet.name;
  const hooks = sheet.hooks ?? [];
  const ask = async () => {
    setBusy(true); setMsg("");
    try { setSeeds((await api<{ seeds: Seed[] }>(`/api/oc/characters/${character.id}/seeds`, { body: {} })).seeds); }
    catch (e) { setMsg((e as Error).message); }
    finally { setBusy(false); }
  };
  const write = async (s: Seed) => {
    try {
      const story = await api<{ id: number }>("/api/stories", { body: storyFromSeed(character, s) });
      openStory(story.id, go);
    } catch (e) { setMsg((e as Error).message); }
  };
  return (
    <section className="oc-sh-sec oc-seeds" aria-label={`Story seeds for ${name}`}>
      <h4>Three story seeds for {name}</h4>
      {!seeds.length && <span className="small">{companion} suggests three ideas for a story starring {name}. You write it.</span>}
      <ul className="oc-seedlist">
        {seeds.map((s) => {
          const kept = hooks.some((h) => h.title === s.title);
          return (
            <li key={s.title} className="oc-seed">
              <b>{s.title}</b>
              <span>{s.pitch}</span>
              <div className="row" style={{ flexWrap: "wrap" }}>
                <button className="btn primary small" onClick={() => write(s)}><IL i="pencil">Write this story</IL></button>
                <button className="btn ghost small" disabled={kept || hooks.length >= 3} onClick={() => keep([...hooks, s].slice(0, 3))}>{kept ? "On the sheet" : "Keep on the sheet"}</button>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <button className="btn ghost small" disabled={busy} onClick={ask}><IL i="sparkle">{busy ? "Thinking…" : seeds.length ? "Three more" : "Three story seeds"}</IL></button>
        {hooks.length > 0 && <button className="btn ghost small" onClick={() => keep([])}>Clear the story hooks</button>}
      </div>
      {msg && <span className="small mk-err" role="alert">{msg}</span>}
    </section>
  );
}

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
