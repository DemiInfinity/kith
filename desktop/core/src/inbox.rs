//! Notifications from the server's inbox (mac/src-tauri/src/who.rs and notify.rs, without Tauri).
//!
//! - Kith reads the child's inbox (`/api/native/inbox`): Pip's check-ins, reminders and "your
//!   thing is ready". Kith Parent reads `/api/native/parent-inbox`: exactly what the server would
//!   send the parent by web push (the server applies their choices; nothing from the child's chats).
//! - Every 30 seconds, page after page until the inbox is empty (`more`), at most 10 pages a round.
//!   The first read only learns where the inbox is up to, so old ones aren't replayed.
//! - A burst mustn't flood the screen: up to 5 a minute show as they are; the rest are gathered
//!   into one "N more notifications" a few seconds later, so none are silently lost.

use crate::http::{ApiError, Client};
use crate::types::AppHint;
use serde::Deserialize;
use std::time::{Duration, Instant};

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Note {
    pub title: String,
    pub body: String,
    pub urgent: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct InboxPage {
    pub items: Vec<Note>,
    pub last: i64,
    pub more: bool,
}

const MAX_PAGES: usize = 10;

pub fn path_for(app: AppHint) -> &'static str {
    match app {
        AppHint::Child => "/api/native/inbox",
        AppHint::Parent => "/api/native/parent-inbox",
    }
}

/// Reads what's new. Returns the notes and where the inbox is now up to.
pub fn read(client: &Client, after: Option<i64>) -> Result<(Vec<Note>, Option<i64>), ApiError> {
    let path = path_for(client.app());
    let mut notes = Vec::new();
    let mut after = after;
    for _ in 0..MAX_PAGES {
        let url = match after {
            Some(a) => format!("{path}?after={a}"),
            None => path.to_string(),
        };
        let first = after.is_none();
        let page: InboxPage = client.get(&url)?;
        if !first {
            notes.extend(page.items.iter().cloned());
        }
        after = Some(page.last);
        if first || !page.more || page.items.is_empty() {
            break;
        }
    }
    Ok((notes, after))
}

/// Shown as they come, per minute.
pub const BURST: usize = 5;
/// How long to gather the rest before the summary.
pub const GATHER: Duration = Duration::from_secs(5);
const MINUTE: Duration = Duration::from_secs(60);

/// Decides which notifications show now and which are gathered into "N more".
#[derive(Default)]
pub struct Throttle {
    times: Vec<Instant>,
    held: u32,
    held_urgent: bool,
    held_since: Option<Instant>,
    last_summary: Option<Instant>,
}

impl Throttle {
    /// True: show it now. False: it's counted towards the next summary.
    pub fn offer(&mut self, urgent: bool, now: Instant) -> bool {
        self.times.retain(|t| now.duration_since(*t) < MINUTE);
        if self.times.len() < BURST && self.held == 0 {
            self.times.push(now);
            return true;
        }
        self.held += 1;
        self.held_urgent |= urgent;
        self.held_since.get_or_insert(now);
        false
    }

    /// The summary to show now, if one is due: (how many, any urgent). At most one a minute.
    pub fn due(&mut self, now: Instant) -> Option<(u32, bool)> {
        let since = self.held_since?;
        if now.duration_since(since) < GATHER || self.last_summary.is_some_and(|t| now.duration_since(t) < MINUTE) {
            return None;
        }
        let out = (self.held, self.held_urgent);
        self.held = 0;
        self.held_urgent = false;
        self.held_since = None;
        self.last_summary = Some(now);
        Some(out)
    }
}

/// The words for a summary.
pub fn summary_words(n: u32) -> String {
    if n == 1 { "1 more notification".to_string() } else { format!("{n} more notifications") }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::http::Token;
    use crate::testing::{Canned, TestServer};

    #[test]
    fn first_read_only_learns_the_place_then_pages_through() {
        let s = TestServer::start(vec![
            Canned::json(200, r#"{"items":[{"title":"old","body":"x"}],"last":7,"more":false}"#),
            Canned::json(200, r#"{"items":[{"title":"a","body":"1"}],"last":8,"more":true}"#),
            Canned::json(200, r#"{"items":[{"title":"b","body":"2","urgent":true}],"last":9,"more":false}"#),
        ]);
        let c = Client::new(&s.url(), AppHint::Child, Token::default());
        let (notes, at) = read(&c, None).unwrap();
        assert!(notes.is_empty());
        assert_eq!(at, Some(7));
        let (notes, at) = read(&c, at).unwrap();
        assert_eq!(notes.iter().map(|n| n.title.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        assert_eq!(at, Some(9));
        assert!(s.requests()[1].starts_with("GET /api/native/inbox?after=7 "));
        assert_eq!(path_for(AppHint::Parent), "/api/native/parent-inbox");
    }

    #[test]
    fn a_burst_is_gathered_into_one_summary() {
        let mut t = Throttle::default();
        let now = Instant::now();
        let shown = (0..8).filter(|_| t.offer(false, now)).count();
        assert_eq!(shown, BURST);
        assert_eq!(t.due(now), None);
        assert_eq!(t.due(now + GATHER), Some((3, false)));
        assert_eq!(t.due(now + GATHER * 2), None);
        assert_eq!(summary_words(3), "3 more notifications");
    }
}
