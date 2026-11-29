//! Little comments while she creates: the client hub (a port of client/src/lib/remarks.ts; the
//! contract is docs/remarks.md). The creative and study screens report small, meaningful events
//! (a character saved, a new tail, a quiz score; never keystrokes or anything she typed). The hub
//! batches them per screen, waits for a quiet moment and says when to ask the server
//! (POST /api/pip/remark, kith-core api/remarks.rs), which usually says nothing.
//!
//! No timers here: the app holds one timer and calls `flush` when the wait `report` gave is up, so
//! the batching and debounce are tested with a plain clock (milliseconds).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::VecDeque;

/// After the last event, wait this long for more before asking.
pub const DEBOUNCE_MS: f64 = 4000.0;
/// …but never longer than this after the first one.
pub const MAX_WAIT_MS: f64 = 15_000.0;
/// Don't ask the server more often than this (it has its own, stricter limits).
pub const MIN_ASK_MS: f64 = 20_000.0;
/// At most this many events in one ask (the newest).
pub const MAX_EVENTS: usize = 10;
/// How long on a screen with nothing reported before it counts as idling.
pub const IDLE_MS: u64 = 5 * 60_000;
/// The bubble stays this long the first time…
pub const SHOW_MS: u64 = 7000;
/// …and this long after the pointer or focus leaves it.
pub const LINGER_MS: u64 = 3000;

/// The screens that report events: oc, pip, map, study, art, stories, languages.
pub const SCREENS: &[&str] = &["oc", "pip", "map", "study", "art", "stories", "languages"];

/// Every event kind (lib/remarks.ts's RemarkKind; docs/remarks.md's table).
pub const KINDS: &[&str] = &[
    "oc.created", "oc.saved", "oc.renamed", "oc.world", "oc.look", "oc.relationship", "oc.timeline",
    "map.pin", "map.region", "map.path", "map.renamed",
    "study.flashcards", "study.quiz", "lang.flashcards", "art.piece", "story.chapter", "idle",
];

/// The look parts an "oc.look" names (lib/remarks.ts's LookPart).
pub const LOOK_PARTS: &[&str] = &["hair", "tail", "ears", "eyes", "face", "outfit", "hat", "accessories", "colours", "body", "sticker"];

