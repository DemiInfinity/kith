//! The OC workshop: her characters, their world, backstories.

pub const ROUTES: &[&str] = &[
    "GET /api/oc",
    "POST /api/oc/backstory",
    "POST /api/oc/characters",
    "PUT /api/oc/characters/:id",
    "DELETE /api/oc/characters/:id",
    "POST /api/oc/characters/:id/google",
    "POST /api/oc/world",
    "PUT /api/oc/world/:id",
    "GET /api/oc/interview",
    "POST /api/oc/ideas",
    "POST /api/oc/characters/:id/moodboard",
    "GET /api/oc/characters/:id/moodboard.svg",
    "POST /api/oc/characters/:id/seeds",
    "GET /api/oc/characters/:id/versions",
    "POST /api/oc/characters/:id/versions/:vid/restore",
    "DELETE /api/oc/world/:id",
];
