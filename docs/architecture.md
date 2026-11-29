# How Kith fits together

```
 phone / Mac (React PWA)
        │  https, session cookie (HttpOnly), X-Kith header on changes
        ▼
 kith server (Fastify, TypeScript) ── SQLite (/data)
   ├─ sign-in: OpenID Connect (PKCE, state, nonce), configured people only
   ├─ chat turn: safety in → redact → energy → Claude (tools) → safety out → tell first → report
   ├─ budgets: spend ledger (every call costed) → energy (child) / money (parent)
   ├─ connections: parent-approved tools (HA REST, Kin/MCP, Jellyfin, calculator, dictionary, websites)
   ├─ web in chat (parent opt-in): Kith's search + desk reads (block list), or Claude's web search/fetch (safe list)
   ├─ studio: desk jobs (desk budget) ──────────────▶ desk container (internal network, no internet)
   │                                                    └─ read-only Chromium ─▶ egress proxy ─▶ the web, minus the block list
   ├─ voice: Wyoming client ─▶ whisper (speech-to-text), piper (text-to-speech)
   ├─ scheduler: check-ins (web push), journal, weekly summary, retention, report retries
   ├─ remarks: small events from the creative screens → maybe a little comment (local line, or small model + safety out)
   └─ reporters: console, Home Assistant AI board, …
        │
        ▼
 Claude API (server only): Sonnet 5.5 (Full power), Haiku 5.5 (Low power + safety check)
```

## Layout

| Path | What |
|---|---|
| `server/src/companion/` | the chat turn, prompts, memory, built-in tools |
| `server/src/safety/` | fixed rules and the separate safety check |
| `server/src/budget/` | pricing, energy, time zones |
| `server/src/connections/` | parent-approved connections |
| `server/src/desk/` | the Studio, the OC workshop, the desk client |
| `server/src/pip/` | the 3D look (checked lists), the saved Pip and its chat picture, describe-a-look |
| `client/src/pip3d/` | the 3D engine (three.js, loaded only when a 3D stage is shown) and the maker parts |
| `server/src/voice/` | the Wyoming protocol client |
| `server/src/checkins/` | check-in rules and web push |
| `server/src/companion/remarks.ts`, `client/src/lib/remarks.ts` | little comments while she creates: the rules, the client hub and the bubble ([remarks.md](remarks.md)) |
| `server/src/reporting/` | reporters |
| `desk/` | the desk service: file store, safety scan, and the read-only browser (Playwright) |
| `egress/` | the desk browser's only way out: an allow-list proxy, no dependencies |
| `server/src/study/` | GCSE study, the art companion, shared stories |
| `server/src/storage/` | storage backends (Google Drive) |
| `client/` | the React app (Vite), phone and Mac layouts in one |
| `packages/core/` | what every app shares: the API client, the server's shapes, native sign-in, chat state |
| `desktop/` | the native desktop app (Rust + Slint, no web view): see [desktop.md](desktop.md) |
| `server/src/auth-native.ts` | sign-in for the native apps: the handoff with a PKCE-style secret, bearer sessions |
| `client/src/desktop/` | the desk's desktop: window manager, live browser, Files; protocol in [desk.md](desk.md) |
| `desk/src/screencast.ts`, `desk/src/input.ts` | the desk browser's live picture (CDP screencast) and fast input |
| `server/src/desk/stream.ts`, `server/src/routes-desktop.ts` | the live stream hub (`/api/desk/stream`), layouts, renaming |

## Claude API notes

- **SDK:** the official `@anthropic-ai/sdk`, server side only. `server/src/llm.ts` is the only place that talks to it,
  and it records the cost of every call.
- **Chat:**
  - Effort `low`, adaptive thinking (the model default).
  - Prompt caching on the stable part of the system prompt (rules + personality). Memories and the time go in a second,
    uncached block.
  - A capabilities briefing (`companion/briefing.ts`) is built each turn from the real tool list and settings: its
    tools by area, the app's sections and the hard limits ride with the cached safeguards block; what's off right now
    and why (switched off, not linked, not shared, desk energy, quiet hours) goes in the uncached block. The parent
    sees the latest one read-only under Connectors.
- **Operator notes:** per-turn guidance from the safety check, and the "tell them first" instruction, are added as a
  mid-conversation `role: "system"` message after the child's message. The history stays append-only within a turn's
  tool loop.
- **History between turns:** earlier turns are replayed as plain text, without thinking blocks. That's an allowed form
  under the API's history-editing check (dropping all earlier thinking blocks).
- **Little comments** (`companion/remarks.ts`): mostly local lines. A model line is Claude Haiku 5.5 with
  `max_tokens` 80, effort `low`, a JSON schema, and the rules plus her OC index in one cached system block; it's booked
  on the desk's bucket as kind `remark` and goes through the output safety check (silence if it fails).
- **Safety check:** structured outputs (`output_config.format` with a JSON schema) on Claude Haiku 5.5.
- **Desk items:** streamed (`messages.stream(...).finalMessage()`) because they can be long.
- **Web in chat** (`server/src/companion/webTools.ts`, off unless the parent switches it on):
  - Safe-list mode: the server tools `web_search_20250305` and `web_fetch_20250910` with `allowed_domains` from the safe
    list and `max_uses` from the per-reply cap. The basic versions on purpose: called directly by the model (no
    dynamic filtering, so no code execution), and available on both chat models. `pause_turn` is continued by sending
    the paused response back unchanged with the same tools; a turn that mixes them with Kith's tools is continued with
    only the `tool_result` blocks, as usual. A 400 for the web tools on the first call of a turn switches that turn to
    Kith's own tools.
  - Block-list mode (or "Always through the desk browser"): ordinary client tools, `search_web` and `read_web_page`,
    run by the Kith server through `Browser` (safe search, then the desk browser behind the egress proxy, then the
    safety check).
  - Cost: `usage.server_tool_use.web_search_requests` is priced at $10 per 1,000 in `budget/pricing.ts`, and the worst
    case booked before a call includes every search and fetch the tools allow.
  - Citations (`web_search_result_location`) and fetched pages become `sources` in the reply's meta.
- **Refusals:** `stop_reason: "refusal"` is treated as "held back". No server-side fallback to another model is turned
  on: for a child's companion, a decline should stay declined.

## Making the Mac app

See [macos.md](macos.md) for today's Tauri app, and [desktop.md](desktop.md) for the native Rust + Slint app that
replaces it (no web view; it talks to the same API with a bearer session). The client is a plain static build talking to the server over same-origin `/api`, or to
`VITE_KITH_API` when it's wrapped.
