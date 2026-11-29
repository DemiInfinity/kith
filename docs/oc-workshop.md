# The OC workshop: worlds and maps

Her original characters (OCs) live in **worlds**: a story or universe each ("Skyhold", "The Moonlit School"),
so the workshop isn't one big pile. In the app they're always called **Worlds**, never "stories", because
**Stories** (Create › Stories) is the writing-with-a-friend feature. A Kith story can be started from a world
("Write a story here"), with that world's cast.

This page documents the data shapes so the desktop app (Rust + Slint) can port them one to one. The server is
the source of truth: `server/src/desk/oc.ts` and `server/src/desk/ocWorlds.ts`; the client's pure map helpers are
in `client/src/lib/ocmap.ts`; the shared TypeScript types are in `packages/core/src/types.ts`.

## Membership

- A **character** can be in any number of worlds (many-to-many), and has one **home** world among them.
  Characters in no world are **Unsorted**.
- **Places, events and groups** (world entries) belong to exactly one world.
- **Maps** belong to one world. Every world has at least one; at most eight.
- The relationship web and the timeline show one world's characters and entries only. A relationship with a
  character from another world still shows, as a name at the edge of the web.

Membership changes (`POST /api/oc/characters/:id/worlds`):

| action      | what happens                                                                                     |
|-------------|--------------------------------------------------------------------------------------------------|
| `add`       | also in `worldId` (the same character in both); becomes home if they had none                    |
| `home`      | in `worldId`, and it's their home                                                                |
| `move`      | out of `fromWorldId` (or every world, if left out), into `worldId`, which becomes home            |
| `remove`    | out of `worldId`; home moves to another of their worlds, or none                                  |
| `duplicate` | a separate copy of the sheet as a new character in `worldId` (changing one doesn't change the other) |

**Deleting a world** (`DELETE /api/oc/worlds/:id?characters=keep|delete`, the parameter is required) deletes its
places, events, groups and maps. `keep`: its characters stay (those in no other world become Unsorted). `delete`:
characters in no other world are deleted too, with their version history; characters also in another world just
leave this one. **Archiving** (`archived: true`) hides a world from the companion's guesses and the scene
composer's filter; nothing is deleted.

## Tables (SQLite, migration 7)

```sql
CREATE TABLE oc_worlds (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, icon TEXT NOT NULL, colour TEXT NOT NULL,
  premise TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, updated INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE oc_world_members (world_id INTEGER NOT NULL, character_id INTEGER NOT NULL, added INTEGER NOT NULL,
  PRIMARY KEY (world_id, character_id));
CREATE TABLE oc_maps (id INTEGER PRIMARY KEY AUTOINCREMENT, world_id INTEGER NOT NULL, name TEXT NOT NULL,
  json TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
ALTER TABLE characters ADD COLUMN home_world_id INTEGER;   -- null: Unsorted, or a home that's gone (the first world is used)
ALTER TABLE world ADD COLUMN world_id INTEGER;             -- the world a place, event or group belongs to
```

`updated` on a world is bumped whenever anything in it changes (a member's sheet, an entry, a map), for "last
edited" on its card.

**The migration.** If there are any characters or world entries, one world is made, "My world" (🌍, `#7FB3D5`),
every character joins it and is at home there, every world entry belongs to it, and one map, "World map", with
style `island` (the island she had before, with every pin where it was). No sheet, version or entry's JSON is
changed. A home server with nothing yet gets no world until she makes one.

## Shapes

### World

```ts
{ id, name: string (1–40), icon: string (≤8, an emoji), colour: "#RRGGBB", premise: string (≤200),
  created: ms, updated: ms, archived: boolean,
  counts: { characters, places, events, groups, maps } }   // counts are computed, not stored
```

The cover (`GET /api/oc/worlds/:id/cover.svg`) is drawn from name, icon and colour, the same every time (a seeded
generator; see `worldCoverSvg`).

### Character (additions)

Sheets are unchanged. A character as the API returns it also has `worldIds: number[]` and
`homeWorldId: number | null`.

### World entry (stored as JSON in `world.json`)

```ts
{ kind: "place" | "event" | "group", name (1–60), note (≤400), when (≤40, events: the timeline's order),
  x?, y?,                                   // places: 0–100 from the left and from the top
  pin?: { icon: PinIcon, color: "#RRGGBB", size: 1 | 2 | 3 },   // places: how the pin looks (default: star, #F7A055, 2)
  mapId?: number,                           // places: which of the world's maps (left out, or gone: the first map)
  placeId?: number,                         // events: the place it happens at (same world only)
  characterIds?: number[] (≤12) }           // who's part of it
```

`PinIcon`: castle, house, school, tower, cave, shop, forest, mountain, lighthouse, ship, portal, star, ruin, tree,
temple, cafe. A place with no x/y gets a pin from a hash of its name (`pinFor`). Timeline order: events whose
`when` has a number go first in number order, then the rest in the order added.

### Map (`oc_maps.json`)

```ts
{
  style: "parchment" | "island" | "space" | "city" | "forest" | "snow" | "desert" | "sky" | "underground" | "grid",
  terrain?: { cols: 8–64, rows: 6–44, cells: string },  // one letter per cell, row by row, length cols × rows
  smooth: boolean,                                      // rounded coastlines (default true)
  regions: { id, name (≤40), color, points: [x, y][] (3–80) }[]            // ≤ 24
  paths:   { id, name (≤40), kind: "road" | "river" | "route", style: "solid" | "dashed",
             color, width: 1–4, points: [x, y][] (2–80), from?: placeId, to?: placeId }[]   // ≤ 48
  labels:  { id, text (1–60), x, y, size: 1–4, color }[]                    // ≤ 48
  decor:   { compass: boolean, scale: boolean, cartouche: boolean, title (≤40), scaleText (≤20) },
  layers:  { terrain, regions, paths, pins, labels: boolean },
  snap: boolean                                          // the editor's 2.5-step grid
}
```

- All coordinates are 0–100 from the left and from the top, kept to one decimal place. The map is drawn
  1000 × 700 (10:7), so a point is `(x × 10, y × 7)`.
- `id`s are 1–12 lowercase letters and digits.
- Terrain letters: `.` none, `l` land, `w` water, `f` forest, `m` mountains, `s` sand, `n` snow, `v` lava,
  `r` roads. They're painted in the order w, l, s, n, f, m, v, r; each style has its own colour for each (see
  `STYLES` in `ocmap.ts`). The brush is round, with a radius in cells; a stroke is painted every half cell.
- "Smooth" draws each terrain letter's cells through a blur-and-threshold (an SVG goo filter: Gaussian blur
  σ 11, then alpha × 30 − 14), and regions and paths as Catmull-Rom curves (rivers are always smooth).
