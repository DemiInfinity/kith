//! Art: challenges, the sketchbook, the mood board, feedback.

pub const ROUTES: &[&str] = &[
    "GET /api/art",
    "POST /api/art/mood",
    "DELETE /api/art/mood/:id",
    "POST /api/art/sketchbook",
    "DELETE /api/art/sketchbook/:id",
    "POST /api/uploads/artwork",
];
