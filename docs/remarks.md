# Little comments while she creates

While the child is busy in the OC workshop, the Pip builder, a map, Study, Art, Stories or Languages, the companion
(always `profile.name`) now and then says something short and warm in a speech bubble from its header picture:
"Ooh, a new tail. Very Luna.", "Mistvale's map is coming on!", "12 cards done. Nice flashcard streak!". This page is
the contract, so the Rust desktop app can do the same (parity). Safety notes are in [safety.md](safety.md).

Code: `server/src/companion/remarks.ts` (the rules), `server/src/routes-pip.ts` (the routes),
`client/src/lib/remarks.ts` (the hub), `client/src/components/RemarkBubble.tsx` (the bubble).

## The client

Each screen reports small, meaningful events to a hub. Never keystrokes, and never anything she typed: only kinds,
ids, a look part's category and numbers.

| Event `kind` | Screen | Fields | When |
|---|---|---|---|
| `oc.created` / `oc.saved` / `oc.renamed` | `oc` | `characterId` | a character saved (new, again, or with a new name) |
| `oc.world` | `oc` | `characterId`, `worldId` | a character added to (or moved into) a world |
| `oc.look` | `oc`, `pip` | `part`, `characterId?` | a part of the look changed (see parts below) |
| `oc.relationship` | `oc` | `characterId` | a character saved with a new relationship |
| `oc.timeline` | `oc` | `worldId` | a new event in a world's timeline |
| `map.pin` / `map.region` / `map.path` / `map.renamed` | `map` | `worldId`, `mapId?` | a new place pinned, region or path drawn, map renamed |
| `study.flashcards` | `study` | `n` (cards), `subjectId?` | every due card done |
| `study.quiz` | `study` | `n` (score), `of` (out of), `subjectId?` | a practice question marked |
| `lang.flashcards` | `languages` | `n` | every due card done |
| `art.piece` | `art` | | a piece logged in the sketchbook |
| `story.chapter` | `stories` | `storyId` | she added a part to a shared story |
| `idle` | any | | five minutes on the page without a tap, click or key, once per visit |

Look parts (categories only): `hair`, `tail`, `ears`, `eyes`, `face`, `outfit`, `hat`, `accessories`, `colours`,
`body`, `sticker`.

The hub:

- batches events per screen (a new screen starts a new batch), keeping the newest 10, and the same event again
  counts once;
- sends a batch 4 s after the last event, or at most 15 s after the first, and never more than once every 20 s;
- sends nothing when her setting is Off, and drops what's waiting when she leaves for chat or a call;
- is only active on the creative and study pages, so the bubble never sits over the chat's messages or composer.

## The server

`POST /api/pip/remark` (the child only; needs the `X-Kith: 1` header like every change; 12 a minute)

```json
{ "screen": "oc", "events": [{ "kind": "oc.look", "part": "tail", "characterId": 12 }] }
```

`screen` is one of `oc`, `pip`, `map`, `study`, `art`, `stories`, `languages`; 1 to 12 events; unknown fields are
refused (400). The answer is usually **204 No Content** (nothing to say). Otherwise **200**:

```json
{ "id": "k3Jd9sA0pQ1x", "text": "Ooh, a new tail. Very Luna.", "mood": "happy", "gesture": "thumbsup" }
```

`mood` is `happy` or `thinking`; `gesture` is one of `nod`, `thumbsup`, `clap`, `cheer`, `think`, `peek` (from the
3D gesture list), or null.

`GET /api/pip/remark/status` (child or parent): `{ "level": "sometimes", "today": 3, "perDay": 8, "gapMinutes": 6 }`.

Her setting is `remarks` on the companion profile (`PUT /api/profile { "remarks": "off" | "sometimes" | "chatty" }`,
the child only). The default is `sometimes` ("Now and then").

### The rules, in order

1. Off → nothing.
2. Quiet hours (the parent's) → nothing.
3. Energy resting → nothing.
4. A chat turn running or queued in any thread → nothing.
5. Today's count at the limit, or the last remark (or model attempt) too recent → nothing.

   | Setting | Gap | Per day | Chance to speak | Share from the model |
   |---|---|---|---|---|
   | Now and then | 2 × `KITH_REMARKS_MIN_GAP_S` (default 6 min) | ⅔ of `KITH_REMARKS_MAX_PER_DAY` (default 8) | 40% | 25% |
   | Chatty | `KITH_REMARKS_MIN_GAP_S` (default 180 s, at least 60) | `KITH_REMARKS_MAX_PER_DAY` (default 12, at most 30) | 70% | 35% |

6. The most worth-a-word event not already commented on today (by topic: e.g. `look:tail:12`, `map.pin:3`). Short
   sessions (fewer than 3 cards) and blank scores don't count. None left → nothing.
7. A roll against the chance (half for idling) → usually nothing.
8. A local line, or (by the model share, when there's an API key and the desk has energy) a model line:
   - **Local:** a fixed template per event, picked deterministically from the topic, the day and the count, filled
     with her OC data (character, world, map, story names; the newest relationship).
   - **Model:** the small model (`KITH_MODEL_LOW`), `max_tokens` 80, a JSON schema `{ text }`, the rules and her OC
     index in a cached system block, the event in plain words; booked on the desk's bucket as kind `remark`.
9. Every line passes the fixed rules (`lineOk`: the output rules, no guilt-trips, no "come and chat", no breaks,
   homework or revision, no romance). A model line also passes the output safety check. Fail, or a check that
   can't run → nothing (no fallback).
10. Said → the count goes up, the topic is noted, and the text is held in memory under its `id` for an hour.

### Ephemeral

Nothing is written to chat history, memory, the weekly summary or reports. The only thing stored is one settings row
(`remarks_day`): the day, the count, the time of the last one and the topic keys (ids and part names, no words).

### Answering

Tapping the bubble opens the main chat with a "Replying to “…”" chip. Its turns send `ctx.remarkId` with
`POST /api/chat`; the server takes the held text once and adds it to that turn's prompt ("She's answering a little
comment you made…"). An unknown or expired id adds nothing.

## The bubble

- Pops from the header picture: beside it on a computer (tail pointing left), under it on a phone (tail pointing
  up), following the picture as it tucks into the bar on scroll. On a page with no picture up there, it carries a
  tiny picture of its own and no tail.
- The picture reacts: the gesture on the live 3D picture when it's showing, and a small bounce of the picture.
- `aria-live="polite"`, never takes focus, a dismiss ×; gone after 7 s, or 3 s after the pointer or focus leaves it.
- Reduced motion: no pop, no bounce, no slide.