- Unknown keys are refused (the shape is strict), and a map is at most 64 KB of JSON.
- No pictures: nothing in a map can hold image data or a link.

### Checks on every word

World names and premises, entry names, notes and whens, and map names, titles, scale words, region and path
names and labels go through: the fixed rules (a worry is reported, she's told first), the sheet rules (no
romance, nothing sexual, no personal details), and the "places stay made up" check (no street addresses, flat or
house numbers, schools named like real ones, or "my house / my school / where I live"). See docs/safety.md.

## API (all under the child's session for changes; the parent can read)

| method & path                               | who    | what                                                  |
|---------------------------------------------|--------|-------------------------------------------------------|
| `GET /api/oc`                               | both   | `{ characters, world, worlds }` (everything)          |
| `GET /api/oc/worlds`                        | both   | `{ worlds }`                                          |
| `POST /api/oc/worlds`                       | child  | make one (`name`, `icon`, `colour`, `premise`)        |
| `GET /api/oc/worlds/:id`                    | both   | `{ world, characters, entries, maps }`                |
| `PUT /api/oc/worlds/:id`                    | child  | rename, change, `archived`                            |
| `DELETE /api/oc/worlds/:id?characters=…`    | child  | `keep` or `delete` (required)                         |
| `GET /api/oc/worlds/:id/cover.svg`          | both   | the cover                                             |
| `POST /api/oc/characters/:id/worlds`        | child  | membership (see above)                                |
| `POST /api/oc/characters` with `worldId`    | child  | a new character, at home in that world                |
| `POST /api/oc/world` with `worldId`         | child  | a place, event or group in that world                 |
| `PUT /api/oc/world/:id`                     | child  | change an entry (`pin`, `mapId`, `placeId`, `characterIds` too; `null` unlinks) |
| `GET /api/oc/worlds/:id/maps`               | both   | `{ maps }`                                            |
| `POST /api/oc/worlds/:id/maps`              | child  | a new map (`name`, `doc`)                             |
| `GET /api/oc/maps/:id`                      | both   | one map                                               |
| `PUT /api/oc/maps/:id`                      | child  | save (`name`, `doc`; what isn't sent stays)           |
| `DELETE /api/oc/maps/:id`                   | child  | its pins move to the first map; the last map stays    |
| `POST /api/oc/worlds/:id/story`             | child  | a Kith story (Create › Stories) with the world's cast (up to 6) and its premise, places and timeline in the bible |

## The companion

- `save_character` and `add_to_world` take an optional `world` (a name or id). With one world (not archived),
  it's used; with more and none given, the tool asks the companion to ask her which; with none at all,
  `add_to_world` makes "My world" and a new character stays Unsorted.
- An **OC index** goes in the cached block of the system prompt, next to memories (it only changes when her OCs
  do): her worlds with their premise, and up to 30 characters (the most recently edited, grouped by home world),
  each with pronouns, species, and as many of two traits, two relationships, the catchphrase, a third trait and
  a third relationship as fit in a per-line budget (about 1,900 characters in all). Past 30 it says how many more.
- `get_character`, `get_world` and `search_oc` are look-only tools in every mode; their answers are capped at
  4,000 characters and wrapped in `<oc_data>`, marked as her fiction.
