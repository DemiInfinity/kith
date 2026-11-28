//! Stories with a friend: passages, the bible, suggestions, Google Docs.
//!
//! Not built yet (docs/desktop.md › Parity checklist): the screen is a "coming soon" stub.
//! Screen: ui/screens/stories.slint. Routes: kith-core src/api/stories.rs. Follow features/chat.rs.

use crate::runtime::Ctx;
use crate::AppWindow;

/// Connects this area's store callbacks (once, at start-up).
pub fn wire(_ui: &AppWindow, _ctx: &Ctx) {}

/// Someone signed in (`me` says who): load what this area shows.
pub fn signed_in(_ui: &AppWindow, _ctx: &Ctx, _me: &kith_core::types::Me) {}
