# The Pip builder: look schema and parts catalogue

This is the reference for anything that reads, writes or draws a 3D look: the web client
(`client/src/pip3d`), the server (`server/src/pip/look.ts`) and the Rust desktop app (`desktop/`),
which ports the builder. The three must agree one to one, so everything a look can hold lives in
one data file:

- **`server/src/pip/catalogue.json`**: every part, its id, name, describe words, tags, default colour and
  drawing parameters, plus the moods, idles, gestures, presets, limits and ranges.

The server builds its zod allow-lists from it, the web client imports it, and the Rust app should
read the same file (for example with `include_str!` and `serde_json`). Adding a part means adding it
there with its `draw` parameters; no list is hard-coded anywhere else except the version 1 fields
below, which never change.

## Rules every part follows

- Cosy, modest and age-appropriate (the child is 13 to 15). No revealing or fetish styles, no romance,
  no body-shape options of any kind (no chest, hip, waist or height sliders): chibi proportions are
  fixed for every style. A test checks the catalogue for banned words.
- Styles (girl, boy, any) are **presets, not locks**: they set face and outfit defaults only. Any part
  goes with any style, and pronouns are separate (Pip's live in its profile, a character's on its sheet).
- Props are cartoon and fantasy only (a wooden sword, a magic staff, a toy shield). No real weapons:
  "Describe" answers "real weapons (toy ones only)".
- No hearts in pupils, and no close-contact gestures (no hugs, kisses, hand-holding or leaning).
- `NOT_OK` in `look.ts` refuses romantic, grown-up or revealing descriptions before anything else.

## The look (version 2)

A look is plain JSON. Version 1 fields are all required and keep their old meaning; version 2 adds
`v` and the builder's fields, all optional. **A builder field that's left out falls back to the
version 1 fields**, which is what keeps older looks drawing exactly as they did.

| Field | Type | Notes |
|---|---|---|
| `v` | `2` | Set by migration. A look with a higher `v` is refused, never guessed at. |
| `name` | string ≤ 20 | |
| `kind` | `blob` \| `chibi` | The builder's parts are for the chibi; the blob keeps its own (style, palette, pattern, ears, wear). |
| `style`, `palette`, `pattern` | enums | The blob's finish and colours. |
| `ears` | `none wolf fox bunny bear cat` | Version 1 ears (the blob draws these). |
| `wear` | array of `beanie scarf glasses headphones bow hairclip starclips horns wings backpack` | Version 1 extras. |
| `hair`, `hairStyle`, `ahoge`, `eyesC`, `skin`, `outfit`, `outfitStyle`, `mood`, `activity`, `beanie` | enums | As before. `mood` is any of the catalogue's 18 moods. |
| `hairHex`, `outfitHex`, `eyesHex` | `#RRGGBB` | Free colours. |
| `outfitPattern`, `tune`, `decal` | | As before (tune: head, eyes, eyeShape, hair, ears; no body sliders). |
| `build` | `girl` \| `boy` \| `any` | The style preset it started from. |
| `eyes` | `{ shape, pupil, iris, shine, lashes, glow, left, right }` | All optional. `left`/`right` are `#RRGGBB` (heterochromia). `glow`: `none left right both`. |
| `brows` | id | `catalogue.brows`. |
| `face` | ids, ≤ 4 | `catalogue.faceMarks` (freckles, paint, a plaster). Drawn on the face texture. |
| `clothes` | `{ top, bottom, outer, shoes, socks }` | Each `{ id, c?, p? }`: a part id from `catalogue.clothes[slot]`, a colour and a pattern id. |
| `hat` | `{ id, c? }` | `catalogue.hats` (`none` for no hat). |
| `acc` | `[{ id, c? }]`, ≤ 8, no repeats | `catalogue.accessories`; at most two with `slot: "held"` (right hand first, then left). |
| `ear` | `{ id, c?, inner?, tip?, size?, angle?, droop? }` | `catalogue.ears`; numbers clamped to `ranges.ear`. |
| `tail` | `{ id, c?, tip?, n?, len?, thick?, curl?, fluff?, angle? }` | `catalogue.tails`; `n` (kitsune only) 1 to 9; numbers clamped to `ranges.tail`. |
| `idles` | ids, ≤ 4 | `catalogue.idles`: the idle animations it plays now and then. |

