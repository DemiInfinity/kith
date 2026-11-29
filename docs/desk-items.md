# Desk items

Everything Pip makes on its desk is an item: a kind (what it is), a format (how it's stored) and
its content. Since November 2026 the interactive kinds are **structured**: Pip writes only their
content, as JSON, and the apps draw them with rules fixed in code. Nothing an item holds ever runs,
on the web or in the desktop app, and the desktop app has no web view at all.

## The kinds

| Kind | Icon | Format before | Format now | What the content holds |
| --- | --- | --- | --- | --- |
| story | 📖 | md | md | the story (1–3 chapters) |
| notes | 📝 | md | md | notes or cue cards |
| playlist | 🎵 | md | md | a list of songs and why |
| sketch | ✏️ | svg | svg | one drawing |
| map | 🗺️ | svg | svg | one illustrated map |
| quiz | ✅ | html | **json** | questions, choices, the answer, explanations |
| flashcards | 🗂️ | html | **json** | front and back |
| timer | ⏱️ | html | **json** | focus/break phases, rounds, a tip |
| timeline | 📜 | html | **json** | events in order |
| slides | 🖼️ | html | **json** | title, Markdown body and an optional drawing per slide |
| adventure | 🧭 | html | **json** | branching nodes |
| comic | 💬 | html | **json** | panels: a drawing, a caption, speech bubbles |
| poster | 🪧 | html | **json** | headline, tagline, body, points, a drawing |
| card | 💌 | html | **json** | front, a drawing, the message inside, who it's from |
| palette | 🎨 | html | **json** | named swatches with hex codes |
| game | 🎮 | html | **json** | one of five game templates and its content |

## The structured format

Every structured item is stored as `{"type": <kind>, "v": 1, …}`. The schema is defined once in
`server/src/desk/items.ts` (it builds both the JSON schema Pip fills through structured outputs and
the zod parser), read by `client/src/lib/deskItems.ts` (TypeScript) and
`desktop/core/src/desk_items.rs` (serde). Text fields are plain text; `body`, `text` and `message`
may hold Markdown; `svg` fields hold one drawing or `""`.

| type | fields (caps) |
| --- | --- |
| quiz | `intro` (400), `questions[]` (30): `q` (300), `choices[]` (2–6, 160 each), `answer` (index from 0), `explain` (500) |
| flashcards | `cards[]` (60): `front` (300), `back` (600) |
| timer | `phases[]` (8): `label` (60), `minutes` (1–90), `kind` (`focus` or `break`); `rounds` (1–8); `tip` (300) |
| timeline | `events[]` (40): `when` (60), `what` (200), `detail` (600) |
| slides | `slides[]` (30): `title` (120), `body` (Markdown, 4000), `svg` (20 000) |
| adventure | `start` (a node id); `nodes[]` (40): `id` (40), `text` (Markdown), `choices[]` (4): `label`, `to` (a node id). A node with no choices is an ending. |
| comic | `panels[]` (12): `svg`, `caption` (300), `bubbles[]` (4): `who` (40), `text` (240) |
| poster | `headline` (120), `tagline` (200), `body` (Markdown), `points[]` (8 × 200), `svg` |
| card | `front` (160), `svg`, `message` (Markdown), `from` (80) |
| palette | `swatches[]` (2–16): `name` (60), `hex` (`#RRGGBB`), `note` (200) |
| game | `template`, `intro` (400), and the template's list (the others are empty): see below |

Longer text is cut and extra entries dropped. Then whatever can't work is dropped (a question
whose answer isn't one of its choices, a choice leading to a node that isn't there, a colour that
isn't a hex code), and an item with nothing usable left fails kindly ("It came back without any
questions.") instead of being kept.

### Game templates

The rules of each game are fixed in code; the item is only its content.

| template | content | how it plays |
| --- | --- | --- |
| memory | `pairs[]` (3–10): `a`, `b` | match the two halves of each pair on face-down tiles |
| wordsearch | `words[]` (3–12 letters, up to 12), `hint`; `grid` (made by the server, not Pip) | tap a word's first letter, then its last |
| wordguess | `words[]`: `word` (letters and spaces), `hint` | guess letter by letter, 6 wrong tries |
| sort | `buckets[]` (2–4): `name`, `items[]` | put each item in its group |
| truefalse | `statements[]`: `text`, `answer`, `explain` | true or false, with the reason |

The word search grid is placed by `wordSearch` in `items.ts` (across, down or diagonally, the
rest random letters); words that don't fit are left out.

## Making them

`Studio.make` (server/src/desk/studio.ts) asks for the kind's schema with structured outputs, with
the house rules (`JSON_RULES`: content only, no HTML, CSS or scripts, drawings without scripts or
external references) and a guide to what goes where (`GUIDE`). The answer goes through
`parseOut` (the caps above), then **the same safety check as before** (`checkOutputAll`, desk
bucket): the title, the summary and every string in the item (drawings through `visibleText`),
with one retry giving the reason. Changing a structured item ("make it harder") asks for the whole
item again in the same schema. Google Drive copies get a Sheet for quizzes, flashcards and
timelines and Slides for decks, from the structured rows.

Drawings inside items are kept only when they are a plain `<svg>` with nothing that can run or
reach out (`cleanSvg`: no script, `foreignObject`, `image`, handlers, `javascript:`, `@import`,
external `href`/`src`/`url()`); the desktop app checks them again with `desk_svg::clean`.

## Drawing them

Both apps run the same state machine per kind: `start(data)`, `act(state, action, now)` and
`view(state, now)`, which gives a list of blocks (`title`, `big`, `text`, `muted`, `good`, `bad`,
`mono`, `md`, `svg`, `progress`, `swatch`, `bubble`, `event`, `buttons`). The words, the order and
the button states are the same in both, and `desktop/core/fixtures/desk_items.json` holds them to
it: 35 scripts of taps, each with the blocks they must give, run by both
`client/test/deskItems.test.ts` and `desk_items.rs`'s tests.

- **Web**: `DeskItemView` (client/src/components) draws the blocks in the desk's house style (the
  dark plum the HTML items had), with native buttons (Tab, Enter and Space work) and ← → for slides.
  Drawings are `<img src="data:image/svg+xml…">`, which never runs a script or loads anything. There
  is no iframe for these items. We chose drawing them in React over making HTML from the JSON on the
  server because it removes the iframe and its scripts entirely, and because one set of rules in two
  languages, held together by a shared fixture, is how the desktop app stays 1:1 anyway.
- **Desktop**: `desk-item.slint` draws the same blocks (`ItemBlocks`); `features/desk.rs` keeps a
  `Play` per item window, sends each tap to it and redraws. A running timer ticks by itself.

## HTML items from before

Items made before this change stay HTML, keep their format and keep working on the web exactly as
before (the sandboxed `/api/desk/items/:id/frame`, `SANDBOX_CSP`), and changing one changes it as
HTML. A realistic desk made before the change has 6–10 of them (everything that wasn't a story,
notes, playlist, sketch or map).

The desktop app never shows them in a web view. It shows a card: the icon, title and kind, "This
one opens in Kith on the web", **Open on the web** (the default browser at `<server>/desk?item=<id>`,
which opens that item on Kith's own desk) and the page's readable text (`desk_items::html_text`:
between the tags, with scripts, styles, drawings and comments dropped). For a kind that is
structured now there is **Remake for this app** (`POST /api/desk/items/:id/remake`): Pip makes it
again as a new structured item from the old one's visible text, using the desk's energy like
anything else, only from her tap; the old one stays.
