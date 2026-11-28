//! Pip's desk: its items (html, md, svg, json), jobs, journal, and the live view of its browser.

use crate::http::{Client, Result};
use crate::types::DeskView;

pub const ROUTES: &[&str] = &[
    "GET /api/desk",
    "GET /api/desk/today",
    "GET /api/desk/items/:id",
    "DELETE /api/desk/items/:id",
    "GET /api/desk/items/:id/frame",
    "POST /api/desk/items/:id/change",
    "PUT /api/desk/items/:id/favourite",
    "PUT /api/desk/items/:id/title",
    "GET /api/desk/desktop",
    "PUT /api/desk/desktop",
    "GET /api/desk/stream",
    "POST /api/desk/items/:id/google",
    "POST /api/desk/make",
    "GET /api/desk/browser",
    "POST /api/desk/browser/action",
    "POST /api/desk/browser/pointer",
    "POST /api/desk/browser/release",
    "POST /api/desk/browser/sleep",
    "POST /api/desk/browser/takeover",
    "GET /api/pip/files",
];

pub fn view(c: &Client) -> Result<DeskView> {
    c.get("/api/desk")
}