/// One event (docs/remarks.md's table). `kind` is e.g. "oc.look", "study.quiz", "art.piece".
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemarkEvent {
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

impl RemarkEvent {
    pub fn new(kind: &str) -> RemarkEvent {
        RemarkEvent { kind: kind.into(), ..Default::default() }
    }
    pub fn character(mut self, id: i64) -> RemarkEvent {
        self.character_id = Some(id);
        self
    }
    pub fn world(mut self, id: i64) -> RemarkEvent {
        self.world_id = Some(id);
        self
    }
    pub fn map(mut self, id: Option<i64>) -> RemarkEvent {
        self.map_id = id;
        self
    }
    pub fn part(mut self, p: &str) -> RemarkEvent {
        self.part = Some(p.into());
        self
    }
    /// The same thing again (her fiddling with the tail) counts once: everything but the numbers.
    fn same(&self, o: &RemarkEvent) -> bool {
        self.kind == o.kind
            && self.part == o.part
            && self.character_id == o.character_id
            && self.world_id == o.world_id
            && self.map_id == o.map_id
            && self.story_id == o.story_id
            && self.subject_id == o.subject_id
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct RemarkBatch {
    pub screen: String,
    pub events: Vec<RemarkEvent>,
}

/// What the server said (200), when it said something.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Remark {
    pub id: String,
    pub text: String,
    /// happy or thinking
    pub mood: Option<String>,
    /// nod, thumbsup, clap, cheer, think, peek, or none
    pub gesture: Option<String>,
}

/// What to do when the timer is up.
#[derive(Clone, Debug, PartialEq)]
pub enum Flush {
    /// Nothing waiting (or her setting is Off).
    Nothing,
    /// Not yet: arm the timer again for this many milliseconds.
    Wait(u64),
    /// Ask the server now with this batch, then call `answered`.
    Ask(RemarkBatch),
}

#[derive(Clone, Debug)]
pub struct RemarkHub {
    screen: Option<String>,
    events: Vec<RemarkEvent>,
    first: f64,
    last_ask: Option<f64>,
    asking: bool,
    off: bool,
    busy: bool,
    held: VecDeque<Remark>,
}

impl Default for RemarkHub {
    fn default() -> Self {
        RemarkHub::new()
    }
}

impl RemarkHub {
    pub fn new() -> RemarkHub {
        RemarkHub { screen: None, events: vec![], first: 0.0, last_ask: None, asking: false, off: false, busy: false, held: VecDeque::new() }
    }

    /// Her setting ("off", "sometimes", "chatty"; anything else is the default): Off sends nothing.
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

    /// An event from a screen. Returns how long to wait before calling `flush` (None: nothing to do).
    pub fn report(&mut self, screen: &str, e: RemarkEvent, now: f64) -> Option<u64> {
        if self.off {
            return None;
        }
        // A different screen starts a new batch.
        if self.screen.as_deref() != Some(screen) {
            self.drop_waiting();
            self.screen = Some(screen.to_string());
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

    /// The wait before asking: 4 s after the last event, at most 15 s after the first, never
    /// sooner than 20 s after the last ask.
    pub fn wait(&self, now: f64) -> u64 {
        let debounce = DEBOUNCE_MS.min(self.first + MAX_WAIT_MS - now);
        let gap = self.last_ask.map(|t| t + MIN_ASK_MS - now).unwrap_or(f64::NEG_INFINITY);
        debounce.max(gap).max(0.0) as u64
    }

    /// The timer is up.
    pub fn flush(&mut self, now: f64) -> Flush {
        let Some(screen) = self.screen.clone() else { return Flush::Nothing };
        if self.events.is_empty() || self.off {
            return Flush::Nothing;
        }
        if self.asking || self.busy || self.last_ask.is_some_and(|t| now - t < MIN_ASK_MS) {
            return Flush::Wait(self.wait(now));
        }
        self.asking = true;
        self.last_ask = Some(now);
        Flush::Ask(RemarkBatch { screen, events: std::mem::take(&mut self.events) })
    }

    /// The server's answer (None for nothing to say, or any error: a remark is never worth an
    /// error). Returns the remark to show, if any.
    pub fn answered(&mut self, r: Option<Remark>) -> Option<Remark> {
        self.asking = false;
        let r = r.filter(|r| !r.text.is_empty() && !self.busy)?;
        self.held.retain(|x| x.id != r.id);
        self.held.push_back(r.clone());
        while self.held.len() > 10 {
            self.held.pop_front();
        }
        Some(r)
    }

    /// A remark shown lately (for the "Replying to" chip).
    pub fn get(&self, id: &str) -> Option<&Remark> {
        self.held.iter().find(|r| r.id == id)
    }
}

/// The context chip's words when she answers one (App.tsx's remarkLabel).
pub fn reply_label(text: Option<&str>) -> String {
    match text.filter(|t| !t.is_empty()) {
        Some(t) if t.chars().count() > 48 => format!("Replying to “{}…”", t.chars().take(47).collect::<String>()),
        Some(t) => format!("Replying to “{t}”"),
        None => "Replying to your remark".into(),
    }
}

/// What the bubble's button says to a screen reader (RemarkBubble.tsx).
pub fn bubble_label(name: &str, text: &str) -> String {
    format!("{name} says: {text} Tap to answer in chat.")
}

/// Which section reports events (and so can show a remark): RemarkBubble.tsx's REMARK_PAGES.
pub fn screen_for_section(section: &str) -> Option<&'static str> {
    match section {
        "oc" => Some("oc"),
        "my-pip" => Some("pip"),
        "study" => Some("study"),
        "art" => Some("art"),
        "stories" => Some("stories"),
        "languages" => Some("languages"),
        _ => None,
    }
}

/// Which parts of a look changed, by category only (not the name, mood or what it's doing).
pub fn look_parts(before: &Value, after: &Value) -> Vec<&'static str> {
    fn part_of(k: &str) -> Option<&'static str> {
        Some(match k {
            "hair" | "hairStyle" | "ahoge" | "hairHex" => "hair",
            "tail" => "tail",
            "ears" | "ear" => "ears",
            "eyesC" | "eyesHex" | "eyes" | "brows" => "eyes",
            "face" => "face",
            "outfit" | "outfitStyle" | "outfitHex" | "outfitPattern" | "clothes" => "outfit",
            "hat" | "beanie" => "hat",
            "acc" | "wear" => "accessories",
            "palette" | "pattern" | "skin" => "colours",
            "kind" | "style" | "build" | "tune" => "body",
            "decal" => "sticker",
            _ => return None,
        })
    }
    let (Some(a), Some(b)) = (before.as_object(), after.as_object()) else { return vec![] };
    let mut out: Vec<&'static str> = vec![];
    for k in a.keys().chain(b.keys()) {
        if let Some(p) = part_of(k)
            && a.get(k) != b.get(k)
            && !out.contains(&p)
        {
            out.push(p);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn ev(kind: &str) -> RemarkEvent {
        RemarkEvent::new(kind)
    }

    #[test]
    fn waits_for_a_quiet_moment_then_asks_once() {
        let mut h = RemarkHub::new();
        assert_eq!(h.report("oc", ev("oc.saved"), 0.0), Some(4000));
        assert_eq!(h.report("oc", ev("oc.world"), 3000.0), Some(4000));
        // At most 15 s after the first.
        assert_eq!(h.report("oc", ev("oc.timeline"), 13_000.0), Some(2000));
        match h.flush(15_000.0) {
            Flush::Ask(b) => {
                assert_eq!(b.screen, "oc");
                assert_eq!(b.events.len(), 3);
            }
            f => panic!("{f:?}"),
        }
        assert_eq!(h.flush(15_100.0), Flush::Nothing);
        // Asking: another event waits; then not more than once every 20 s.
        assert_eq!(h.answered(Some(Remark { id: "abcdefgh".into(), text: "Ooh!".into(), ..Default::default() })).map(|r| r.text), Some("Ooh!".into()));
        assert_eq!(h.report("oc", ev("oc.saved"), 16_000.0), Some(19_000));
        assert_eq!(h.flush(20_000.0), Flush::Wait(15_000));
        assert!(matches!(h.flush(35_000.0), Flush::Ask(_)));
        assert_eq!(h.get("abcdefgh").map(|r| r.text.as_str()), Some("Ooh!"));
    }

    #[test]
    fn the_same_event_counts_once_and_only_the_newest_ten_go() {
        let mut h = RemarkHub::new();
        let tail = RemarkEvent { kind: "oc.look".into(), part: Some("tail".into()), character_id: Some(12), ..Default::default() };
        h.report("oc", tail.clone(), 0.0);
        h.report("oc", ev("oc.saved"), 1.0);
        h.report("oc", tail.clone(), 2.0);
        assert_eq!(h.pending(), 2);
        for i in 0..20 {
            h.report("oc", RemarkEvent { kind: "oc.saved".into(), character_id: Some(i), ..Default::default() }, 3.0);
        }
        assert_eq!(h.pending(), MAX_EVENTS);
        let Flush::Ask(b) = h.flush(10_000.0) else { panic!() };
        assert_eq!(b.events.last().unwrap().character_id, Some(19));
        let j = serde_json::to_value(&b).unwrap();
        assert_eq!(j["events"][0], json!({ "kind": "oc.saved", "characterId": 10 }));
    }

    #[test]
    fn a_new_screen_starts_a_new_batch_and_off_sends_nothing() {
        let mut h = RemarkHub::new();
        h.report("study", ev("study.quiz"), 0.0);
        h.report("art", ev("art.piece"), 1.0);
        let Flush::Ask(b) = h.flush(5000.0) else { panic!() };
        assert_eq!((b.screen.as_str(), b.events.len()), ("art", 1));
        h.answered(None);
        h.set_level("off");
        assert_eq!(h.report("art", ev("art.piece"), 30_000.0), None);
        assert_eq!(h.flush(40_000.0), Flush::Nothing);
        h.set_level("chatty");
        assert!(h.report("art", ev("art.piece"), 50_000.0).is_some());
        // A reply on its way: hold off, and a remark that lands meanwhile isn't shown.
        h.set_busy(true);
        assert!(matches!(h.flush(60_000.0), Flush::Wait(_)));
        h.set_busy(false);
        assert!(matches!(h.flush(60_000.0), Flush::Ask(_)));
        h.set_busy(true);
        assert_eq!(h.answered(Some(Remark { id: "x".repeat(8), text: "Hi".into(), ..Default::default() })), None);
    }

    #[test]
    fn labels_and_parts() {
        assert_eq!(reply_label(None), "Replying to your remark");
        assert_eq!(reply_label(Some("Ooh, a new tail.")), "Replying to “Ooh, a new tail.”");
        let long = "a".repeat(60);
        assert_eq!(reply_label(Some(&long)), format!("Replying to “{}…”", "a".repeat(47)));
        assert_eq!(bubble_label("Pip", "Nice!"), "Pip says: Nice! Tap to answer in chat.");
        assert_eq!(look_parts(&json!({ "tail": "fox", "name": "A", "hairHex": "#fff" }), &json!({ "tail": "cat", "name": "B", "hairHex": "#000", "decal": "star" })), vec!["hair", "tail", "sticker"]);
        assert!(look_parts(&Value::Null, &json!({})).is_empty());
        assert_eq!(screen_for_section("my-pip"), Some("pip"));
        assert_eq!(screen_for_section("chat"), None);
        let r: Remark = serde_json::from_str(r#"{"id":"k3Jd9sA0pQ1x","text":"Ooh, a new tail. Very Luna.","mood":"happy","gesture":"thumbsup"}"#).unwrap();
        assert_eq!(r.gesture.as_deref(), Some("thumbsup"));
        assert_eq!(crate::chat::ChatContext::remark("k3Jd9sA0pQ1x", Some("Hi")).unwrap().ctx(), json!({ "remarkId": "k3Jd9sA0pQ1x" }));
        assert!(crate::chat::ChatContext::remark("bad id!", None).is_none());
    }

    #[test]
    fn never_waits_longer_than_max_wait() {
        let mut h = RemarkHub::new();
        h.report("map", RemarkEvent::new("map.region").map(Some(1)), 0.0);
        assert_eq!(h.report("map", RemarkEvent::new("map.region").map(Some(2)), 13_000.0), Some(2000));
    }

    #[test]
    fn the_same_thing_again_counts_once_as_the_newest() {
        let mut h = RemarkHub::new();
        for _ in 0..5 {
            h.report("oc", ev("oc.world").character(2).world(1), 0.0);
        }
        h.report("oc", ev("oc.saved").character(2), 0.0);
        h.report("oc", ev("oc.world").character(2).world(1), 0.0);
        let Flush::Ask(b) = h.flush(DEBOUNCE_MS) else { panic!() };
        assert_eq!(b.events.iter().map(|e| e.kind.as_str()).collect::<Vec<_>>(), ["oc.saved", "oc.world"]);
    }

    #[test]
    fn oc_and_map_events_go_out_in_the_servers_words() {
        let b = RemarkBatch { screen: "map".into(), events: vec![RemarkEvent::new("map.pin").world(3).map(Some(4)), RemarkEvent::new("oc.look").part("tail").character(7)] };
        assert_eq!(
            serde_json::to_value(&b).unwrap(),
            json!({ "screen": "map", "events": [{ "kind": "map.pin", "worldId": 3, "mapId": 4 }, { "kind": "oc.look", "part": "tail", "characterId": 7 }] })
        );
    }

    /// The kinds, look parts and screens match the web's (client/src/lib/remarks.ts, the source of truth).
    #[test]
    fn kinds_parts_and_screens_match_the_web() {
        let ts = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../client/src/lib/remarks.ts"));
        let union = |name: &str| -> Vec<String> {
            let start = ts.find(&format!("export type {name} =")).unwrap();
            let rest = &ts[start..];
            let body = &rest[..rest.find(';').unwrap()];
            body.split('"').skip(1).step_by(2).map(String::from).collect()
        };
        assert_eq!(union("RemarkKind"), KINDS);
        assert_eq!(union("LookPart"), LOOK_PARTS);
        assert_eq!(union("RemarkScreen"), SCREENS);
        let all = json!({ "hair": 1, "tail": 1, "ears": 1, "eyes": 1, "face": 1, "outfit": 1, "hat": 1, "acc": 1, "palette": 1, "kind": 1, "decal": 1 });
        assert_eq!(look_parts(&json!({}), &all).len(), LOOK_PARTS.len());
    }
}
