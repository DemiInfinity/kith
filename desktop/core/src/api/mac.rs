//! The Mac's own parts (server/src/native.ts): the notification inbox (inbox.rs), the shared
//! calendar snapshot, and Pip's "add an event / a reminder" requests waiting for the native prompt.

use crate::http::{Client, Result};
use crate::mac::calendar::{Action, Answer, Snapshot};
use serde::Deserialize;
use serde_json::{json, Value};

pub const ROUTES: &[&str] = &[
    "GET /api/native/inbox",
    "GET /api/native/parent-inbox",
    "PUT /api/native/calendar",
    "DELETE /api/native/calendar",
    "GET /api/native/actions",
    "POST /api/native/actions/:id",
];

/// The coming week from what she shares (titles only; the server redacts them and keeps them a day).
pub fn put_calendar(c: &Client, s: &Snapshot) -> Result<Value> {
    c.put("/api/native/calendar", s)
}

/// Sharing is off: the server forgets its copy (and cancels anything Pip was waiting to add).
pub fn clear_calendar(c: &Client) -> Result<Value> {
    c.delete("/api/native/calendar")
}

/// What Pip has asked to add, waiting for her answer.
pub fn actions(c: &Client) -> Result<Vec<Action>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        actions: Vec<Value>,
    }
    // One the app doesn't understand (a newer server) is skipped, not fatal.
    Ok(c.get::<R>("/api/native/actions")?.actions.into_iter().filter_map(|v| serde_json::from_value(v).ok()).collect())
}

/// What she chose for one of them.
pub fn answer(c: &Client, id: i64, a: Answer) -> Result<Value> {
    c.post(&format!("/api/native/actions/{id}"), json!({ "result": a.as_str() }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{Canned, TestServer};
    use crate::types::AppHint;
    use crate::Token;

    fn client(s: &TestServer) -> Client {
        let t = Token::default();
        t.set(Some("tok".into()));
        Client::new(&s.url(), AppHint::Child, t)
    }

    #[test]
    fn reads_the_waiting_requests_and_answers_them() {
        let s = TestServer::start(vec![
            Canned::json(200, r#"{"actions":[{"id":4,"kind":"reminder","title":"Bins","due":null},{"id":5,"kind":"something-new"}]}"#),
            Canned::json(200, r#"{"ok":true}"#),
            Canned::json(200, r#"{"ok":true}"#),
            Canned::json(200, r#"{"ok":true}"#),
        ]);
        let c = client(&s);
        let a = actions(&c).unwrap();
        assert_eq!(a.len(), 1);
        assert_eq!(a[0].id(), 4);
        answer(&c, 4, Answer::Declined).unwrap();
        put_calendar(&c, &Snapshot::default()).unwrap();
        clear_calendar(&c).unwrap();
        let r = s.requests();
        assert!(r[1].starts_with("POST /api/native/actions/4 ") && r[1].ends_with(r#"{"result":"declined"}"#), "{}", r[1]);
        assert!(r[2].starts_with("PUT /api/native/calendar ") && r[2].ends_with(r#"{"events":[],"reminders":[]}"#));
        assert!(r[3].starts_with("DELETE /api/native/calendar "));
    }
}
