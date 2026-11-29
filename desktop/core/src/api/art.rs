//! Art: today's challenge, the sketchbook, the mood board (server/src/routes-study.ts,
//! server/src/study/art.ts). Photos of artwork stay off on the server (POST /api/uploads/artwork
//! answers 403 until there's an image safety check); the screen shows why, as the web does.

use crate::http::{Client, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const ROUTES: &[&str] = &[
    "GET /api/art",
    "POST /api/art/mood",
    "DELETE /api/art/mood/:id",
    "POST /api/art/sketchbook",
    "DELETE /api/art/sketchbook/:id",
    "POST /api/uploads/artwork",
];

/// The colour a new mood-board colour starts on (Kith's lilac).
pub const DEFAULT_COLOUR: &str = "#D9A3E0";

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Sketch {
    pub id: i64,
    pub ts: f64,
    pub title: String,
    pub medium: String,
    pub minutes: i64,
    pub notes: String,
    pub for_coursework: bool,
    pub tags: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MoodItem {
    pub id: i64,
    /// colour, word, reference or note
    pub kind: String,
    pub value: String,
    pub note: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Uploads {
    pub enabled: bool,
    pub reason: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtView {
    pub challenge: String,
    pub sketchbook: Vec<Sketch>,
    pub mood: Vec<MoodItem>,
    pub uploads: Uploads,
}

/// A new sketchbook entry (the web's `entry`).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewSketch {
    pub title: String,
    pub medium: String,
    pub minutes: i64,
    pub notes: String,
    pub for_coursework: bool,
}

impl Default for NewSketch {
    fn default() -> Self {
        NewSketch { title: String::new(), medium: String::new(), minutes: 20, notes: String::new(), for_coursework: false }
    }
}

pub fn view(c: &Client) -> Result<ArtView> {
    c.get("/api/art")
}

pub fn add_sketch(c: &Client, s: &NewSketch) -> Result<Value> {
    c.post("/api/art/sketchbook", s)
}

pub fn remove_sketch(c: &Client, id: i64) -> Result<Value> {
    c.delete(&format!("/api/art/sketchbook/{id}"))
}

pub fn pin(c: &Client, kind: &str, value: &str) -> Result<Value> {
    c.post("/api/art/mood", json!({ "kind": kind, "value": value }))
}

pub fn unpin(c: &Client, id: i64) -> Result<Value> {
    c.delete(&format!("/api/art/mood/{id}"))
}

/// "medium · 20 min · coursework" under a sketchbook entry.
pub fn sketch_line(s: &Sketch) -> String {
    let mins = if s.minutes > 0 { format!("{} min", s.minutes) } else { String::new() };
    let cw = if s.for_coursework { "coursework".to_string() } else { String::new() };
    [s.medium.clone(), mins, cw].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · ")
}

/// "#d9a3e0", "d9a3e0" or "#D9A3E0" → "#D9A3E0"; None if it isn't a six-digit hex colour.
pub fn hex_colour(s: &str) -> Option<String> {
    let t = s.trim();
    let t = t.strip_prefix('#').unwrap_or(t);
    (t.len() == 6 && t.chars().all(|c| c.is_ascii_hexdigit())).then(|| format!("#{}", t.to_ascii_uppercase()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_servers_art_view() {
        let j = r##"{"challenge":"Draw your hand in five different poses, no erasing.","sketchbook":[{"id":3,"ts":1764000000000,"title":"Fox","medium":"pencil","minutes":20,"notes":"","forCoursework":true,"tags":[]}],"mood":[{"id":1,"kind":"colour","value":"#D9A3E0","note":""},{"id":2,"kind":"word","value":"misty"}],"uploads":{"enabled":false,"reason":"Photo uploads stay off until image safety checks are built in. Describe your piece instead."}}"##;
        let v: ArtView = serde_json::from_str(j).unwrap();
        assert_eq!(v.sketchbook[0].title, "Fox");
        assert!(v.sketchbook[0].for_coursework);
        assert_eq!(v.mood[1].value, "misty");
        assert!(!v.uploads.enabled);
        assert_eq!(sketch_line(&v.sketchbook[0]), "pencil · 20 min · coursework");
    }

    #[test]
    fn a_new_entry_is_sent_as_the_web_sends_it() {
        let s = serde_json::to_value(NewSketch { title: "Fox".into(), ..Default::default() }).unwrap();
        assert_eq!(s, json!({ "title": "Fox", "medium": "", "minutes": 20, "notes": "", "forCoursework": false }));
    }

    #[test]
    fn colours_are_six_digit_hex() {
        assert_eq!(hex_colour("#d9a3e0").as_deref(), Some("#D9A3E0"));
        assert_eq!(hex_colour("f59646").as_deref(), Some("#F59646"));
        assert_eq!(hex_colour("#fff"), None);
        assert_eq!(hex_colour("red"), None);
        assert_eq!(sketch_line(&Sketch::default()), "");
    }
}
