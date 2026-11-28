// A character's version history: the last 20 saves, newest first, each with what changed and a
// Restore. Restoring is a save like any other, so it can be undone from here too.

import { useCallback, useEffect, useState } from "react";
import { api, type Character, type Sheet } from "../../api";
import { ago } from "../../pip3d/Maker";
import { action } from "../../lib/action";
import "./oc.css";

interface Version { id: number; ts: number; sheet: Sheet }

const LABELS: [keyof Sheet, string][] = [
  ["name", "name"], ["species", "species"], ["pronouns", "pronouns"], ["age", "age"], ["catchphrase", "catchphrase"], ["traits", "traits"],
  ["personality", "personality"], ["powers", "powers"], ["likes", "likes"], ["dislikes", "dislikes"], ["backstory", "backstory"],
  ["look", "look notes"], ["model", "3D look"], ["palette", "palette"], ["themeSong", "theme song"], ["relationships", "relationships"],
  ["hooks", "story hooks"], ["icon", "icon"],
];

/** What's different between a version and the one before it, in a few words. */
export function changedFields(now: Partial<Sheet>, before: Partial<Sheet> | null): string[] {
  if (!before) return ["first save"];
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null) || (!a && !b);
  return LABELS.filter(([k]) => !same(now[k], before[k])).map(([, l]) => l);
}

export function History({ character, dirty, onRestored }: { character: Character; dirty: boolean; onRestored: (c: Character) => void }) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const load = useCallback(() => api<{ versions: Version[] }>(`/api/oc/characters/${character.id}/versions`).then((r) => setVersions(r.versions)).catch(() => setVersions([])), [character.id]);
  useEffect(() => { void load(); }, [load, character.updated]);
  if (!versions) return null;
  return (
    <section className="oc-sh-sec oc-hist" aria-label="Version history">
      <h4>Version history</h4>
      <span className="small">The last 20 saves of {character.sheet.name}. Putting one back saves it as the newest, so you can always change your mind.</span>
      {dirty && <span className="small mk-err">You have changes that aren’t saved: putting a version back replaces them.</span>}
      <ol className="oc-hist-list">
        {versions.map((v, i) => {
          const changed = changedFields(v.sheet, versions[i + 1]?.sheet ?? null);
          return (
            <li key={v.id}>
              <span className="oc-hist-when">{i === 0 ? "Now" : ago(v.ts)}</span>
              <span className="oc-hist-what">{changed.length ? changed.slice(0, 4).join(", ") + (changed.length > 4 ? ` and ${changed.length - 4} more` : "") : "saved again"}</span>
              {i > 0 && (
                <button className="btn ghost small" onClick={action(async () => {
                  if (dirty && !confirm("Put this version back? Your changes that aren’t saved will go.")) return;
                  onRestored(await api<Character>(`/api/oc/characters/${character.id}/versions/${v.id}/restore`, { body: {} }));
                }, "put that version back")}>Restore</button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
