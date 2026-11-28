//! Google (Drive, Docs): connect, pick files, Pip's changes waiting for her yes.

pub const ROUTES: &[&str] = &[
    "GET /api/google",
    "POST /api/google/connect",
    "POST /api/google/disconnect",
    "GET /api/google/files",
    "POST /api/google/files/:id/coursework",
    "GET /api/google/pending",
    "POST /api/google/actions/:id/apply",
    "POST /api/google/actions/:id/decline",
    "GET /api/google/picker",
    "POST /api/google/picked",
    "POST /api/google/read-picked",
];