### Migration

`migrateLook` (server) runs before validation: a look with no `v` (or `v: 1`) gains `v: 2` and
nothing else. That's the whole migration, because every new field falls back to the old ones. The
client's `normaliseLook` does the same and also drops anything unknown and clamps numbers (it never
throws). The desktop app should do both: migrate, then validate against the catalogue.

### Resolving a look (what is drawn)

`resolveLook` in `client/src/pip3d/look.ts` is the reference. Port it exactly:

- **Clothes**: for each slot, `clothes[slot]` if set, else the version 1 outfit's piece
  (`legacyClothes`). Bedtime (`activity: "sleepy"`) forces the pyjama top and bottom. A top with
  `draw.full` (a dress, robe or suit) makes the bottom `bare`.

  | `outfitStyle` | top | bottom | outer | socks | shoes |
  |---|---|---|---|---|---|
  | hoodie | hoodie | bare | none | ankle | trainers |
  | dress | pinafore | bare | none | knee | trainers |
  | dungarees | tee (`#FFF6EE`, or `#CDA4E8` when `outfit` is cream) | dungarees | none | ankle | trainers |
  | tracksuit | track | joggers | none | none | trainers |
  | pyjamas | pyjama | pyjama | none | none | trainers |

  The outfit colour (`outfitHex` or the named `outfit`) and `outfitPattern` go on the version 1 top
  and bottom. A piece's colour is its own `c`, else the part's `c`, else (top, bottom, outer) the
  outfit colour, else (shoes, socks) `#FFF6EE`.
- **Hat**: `hat` (with `none` meaning no hat), else a beanie in `beanie`'s colour when `wear` has it.
- **Accessories**: `acc`, else each `wear` entry as the accessory of the same id. Two version 1 colour
  rules stay when no `c` is set: the bow is `#6C8FE6` on pink hair (else `#F2A2C4`); the backpack is
  `#6C8FE6` on a peach outfit (else `#F7A055`). Studying adds glasses.
- **Ears**: `ear.id`, else `ears` (`none` → `human`, drawn as nothing). Size defaults to `tune.ears`.
  Colour: `ear.c`, else the part's `c`, else skin (`draw.skin`) or hair colour.
- **Tail**: `tail.id`; else the ear part's `tail` when `ear` is set ("match ears and tail"); else the
  version 1 tail of the same name as `ears`. A version 1 tail (fox, wolf, cat, bunny, bear) with no
  other settings is drawn with the old fixed shapes (`custom: false`); anything else uses the generic
  tail builder. Colour: `tail.c`, else the part's `c`, else the ear colour, else hair.
- **Eyes**: defaults `round`, `round`, `gradient`, `classic`, `classic`, `none`, and both colours from
  `eyesHex`/`eyesC`. These defaults draw exactly the version 1 eyes.

`syncLegacy` keeps the version 1 fields in step after a builder change (nearest `outfitStyle` from the
top's `legacy`, `ears` from the ear's `legacy`, `wear` from accessories with a `legacy` id, `beanie`
from a beanie hat), so older apps and the blob still make sense of a version 2 look. The builder's
own fields always win when both are present.

## The catalogue

Every list is an array of parts: `{ id, name, words?, tags?, c?, legacy?, draw }`. `words` are the
describe words (lower case phrases; the longest phrase found in a description wins within a list).
`tags` drive the builder's filters (`everyday`, `fantasy`, `stylised`, `cosy`, `school`, `sporty`,
`dress`). `group` (ears, tails) is `animal`, `fantasy`, `human` or `none`.

### Coordinates

Chibi body space: the body group sits at y 0.04, scaled 1.2; the torso runs from y ≈ −0.36 (hem) to
0.11 (neck), feet at −0.5, front is +z. Head space: a unit sphere shaped by `shapeHead`, scaled 0.46
and centred at y 0.62 (plus `(tune.head − 1) · 0.3`). `sph(θ, a, r)` is the point at polar angle θ
from the top and azimuth `a` from the front (+z), on radius r. All lengths below are in these spaces.

### Clothes (`clothes.top|bottom|outer|shoes|socks`)

