//! Little comments while she creates: the hub (client/src/lib/remarks.ts, docs/remarks.md). The
//! creative and study screens report small, meaningful events (kinds, ids, a look part's category
//! and numbers: never keystrokes, never anything she typed). The hub batches them per screen,
//! waits for a quiet moment and asks the server (`POST /api/pip/remark`), which usually says
//! nothing. Time comes in from outside, so it's tested on a fake clock; the app runs the timer.

use crate::http::{Body, Client, Result};
use serde::{Deserialize, Serialize};

/// After the last event, wait this long for more before asking.
pub const DEBOUNCE_MS: f64 = 4000.0;
/// …but never longer than this after the first one.
pub const MAX_WAIT_MS: f64 = 15_000.0;
/// Don't ask the server more often than this (it has its own, stricter limits).
pub const MIN_ASK_MS: f64 = 20_000.0;
/// At most this many events in one ask (the newest).
pub const MAX_EVENTS: usize = 10;

pub const ROUTES: &[&str] = &["POST /api/pip/remark", "GET /api/pip/remark/status"];

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub part: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub character_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub world_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub map_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub story_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subject_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub n: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub of: Option<i64>,
}

impl Event {
    pub fn new(kind: &str) -> Event {
        Event { kind: kind.into(), ..Event::default() }
    }
    pub fn character(mut self, id: i64) -> Event {
        self.character_id = Some(id);
        self
    }
    pub fn world(mut self, id: i64) -> Event {
        self.world_id = Some(id);
        self
    }
    pub fn map(mut self, id: Option<i64>) -> Event {
        self.map_id = id;
        self
    }
    /// The same thing (a number aside): it counts once.
    fn same(&self, o: &Event) -> bool {
        self.kind == o.kind && self.part == o.part && self.character_id == o.character_id && self.world_id == o.world_id && self.map_id == o.map_id && self.story_id == o.story_id && self.subject_id == o.subject_id
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Batch {
    pub screen: String,
    pub events: Vec<Event>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Remark {
    pub id: String,
    pub text: String,
    pub mood: Option<String>,
    pub gesture: Option<String>,
}

/// What the timer should do now.
#[derive(Debug, PartialEq)]
pub enum Due {
    /// Ask the server with this batch (then call `answered`).
    Send(Batch),
    /// Look again in this many ms.
    Later(f64),
    /// Nothing waiting.
    Nothing,
}

#[derive(Debug)]
pub struct Hub {
    screen: Option<String>,
    events: Vec<Event>,
    first: f64,
    last_ask: f64,
    asking: bool,
    off: bool,
    busy: bool,
}

impl Default for Hub {
    fn default() -> Self {
        Hub { screen: None, events: vec![], first: 0.0, last_ask: f64::NEG_INFINITY, asking: false, off: false, busy: false }
    }
}

impl Hub {
    /// Her setting ("off", "sometimes", "chatty"): off sends nothing at all.
    pub fn set_level(&mut self, level: &str) {
        self.off = level == "off";
        if self.off {
            self.drop_waiting();
        }
    }
    /// A chat reply is on its way: hold off (the server checks too).
    pub fn set_busy(&mut self, b: bool) {
        self.busy = b;
    }
    /// Leaving the screen (or for chat): forget what was waiting.
    pub fn drop_waiting(&mut self) {
        self.events.clear();
        self.screen = None;
    }
    pub fn pending(&self) -> usize {
        self.events.len()
    }

    /// An event; returns how long the timer should wait (None: nothing to do).
    pub fn report(&mut self, screen: &str, e: Event, now: f64) -> Option<f64> {
        if self.off {
            return None;
        }
        if self.screen.as_deref() != Some(screen) {
            self.drop_waiting();
            self.screen = Some(screen.into());
        }
        if self.events.is_empty() {
            self.first = now;
        }
        self.events.retain(|x| !x.same(&e));
        self.events.push(e);
        if self.events.len() > MAX_EVENTS {
            let extra = self.events.len() - MAX_EVENTS;
            self.events.drain(..extra);
        }
        Some(self.wait(now))
    }

    fn wait(&self, now: f64) -> f64 {
        0f64.max(DEBOUNCE_MS.min(self.first + MAX_WAIT_MS - now)).max(self.last_ask + MIN_ASK_MS - now)
    }

    /// The timer fired.
    pub fn due(&mut self, now: f64) -> Due {
        let Some(screen) = self.screen.clone() else { return Due::Nothing };
        if self.events.is_empty() || self.off {
            return Due::Nothing;
        }
        if self.asking || self.busy || now - self.last_ask < MIN_ASK_MS {
            return Due::Later(self.wait(now).max(250.0));
        }
        self.asking = true;
        self.last_ask = now;
        Due::Send(Batch { screen, events: std::mem::take(&mut self.events) })
    }

    /// The server answered (or didn't): what's worth showing, if anything.
    pub fn answered(&mut self, r: Option<Remark>) -> Option<Remark> {
        self.asking = false;
        r.filter(|r| !r.text.is_empty() && !self.busy)
    }
}

/// Asks the server. 204 (nothing to say) is `None`.
pub fn ask(c: &Client, b: &Batch) -> Result<Option<Remark>> {
    let r = c.send("POST", "/api/pip/remark", Body::Json(serde_json::to_value(b).unwrap_or_default()))?;
    if r.status == 204 || r.bytes.is_empty() {
        return Ok(None);
    }
    Ok(serde_json::from_slice::<Remark>(&r.bytes).ok().filter(|r| !r.text.is_empty()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(kind: &str, c: i64) -> Event {
        Event::new(kind).character(c)
    }

    #[test]
    fn waits_for_a_quiet_moment_then_sends_once() {
        let mut h = Hub::default();
        let t = 1_000_000.0;
        assert_eq!(h.report("oc", ev("oc.saved", 1), t), Some(DEBOUNCE_MS));
        h.report("oc", ev("oc.renamed", 1), t + 3900.0);
        match h.due(t + 7900.0) {
            Due::Send(b) => {
                assert_eq!(b.screen, "oc");
                assert_eq!(b.events.len(), 2);
            }
            d => panic!("{d:?}"),
        }
        assert_eq!(h.pending(), 0);
        assert_eq!(h.answered(None), None);
    }

    #[test]
    fn never_waits_longer_than_max_wait() {
        let mut h = Hub::default();
        h.report("map", Event::new("map.region").map(Some(1)), 0.0);
        let w = h.report("map", Event::new("map.region").map(Some(2)), 13_000.0).unwrap();
        assert_eq!(w, 2000.0);
    }

    #[test]
    fn the_same_thing_again_counts_once_as_the_newest() {
        let mut h = Hub::default();
        for _ in 0..5 {
            h.report("oc", ev("oc.world", 2), 0.0);
        }
        h.report("oc", ev("oc.saved", 2), 0.0);
        h.report("oc", ev("oc.world", 2), 0.0);
        let Due::Send(b) = h.due(DEBOUNCE_MS) else { panic!() };
        assert_eq!(b.events.iter().map(|e| e.kind.as_str()).collect::<Vec<_>>(), ["oc.saved", "oc.world"]);
    }

    #[test]
    fn keeps_at_most_ten_and_a_new_screen_starts_afresh() {
        let mut h = Hub::default();
        for i in 0..15 {
            h.report("oc", ev("oc.saved", i), 0.0);
        }
        assert_eq!(h.pending(), MAX_EVENTS);
        h.report("map", Event::new("map.pin"), 0.0);
        assert_eq!(h.pending(), 1);
    }

    #[test]
    fn asks_at_most_every_min_ask_and_holds_off_when_busy_or_off() {
        let mut h = Hub::default();
        h.report("oc", ev("oc.saved", 1), 0.0);
        assert!(matches!(h.due(4000.0), Due::Send(_)));
        h.answered(None);
        let w = h.report("oc", ev("oc.saved", 2), 5000.0).unwrap();
        assert_eq!(w, MIN_ASK_MS - 1000.0);
        assert!(matches!(h.due(9000.0), Due::Later(_)));
        h.set_busy(true);
        assert!(matches!(h.due(30_000.0), Due::Later(_)));
        h.set_busy(false);
        assert!(matches!(h.due(30_000.0), Due::Send(_)));
        h.set_level("off");
        assert_eq!(h.report("oc", ev("oc.saved", 3), 60_000.0), None);
        assert_eq!(h.due(90_000.0), Due::Nothing);
    }

    #[test]
    fn events_go_out_in_the_servers_words() {
        let b = Batch { screen: "map".into(), events: vec![Event::new("map.pin").world(3).map(Some(4))] };
        assert_eq!(serde_json::to_value(&b).unwrap(), serde_json::json!({ "screen": "map", "events": [{ "kind": "map.pin", "worldId": 3, "mapId": 4 }] }));
        let r: Remark = serde_json::from_str(r#"{"id":"k3","text":"Ooh!","mood":"happy","gesture":null}"#).unwrap();
        assert_eq!(r.text, "Ooh!");
    }
}
