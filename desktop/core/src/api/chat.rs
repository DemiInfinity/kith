//! Chat and side chats, and what chat shows under replies and in its "/" cards: Pip's changes,
//! Google confirms, character cards, skills, connectors, memories, shared files, older chats.
//! The reference area: see app/src/features/chat.rs for how a screen uses it.

use crate::chat::MAIN_THREAD;
use crate::http::{Body, Client, Result};
use crate::types::{Message, Profile, Thread, Threads, Turn};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const ROUTES: &[&str] = &[
    "GET /api/messages",
    "POST /api/chat",
    "GET /api/threads",
    "POST /api/threads",
    "PATCH /api/threads/:id",
    "GET /api/skills",
    "GET /api/connectors",
    "POST /api/uploads",
    "POST /api/uploads/drawing",
    "GET /api/history",
    "GET /api/history/file",
];

pub fn messages(c: &Client, thread: i64) -> Result<Vec<Message>> {
    #[derive(Deserialize)]
    struct R {
        messages: Vec<Message>,
    }
    Ok(c.get::<R>(&format!("/api/messages?thread={thread}"))?.messages)
}

/// A shared document's text, for this turn only (the Mac's file picker or a dropped file).
#[derive(Clone, Debug, Serialize)]
pub struct SharedFile {
    pub name: String,
    pub text: String,
}

#[derive(Clone, Debug, Default)]
pub struct Send {
    pub text: String,
    pub thread: i64,
    /// chat, study, art, oc, story, language (the server defaults to chat).
    pub mode: Option<String>,
    pub ctx: Option<Value>,
    pub file: Option<SharedFile>,
    /// A photo that passed the safety check (its id from /api/uploads).
    pub image: Option<String>,
}

pub fn send_body(s: &Send) -> Value {
    let mut body = json!({ "text": s.text, "mode": s.mode.as_deref().unwrap_or("chat"), "ctx": s.ctx.clone().unwrap_or(json!({})) });
    if s.thread != MAIN_THREAD {
        body["thread"] = json!(s.thread);
    }
    if let Some(f) = &s.file {
        body["file"] = serde_json::to_value(f).unwrap_or(Value::Null);
    }
    if let Some(id) = &s.image {
        body["image"] = json!({ "id": id });
    }
    body
}

pub fn send(c: &Client, s: &Send) -> Result<Turn> {
    c.post("/api/chat", send_body(s))
}

pub fn threads(c: &Client) -> Result<Threads> {
    c.get("/api/threads")
}

/// A new side chat: from scratch, split off from a message, or in a language.
pub fn new_thread(c: &Client, from_message: Option<i64>, lang: Option<&str>, title: Option<&str>) -> Result<Thread> {
    let mut b = json!({});
    if let Some(m) = from_message {
        b["fromMessageId"] = json!(m);
    }
    if let Some(l) = lang {
        b["lang"] = json!(l);
    }
    if let Some(t) = title {
        b["title"] = json!(t);
    }
    c.post("/api/threads", b)
}

pub fn rename_thread(c: &Client, id: i64, title: &str) -> Result<Value> {
    c.patch(&format!("/api/threads/{id}"), json!({ "title": title }))
}

pub fn archive_thread(c: &Client, id: i64) -> Result<Value> {
    c.patch(&format!("/api/threads/{id}"), json!({ "archived": true }))
}

/// A side chat's language (None: back to English).
pub fn set_thread_lang(c: &Client, id: i64, lang: Option<&str>) -> Result<Value> {
    c.patch(&format!("/api/threads/{id}"), json!({ "lang": lang }))
}

/// A skill her grown-up wrote (some have a "/" command).
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Skill {
    pub id: i64,
    pub name: String,
    pub description: String,
    pub command: Option<String>,
}