- **top** `draw`: `body` (`fitted`, `flare`, `robe`, `tunic`, `boxy`, `onesie`: lathe profiles in
  `parts.js` PROFILES), `sleeves` (`long`, `short`, `puff`, `wide`), `neck` (`hood`, `crew`, `collar`,
  `round`, `sailor`, `high`, `ruff`, `wrap`, `laced`), `bits` (small details: `rib`, `pocket`,
  `strings`, `hemtrim`, `waist`, `bow`, `bigbow`, `zip`, `buttons`, `stars`, `cable`, `tie`,
  `chestband`, `sidepanel`, `plates`, `belt`, `rope`, `emblem`, `sash`, `panel`, `belly`, `spines`,
  `petals`, `wings`, `brooch`, `lace`, `apron`, `neon`, `gears`, `leaftrim`, `goldtrim`, `stripe`),
  `full` (covers the bottom) with `legs` (`skin` or `trousers` in the top's colour), `decal` (stickers
  go on it).
- **bottom** `draw.legs`: `skin`, `trousers`, `leggings`, `shorts`, `skirt`, `pleated`, `bib`
  (dungarees); `bits`: `cuff`, `roll`, `stripe`, `pockets`.
- **outer** `draw.kind`: `none`, `coat` (an open lathe over the top from the shoulders to `len`, with
  its own long sleeves; `puffy` makes it rounder), `cape` (an open cylinder on the back to `len`);
  `bits`: `buttons`, `toggles`, `goldtrim`, `pockets`, `badge`, `quilt`, `rib`, `letter`, `hood`, `clasp`.
- **shoes** `draw`: `h` (a boot shaft's height), `toe` (`round`, `point`, `curl`), `sole` (colour),
  `thick`, `bits` (`laces`, `strap`, `straps`, `bunny`, `plates`, `band`, `buckle`).
- **socks** `draw.to`: `none`, `ankle`, `knee`, `tights`, `warmers`; `stripes`. Socks show on bare legs only.

### Patterns

`patterns[].code` is what the shader uses: 0 plain, 1 spots, 2 stripes, 3 stars, 4 checks, 5 plaid,
6 flowers, 7 zigzag. Coordinates wrap round the body's upright axis: `u = (atan2(x, z)/2π + 0.5)·6`,
`v = y·8` (body space). The pattern is a light tile multiplied over the colour: `mix(0.81, 1.0, mask)`,
with the masks in `toon.js` (`kithPattern`). Patterns ride in vertex attributes (`pat`, `puv`), so
patterned pieces merge with everything else.

### Hats, accessories

- **hats** `draw.kind`: `none`, `beanie` (the version 1 beanie, exactly), `cap`, `bucket`, `cone`
  (witch and wizard: `brim`, `tall`, `bend`, `stars`), `crown`, `tiara`, `beret`, `band` (`tails` for
  the ninja headband), `flowers`, `halo`, `tricorn`, `sunhat`, `tophat`, `bubble` (a see-through
  helmet: its own draw).
- **accessories**: `slot` is `hair`, `face`, `head`, `neck`, `back` or `held`; `draw.kind` names the
  builder (`bow`, `clip`, `starclips`, `flowerclip`, `butterfly`, `glasses` with `star`/`dark`,
  `monocle`, `eyepatch`, `goggles`, `headphones`, `horns`, `antlers`, `antennae`, `scarf`, `pendant`,
  `bowtie`, `bandana`, `backpack`, `satchel`, `wings` with `style` `little|fairy|feather|bat|dragon|butterfly`,
  and the held props `staff`, `wand`, `woodsword`, `shield`, `book`, `lantern`, `umbrella`, `brush`,
  `teddy`, `controller`, `magnifier`).

### Ears

`draw`: `place` (`top` on the crown, `side` at the sides, `none`), `shape` (`pointed`, `round`,
`floppy`, `leaf`, `elf`, `fin`, `feather`, `antenna`), the silhouette `w`, `h`, `tipX` (mirrored per
side), `round`, depth `d`, `pos` = [θ/π, a] for `sph`, `tilt` (outward, radians), `droop` (adds
`droop·2.2` rad of tilt), `floppy` (softer springs: `SPRINGS.floppyEar`), `fur` and `tufts` (inner fur
locks), `furC`, `inner` (inside colour, default `#F7C9DD`), `tip` (a tip colour; `dark` = the ear
colour darkened 35%), `skin` (skin-coloured, like elf ears). Rotation: `(−0.12, side·(side place ? −0.15 :
−0.35), −side·(tilt + angle + droop·2.2))`, scaled by `size`. `tail` names the matching tail.

### Tails

`draw.kind`: `fur` (a bundle of locks along the spine), `strands` (horse), `plume` (feathers), `thin`,
`scaled` (dragon, wyvern, mermaid, shark), `frill`, `ribbon`, `pom`, `stub`, `cloud`; with `len`,
`thick`, `rise`, `curl`, `fluff`, `locks`, `rings` + `ringC`, `stripeC`, `end` (`tuft`, `star`, `spade`,
`fin`, `fluke`, `shark`), `spines`, `rainbow`, `many` (kitsune). The spine is `tailSpine(len, rise,
curl)` in `parts.js`. Fluff adds locks (`round(fluff·2)`), radius (`·(1 + fluff·0.4)`) and card tufts
(`round(fluff·5)`, 3 when there are several tails), and the tip is a lighter lock. Kitsune tails fan:
spread `min(2.2, 0.32·(n−1))` rad, each turned `fan` about z and `fan·0.35` about y, phase `i·0.9`.

All of a look's tails merge into **one mesh and one outline** (`mergeWag`), each vertex carrying
`tw = (along, phase)` with `along = min(1, |p| / reach)`. The vertex shader turns each vertex about
the tail root's y axis by `amp · along · sin(t·rate + phase − along·1.6)` and lifts it by
`lift · along²`. Rate and amplitude follow the mood (a fast wag when excited or cheering, slow and low
when sleepy or worried); springs add the lag behind head turns.

### Hair (`hairStyles`, `hairOptions`)

83 styles tagged `boy`, `girl`, `any` and `fantasy` (several tags each). The first eight are version
1's (`short long twin bob ponytail buns curly braids`) with `draw.legacy`: they keep their exact old
shapes, so an old look keeps its exact hair. Every other style is built from parts (`client/src/pip3d/hair.js`):

- `crown`: `locks`, `fluffy`, `slick`, `undercut`, `spiky`, `quiff`, `afro`, `twistout`, `coils`,
  `twists`, `cornrows`, `buzz` (the scalp shell alone).
- `fringe`: `full`, `short`, `blunt`, `side`, `emo` (a modest side sweep), `curtain`, `spiky`,
  `curly`, `none`. The look's `hairOpts.fringe` turns it off or on; `hairOpts.part` (`left`, `middle`,
  `right`) mirrors side sweeps and side ponytails.
