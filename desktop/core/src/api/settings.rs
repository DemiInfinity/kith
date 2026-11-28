//! Settings: notifications (push is web-only; the app reads the inbox), connectors she can see,
//! what Pip sees (shared).

pub const ROUTES: &[&str] = &["POST /api/push/subscribe", "POST /api/push/unsubscribe", "POST /api/push/test"];
