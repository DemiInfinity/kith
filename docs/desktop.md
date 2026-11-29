# The desktop app (native Rust + Slint)

`desktop/` is Kith for the desktop: a **native Rust app drawn with [Slint](https://slint.dev), with no web view
showing the server's pages**. It replaces both the Tauri wrapper (`mac/`, which loads the remote web app in a web
view) and the React Native desktop app that was removed before it shipped. Phones keep the web app for now.

The goal is **1:1 parity with the web client** (`client/src`, both the child's and the parent's views): every screen,
flow, setting, piece of copy, empty state, error and safety flow, looking and behaving the same, ported natively.
Where it stands is tracked item by item in [desktop-parity.md](desktop-parity.md) (generated from
`desktop/parity.json`; see [Keeping parity](#keeping-parity)).

## Decisions and versions (checked November 2026)

| What | Choice | Version | Why |
| --- | --- | --- | --- |
| UI toolkit | Slint, winit backend, FemtoVG renderer (OpenGL via Metal's GL layer on macOS) | 1.19.1 | Native, declarative `.slint` files, accessibility through AccessKit (VoiceOver), keyboard focus, StyledText for rich text. Skia renderer is the alternative if we need its extras (inner shadows); wgpu integration (`unstable-wgpu-*` features) is the route for the 3D Pip. |
| HTTP | `ureq` 3 with rustls and the platform verifier (so a home CA in the Keychain is trusted) | 3.5.2 | Blocking and small; every request runs on a worker thread. No redirects followed. |
| Keychain | `security-framework` (generic passwords) | 3.7.0 | The session token lives only there. |
| Sign-in | System browser + the server's PKCE-style native handoff, `kith://signin` registered in Info.plist to bring Kith back | (no crate) | Passkeys work in the real browser. `objc2-authentication-services` 0.3.2 (ASWebAuthenticationSession) is the upgrade path: a sheet that closes itself on `kith://`; it needs a presentation-anchor class written with `objc2::define_class!`. |
| Markdown | `pulldown-cmark`, mapped to Kith's own safe tree | 0.13.6 | Same rules as `client/src/lib/markdown.ts` (below). |
| Update signatures | `minisign-verify` | 0.3.0 | Verifies Tauri/minisign keys and prehashed (`ED`) signatures; legacy signatures refused. |
| Notifications | `mac-notification-sys` | 0.6.15 | Works from a plain binary and a bundle. `objc2-user-notifications` (UNUserNotificationCenter) needs a signed bundle; move to it with Developer ID. `notify-rust` 4.19 wraps the same library. |
| Reduce motion | `objc2-app-kit` (NSWorkspace) | 0.3.2 | Read at start and every 5 seconds. |
| Fonts | Fraunces, Nunito (variable TTFs from Google Fonts, SIL OFL 1.1), bundled in the binary | | The web app's fonts (it uses Fontsource's woff2, which Slint can't load). |

### Licence

Slint is offered under GPLv3, a royalty-free licence (desktop apps, with attribution) or a commercial licence. Kith is
**AGPL-3.0-only**, and the AGPLv3 is compatible with the GPLv3 (GPLv3 §13 / AGPLv3 §13 explicitly allow combining), so
**we use Slint under its GPLv3 option**; the combined app is distributed under the AGPL-3.0 terms with Slint's code
under GPLv3. No attribution badge is required under that option, and nothing changes for the server. The bundled fonts
are OFL (their licence files sit next to them in `desktop/app/fonts/`).

## Architecture

```
desktop/
├─ core/  kith-core: no UI, no platform code, tested anywhere
│   ├─ types.rs        the server's shapes (serde, lenient defaults)
│   ├─ http.rs         the API client: bearer token, X-Kith-App, X-Kith on changes, timeouts, GET retries,
│   │                  no redirects, friendly errors, "told your grown-up" (worry.rs)
│   ├─ api/<area>.rs   one file per feature area: ROUTES (every route the web uses) + typed functions
│   ├─ server.rs       the address rules and the "is this a Kith server?" check
│   ├─ auth.rs         native sign-in: verifier/challenge, start, collect, wait, dev sign-in, sign out
│   ├─ markdown.rs     the safe parser → rows for the UI, and escaped inline markup for StyledText
│   ├─ chat.rs         chat state (a reducer)
│   ├─ inbox.rs        notifications from the server inbox, and the 5-a-minute throttle
│   ├─ updates.rs      the home-server feed, should-offer, download, size/sha256/minisign checks
│   ├─ install.rs      unpack, check bundle id and version, atomic swap
│   └─ strings.rs      words that come from Rust (the .slint files use @tr())
├─ app/   kith-desktop: the window (binary `kith`, bundled as Kith.app)
│   ├─ ui/app.slint            the window: phases (setup, sign-in, wrong app, app) and the three columns
│   ├─ ui/theme.slint          the web's colour tokens, type, radii, reduce-motion
│   ├─ ui/components/          button, bits (cards, fields, toggles, list rows, energy bar, toast,
│   │                          "coming soon"), sheet, markdown view, pip-face (generated from Avatar.tsx)
│   ├─ ui/screens/<area>.slint one per section, each with its own `<Area>Store` global
│   ├─ src/features/<area>.rs  the Rust side of each section (`wire`, `signed_in`)
│   ├─ src/runtime.rs          Ctx: `api(job, then)` on a worker thread, result back on the UI thread
│   ├─ src/services/           the Mac behind traits: SecureStore (Keychain), Notifier, Desktop
│   │                          (browser, clipboard, reduce motion), FilePicker, Calendar, Voice, Music
│   ├─ src/md.rs               Markdown rows → Slint models
│   ├─ src/config.rs           baked-in server/update key, saved settings (atomic writes)
│   └─ src/devdrive.rs         debug builds only: drives the app for screenshots and checks
├─ tools/  bundle.sh (Kith.app), drive.sh, web-shot.mjs, side_by_side.py, parity.mjs
└─ parity.json  the checklist
```

### Module map (feature areas)

| Area | Screen(s) | Rust | Routes | Status |
| --- | --- | --- | --- | --- |
| Shell: setup, sign-in, layout, nav, toasts | `setup`, `signin`, `sidebar`, `app.slint` | `shell.rs`, `setup.rs`, `signin.rs` | `home.rs` | built |
| Chat (the reference) | `chat.slint` | `chat.rs` | `chat.rs` | built (slash commands, uploads, cards to do) |
| Grown-up? | `help.slint` | `help.rs` | `help.rs` | built |
| Desk column | `desk-panel.slint` | `desk_panel.rs` | `desk.rs` | built |
| Notifications | (none) | `inbox.rs` | `mac.rs` | built |
| Updates | `updates.slint` | `updates.rs` | (feed) | built |
| Call Pip | `talk.slint` | `talk.rs` | `voice.rs` | stub |
| Study, Languages, Stories | `study`, `languages`, `stories` | `study.rs`, `languages.rs`, `stories.rs` | same names | stub |
| Create, Art, OC workshop | `create`, `art`, `oc` | `create.rs`, `art.rs`, `oc.rs` | same names | stub |
| My Pip (3D) | `my-pip.slint` | `my_pip.rs` | `profile.rs` | stub |
| The desk (live: profile panel › Desk, Kith Parent's desk) | `desk.slint`, `desk-computer`, `desk-apps`, `desk-make`, `desk-store` | `desk.rs` | `desk.rs` (+ `desk_stream`, `desk_live`, `desk_wm`, `desk_svg`) | built (HTML items: open decision) |
| Settings and its pages | `settings`, `personality`, `memory`, `shared`, `google`, `notifications`, `connectors` | `settings.rs`, `profile.rs` | `settings.rs`, `profile.rs`, `google.rs` | stub |
| Help centre | `help-centre.slint` | `help_centre.rs` | `help.rs` | stub |
| Kith Parent | `parent.slint` | `parent.rs` | `parent.rs` | stub |
| The Mac's own parts | (menus, tray) | `mac.rs`, `services/` | `mac.rs` | to do |

"Built" and "stub" here are the foundation's state; [desktop-parity.md](desktop-parity.md) has the current detail.

### How to add a screen

The chat (`app/src/features/chat.rs`, `ui/screens/chat.slint`) is the worked example. In short (the longer brief is
`desktop/AGENTS-BRIEF.md`):

1. **Routes and shapes** in `core/src/api/<area>.rs`: serde structs with `#[serde(default)]` for anything a server
   might leave out, one function per route taking `&Client`, and tests that parse the server's real JSON.
2. **State** that's more than a few fields: a plain struct or reducer in kith-core, tested there.
3. **The screen** in `ui/screens/<area>.slint` with its own `export global <Area>Store` (exported from `app.slint`):
   properties Rust sets, callbacks Rust answers. No network in `.slint` files. Use the shared components; add new
   shared ones in new files.
4. **Wiring** in `app/src/features/<area>.rs`: `wire` connects the store's callbacks once; `signed_in` loads data.
   Requests go through `ctx.api(job, then)`; a 401 signs out by itself.
5. **Copy** comes from the web file, word for word, wrapped in `@tr("…")` (Slint's gettext-style translation).
6. **Accessibility:** every control focusable with Tab and labelled (`accessible-label`), live regions for what
   changes, `Theme.reduce-motion` respected by every animation.
7. **Parity:** update the area's items in `desktop/parity.json`, run `node desktop/tools/parity.mjs`, and check a
   side-by-side screenshot against the web (below).

## Safety in the app

The server enforces Kith's safety (docs/safety.md); the app must not undo any of it:

- **Markdown** (`core/src/markdown.rs`) follows `client/src/lib/markdown.ts`: raw HTML is shown as text and never
  interpreted; links only for `http`, `https` and `mailto` (control characters and spaces refused); images become
  links and are never fetched; ```` ```md ```` fences are shown verbatim; very long or deeply nested input is cut or
  flattened, never a crash. Inline styling goes to Slint's StyledText as markup that kith-core writes itself with
  every character of the text backslash-escaped, so only Kith's own bold/italic/strike/code/link can take effect (and
  Slint's `<font>`/`<u>` tags can't be smuggled in). Links are checked again before `open` gets them.
- **Grown-up?** is one tap away (sidebar, and the chat's own button), opens by itself when a turn says `openHelp`, and
  a 422 "told your grown-up" opens it with Pip's words and the helplines, never a red error.
- **Photos** only when `/api/me` says `uploads.images`; documents are text only.
- **HTML from the desk** never runs in this process (see [The desk](#the-desk)).
- **The session token** is only in the Keychain and in request headers, never logged or written to a file.
- **Sign-in** never takes a redirect from the client; the verifier never appears in a URL.
- **Updates** need the family's minisign signature; nothing is unpacked or run before it checks out.

## Signing in

The server side is `server/src/auth-native.ts`; the app's side is `core/src/auth.rs` and `app/src/features/signin.rs`.

1. The app makes 32 random bytes (the verifier, base64url) and sends only its SHA-256 (the challenge):
   `POST /auth/native/start {app: "child"|"parent", device: "mac", challenge}` → `{id, code, loginPath, callbackScheme}`.
2. It opens `<server><loginPath>` in the default browser and shows the 4-digit `code` big ("Check your browser shows
   this code, then tap Yes there"; VoiceOver reads it digit by digit). She signs in with the provider and taps Yes on
   "Finish signing in?". The browser is sent to `kith://signin?result=…`, which macOS hands to Kith.app (registered
   in Info.plist), bringing it to the front. Nothing secret is in that address.
3. Meanwhile the app asks `POST /auth/native/token {id, verifier}` every 1.5 seconds (longer after network trouble, up
   to 20 seconds, for the handoff's 15 minutes) until it gets `{token, role, expiresAt}`. Cancel stops it.
4. The token goes into the Keychain (service `app.kith.desktop`, account `session:<server>`) and on every request as
   `Authorization: Bearer <token>` with `X-Kith-App: child|parent`. A parent signed into Kith (or the other way round)
   sees the wrong-app screen with "Sign out and switch".

**Dev sign-in:** against a server running with `KITH_DEV_LOGIN=true`, the sign-in screen shows "Try Kith (dev
sign-in)", which calls `POST /auth/native/dev` as this app's own person. The app never turns it on itself.

## Build, sign and run

You need Rust (stable, 1.88 or newer) and Xcode's command line tools.

```bash
cd desktop
cargo run -p kith-desktop                 # a debug build; the window opens on the setup screen
cargo test && cargo clippy --all-targets -- -D warnings
tools/bundle.sh                           # release Kith.app in desktop/dist/ (this Mac's processor)
KITH_UNIVERSAL=1 tools/bundle.sh          # Apple silicon + Intel (rustup target add x86_64-apple-darwin first)
```

- **Baked in at build time:** `KITH_SERVER=https://ai.example.com` locks the build to that server (no "Change
  server"); `KITH_UPDATE_PUBLIC_KEY=<the family's public key>` turns the updater on.
- **Bundle:** `Kith.app`, bundle id `app.kith.desktop`, the Buddy icon, `kith://` registered, the usage strings for
  the microphone, Calendar, Reminders and Apple Events (for the features still to come). About 14 MB.
- **Signing:** ad hoc by default (`codesign --sign -`), like `mac/`. With a Developer ID, set
  `APPLE_SIGNING_IDENTITY` and the script signs with the hardened runtime; notarise the `.app` (or a `.dmg`) with
  `xcrun notarytool submit … --wait` and `xcrun stapler staple`, as in [macos.md](macos.md#signing-and-notarising-developer-id).
- **Settings** live in `~/Library/Application Support/app.kith.desktop/config.json` (`KITH_CONFIG_DIR` overrides it
  for testing). `KITH_DEBUG=1` logs what the updater and drive steps do (never tokens, never URLs with secrets).
- **Kith Parent** for trying things out: `KITH_APP=parent cargo run -p kith-desktop`.

### Running it against a local server, with screenshots

```bash
cd server && env -u ANTHROPIC_API_KEY HOST=127.0.0.1 PORT=8898 KITH_DATA_DIR=/tmp/kith-data \
  KITH_DEV_LOGIN=true KITH_DESK_TOKEN=x KITH_LLM=claude-cli npx tsx src/index.ts
desktop/tools/drive.sh /tmp/shots "server=http://127.0.0.1:8898;signin=dev;wait=3;shot=chat;say=Hi Pip;reply=1;shot=reply"
```

`drive.sh` runs a debug build with `KITH_DEV_DRIVE` (steps: `server=`, `signin=dev`, `say=`, `reply=1`, `go=<section>`,
`help=1`, `threads=1`, `wait=<s>`, `shot=<name>`), which goes through the same callbacks a person's clicks do, and
screenshots the window at each `shot`. The drive code is compiled only into debug builds.

Checked on 28 November 2026 against a local server (Claude through `claude-cli`): setup, dev sign-in, the Keychain,
chat with Pip's real reply (bold and a Wikipedia link drawn from Markdown), Pip is thinking, side chats, the Grown-up?
sheet with the server's helplines, the desk column and the sections.

## Updates

See [updates.md › 7](updates.md#7-the-native-desktop-app-desktop). In short: the app reads
`<server>/api/public/updates/desktop/darwin/<arch>/latest.json?current=<version>` (Kith Parent: `desktop-parent`),
checks a minute after starting, daily, and every few minutes after a failure; downloads only from the home server's
origin; checks size, SHA-256 and the family's minisign signature (mandatory, legacy signatures refused); asks
Install / Later; installs by unpacking next to the app, checking the bundle id and version, swapping atomically and
relaunching. With "install updates when quitting" it goes in as Kith quits.

## Keeping parity

The web client keeps changing, so parity is checked by a script rather than by memory:

- `desktop/parity.json` lists every web feature with its web file(s) and a status (done, stubbed, todo, skip with a
  reason). `node desktop/tools/parity.mjs` regenerates [desktop-parity.md](desktop-parity.md).
- `node desktop/tools/parity.mjs --check` (in CI, the `desktop` job) fails when a web screen, component or
  `desktop/` file (or a lib file that calls the API) isn't named by any item, when an item names a file that's gone,
  when a route the web calls isn't in kith-core's `api/<area>.rs` ROUTES, or when the page is stale. So a new web
  screen or route can't land without the desktop checklist hearing about it.
- **Look:** `node desktop/tools/web-shot.mjs` screenshots the web app (headless Chromium, dev sign-in, 1440×900 at
  2×), `tools/drive.sh` screenshots the desktop app at the same size, and `tools/side_by_side.py` puts them together.
  Do it for every screen you touch.
- **Copy:** take the words from the web file (word for word) into `@tr()`. A later step is to extract the web
  client's strings into a shared catalogue both read; until then, a review of the side-by-side pictures catches drift.
- **The 3D Pip** is checked last, since `client/src/pip3d` is still changing.

## The plan

### Phase 1: the foundation (done)

Setup, sign-in, the shell and every section navigable, the typed API client with every route listed, the chat as
the reference feature, Grown-up?, notifications, the updater, accessibility basics, the parity tooling and CI.

### Phase 2: every web screen (in progress, in parallel by area)

Chat in full (slash commands, uploads, cards, side-chat rename/archive); Study, Languages, Stories; Create, Art and the
OC workshop (interview, sheet and print, relationship web, world map and timeline, version history, moodboard, story
seeds); the Desk; Settings, Edit Pip, Help, the shell's exact look (icons, top bar, the profile panel, the first-run
setup); Kith Parent's whole view (overview, reports, settings, safeguards, connections and the MCP registry, skills,
languages, sign-ins, App updates).

### Phase 3: the Mac's own parts (port the Tauri features)

Reuse the logic in `mac/src-tauri/src/`, without Tauri, behind the traits in `app/src/services/`:

- **Calendar & Reminders** (`eventkit.rs`): objc2-event-kit as today, with the native Add / Not now prompt (an
  `NSAlert` or a Slint sheet) and the same choices and limits.
- **Documents** (`files.rs`): NSOpenPanel (or the `rfd` crate) behind `FilePicker`, PDFKit and `textutil` for the text;
  dropping a file on the window (winit's file-drop events).
- **Pip's voice and calls** (`voice.rs`, `kokoro.rs`): the Kokoro pipeline moves over as it is (ONNX Runtime, the
  checked download); audio in/out with `cpal`; speech to text stays on the server (`/api/voice/stt`).
- **Listening along** (`music.rs`): unchanged logic, polled while the window is open.
- **The mini call window:** a second Slint window, always on top (winit window level), shown when Kith loses focus
  during a call.
- **⌃⌥Space** (global shortcut: the `global-hotkey` crate), **the menu bar item and tray** (Slint 1.17's system tray
  support, or `tray-icon`), and the app menus (Edit, View, Window, Kith › Check for Updates…, Change Server…).
- **Notifications with the window closed:** keep running in the menu bar when the window closes, as `mac/` does.

### The desk

- **md, svg and json items** are drawn natively: Markdown through the same safe renderer; SVG through Slint's resvg
  after stripping scripts, `<image>` and any external reference; JSON as the web shows it.
- **The live desk** (the screencast, pointer, tabs and taking over) uses the WebSocket protocol in
  [desk.md](desk.md): a bearer token on the upgrade, JSON both ways, JPEG frames decoded to images. No web view is
  needed for any of it.
- **HTML items** (quizzes, games, stories Pip makes) are the one hard case: they are pages with scripts. The options,
  for you to choose between:

  | Option | How | For | Against |
  | --- | --- | --- | --- |
  | A. A sandboxed web view in a **separate helper process**, only for these items | A tiny `kith-desk-item` helper (WKWebView) loads `/api/desk/items/:id/frame` content into an opaque origin with no network (`WKContentRuleList` blocking everything, `connect-src 'none'` CSP as the server already sends), no storage, no cookies; the main app shows its window or embeds its picture | Items work exactly as on the web; the main app stays web-view-free; a crash or exploit is contained in the helper | It is still a web engine; one more binary to sign; WebKit sandbox profiles need care |
  | B. **Render natively** | Ask the desk to make items in a declarative format (it already can make md/svg/json), and draw quizzes/flashcards natively | No web engine at all; consistent look | Games and free-form pages can't be expressed; the desk's prompts and the web would need to change |
  | C. **Open in the browser** | The app asks the server for a one-time link to the sandboxed frame and opens the default browser | Simplest; no engine in Kith | Leaves the app; needs a short-lived signed link on the server; the browser isn't sandboxed the way the frame is |
  | D. **Pictures only** | The desk renders a screenshot of the item; the app shows it, interactive only on the web | Safe and simple | Not interactive |

  The foundation does D's honest fallback today: the item's summary with "Open in the web app". A is the closest to
  parity; B is the purest. It's your call.

### The 3D Pip

Today's engine is three.js (`client/src/pip3d`, being improved right now). The port, after it settles:

- **wgpu inside Slint**: Slint 1.19 can render into a wgpu texture (`unstable-wgpu-*` features, with the Skia or
  FemtoVG-on-wgpu renderer) and show it as an `Image`, so the 3D Pip sits in the same layout as everything else.
  The maker's parts (look data, the checked lists in `server/src/pip`) are data, so they port as Rust structs; the
  meshes, materials and the viseme mouth shapes become a small wgpu renderer (glTF via `gltf`, or the same
  procedural geometry the three.js code builds).
- **Bevy** is the heavier alternative: a full engine (animation, PBR) but its own window and event loop, harder to
  embed in Slint.
- Recommended: wgpu in Slint, porting the procedural parts one by one, checked side by side with the web.
  The 2D face (generated from `Avatar.tsx` by `desktop/app/tools/make_pip_face.py`) stays as the fallback and for
  small sizes.

### Kith Parent as a second build

Same code, `which_app()` decides: a bundle with id `app.kith.desktop.parent` (or `KITH_APP=parent` while testing) is
Kith Parent, signs in with `app: "parent"` (the server finishes its sign-in on `kith-parent://`), reads the parent's
notification inbox, shows the parent's view only, and updates from the `desktop-parent` feed. `bundle.sh` will take a
`--parent` switch (name "Kith Parent", the parent icon from `mac/icons-parent/`, that bundle id and URL scheme).

### When `mac/` (Tauri) can be retired

When the parity checklist has no `todo` or `stubbed` items for the child's and parent's views, the Mac's own parts
(phase 3) are done, Kith Parent ships as its own build, the updater has carried at least one real update, and the
family has used it for a couple of weeks. Then: publish the last Tauri update pointing people to the new app (or take
over its bundle id, below), stop building `mac/`, and remove it a release later.

## Open questions

- **Bundle id.** The new app is `app.kith.desktop` for now, so it installs next to the Tauri `app.kith.mac` and both
  can be compared. Taking over `app.kith.mac` later would let the Tauri updater install the new app over the old one
  and keep the Dock, Login Items and notification settings, but macOS asks for the privacy permissions again either
  way (they're tied to the code signature). Decide before the first release to the family.
- **HTML desk items:** options A–D above.
- **ASWebAuthenticationSession** instead of the default browser for sign-in: nicer (a sheet that closes itself) but
  passkeys in it need the app to be associated with the sign-in domain, which needs a Developer ID.
- **The web client's AppUpdates page** offers `rn-desktop` as the app id for "Kith desktop (new)"; it should offer
  `desktop` (the server already knows it). That's a change in `client/`, left to whoever owns it; until then upload
  with `scripts/publish-update.mjs --app desktop`.