- `sides`: how far the face-framing locks fall (θ/π).
- `back`: `short`, `nape`, `bob`, `lob`, `shoulder`, `long`, `verylong`, `straight`, `waves`,
  `mediumwaves`, `layers`, `curls`, `ringlets`, `wolf`, `wolflong`, `mullet`, `shag`, `locs`,
  `boxbraids` (with `beads`), `hime`; `backLen` scales it.
- `tails`: `{ kind, at, style, n }` with kinds `pony` (`at`: high, low, side, top; `style`: bubble,
  scrunchie, small), `twin` (`style`: ribbon, drill, star), `bun` (`at`: top, low, back, space;
  `style`: messy, small), `bantu`, `puffs`, `braid` (`at`: twin, side, back; `style`: fishtail,
  flowers), `dutch`, `halfup`.
- `wraps`: `crownbraid`, `halo`, `flowers`, `elfbraids`, `tufts`. `tips`: `stars`, `crystal`,
  `feathers`, `flowers`. `gradient`: two colours (root to tip) for fantasy styles. `float`: the back
  lifts and drifts (magic hair). `stiff`: nothing sways (spikes). `ahoge`: always has one.

A second colour (`hairOpts.hl` with `hlMode` `streak`, `tips` or `ombre`) and the fantasy gradients
are baked into the hair locks' vertex colours over a white material, so they cost no draws. Locks
sway in groups (front, back, each tail, `float`) on the springs; stiff parts merge with the head.

### Overall size (`tune.height`, `tune.round`)

