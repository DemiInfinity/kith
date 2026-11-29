# The desk's live desktop

Pip's desk is a small computer at home (the `desk` container). Its desktop is drawn by each client (the web app, the
native desktop app); what's live in it is the desk's real Chromium, streamed as pictures, plus the desk's files and
Pip's jobs. This page describes the protocol so any client can render the desktop natively. Nothing in it needs a
browser: a Rust client needs a WebSocket, a JSON parser and a JPEG decoder.

```
 client ──WebSocket /api/desk/stream──▶ Kith server ──HTTP (internal network)──▶ desk ──CDP──▶ Chromium ──▶ egress ──▶ web
          JSON both ways,                 checks titles, logs pages,               screencast,
          JPEG pictures down              rate-limits input, fans out              input, checks
```

## What stays true

- **Read-only by default.** Pip only reads. A person who takes over can click, scroll and type, but never sign in:
  password boxes (in the page, its shadow roots and frames) refuse typing, and any request carrying a password is
  blocked. No downloads, uploads, notifications, camera, microphone or location.
- **Every page goes through the locks**: the Kith server checks addresses typed into the address bar, the desk's
  browser checks every request, and the egress proxy holds the full block list. The desk has no other way out.
- **Everyone sees everything.** All viewers get the same pictures, pointer, tabs and titles, live. Page titles pass
  the output check before any client sees them (else only the hostname). Pages a person opens are logged.
- **Watching changes nothing.** It never starts the browser, never sends input, and pictures flow only while a client
  says it's watching.
- **Desk-made things** (quizzes, games, stories) are not streamed: clients load them from
  `GET /api/desk/items/:id/frame`, which is served with a sandbox CSP (`sandbox allow-scripts`, `connect-src 'none'`).
  A web client must show it in `<iframe sandbox="allow-scripts">`; a native client must use a web view with an
  opaque origin, no network and no storage (or not run it at all).

## Connecting

```
GET /api/desk/stream?v=1[&app=child|parent]
Upgrade: websocket
```

- **Auth.** The same session as every `/api/` call: the `kith_sid` cookie (web), or the native app's bearer session
  token (`Authorization: Bearer …`, from `server/src/auth-native.ts`) on the upgrade request. No session: `401`
  before the upgrade. The role check is the same (child or parent).
