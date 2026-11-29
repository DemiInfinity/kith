# App updates from home

Kith's desktop apps update from the family's **own Kith server**, not from a public cloud. A grown-up uploads a signed
build in the parent view, the server keeps it, and the apps pick it up from there. The web app links to the same
build for anyone who hasn't installed the app yet.

The server **never signs anything**. Every build is signed on the computer that builds it, with the family's update
key, and checked twice against that key's public half: by the server when it's uploaded (anything that doesn't verify
is refused) and by the app before it installs. A manifest or build changed on the way, or on the server, can't be
installed.

- Server: `server/src/routes-updates.ts` (routes), `server/src/updates/store.ts` (the store), `server/src/updates/minisign.ts`
  (signature checks), `server/src/updates/cli.ts` with `scripts/publish-update.mjs` (the shell helper).
- Web: `client/src/components/AppUpdates.tsx` (parent view › App updates, and the Get the app / Update available banner).
- Mac app: `mac/src-tauri/src/updater.rs` ([macos.md › Updates](macos.md#updates)).
- Desktop app: `desktop/core/src/updates.rs`, `install.rs`, `desktop/app/src/features/updates.rs` (§7).

## 1. The update key (once)

Tauri's own key (minisign, Ed25519), separate from any Apple certificate:

```bash
cargo tauri signer generate -w ~/.tauri/kith.key
```

It asks for a password. Keep `~/.tauri/kith.key` and its password out of the repo and backed up (a password manager):
**without the private key no installed copy will accept another update**, and anyone who has it can make one, so never
share it and never put it on the server. The public key (printed, and in `~/.tauri/kith.key.pub`) goes in two places:

- `mac/kith.config.json`: `"updatePublicKey": "dW50cnVzdGVkIGNvbW1lbnQ6…"` (baked into the apps; this also turns their
  updater on);
- the server's `.env`: `KITH_UPDATE_PUBLIC_KEY=dW50cnVzdGVkIGNvbW1lbnQ6…` (uploads are refused until it's set).

Optional: `KITH_UPDATE_MAX_MB` (largest upload, default 400) and `KITH_UPDATES_DIR` (default `<data>/updates`, so
`/data/updates` in Docker; it's inside the data volume and counts towards Kith's disk budget).

## 2. Build

```bash
export TAURI_SIGNING_PRIVATE_KEY="$HOME/.tauri/kith.key"
read -s TAURI_SIGNING_PRIVATE_KEY_PASSWORD; export TAURI_SIGNING_PRIVATE_KEY_PASSWORD
mac/build-all.sh
```

Bump the version first (`mac/src-tauri/tauri.conf.json` and `Cargo.toml`): the server only takes a build that's newer
than every build already there for that app and platform. `mac/dist` then has, for each app:

| File | What |
| --- | --- |
| `Kith.app.tar.gz` / `Kith-Parent.app.tar.gz` | the update archive (the `.app`, tarred and gzipped) |
| `….app.tar.gz.sig` | its signature |
| `Kith.update.tar` / `Kith-Parent.update.tar` | both in one file, for the upload |

## 3. Upload (the usual way)

Parent view › Settings › **App updates**: choose the app (Kith, Kith Parent, or the new desktop app, `desktop`), the platform and
processor (the Mac builds are **universal**: one build for Apple silicon and Intel), the version, and what's new; then
the `.update.tar`, or the `.app.tar.gz` and its `.sig`. The server checks:

- the app, platform, processor and version (like `1.2.3`, newer than what's there for that platform);
- the file type from its first bytes (a Mac build for Kith or Kith Parent must be the `.app.tar.gz`; other apps may use
  `.zip`/`.dmg` on a Mac, `.msi`/`.exe`/`.zip` on Windows, AppImage or `.tar.gz` on Linux) and its size;
- the signature, against `KITH_UPDATE_PUBLIC_KEY`.

Then it stores it and makes it **current** (handed out). The apps offer it within a day.

The same section lists every uploaded version: **Make current** (or **Roll back to this** for an older one), **Delete**
(not the current one), and what each app last reported (per platform, with when). "Last reported" comes from the apps'
update checks, which aren't signed in, so treat it as a guide rather than proof.

**Rolling back** makes an older build current. Apps already on a newer version are offered the older one at their next
check (it's still checked against the family's key). Uploading again needs a version higher than any already there.

### From a shell

`scripts/publish-update.mjs` does the same checks and writes the same store, for when the server's folder is at hand:

```bash
node scripts/publish-update.mjs --mac --version 0.5.0 --notes "What's new" --dir /path/to/data/updates
node scripts/publish-update.mjs --app child --target darwin --arch universal --version 0.5.0 \
  --file mac/dist/Kith.app.tar.gz --dir /path/to/data/updates
node scripts/publish-update.mjs --app child --list --dir …
node scripts/publish-update.mjs --app child --current 0.4.1 --dir …     # roll back
```

The `.sig` next to `--file` is used (or `--sig`). The key comes from `--pubkey`, `--pubkey-file`,
`KITH_UPDATE_PUBLIC_KEY`, or `updatePublicKey` in `mac/kith.config.json`. With Docker, run it inside the container
against the volume, e.g. `docker compose cp mac/dist/Kith.app.tar.gz kith:/tmp/` (and the `.sig`), then
`docker compose exec kith node dist/updates/cli.js --app child --version 0.5.0 --file /tmp/Kith.app.tar.gz`.

## 4. The feed (for any client)

No sign-in (apps check before anyone has signed in); rate-limited per address. `app` is `child`, `parent`,
`desktop` (the native desktop app), `desktop-parent`, or another id like them (`[a-z][a-z0-9-]*`); `target` is `darwin`, `windows` or `linux`; `arch` is
`aarch64`, `x86_64`, `i686` or `armv7` (Tauri's names).

### `GET /api/public/updates/:app/:target/:arch/latest.json?current=1.2.3`

Tauri's dynamic update answer for one platform:

```json
{
  "version": "0.5.0",
  "notes": "What's new",
  "pub_date": "2026-11-28T18:03:05Z",
  "url": "https://ai.example.com/api/public/updates/child/files/0.5.0/darwin-universal/Kith.app.tar.gz",
  "signature": "dW50cnVzdGVkIGNvbW1lbnQ6…",
  "sha256": "9f2c…",
  "size": 12345678
}
```

- **204 No Content**: nothing to do (nothing published for that platform, or `current` is already the current build).
- With `current` newer than the current build (the parent rolled back), the answer also has `"rollback": true`. A
  client should install it only if it trusts this feed to roll back (Kith's apps do, from their home server only).
- Without `current`, the current build is always returned and the client compares versions itself.
- `current` is also kept as what that app last reported on that platform (shown to the parent).
- `url` is built from the address the request came to, so it works on the LAN and through the public address alike.

### `GET /api/public/updates/:app/latest.json`

The current build for every platform, in Tauri's static format (`{version, notes, pub_date, platforms: {"darwin-aarch64":
{url, signature, sha256, size}, …}}`); 404 when nothing's published. The web app's banner uses this.

### `GET /api/public/updates/:app/files/:version/:slot/:file`

A build or its `.sig`, exactly as uploaded. `slot` is `<target>-<arch>`, or `darwin-universal`. Files never change once
stored, so they're sent with `Cache-Control: immutable`; `HEAD` works. Every path part is checked against a strict
pattern, and only plain files inside the store are served (no symlinks, no `..`, no dotfiles, not `index.json`).

### Signatures

`signature` is the `.sig` file's contents: base64 of minisign's signature file:

```
untrusted comment: signature from tauri secret key
<base64: "ED" + key id (8 bytes) + Ed25519 signature (64)>
trusted comment: timestamp:1795888430	file:Kith.app.tar.gz
<base64: Ed25519 signature of (the 64-byte signature + the trusted comment)>
```

`ED` means the signature is over the file's **BLAKE2b-512** hash (`Ed`, legacy, is over the file itself). The public
key is base64 of `untrusted comment: …\n<base64: "Ed" + key id (8) + Ed25519 public key (32)>`. To verify: the key ids
match, the Ed25519 signature checks over the hash, and the global signature checks over signature + trusted comment.
`server/src/updates/minisign.ts` is a short, dependency-free reference.

## 5. The web app

Signed in on a computer's browser, a small **Get Kith for Mac** banner (Kith Parent for grown-ups) links to the current
build for that computer, from `/api/public/updates/<app>/latest.json`; it can be hidden, until the next version. On a
Mac the download is the `.app.tar.gz`: open it and drag the app to Applications (and, until there's a Developer ID,
Open Anyway once; see [macos.md › Install](macos.md#install)). Inside the Mac app the banner says **Update available**
when home has a newer version than the app (the app tells the page its version), and points to Check for Updates.

## 6. The Mac apps (Tauri)

See [macos.md › Updates](macos.md#updates). They read
`<server>/api/public/updates/<child|parent>/{{target}}/{{arch}}/latest.json?current={{current_version}}`, derived from
the server address, with `updatePublicKey` baked in: https, or http only to a private/LAN address, signature always
checked. A minute after starting, daily, every few minutes after a failed check, and from the menu; Install / Later,
or quietly on quit.

## 7. The native desktop app (`desktop/`)

The Rust + Slint app ([desktop.md](desktop.md)) has its own updater against the same feed and the same key, in
`desktop/core/src/updates.rs` and `install.rs` (logic, tested) and `desktop/app/src/features/updates.rs` (when, and
Install / Later). Sparkle's appcast was the other option, but it would need a second key format and an XML feed; the
JSON feed keeps one key for everything. App id `desktop` (Kith), `desktop-parent` (Kith Parent, when it's built).

1. **The public key is baked in** at build time: `KITH_UPDATE_PUBLIC_KEY=<the updatePublicKey string>`
   `desktop/tools/bundle.sh`. No key, no updater (the app logs "off: this build has no update key" with `KITH_DEBUG`).
   A key is never taken from the server or the feed.
2. **The feed comes from the server address** the app is set up for:
   `<server>/api/public/updates/desktop/darwin/<aarch64|x86_64>/latest.json?current=<its version>`. https, or `http://`
   only for this Mac or the home network (the same rule as the server address, `desktop/core/src/server.rs`).
3. **When:** a minute after launch, then daily (wall-clock, so a Mac that slept checks when it wakes), every five
   minutes after a failed check until one succeeds, and when asked (Settings › Check for updates). 204 is "up to date".
   A 200 is offered if its `version` is newer, or if `rollback` is true (from the home feed only).
4. **Download** `url` only if it's on the home server's own origin (no redirects are followed), check `size` and
   `sha256` when given, then **verify the minisign signature** (§4 › Signatures) against the baked-in key with
   `minisign-verify`. Prehashed (`ED`) only; legacy signatures are refused. Nothing is unpacked or run before every
   check passes.
5. **Ask** "A new Kith is ready: Install / Later". Install unpacks the `.app.tar.gz` into a staging folder next to the
   app (the tar crate refuses paths that climb out), checks there's exactly one `.app` whose `CFBundleIdentifier` is
   this app's and whose `CFBundleShortVersionString` is the promised version, renames the running app aside, renames
   the new one into place (putting the old one back if that fails), removes the old copy, starts the new one and quits.
   Our own download carries no quarantine flag, so there's nothing to strip. With "install updates when quitting" on,
   Later keeps the verified download and it goes in as Kith quits.
6. **Upload:** build with `desktop/tools/bundle.sh` (universal: `KITH_UNIVERSAL=1`), tar the app
   (`tar -czf Kith.app.tar.gz Kith.app` in `desktop/dist`, which the script does when `KITH_UPDATE_PRIVATE_KEY` is
   set), sign it with `cargo tauri signer sign -k ~/.tauri/kith.key Kith.app.tar.gz` (or `minisign -S`, prehashed), and
   upload as app `desktop`, platform Mac, universal: `node scripts/publish-update.mjs --app desktop --target darwin
   --arch universal --version 0.2.0 --file desktop/dist/Kith.app.tar.gz --dir …`. (The web app's App updates page
   still offers the old `rn-desktop` id; see desktop.md › Open questions.)
7. The app shows no web pages, so there's no page to tell its version to; the web app's "Get the app" banner reads
   `/api/public/updates/desktop/latest.json` once that page offers it.

## Notes

- **Downgrades** are only possible to a build the family signed. Over plain http on the LAN, someone on the network
  could replay an older signed build with `rollback`; use https (Caddy with a local certificate, or your public
  address) if that matters.
- The feed and downloads need no sign-in by design: builds aren't secret, and the apps must update before anyone signs
  in. Uploading, choosing the current version and deleting are parent-only, need the `X-Kith` header like every
  change, and are rate-limited.
- Old versions stay until the parent deletes them (each Mac build is tens of MB).
