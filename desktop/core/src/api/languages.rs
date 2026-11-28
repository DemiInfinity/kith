//! Languages (parent-approved): cards, kana, starters, ask, language side chats.

pub const ROUTES: &[&str] = &[
    "GET /api/languages",
    "PUT /api/languages/:lang",
    "POST /api/languages/:lang/cards",
    "GET /api/languages/:lang/cards/due",
    "POST /api/languages/:lang/cards/generate",
    "POST /api/languages/:lang/dismiss",
    "POST /api/languages/:lang/starter",
    "POST /api/languages/ask",
    "POST /api/languages/cards/:id/review",
    "POST /api/languages/kana",
];
