# Kith in React Native

Kith is moving to React Native on every device: a real desktop app with native views (no web view showing the server's
pages) and real phone apps. This page covers how it's laid out, how the native apps sign in, what works today, and the
plan for the rest. The web app (`client/`) and the Tauri Mac app (`mac/`) keep working, unchanged, until each part has
moved over.

## Versions (checked November 2026)

| | Version | Notes |
| --- | --- | --- |
| React Native (core) | 0.88.1 | Latest stable. |
| Expo SDK | 58 (`expo@58.1.0`) | React Native 0.88.1, React 19.3.0. SDK 58 came out on 29 September 2026. |
| react-native-macos | 0.83.0 | Latest (30 September 2026). Built on React Native 0.83.10, React 19.2.0. It trails core by about five minor versions, as it always has. |
| react-native-windows | 0.85.2 | Not used yet (Kith has no Windows app). It fits the same layout if one is wanted. |
| react-native-test-app | 5.4.17 | Supports react-native-macos only up to 0.81, so it isn't used (see below). |

Sources: the npm registry (`npm view <package> version`, `dist-tags`, and `expo/bundledNativeModules.json` for each
SDK), [Expo's changelog](https://expo.dev/changelog), [React Native's releases](https://reactnative.dev/releases/overview)
and [react-native-macos on GitHub](https://github.com/microsoft/react-native-macos).

## The layout, and why

```
packages/core     plain TypeScript, no dependencies: API client, the server's shapes, native sign-in,
                  server address rules, chat state, the Markdown hook. A root npm workspace.
packages/ui       React Native views shared by both apps: sign-in, chat, the desktop and phone shells.
                  No dependencies of its own; each app typechecks and bundles it against its own React Native.
apps/desktop      react-native-macos 0.83 (React 19.2.0). Its own node_modules and package-lock.json.
                  macos/ is the Xcode project; macos/KithNative/ is Kith's own native module.
apps/mobile       Expo SDK 58 (React Native 0.88, React 19.3.0). Its own node_modules and package-lock.json.
apps/shared-metro.js   Metro set-up both apps use (packages/ from source, one React per bundle).
client/           the web app, now importing its API client and shapes from @kith/core.
```

**Two apps, not one.** Expo and react-native-macos can't share one app today. Expo's modules only partly support macOS,
the Expo CLI doesn't build for it, and react-native-macos is on React Native 0.83 while Expo SDK 58 is on 0.88. A
React Native app has exactly one React Native version, so the desktop app and the phone app are separate apps sharing
code. Pinning the phone app to Expo SDK 55 (the last one on 0.83) would line the versions up, but it would leave the
phone app on an SDK that's falling out of support, and the App Store's Xcode requirements move on every year. The phone
app should track Expo; the desktop app should track react-native-macos.

**Why apps/\* aren't root workspaces.** Two React Native versions and two React versions (19.2.0 on the desktop,
19.3.0 on the phone, ^19.3.1 in the web client) don't hoist into one `node_modules`. React Native also checks that React
is exactly the version its renderer was built with. Keeping each app's install separate means:

- `npm ci` at the root (and the server's Docker build) never downloads React Native, Expo or CocoaPods' inputs;
- each app gets exactly the React it needs;
- root `npm test` and `npm run typecheck` are unaffected. `npm run typecheck:native` at the root typechecks both apps
  (after `npm install` in each).

**Why packages/ui has no dependencies.** It's typechecked twice, once against each app's React Native, so anything
that works on one but not the other shows up straight away. That already caught two: `StyleSheet.absoluteFillObject`
is gone in React Native 0.88, and its `ScrollView` ref type changed. Both are fixed in a way that works on both.

**Metro.** `apps/shared-metro.js` watches `packages/` and resolves every bare import made from a shared package as if
it were made from inside the app. So `react` in `packages/ui` is always the app's own React, never the web client's at
the repo root. (Expo's `tsconfigPaths` is switched off in `apps/mobile/app.json`, so the TypeScript `paths` used for
typechecking don't steer Metro.)

**react-native-macos's project.** `apps/desktop/macos/` came from react-native-macos's own generator
(`local-cli/generate-macos.js`, run with the name Kith). Changes from the template: bundle id `app.kith.desktop`, the
SwiftUI window set up like the Tauri app (1500×920 to start, at least 1100 wide, hidden title bar on Kith's hearth
background), the template's `AppDelegate.init` fixed (it called `super.init()` before setting its stored properties,
which Swift doesn't allow), App Transport Security narrowed from "anything over http" to `NSAllowsLocalNetworking`
(https anywhere, http only at home, the same rule as `normalizeServer()`), and the `KithNative` pod added. The
template also leaves an unused `Kith-iOS` target in the project; the Podfile and the scheme only build `Kith-macOS`.

## Signing in from a native app

The web app uses OpenID Connect with an HttpOnly cookie. A native app has no cookie jar shared with the browser where
the person signs in, and Pocket ID's passkeys only work in a real browser. So the native apps use the handoff the
installed web apps already use (see `server/src/auth.ts` and docs/macos.md, "Signing in"), with a PKCE-style secret and
a bearer token. The server side is `server/src/auth-native.ts`; the app side is `packages/core/src/nativeAuth.ts`.

1. The app makes a random 32-byte verifier and sends only its SHA-256 (the challenge):
   `POST /auth/native/start {app, device, challenge}` → `{id, code, loginPath, callbackScheme, expiresIn}`.
2. The app opens `<server>/auth/login?handoff=<id>` in the system's sign-in sheet (`ASWebAuthenticationSession` on the
   Mac and iPhone, a Custom Tab on Android), and shows the 4-digit code.
3. The person signs in with Pocket ID, then sees **"Finish signing in?"** with the same code, and presses Yes (or No).
   This is the same confirm page as the web apps', so the trick of getting a family member to finish someone else's
   sign-in is stopped the same way.
4. The sheet is sent to `kith://signin?result=done` (`kith-parent://` for Kith Parent), which closes it. The server
   picks the scheme from the app hint and never takes an address from the client, so it can't be an open redirect.
   There's nothing secret in that address: another app claiming the scheme learns nothing.
5. The app collects its session with the verifier: `POST /auth/native/token {id, verifier}` →
   `{token, role, expiresAt}`. The token goes in the Keychain (the Android Keystore on Android) and on every request as
   `Authorization: Bearer <token>`.

What makes it safe:

- **The verifier never travels until step 5**, and then only in the app's own HTTPS request body, never in a URL. A
  handoff id from a log or history is no use without it. A wrong verifier doesn't use the handoff up.
- **Native and web handoffs are kept apart.** A native one can't be collected as a cookie (`/auth/handoff/:id`), and a
  web one can't be turned into a bearer token.
- **A bearer session is an ordinary session row:** 30 days for the child, 7 for a parent, still checked against the
  configured people on every request, ended by `/auth/logout` (with the bearer) and by Sign out everywhere. X-Kith is
  still required on changes and X-Kith-App is still enforced.
- **The web flow is unchanged.** The cookie works exactly as before. A request that sends an `Authorization` header is
  judged on it alone (a malformed or unknown one is no session, never a fall back to the cookie). A web page can't add
  that header to a cross-site request without CORS, which Kith never allows. The native routes also need `X-Kith: 1`,
  which a cross-site page can't send without a preflight.
- **The confirm page's CSP** allows its form to finish on the app's own scheme (`form-action 'self' kith:`), only for a
  native handoff, because `form-action` also covers the redirect after the post.
- **Dev sign-in** (`POST /auth/native/dev`) is off unless `KITH_DEV_LOGIN=true`, like `/auth/dev`.

Tests: `server/test/nativeauth.test.ts`, against a stand-in OIDC provider: the whole flow for both apps, wrong
verifiers, the two kinds of handoff kept apart, No, expiry, the CSP, dev sign-in, and bearer sessions on the API
(X-Kith, the app hint, sign out, sign out everywhere, no fall back to the cookie, rate-limit keys).

Not covered yet: Google connect still finishes in a browser with the web session's cookie (`/auth/google/callback`).
In the native apps it'll use the same pattern (an auth session started with the bearer token, finishing on the app's
scheme); until then it's done from the web app.

## What works today (the first slice)

Both apps run the same shared app (`packages/ui/src/KithApp.tsx`), with their own platform pieces:

- **Server address:** the first screen asks for it, with the Tauri start page's rule (https anywhere, plain http only
  on this computer or the home network), checks it really is a Kith server (`/api/public/signin`), and saves it. A
  build can have a server baked in (`KithServer` in the desktop app's Info.plist), and then it's locked to it, like the
  child's Tauri app.
- **Sign in:** as above, with the code shown in the app. On a test server with dev sign-in on, "Try as the child".
- **Chat:** the main thread's messages, the composer, Pip "thinking" while the turn is on its way, Markdown replies
  (bold, italic, code, lists, headings; never links), friendly errors with what you typed put back. `/api/chat` answers
  once the whole turn is done (both safety checks included); it doesn't stream, so neither do the apps.
- **"Grown-up?"** is always there (sidebar, tab bar), with the helplines from `/api/me`, and opens by itself when a turn
  asks for it. No native screen where she can chat ships without it.
- **Desktop layout** (docs/macos.md): the sidebar with Pip, its mood, the energy bar and the sections (Chat is live; the
  rest say "coming soon"), chat in the middle, and the desk panel on the right showing what the desk is doing.
- **Phone layout:** Pip in the header, chat, the tab bar.
- **Signed out elsewhere** (a 401): the app forgets the token and goes back to sign-in with a kind note.
- **Kith Parent** signs in, then says the parent view is still in the web app.

Platform pieces:

- **Desktop** (`apps/desktop/src/platform.ts`, `apps/desktop/macos/KithNative/KithNative.m`): the Keychain (the
  data-protection keychain when the app is signed with a Developer ID, the login keychain for ad hoc builds),
  `SecRandomCopyBytes`, `ASWebAuthenticationSession` (sharing the browser's session, so a passkey sign-in to Pocket ID
  carries over), and the build's constants.
- **Phone** (`apps/mobile/src/platform.ts`): expo-secure-store (this device only, after first unlock), expo-crypto,
  expo-web-browser's `openAuthSessionAsync`.

## Verified

- Root `npm test` (packages/core, server, desk, egress, client, connect) and `npm run typecheck` pass. The client still
  builds (`npm run build -w client`).
- `server/test/nativeauth.test.ts` (10 tests) passes alongside every existing auth test.
- `packages/core` has its own tests: SHA-256 and base64url against `node:crypto` and the RFC 7636 example, the server
  address rules, the API client's headers and errors, the native sign-in client, the chat reducer, the Markdown parser.
- Both apps typecheck with packages/ui and packages/core included (`npm run typecheck:native`).
- Both apps bundle: `react-native bundle --platform macos` for the desktop app (one React, 19.2.0, in the bundle), and
  `expo export` for iOS and Android (Hermes bytecode).
- `KithNative.m` compiles (`clang -fsyntax-only`, ARC, macOS 14 SDK from Xcode 27.2) against react-native-macos 0.83's
  headers.
- End to end against a real dev server: through `@kith/core` exactly as the apps use it, dev sign-in with a bearer
  token, `/api/me`, a chat turn, `/api/messages`, sign out, then a 401.

**Not verified yet:** the desktop app hasn't been built and run, because this Mac has Xcode but no CocoaPods, and
`pod install` is needed first. The phone app hasn't been run on a simulator or device. The first thing to do on a Mac
with CocoaPods:

```bash
cd apps/desktop
npm install
npm run pods                 # pod install in macos/
npm start                    # Metro, in one terminal
npm run macos                # builds Kith-macOS and opens it
```

and for the phone:

```bash
cd apps/mobile
npm install
npx expo run:ios             # or run:android; a development build, since it has its own URL scheme
```

## The migration plan

Each phase ends with something a family can use, and nothing is taken away from the web app or the Tauri app until its
replacement is better.

### Phase 1: the foundation (done)

The packages, the two apps, native sign-in, the first slice above, these docs.

### Phase 2: everything she does in chat, and the look

- Side chats (`/api/threads`), the docked list on the desktop and the drawer on the phone; language side chats.
- The cards under replies: Pip's changes (with Undo), Google confirms, desk jobs started, characters made.
- Voice in chat: Pip speaks a reply (`/api/voice/tts`); dictation (`/api/voice/stt`). On iPhone and Mac, `AVAudioPlayer`
  and `AVAudioEngine` in a small module; Expo's `expo-audio` on the phone.
- The 2D avatar: `client/src/components/Avatar.tsx` is SVG, so it ports to `react-native-svg` almost line for line.
- Fonts: Fraunces, Nunito and Caveat as app assets (`expo-font` on the phone, the app bundle on the Mac).
- The WorrySheet: `@kith/core` already parses "told your grown-up"; the native sheet is the HelpSheet plus Pip's words.
- Notifications on the phone: Expo push (APNs and FCM) needs a server change, a second push channel beside web push
  (`server/src/checkins/push.ts`), sending to native tokens. Same choices and quiet hours as today.

### Phase 3: the Mac's own features (replacing the Rust)

Each Rust module in `mac/src-tauri/src/` becomes a native module in `apps/desktop/macos/`, in Swift (with a small
Objective-C shim for React Native's macros, or a TurboModule once the app moves to the new architecture). The server
side (`server/src/native.ts`) stays the same: it's already an API, so the new modules call it with the bearer token.

| Today (Rust) | In the React Native app |
| --- | --- |
| `notify.rs`, `who.rs`: the notification inbox, checked every 30 seconds even with the window closed | `UNUserNotificationCenter` from Swift, and a timer in the app delegate that polls `/api/native/inbox` with the token from the Keychain, so it works with no window. The same 5-a-minute gathering. |
| `eventkit.rs`: Calendar & Reminders (sharing, choosing what Pip sees, the native Add / Not now prompt) | `EventKit` from Swift. The prompt stays native (`NSAlert`), so the page can never skip it. |
| `files.rs`: documents to text (PDFKit, `textutil`) | The same in Swift; `NSOpenPanel` and drag and drop onto the window. |
| `music.rs`: is Apple Music or Spotify playing | `NSAppleScript` / Scripting Bridge in Swift, with the same Automation prompt, only while the window is open. |
| `kokoro.rs`, `voice.rs`: Kokoro-82M on-device voice | Its own module wrapping the same ONNX model (ONNX Runtime's Swift package, or Core ML once converted), with the same pinned revision and SHA-256 checks, and the same "too slow, back to the home voice" rule. The biggest single piece of work in this phase. |
| `mini.rs`: the mini call window | A second `NSPanel` (always on top, all spaces) hosting a second React Native root view (`Kith` registers a `MiniCall` component). |
| Global shortcut ⌃⌥Space | `NSEvent.addGlobalMonitorForEvents`, or a Carbon `RegisterEventHotKey` for the real thing, in Swift. |
| Menu bar (closing the window keeps Kith running) | `NSStatusItem` in the app delegate; `applicationShouldTerminateAfterLastWindowClosed` returns false. |
| `signin.rs`, `net.rs` | Already replaced: `ASWebAuthenticationSession` in `KithNative`, and `fetch`. |
| `updater.rs`: Tauri's updater with a minisign key | See "Updates" below. |

Voice calls (Talk) come in this phase too, with the microphone in Swift (`AVAudioEngine`) feeding the same
voice-activity detection the web app uses (`client/src/lib/vad.ts` is plain TypeScript and can move to
`@kith/core`).

### Phase 3, also: the desk

The desk panel and screen (`client/src/screens/Desk.tsx`, `DeskComputer.tsx`) show desk items, which can be HTML that
Pip made, in sandboxed iframes (`sandbox="allow-scripts"`, served from `/api/desk/items/:id/frame` with its own CSP).
A native app has no iframe. Options, in order of preference:

1. **Markdown, SVG and JSON items render natively:** Markdown through `@kith/core`'s parser (the same hook chat uses),
   SVG with `react-native-svg`, JSON as the views each kind needs (flashcards, timetables). Most desk items are these.
2. **HTML items in an isolated, locked-down `WKWebView`**, used only as a viewer for that one item. It isn't the app
   showing the server's pages: it's an ephemeral `WKWebsiteDataStore`, no cookies, no bridge to the app (no message
   handlers), JavaScript allowed only inside it, navigation and network blocked except the item's own frame URL (a
   `WKContentRuleList` and `decidePolicyFor` refusing everything else), the same CSP the server sends today. On the
   phone, `react-native-webview` with `incognito`, `originWhitelist` set to the frame's origin, and no
   `onMessage`. This keeps the safety the sandboxed iframe gives now. The frame needs the bearer token, so it gets a
   short-lived, single-item URL token from a new endpoint rather than the session itself.
3. **The desk's live browser** (`DeskComputer`) is a picture stream already; it renders as images (or a video view) with
   the same controls.

### Phase 4: the 3D Pip and the makers

`client/src/pip3d/` is three.js (`engine.js`, about 1,100 lines, plus the maker). The plan is to keep the engine and
change only what it draws on:

- **Phone:** `expo-gl` gives a WebGL context; three.js runs on it unchanged (`expo-three`'s renderer, or a
  `THREE.WebGLRenderer` with the GL context passed in). `@react-three/fiber/native` (v9) is an option for new scenes,
  but the engine is imperative and works as it is, so it's wrapped, not rewritten. Thumbnails (`thumbs.ts`) use
  `GLView.takeSnapshotAsync` instead of a canvas.
- **Mac:** react-native-macos has no `expo-gl`. The options are a small native view hosting a `CAMetalLayer` with
  three.js's WebGPU renderer through a JavaScript-to-Metal bridge (heavy), or, more practically, **the same isolated
  viewer as desk HTML**: a locked-down `WKWebView` that runs only the bundled 3D engine (a local file in the app, never
  the server), takes the look as JSON over a one-way channel, and has no network at all. This is a rendering surface,
  not a web app: no server pages, no cookies, no navigation. It's the recommended path until a native GL view exists for
  react-native-macos; revisit when one does (react-native-skia's 3D work or a react-native-wgpu macOS port).
- The 2D fallback (phase 2's SVG avatar) is used wherever the 3D isn't ready, as on the web today.
- `Look`, `Sheet`, `Character` and `Described` move into `@kith/core` with `pip3d/look.ts` in this phase (they're still
  in `client/src/api.ts` because they carry the 3D look type).

### Phase 5: everything else, then Kith Parent

Study, Languages, Stories, Art, the OC workshop, My Pip, Settings, Personality, Remembers, Shared, Notifications, Help
Centre, then the parent view (`Parent.tsx`, the biggest screen). Kith Parent is a second build of each app (its own
bundle id and `KithApp` = `parent`, as the Tauri apps are), so a parent never signs into the child's app.

### Updates

The Tauri app updates itself with Tauri's updater (minisign-signed `latest.json`). Another piece of work is defining a
home-server update feed (docs/updates.md). For the native apps:

- **Mac:** [Sparkle](https://sparkle-project.org) 2 is the standard for apps outside the App Store: an appcast feed
  (which the home-server feed can serve), EdDSA-signed updates (Sparkle's own key, like Tauri's minisign key today), and
  a Developer ID signature plus notarisation, which Sparkle needs for a smooth update. The JavaScript bundle ships
  inside the app, so a JS change is an app update; no over-the-air JS updates for the child's app, so what runs is
  always what was signed.
- **Phone:** the App Store and Google Play (or TestFlight and internal testing for a family build). EAS Update could
  push JS changes over the air, but for the same reason it stays off for the child's app.

### Retiring the Tauri app and the PWA

- **The Tauri app** can go when the React Native desktop app has: chat, side chats and voice (phase 2), notifications,
  Calendar & Reminders, documents, the mini call, the shortcut, the menu bar and Kokoro (phase 3), the desk (phase 3),
  and updates through Sparkle. Then a last Tauri update points people at the new app; the bundle ids differ
  (`app.kith.mac` vs `app.kith.desktop`), so macOS's privacy permissions (Calendar, Microphone, Automation) are asked
  again once. Using `app.kith.mac` for the new app instead would keep them, but only if it's signed by the same team;
  decide before the first public build.
- **The PWA** (the web app on a Home Screen) can go when the phone apps reach phase 5 and native push works. **The web
  app itself stays**: it's what a browser shows, it's the fallback when an app is out of date, and the parent view
  lives there until phase 5.
- The server keeps the cookie flow and the web handoff for as long as the web app exists. The native routes are
  additive.

## Known risks

- **react-native-macos lags core** (0.83 vs 0.88 today) and has a small team. Shared views must stick to what both
  versions have; typechecking against both catches the API differences, but not behaviour differences, so test on both.
- **No macOS build has been run yet** (no CocoaPods on the machine this was set up on). The template needed a Swift fix,
  so there may be more to adjust on the first `pod install` and build.
- **Old architecture on the Mac.** The macOS Podfile builds the old architecture unless `RCT_NEW_ARCH_ENABLED=1`.
  KithNative is a classic bridge module, which works either way through the interop layer. Moving to TurboModules is
  worth doing before phase 3's larger modules.
- **3D on the Mac** has no native GL path in react-native-macos; the isolated viewer is a compromise that has to be
  locked down carefully (no network, no bridge, bundled code only).
- **Desk HTML** keeps needing a web view. The isolation described above has to be reviewed as carefully as the
  sandboxed iframe was; until then, HTML items stay web-only.
- **Keychain on ad hoc builds**: the login keychain's access list is tied to the app's signature, which changes with each
  ad hoc build, so macOS may ask "Kith wants to use your keychain" after an update. A Developer ID signature fixes it
  (the data-protection keychain is used automatically then).
- **Custom URL schemes** can be claimed by another app. Here that only closes a sheet early; nothing secret is in the
  callback, and the verifier is what collects the session.
- **Android and plain http**: Android blocks cleartext traffic by default. A home server on plain http needs
  `usesCleartextTraffic` (expo-build-properties) limited to private addresses with a network security config.
- **Two React versions** across the apps (19.2.0 and 19.3.0) and a third in the web client. The shared views avoid
  anything newer than 19.2.
- **Fonts, motion and accessibility** need a pass of their own: the web app's reduced-motion, focus and VoiceOver
  behaviour doesn't come for free.
