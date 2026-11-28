//! Pip itself: Edit Pip (profile, personality), its soul and identity, its look and picture, what
//! it remembers, the changes it asked for.

pub const ROUTES: &[&str] = &[
    "PUT /api/profile",
    "GET /api/profile/sample",
    "GET /api/memories",
    "POST /api/memories",
    "DELETE /api/memories/:id",
    "GET /api/pip/changes",
    "POST /api/pip/changes/:id/accept",
    "POST /api/pip/changes/:id/decline",
    "POST /api/pip/changes/:id/undo",
    "PUT /api/pip/identity",
    "PUT /api/pip/soul",
    "GET /api/pip/look",
    "PUT /api/pip/look",
    "GET /api/pip/picture.png",
];
