//! Create: the menu of making things, schedules ("do this every Friday"), describe-a-look.

pub const ROUTES: &[&str] = &[
    "GET /api/schedules",
    "POST /api/schedules",
    "PATCH /api/schedules/:id",
    "DELETE /api/schedules/:id",
    "GET /api/pip/schedule",
    "POST /api/pip/describe",
];