Two optional sliders, clamped to `ranges.body` (height 0.85–1.2, build 0.85–1.3), left out at 1 so
old looks are unchanged. Height scales the body group's y (the legs and torso; the feet stay on the
floor: `body.y = 0.04 + 0.648·(h − 1)`), and the head rides up with the neck (`+0.78·(h − 1)`) but
keeps its size. Build scales the body's x and z (torso, arms and legs evenly). It is overall size only:
no chest, hip or waist shaping exists, and the UI says "Build: slim · medium · round" and "Height: short
· tall". Describe maps kind words (chubby, round, cuddly, stocky; slim, slender; tall; tiny or little
with a noun) to the sliders. The draw count doesn't change (it's scaling).

### Eyes, brows, face

`eyes.shapes`: `w`, `h` (scale the eye), `tilt` (outer corner up), `lid` (a resting lid), `sparkle`,
`button` (small solid eyes). `eyes.lashes`: `upper` (line width), `flicks` (0 to 3), `lower`.
`brows`: `w` (width), `arch`, `len`; `round` draws a dot. Pupils, iris patterns, shines and glows are
drawn on the face canvas (`engine.js` `drawEye`, `paintIris`, `glowAround`); face marks by `drawMarks`.

### Moods, idles, gestures

- **moods**: 18. The first eleven are version 1's. Each changes the face, pose, ears, tail and a small
  effect (a "?" when confused, a sweat drop when worried). `loving` is kept for old looks but the
  randomiser never picks it, and scenes with others leave it out.
- **idles** (`secs`): played now and then (every 7 to 13 s) while the stage is awake, only when not
  talking or already moving, never once it's nearly quiet, and at the idle frame rate.
- **gestures** (`secs`): the closed list the server picks from (`server/src/pip/gesture.ts`), shown
  as emote reactions under a reply in chat and played by the live picture. None is close-contact.

### Presets, builds, randomiser

`builds[].defaults` and `presets[].look` are partial looks laid over the current one (`applyBuild`,
`applyPreset`). `randomise(look, locked)` changes only unlocked groups (`style`, `face`, `hair`,
`clothes`, `accessories`, `ears`, `colours`, `mood`) and only ever picks catalogue parts.

## Draw budget

The chibi's rigid parts merge per toon ramp under each moving node (`merge.js`), with one outline
per node, so a full outfit costs no more than a plain one. Measured on My Pip in Chrome (draw calls
per frame, the room included): default chibi 24 (25 before the builder), a full version 1 chibi 35
(37 before), a full version 2 outfit with eight extras, a hat and nine kitsune tails 39, a dress,
cloak, crown and dragon tail 37. Idle runs at 30 fps and stops after the quiet time. The unit test
(`client/test/builder.test.ts`) builds a full outfit with nine tails and checks it stays under 45.

## Part pictures

The builder shows each part as a small picture of a plain chibi wearing it (`partThumbs.ts`): drawn
off screen on one still stage, only when on screen, and kept in localStorage under
`kith-part:v<version>.<n>:<kind>:<id>` (WebP). The desktop app can make its own the same way.

## Wardrobe and routine

- **Outfits** (`server/src/pip/wardrobe.ts`, `catalogue.wardrobe`): `{ id, name, outfit: { clothes, hat?, acc? }, thumb?, uniform? }`,
  up to `wardrobe.max` (20) for Pip (`settings.pip_wardrobe`) and each character (`oc_wardrobe_<id>`), stored as
  `{ v: 1, outfits }`. An outfit holds **only** clothes, a hat and accessories (the schema is strict), never face,
  hair, body or species: wearing one is `wearOutfit(look, outfit)` in `look.ts`, which replaces those three fields
  and nothing else. Names are checked like other text, and `SCHOOL_NAME` refuses a school's name. A uniform
  (`uniform: true`) may only use `wardrobe.uniform` pieces and has nowhere to put text (no names, crests or badges).
- **Routine** (`settings.pip_routine`, `{ v: 1, on, schoolDays, schoolStart, schoolEnd, school, home, bedtime, pyjamas,
  weekend[], holidays[{ name, from, to, outfits[] }], bankHolidays{ region, outfits[] }, seasonal{ summer, winter },
  override{ outfit, date } }`). Hers to edit; the parent can read it.
