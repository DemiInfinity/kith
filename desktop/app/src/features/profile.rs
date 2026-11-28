//! Edit Pip: personality, what it remembers, the changes it asked for.
//!
//! Not built yet (docs/desktop.md › Parity checklist): the screen is a "coming soon" stub.
//! Screen: ui/screens/personality.slint, memory.slint. Routes: kith-core src/api/profile.rs. Follow features/chat.rs.

use crate::runtime::Ctx;
use crate::AppWindow;

/// Connects this area's store callbacks (once, at start-up).
pub fn wire(_ui: &AppWindow, _ctx: &Ctx) {}

/// Someone signed in (`me` says who): load what this area shows.
pub fn signed_in(_ui: &AppWindow, _ctx: &Ctx, _me: &kith_core::types::Me) {}