pub fn skills(c: &Client) -> Result<Vec<Skill>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        skills: Vec<Skill>,
    }
    Ok(c.get::<R>("/api/skills")?.skills)
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Connector {
    pub id: String,
    pub name: String,
    /// "act" or "look"
    pub level: String,
    pub kind: String,
}

pub fn connectors(c: &Client) -> Result<Vec<Connector>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        connectors: Vec<Connector>,
    }
    Ok(c.get::<R>("/api/connectors")?.connectors)
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Memory {
    pub id: i64,
    pub icon: String,
    pub text: String,
}

/// What's remembered (for /memory).
pub fn memories(c: &Client) -> Result<Vec<Memory>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        memories: Vec<Memory>,
    }
    Ok(c.get::<R>("/api/memories")?.memories)
}

/// One line of a change: "+" added, "-" removed, "~" changed, "·" a note.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct DiffLine {
    pub op: String,
    pub text: String,
}

/// Something Pip asked to change about itself (soul, memory: waits for her yes) or changed (how it
/// talks, check-ins: with Undo).
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PipChange {
    pub id: i64,
    pub ts: f64,
    /// soul, memory, personality, checkins
    pub kind: String,
    /// pending, accepted, declined, expired, replaced, failed, applied, undone
    pub status: String,
    pub title: String,
    pub lines: Vec<DiffLine>,
    pub why: String,
    pub result: String,
    pub can_undo: bool,
}

pub fn pip_changes(c: &Client) -> Result<Vec<PipChange>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        changes: Vec<PipChange>,
    }
    Ok(c.get::<R>("/api/pip/changes")?.changes)
}

/// accept, decline or undo: the change as it is now, and the profile if that changed.
pub fn change_action(c: &Client, id: i64, action: &str) -> Result<(PipChange, Option<Profile>)> {
    #[derive(Deserialize)]
    struct R {
        change: PipChange,
        #[serde(default)]
        profile: Option<Profile>,
    }
    let r: R = c.post(&format!("/api/pip/changes/{id}/{action}"), json!({}))?;
    Ok((r.change, r.profile))
}

/// A Google change waiting for her yes (a card under the reply).
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct GooglePending {
    pub id: i64,
    pub kind: String,
    pub title: String,
    pub lines: Vec<DiffLine>,
    pub status: String,
    pub result: String,
}

/// "Yes, do it": the words saying what happened.
pub fn google_apply(c: &Client, id: i64) -> Result<String> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        message: String,
    }
    Ok(c.post::<R>(&format!("/api/google/actions/{id}/apply"), json!({}))?.message)
}

pub fn google_decline(c: &Client, id: i64) -> Result<Value> {
    c.post(&format!("/api/google/actions/{id}/decline"), json!({}))
}

/// An older chat, filed away when a chat got long.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct HistoryFile {
    pub file: String,
    pub thread: i64,
    pub from: String,
    pub title: String,
}

pub fn history(c: &Client) -> Result<Vec<HistoryFile>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        files: Vec<HistoryFile>,
    }
    Ok(c.get::<R>("/api/history")?.files)
}

pub fn history_file(c: &Client, file: &str) -> Result<String> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        md: String,
    }
    Ok(c.get::<R>(&format!("/api/history/file?f={}", super::enc(file)))?.md)
}

/// A character for the card under a reply (only what the card shows).
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct CharacterSheet {
    pub name: String,
    pub icon: String,
    pub species: String,
    pub pronouns: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct CharacterRow {
    pub id: i64,
    pub sheet: CharacterSheet,
}

/// Her characters (GET /api/oc), for the cards in chat.
pub fn characters(c: &Client) -> Result<Vec<CharacterRow>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        characters: Vec<CharacterRow>,
    }
    Ok(c.get::<R>("/api/oc")?.characters)
}