- **Today's outfit**: `todaysOutfit(now, tz, routine, outfitIds, bankHolidayDates, quietStart)`, pure, in the family's
  time zone. Order: today's override (until midnight), bedtime pyjamas (from quiet hours' start until 06:00, if
  chosen), a term holiday, a bank holiday, the weekend (one outfit a day in turn: `days since 1970 mod n`), school
  hours (from an hour before the start until the end), after school. Summer (June to August) and winter (December
  to February) variants replace the home and weekend outfits. Missing outfits are skipped. The result is in
  `/api/state` as `outfit` and mentioned lightly in the prompt.
- **Bank holidays**: `https://www.gov.uk/bank-holidays.json`, fetched by the server with a plain GET (no cookies, no
  data) at most once a day, cached in `settings.bank_holidays`; on failure the cache (or nothing) is used.
- **The change**: `changeOutfit(look)` plays the wardrobe and "poof" (about 2.6 s): a wardrobe pops in behind, its
  doors open, Pip turns and rummages, two or three clothes fly out, a cloud of puffs and sparkles grows over Pip
  (the look swaps under it at 1.75 s), it clears and Pip spins. The puffs and the clothes are two `THREE.Points`
  (one draw each); the wardrobe is merged. Still or reduced motion just changes the look. The live header picture
  plays it when today's outfit changes while she's looking, or once the next time she opens Kith (it remembers
  the last outfit she saw in `localStorage`).

## Activities ("doing")

- **List** (`catalogue.activities`, 34): version 1's `none study art writing cocoa sleepy` first, then `reading laptop
  tablet sketchpad notebook flashcards handheld music guitar ukulele keyboard singing dancing baking gardening yoga
  skipping football blocks knitting stargazing napping waking idea potion spell map packing`. Each has a `name`, the
  `status` words shown under Pip's name ("baking something") and an optional `hobby`. `catalogue.hobbies` (music,
  games, cooking, gardening, sport, magic, books, art, crafts, stars, adventure) are what she can pick for Pip
  (`look.hobbies`).
- **Drawing** (`client/src/pip3d/activities.js`): `buildActivity` makes small toon props (scaled 1.3, held ones 1.35)
  in their own nodes, marked `userData.actProps`: one in the body's space, one on each hand pivot (so held props move
  with the hands) and one on the head (headphones). Each node merges into one mesh and one outline (about two draws
  each), and is never merged away into the body. The blob has no hands: it holds the same prop sets in front of it
  (`BLOB_ACTIVITY` maps the version 1 chibi-only activities to the nearest set). Version 1's own props, the easel and
  the bed are marked too. `actor.activityCheck()` lists each prop node with its meshes, whether it's drawn and
  whether it's in the camera's view, for automated checks. With an activity on, head-and-shoulders pictures (the
  header) frame down to the hands so the held prop shows. `poseFor(activity, t)` gives arm targets, head turns, a bob, a sway and sometimes a mouth shape;
  the engine eases towards them. Effects reuse the pooled sprites (notes, Zs, sparkles, a lightbulb). A gesture
  interrupts any activity, and talking makes Pip look up. A new activity's props appear in a small puff (the
  wardrobe's pooled points). Loops run at the idle rate and the stage still sleeps after the quiet time.
- **Mapping** (`server/src/pip/activity.ts`, pure, shared with the app): quiet hours → `sleepy`; resting → `napping`;
  a desk job → by kind (`story adventure notes timeline` → `notebook`, `comic sketch poster card palette` →
  `sketchpad`, `map` → `map`, `flashcards` → `flashcards`, `playlist` → `music`, anything else → `laptop`; a magical
  title → `potion` or `spell`, chosen by a hash of kind and title); browsing → `tablet`; music on her Mac → `music`
  (or `dancing` one day in three); study → `flashcards`; languages → `reading`; art → `sketchpad`; Low power →
  `napping`; school days from 75 minutes before school → `packing`; 06:00–08:30 → `waking`; 18:00–22:00 → `cocoa`,
  `reading` or `stargazing` (by day); otherwise, one ten-minute slot in three, one of her hobbies' activities;
  else `none`. The server's answer (with `why`) is in `/api/state` as `activity`; the app adds music and the screen
  she's on (`client/src/lib/activity.ts`) and the header's live picture does it.
