//! GCSE study: subjects, flashcards, practice, focus, the help log.

pub const ROUTES: &[&str] = &[
    "GET /api/study",
    "PUT /api/study/profile",
    "POST /api/study/subjects",
    "PUT /api/study/subjects/:id",
    "DELETE /api/study/subjects/:id",
    "POST /api/study/cards",
    "GET /api/study/cards/due",
    "POST /api/study/cards/:id/review",
    "POST /api/study/cards/generate",
    "POST /api/study/focus",
    "POST /api/study/practice",
    "POST /api/study/practice/mark",
    "GET /api/study/help-log",
];
