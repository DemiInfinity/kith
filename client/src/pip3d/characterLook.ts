// A character's 3D look for screens that show characters in 3D (the scene composer): the saved one,
// or one made from its description with the same maker parts. See thumbs.ts for pictures.

import { api, type Character, type Described } from "../api";
import { normaliseLook, NEW_CHARACTER, type Look } from "./look";
import { renderThumb } from "./thumbs";

/**
 * A character's 3D look: the saved one, or (when it has none) one made from the words on its
 * sheet with the same maker parts ("Describe", checked like everywhere else), saved on the
 * character with a thumbnail so it looks the same everywhere from now on.
 */
export async function lookForCharacter(c: Character): Promise<Look> {
  if (c.sheet.model) return normaliseLook(c.sheet.model);
  const base: Look = { ...NEW_CHARACTER, name: c.sheet.name.slice(0, 20) };
  let look = base;
  const words = [c.sheet.look, c.sheet.species].filter(Boolean).join(", ").trim();
  if (words) {
    try {
      const r = await api<Described>("/api/pip/describe", { body: { text: words.slice(0, 600), for: "oc", base } });
      if (!r.refused) look = normaliseLook({ ...r.look, name: base.name });
    } catch { /* the plain new-character look */ }
  }
  try {
    const thumb = c.sheet.thumb ? undefined : await renderThumb(look);
    await api(`/api/oc/characters/${c.id}`, { method: "PUT", body: { model: look, ...(thumb ? { thumb } : {}) } });
  } catch { /* shown this time; made again next visit */ }
  return look;
}
