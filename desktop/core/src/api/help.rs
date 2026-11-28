//! Help: the help centre, messaging the grown-up, what's been shared (transparency).

use crate::http::{Client, Result};
use serde::Deserialize;
use serde_json::json;

pub const ROUTES: &[&str] = &["POST /api/help/message-parent", "GET /api/transparency"];

/// Grown-up? › Message your grown-up: true once it's on its way to them.
pub fn message_parent(c: &Client, text: &str) -> Result<bool> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        ok: bool,
    }
    Ok(c.post::<R>("/api/help/message-parent", json!({ "text": text }))?.ok)
}
