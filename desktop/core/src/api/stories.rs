//! Stories with a friend: shared stories, passages, the bible, suggestions, Google Docs.

pub const ROUTES: &[&str] = &[
    "GET /api/stories",
    "POST /api/stories",
    "GET /api/stories/:id",
    "PUT /api/stories/:id",
    "DELETE /api/stories/:id",
    "POST /api/stories/:id/bible",
    "POST /api/stories/:id/google",
    "POST /api/stories/:id/import-google",
    "POST /api/stories/:id/passages",
    "POST /api/stories/:id/passages/:pid/decide",
    "POST /api/stories/:id/suggest",
];