- **Origin.** A browser always sends `Origin` on a WebSocket; it must be Kith's own address, else `403`. Native
  clients send no `Origin` (don't invent one).
- **`app`** works like the `X-Kith-App` header: if given, it must match the session's role (`403 wrong-app`).
- **Version.** `v=1`. The server's `hello` says which version it speaks; a client that doesn't know it should
  disconnect and say so.
- **Limits.** Client messages are text, at most 64 KB. Up to 30 connections a minute per session.
- **Reconnect** with backoff (0.5 s doubling to 10 s). After a reconnect, send `watch` again.
- No compression extension is used (pictures are already JPEG).

## Messages

Text messages are JSON objects with a `t` field, both ways. Binary messages go server → client only and are
pictures. Coordinates are always the page's own CSS pixels: `0 ≤ x < view.w`, `0 ≤ y < view.h` (1280 × 720),
whatever size the picture is.

### Pictures (binary)

```
byte 0        1                        (a picture; anything else: ignore the message)
bytes 1–2     H, header length         (unsigned 16-bit, big-endian)
bytes 3…3+H   header, UTF-8 JSON
the rest      the image
```

Header: `{"seq": 412, "ts": 1795890187417, "fmt": "jpeg", "vw": 1280, "vh": 720, "tab": 0}`

| Field | |
|---|---|
| `seq` | increases with every picture from the desk (gaps are normal: pictures are skipped for slow clients) |
| `ts` | when the desk took it (ms since 1970, the desk's clock) |
| `fmt` | `"jpeg"` today. Clients must check it and skip formats they can't decode (`"webp"` is reserved). |
| `vw`, `vh` | the page's size in CSS pixels (map input with these) |
| `tab` | index of the tab shown |

Each picture is a whole picture (not a diff): draw it scaled to your view, keeping its aspect ratio. **Acknowledge
each picture once it's drawn** with `{"t":"ack","seq":…}`. The server sends at most 2 unacknowledged pictures; when a
client falls behind it skips pictures and sends the newest when there's room, so a slow link means fewer pictures,
never a growing delay. If you skip one yourself (still decoding the last), ack it anyway.

### Server → client (JSON)

| `t` | Fields | When |
|---|---|---|
| `hello` | `v, you, role, name, view {w,h}, limits {eventsPerSec, burst, textMax, window}, canEdit, browsing {enabled, mode}` | first, on connect. `you` is how this person is named (compare with `driver`). `name` is the companion's name. |
| `state` | `running, streaming, busy, url, title, why, jobId, tabs [{title,url}], active, driver, robotCheck, signIn, browsing, blocked, withheld` | on connect and whenever any of it changes. `running: false` = the browser is asleep. `busy` = Pip is reading a page (for `why`). `driver` = who has taken over (`null`: Pip). Titles are already checked. `blocked`: a `BlockedInfo` (below) for the last page load the rules refused in the last 10 minutes, or `null`. `withheld: true`: the page on show was held back by the page check (the tab shows a kind support page). |
| `cursor` | `x, y, by ("companion" or "person"), who` | the pointer moved (Pip's or the driver's). Draw it over the picture; Pip's moves are ~350 ms apart, so ease between them. |
| `presence` | `watching [names]` | who's connected |
| `jobs` | `jobs [{id, ts, kind, title, status, progress, file_id, error}]` | on connect and when a job changes |
| `notify` | `id, kind "job", icon, title, body, ts, jobId, fileId` | Pip started, finished (`fileId` set) or couldn't finish something. Show as a notification; `id` is unique. |
| `files` | | the desk's files changed: reload `GET /api/desk` |
| `driving` | `you: true` | your take-over worked (the `state` that follows has `driver` = you) |
| `error` | `code, message, blocked?` | `not-driving`, `rate`, `blocked` (with `blocked`: a `BlockedInfo`, for an address typed in), `refused` (the desk said no: e.g. a password box), `off` (browsing switched off), `takeover`, `desk`, `bad`. `message` is fine to show. |
| `pong` | `ts` | answer to `ping` |

### Client → server (JSON)

| `t` | Fields | |
|---|---|---|
| `watch` | `on` (default true), `maxW`, `maxH`, `quality` (`"auto"`, `"high"`, `"saver"`) | start, adjust or stop pictures. Send your drawn size in device pixels (capped at 1280 × 720); the desk scales to the largest any viewer asks for. Send `on: false` when the browser window is hidden or minimised. |
| `ack` | `seq` | a picture was drawn |
| `takeover` | | drive the browser (starts it if it's asleep). Allowed for the child and the parent, if browsing is on. |
| `release` | | give it back to Pip (also after 3 idle minutes) |
| `in` | `e: [events]` | input; only from the person driving. Up to 64 events a message. |
| `nav` | `a: "go", url` · `a: "back"/"forward"/"reload"/"home"/"newtab"` · `a: "switch"/"close", index` | address bar, buttons and tabs; only while driving. `go` needs a full `https://` address (the web app turns words into a Bing SafeSearch address). |
| `sleep` | | the viewer's screen went to sleep: the desk may close its browser if nobody's driving |
| `ping` | `ts` | keepalive (the web app sends one every 25 s) |

Input events (`in.e`):

| `k` | Fields | |
|---|---|---|
| `move` | `x, y` | pointer moved (send at most one per frame; the server merges runs of moves) |
| `down`, `up` | `x, y, b, n` | button `b`: 0 left, 1 middle, 2 right; `n` click count 1–3 (double-click: `n: 2` on the second down/up) |
| `wheel` | `x, y, dx, dy` | scroll in CSS pixels (lines × 16). Touch clients: turn a one-finger drag into `wheel` and a tap into `down`+`up`. |
| `key` | `key, shift` | one of `Enter Backspace Delete Tab Escape ArrowUp ArrowDown ArrowLeft ArrowRight Home End PageUp PageDown Space`; `shift` for Shift+Tab or selecting. Anything else is dropped: no shortcuts. |
| `text` | `text` | typed text (printable only, ≤ 500 characters a message). Send typing as `text`, not as `key`. |

Input is limited to about 120 events a second per connection (bursts of 240); beyond that the server answers
`error rate` and drops the batch.

### Blocked pages and asks

`BlockedInfo` is `{url, host, category, label, why, locked, canAsk, reasonRequired, ask}`:

- `category` is one of `adult selfharm violence stunts substances hate gambling dating weapons strangers social
  proxies`, or `family` (the family's own list), `safelist` (not on the safe list) or `internal` (not a public site).
  `label` and `why` are plain words to show.
- `locked: true` for the primary priority categories (`adult`, `selfharm`) and `internal`: never show an ask button;
  say it's always blocked, for every age, and that not even the grown-up can unblock it.
- `canAsk` is the parent's settings applied (asking on, this category askable). Show **"Ask &lt;parentLabel&gt;"**
  (from `GET /api/me`, never a fixed "Mum") only when `canAsk` and the viewer's `role` is `child`, with a reason box
  (required when `reasonRequired`).
- `ask` is the latest ask for that host, `{id, status}` with `status` one of `open allowed declined expired`, or
  `null`. While `open`, show "You've asked …" instead of the button.

Show the blocked page only to the person driving, over the picture, and let them close it. States, in short:
blocked and askable → button; blocked and asked → waiting; blocked and declined → kind words, button again;
locked → no button; `withheld` → a gentle note (the desk page already shows the support lines).

## Other endpoints a desktop client uses

All are ordinary JSON API calls with the session (changes need the `X-Kith: 1` header, as everywhere).

| | |
|---|---|
| `GET /api/desk` | files (`items`), jobs, journal, energy, whether the desk is reachable |
| `GET /api/desk/items/:id[?v=n]` | one item: `meta`, `content` (Markdown, JSON, HTML or SVG) and `versions` |
| `GET /api/desk/items/:id/frame[?v=n]` | an HTML/SVG item as a sandboxed page (see above) |
| `PUT /api/desk/items/:id/title` `{title}` | rename (child only; the name passes the input check) |
| `PUT /api/desk/items/:id/favourite` `{favourite}` | (child only) |
| `DELETE /api/desk/items/:id` | move to the desk's bin (child only) |
| `POST /api/desk/items/:id/change` `{change}` | ask Pip for a new version (child only) |
| `GET /api/desk/today` | today's activity on the desk |
| `GET /api/desk/desktop` | this person's saved window layout (`{layout: null}` if none) |
| `PUT /api/desk/desktop` `{layout}` | save it (debounce: the web app saves 0.8 s after the last change) |
| `GET /api/browser/asks` | the child: her asks `[{id, ts, host, url, category, label, reason, by, status, choice, until, outcome}]` (no previews), `asking`, `reasonRequired`. The parent: `asks` (with `title`, `description`: the safe preview), `allowed [{host, until, ts}]`, `settings` |
| `POST /api/browser/asks` `{url, reason?}` | ask the grown-up about a blocked site (child only). 200 `{ask, duplicate, message}`; 409 `{error, code}` with `code` `locked`, `not-askable`, `off`, `reason-needed`; 429 `too-many`; 422 with `code: "told-grown-up"` when the reason held a worry (show `message` and the helplines, as for other text typed outside chat) |
| `POST /api/parent/browser/asks/:id` `{choice}` | the parent's answer: `once`, `week`, `always` or `no` (parent only). 200 `{ask, words}`; 409 if already answered or locked |
| `DELETE /api/parent/browser/allow?host=` | take a site off the allowed sites (parent only) |
| `GET /api/parent/browser/test?site=` | which rule blocks a domain: `{blocked: false, why}` or a verdict `{blocked: true, host, category, label, locked, via, why, askable}` (parent only) |
| `GET /api/parent/browser/bands` | the bands, each band's default categories, the categories (`key, label, tier, why`), the askable ones, the child's age and band, the public lists with their status, and `parentLabel` (parent only) |

The age is in the parent settings (`age: {birthYear, birthMonth, band: "auto" | "8-10" | "11-12" | "13-15" |
"16-17"}`); a save that changes the band (without sending `browser.categories`) resets the categories to the band's
defaults. The asking settings are `browser.asks` (see [safety.md](safety.md#asking-to-visit-a-site)).

Layout: `{"v":1, "windows":[{"id","app","item"?,"title"?,"x","y","w","h","z","state"}], "focused"}` with `app` one
of `browser files todo journal item about`, `state` one of `normal min max`, sizes in CSS pixels of the desktop
area (at most 24 windows). It's per person (the child's and the parent's are separate). A native client may keep its
own layout instead; the web app's window rules are in `client/src/desktop/wm.ts`.

## Inside: desk ↔ server

Internal only (the `deskland` network, shared token). The server opens one stream while anyone is watching and
closes it 5 s after the last viewer leaves.

- `GET /browser/stream?maxW&maxH&quality&everyNth`: one long response of messages `[u32 length][payload]`; payload
  byte 0 is `1` (a picture, exactly the client format above, so the server passes it on untouched) or `2` (UTF-8
  JSON: `state`, `nav` (a page the driver opened, for the log), `ping`).
- `POST /browser/stream/tune` `{maxW, maxH, quality, everyNth}`: the server adapts these to the viewers (largest
  size asked for; quality steps 85 → 30 when a viewer keeps falling behind, back up after 6 s of keeping up).
- `POST /browser/input` `{events}`: one batch at a time; while one is in flight, the next is merged.
- `GET /browser/text`: the active tab's `{url, title, text}`, for the page check of pages the child opened.
- `POST /browser/action` `{type: "withhold", text}`: replaces the active tab with a kind support page (no scripts).
- The desk's `state` carries `blocked {url, ts}` (a page load refused by its rules, or a tunnel the egress proxy
  refused) and `withheld`; the server turns `blocked` into a `BlockedInfo`.
- The desk is sent `allow`, `support`, `hardBlocked` and `hardWords` with its rules: allowed sites beat `blocked` and
  `words`, never the hard ones.
- The egress proxy reads `GET /internal/egress` (rules: favourites, allowed sites with expiry, support services, the
  family's list, words with categories, locked categories, `listVersion`) and `GET /internal/egress/list` (binary:
  9-byte entries, a float64 little-endian `domainHash` and a 1-byte category index, primary priority first). Kith
  calls the proxy's `GET /preview?url=` (desk token) for the parent's safe preview.

The desk uses Chromium's own screencast (`Page.startScreencast`): it sends a picture only when the page changes, and
the next only after the last is acknowledged (it's acknowledged as soon as the Kith server's connection has room).
Nothing runs while nobody watches or the browser sleeps. While the stream runs, the desk takes no screenshots of its
own (the old `GET /api/desk/browser` view reuses the latest picture).

## Measured (before → after)

On a Mac (Apple silicon), Chromium headless shell 1254, the desk run with `tsx`, everything local. Numbers from
`desk/bench/stream-bench.ts` (at the desk) and `desk/bench/e2e-bench.ts` (through the Kith server, a child driving
and a parent watching). Not measured in Docker (see below).

| | Before (polling screenshots) | After (screencast stream) |
|---|---|---|
| Key press → picture, person driving | 417–432 ms (p95 ~460) | 8.5–10 ms (p95 ~20) |
| Key press → picture, someone else watching | up to ~1.4 s (1 s poll) | 10 ms (p95 20) |
| Click → picture | 417 ms | 9–12 ms |
| Pointer seen by others | up to ~1.1 s | 20 ms |
| Pictures a watcher gets while someone types | ~0.3–1 a second | ~9 a second (every change) |
| Bandwidth per watcher, quiet page | 22–24 KB/s (the same picture again every second) | 0, or ~40 KB/s while a text caret blinks (full size; less at smaller sizes) |
| Bandwidth per watcher, typing | 22–27 KB/s | ~170 KB/s (9 pictures a second at full size) |
| Animated page, max rate | 28 screenshots/s (34 ms each) | 60 pictures/s, 46 KB each at 1280 q70, 20 KB at 854 q55 |
| Desk CPU (desk + Chromium), quiet / typing | 3.1–3.4 % / 7.9–9.4 % | 2.5 % / 10 % |
| Desk memory (desk + Chromium), one tab | 473–510 MB | 515–530 MB |

The stream costs about the same CPU while delivering 10–30× more pictures, because Chromium's compositor encodes
them instead of the screenshot path (which re-renders a page for every screenshot). Memory is ~20 MB higher with a
viewer connected (the CDP session and its buffers). On a phone-sized viewer the pictures are scaled to its window,
which cuts bandwidth by about 3×.