/// A phrase from a practice reply saved as a flashcard ("From chat"): how many were new.
pub fn save_phrase(c: &Client, lang: &str, front: &str, back: &str, reading: &str) -> Result<i64> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        added: i64,
    }
    let mut card = json!({ "front": front, "back": back });
    if !reading.is_empty() {
        card["reading"] = json!(reading);
    }
    Ok(c.post::<R>(&format!("/api/languages/{}/cards", super::enc(lang)), json!({ "topic": "From chat", "cards": [card] }))?.added)
}

/// What came back from sharing a file: a document's text, or a photo held for the next message.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Uploaded {
    Document {
        name: String,
        text: String,
        #[serde(default)]
        truncated: bool,
    },
    Image {
        id: String,
        name: String,
        /// A small JPEG (`data:image/jpeg;base64,…`) the server made, for the chip.
        #[serde(default)]
        thumb: String,
    },
}

/// POST /api/uploads: the bytes as they are; the server decides what it is from them (and a photo
/// only gets through its child-safety check).
pub fn upload(c: &Client, bytes: &[u8], name: &str) -> Result<Uploaded> {
    c.json("POST", "/api/uploads", Body::File(bytes, name))
}

/// The same, with progress: `seen(sent, total)` as the bytes go; returning false stops it.
pub fn upload_watched(c: &Client, bytes: &[u8], name: &str, seen: &dyn Fn(u64, u64) -> bool) -> Result<Uploaded> {
    c.json("POST", "/api/uploads", Body::Upload(bytes, name, seen))
}

/// The JPEG bytes inside the server's thumbnail (`data:image/jpeg;base64,…`).
pub fn thumb_jpeg(url: &str) -> Option<Vec<u8>> {
    use base64::Engine;
    let b64 = url.strip_prefix("data:image/jpeg;base64,")?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64).ok()?;
    bytes.starts_with(&[0xFF, 0xD8]).then_some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn server_shapes_parse() {
        let v: Value = serde_json::from_str(r#"{"changes":[{"id":2,"ts":1,"kind":"soul","status":"pending","result":"","why":"w","canUndo":true,"title":"Can I add this to my soul?","lines":[{"op":"+","text":"I love a good pun."}]}]}"#).unwrap();
        let c: Vec<PipChange> = serde_json::from_value(v["changes"].clone()).unwrap();
        assert_eq!(c[0].lines[0].op, "+");
        assert!(c[0].can_undo);
        let u: Uploaded = serde_json::from_str(r#"{"kind":"document","name":"a.pdf","text":"hi","truncated":true}"#).unwrap();
        assert_eq!(u, Uploaded::Document { name: "a.pdf".into(), text: "hi".into(), truncated: true });
        let u: Uploaded = serde_json::from_str(r#"{"kind":"image","id":"x1","name":"cat","thumb":"data:image/jpeg;base64,AA","width":3,"height":4}"#).unwrap();
        assert!(matches!(u, Uploaded::Image { ref id, .. } if id == "x1"));
        let ch: CharacterRow = serde_json::from_str(r#"{"id":1,"ts":1,"updated":1,"sheet":{"name":"Ember","species":"dragon","pronouns":"she/her","palette":[]}}"#).unwrap();
        assert_eq!(ch.sheet.species, "dragon");
        let g: GooglePending = serde_json::from_str(r#"{"id":3,"ts":1,"kind":"calendar","title":"Add to your calendar","lines":[{"op":"+","text":"Swim, Tue 5pm"}],"status":"pending","result":""}"#).unwrap();
        assert_eq!(g.kind, "calendar");
    }

    #[test]
    fn a_turn_carries_the_photo_and_the_document() {
        let s = Send { text: "look".into(), thread: 7, image: Some("p1".into()), file: Some(SharedFile { name: "a.txt".into(), text: "x".into() }), ..Default::default() };
        let b = send_body(&s);
        assert_eq!(b["image"]["id"], "p1");
        assert_eq!(b["file"]["name"], "a.txt");
        assert_eq!(b["thread"], 7);
        assert_eq!(b["mode"], "chat");
    }
}
