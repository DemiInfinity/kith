//! Chat and side chats. The reference area: see app/src/features/chat.rs for how a screen uses it.

use crate::chat::MAIN_THREAD;
use crate::http::{Client, Result};
use crate::types::{Message, Thread, Threads, Turn};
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
}

pub fn send(c: &Client, s: &Send) -> Result<Turn> {
    let mut body = json!({ "text": s.text, "mode": s.mode.as_deref().unwrap_or("chat"), "ctx": s.ctx.clone().unwrap_or(json!({})) });
    if s.thread != MAIN_THREAD {
        body["thread"] = json!(s.thread);
    }
    if let Some(f) = &s.file {
        body["file"] = serde_json::to_value(f).unwrap_or(Value::Null);
    }
    c.post("/api/chat", body)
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
