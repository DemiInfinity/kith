# Design for a second child

Kith currently stores one child's data per installation. Introduce a household database for identity and a separate data directory and SQLite database for each child. This lets the current child-specific queries, including full-table retention and scheduled jobs, keep their existing scope. Use an opaque, server-generated child ID for the directory name.

| Owner | Data and decisions |
| --- | --- |
| Household | Sign-in identities, parent permissions, server secrets, provider credentials shared by design, install settings, and the hard monthly spending ceiling |
| Child | Companion profile and age band, chats, memories, studies, Google credentials, site requests and approvals, files, desk cookies, spending allowance, and check-ins |
| Child, visible to an authorized parent | Reports, weekly summaries, pending photos, and site review data |
| Session or device | Upload handles, push subscriptions, native tokens, streams, and the active child selection |

Resolve a child's store from the verified sign-in identity on every request. For a parent, verify the selected child against the household membership before opening a store. Carry that same child ID through background jobs, browser streams, file paths, cached previews and notification delivery. Give each child a separate desk browser context and egress rules. Account for each model call against both the child's allowance and the household ceiling, using an idempotent reservation in the household ledger.

## Upgrade an existing installation

1. Pause writes and scheduled jobs. Back up the database, file volumes and encryption key together.
2. Create a household and a legacy child. Associate existing child data with that child. If more than one child identity previously signed in, ask the parent to identify the owner before enabling sibling access.
3. Preserve record IDs, file references, existing settings and retention deadlines. Move the desk and archive alongside the legacy child's database. Start the second child with an empty store.
4. Record migration progress and verify counts and file checksums before switching the active configuration. On an interrupted migration, resume from the last verified step. Retain the original backup for rollback.

## Acceptance before enabling a second child

Sign in as two siblings and one parent. Give both children a thread, a file and a site request with matching local record IDs. Verify each child sees only their own content through lists, direct reads, edits, exports, notifications and streams. Resolve one child's site request and verify the sibling's browser rules stay intact. Repeat after restart and restore. Exercise simultaneous model calls at the household spending ceiling, and retention in one child's store while the other child is active.
