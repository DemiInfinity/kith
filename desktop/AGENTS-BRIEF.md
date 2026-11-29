The brief for anyone (person or agent) building a feature area of the desktop app. docs/desktop.md has the
full picture; this is the short version.

The goal is a 1:1 native port of the web client (client/src): every screen, flow, setting, piece of copy,
empty state, error message and safety flow, looking and behaving the same (layout, plum/lilac theme,
Fraunces/Nunito, icons), in Rust + Slint with no web view. Phone-only behaviour is skipped, saying so.

How a feature is built (follow app/src/features/chat.rs and ui/screens/chat.slint):
1. Routes and shapes: desktop/core/src/api/<area>.rs. Typed serde structs (#[serde(default)] on
   everything a server might omit) and one function per route, taking &Client. Unit-test parsing with
   the server's real JSON shapes (read server/src for them).
2. State that's more than a few fields: a plain struct/reducer in kith-core (tested), held on the UI thread.
3. The screen: ui/screens/<area>.slint, its own `export global <Area>Store` (already exported from
   app.slint), properties Rust sets and callbacks Rust answers. No network in .slint files. Shared
   components are in ui/components/ (bits.slint, button.slint, sheet.slint, markdown.slint,
   pip-face.slint); add new shared ones in new files rather than changing existing ones.
4. Wiring: app/src/features/<area>.rs: `wire` connects callbacks once; `signed_in` loads data. Requests
   go through `ctx.api(job, then)` (worker thread, result back on the UI thread; a 401 signs out by
   itself). Errors the screen can't show itself: `features::shell::toast` / `show_error`.
5. Copy: take the words from the web file exactly, wrapped in @tr("…").
6. Markdown anywhere (Pip's words, desk items): md::rows(text) → MarkdownView. Never render HTML.
7. Accessibility: every control is focusable with Tab and has a label (accessible-label), live regions
   for things that change, Theme.reduce-motion respected for any animation.

Safety rules that must hold (docs/safety.md): "told your grown-up" answers (ApiError.told) open the
Grown-up? sheet with Pip's words, never a red error; Grown-up? stays one tap away; photos only when
me.uploads.images is true; links open in the browser only if http/https/mailto; no remote images loaded;
HTML from the desk never runs in this process.

Checks before you hand back: `cargo build`, `cargo test`, `cargo clippy --all-targets -- -D warnings`
(in desktop/), `node desktop/tools/parity.mjs` then `--check` (update your area's items in
desktop/parity.json: done / todo, add finer items for what you built or left), and side-by-side
screenshots: run a server (below), `npm run build -w client` once, then
`node desktop/tools/web-shot.mjs http://127.0.0.1:<port> <dir>/web /path=name …` and
`desktop/tools/drive.sh <dir>/desktop "server=http://127.0.0.1:<port>;signin=dev;wait=3;go=<section>;shot=name"`
and `python3 desktop/tools/side_by_side.py web.png desktop.png out.png`. Fix differences you can see.

Server for testing (pick your own free port and data folder; bind to 127.0.0.1; stop it when done):
`cd server && env -u ANTHROPIC_API_KEY HOST=127.0.0.1 PORT=<port> KITH_DATA_DIR=<scratch dir> KITH_DEV_LOGIN=true KITH_DESK_TOKEN=x KITH_LLM=claude-cli npx tsx src/index.ts`
(node_modules resolve from the main checkout above the worktree). To drive the app to your screen, add
steps to app/src/devdrive.rs if `go=`/`shot=`/`say=` aren't enough. Each run opens a window on the
user's screen: keep runs short and let drive.sh quit the app.

Don't edit client/, client/src/pip3d, desk/ or server/ (other people work there). Avoid shared files
(app.slint, features/mod.rs, shell.rs, core/src/types.rs, components) unless you must; if you must,
keep the change small and say so in your report. Commit on your branch with messages ending
"Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>". Never push.
