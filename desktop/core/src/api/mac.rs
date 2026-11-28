//! The Mac's own parts (server/src/native.ts): the notification inbox (inbox.rs), the shared
//! calendar snapshot, and Pip's "add an event / a reminder" requests waiting for the native prompt.

pub const ROUTES: &[&str] = &[
    "GET /api/native/inbox",
    "GET /api/native/parent-inbox",
    "PUT /api/native/calendar",
    "DELETE /api/native/calendar",
    "GET /api/native/actions",
    "POST /api/native/actions/:id",
];
