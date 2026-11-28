//! The OC workshop: her characters, their world, backstories.

pub const ROUTES: &[&str] = &[
    "GET /api/oc",
    "POST /api/oc/backstory",
    "POST /api/oc/characters",
    "PUT /api/oc/characters/:id",
    "DELETE /api/oc/characters/:id",
    "POST /api/oc/characters/:id/google",
    "POST /api/oc/world",
    "DELETE /api/oc/world/:id",
];
