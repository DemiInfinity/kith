//! Who's signed in and the app's state: the shell polls these (sidebar, desk status, energy).

use crate::http::{Client, Result};
use crate::types::{AppState, Me};

pub const ROUTES: &[&str] = &["GET /api/me", "GET /api/state", "GET /api/heartbeat", "GET /api/briefing"];

pub fn me(c: &Client) -> Result<Me> {
    c.get("/api/me")
}

pub fn state(c: &Client) -> Result<AppState> {
    c.get("/api/state")
}
