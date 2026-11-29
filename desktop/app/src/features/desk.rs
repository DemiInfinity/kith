//! The desk: items drawn natively (md, svg, json), HTML items (docs/desktop.md › The desk), the live view.
//!
//! Not built yet (docs/desktop.md › Parity checklist): the screen is a "coming soon" stub.
//! Screen: ui/screens/desk.slint. Routes: kith-core src/api/desk.rs. Follow features/chat.rs.

use crate::runtime::Ctx;
use crate::AppWindow;

/// Connects this area's store callbacks (once, at start-up).
pub fn wire(_ui: &AppWindow, _ctx: &Ctx) {}

/// Someone signed in (`me` says who): load what this area shows.
pub fn signed_in(_ui: &AppWindow, _ctx: &Ctx, _me: &kith_core::types::Me) {}
