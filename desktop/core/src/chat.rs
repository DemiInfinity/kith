//! Chat state: the messages, what's being sent, the mood and energy that came back
//! (packages/core/src/chat.ts, in Rust). A plain reducer, so it's easy to test and the UI only
//! draws what it says.
//!
//! The server's /api/chat answers once the whole turn is done (safety in, Claude, safety out): it
//! doesn't stream, so a sent message shows straight away and Pip "thinks" until the turn comes back.
//! If sending fails, what she typed goes back in the box.

use crate::types::{Effects, Energy, Message, Mood, Turn};
use std::collections::HashMap;

pub mod parts;
pub mod slash;

pub const MAIN_THREAD: i64 = 1;

/// What the chat is about right now (set by "Ask Pip" in Study, Art, the OC workshop, or a
/// language side chat): its mode, the ctx sent with each turn, and the chip's label.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ChatContext {
    /// study, art, oc, language
    pub mode: String,
    pub subject_id: Option<i64>,
    pub coursework: bool,
    /// A language side chat's language code.
    pub lang: Option<String>,
    pub label: String,
    /// Answering one of the companion's little comments (the "Replying to…" chip).
    pub remark_id: Option<String>,
}

impl ChatContext {
    /// "Ask Pip" from Study, Art or the OC workshop (App.tsx's ?mode=… with its default labels).
    pub fn ask(mode: &str, subject_id: Option<i64>, coursework: bool, label: &str) -> Option<ChatContext> {
        if !["study", "art", "oc"].contains(&mode) {
            return None;
        }
        let label = if label.is_empty() {
            match mode {
                "study" => "Studying",
                "art" => "Art",
                _ => "OC workshop",
            }
            .to_string()
        } else {
            label.to_string()
        };
        Some(ChatContext { mode: mode.into(), subject_id, coursework, lang: None, label, remark_id: None })
    }

    /// Tapping one of the companion's little comments: the main chat, to answer it (App.tsx).
    pub fn remark(id: &str, text: Option<&str>) -> Option<ChatContext> {
        let ok = (8..=24).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
        ok.then(|| ChatContext { mode: "chat".into(), label: crate::remarks::reply_label(text), remark_id: Some(id.into()), ..Default::default() })
    }

    /// The ctx object sent with a turn.
    pub fn ctx(&self) -> serde_json::Value {
        let mut v = serde_json::json!({});
        if let Some(s) = self.subject_id {
            v["subjectId"] = s.into();
        }
        if self.coursework {
            v["coursework"] = true.into();
        }
        if let Some(l) = &self.lang {
            v["lang"] = l.as_str().into();
        }
        if let Some(r) = &self.remark_id {
            v["remarkId"] = r.as_str().into();
        }
        v
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ChatState {
    pub thread: i64,
    pub messages: Vec<Message>,
    pub loaded: bool,
    /// The message on its way (shown, greyed, until the turn comes back).
    pub sending: Option<Message>,
    pub mood: Mood,
    pub energy: Option<Energy>,
    pub error: Option<String>,
    /// What was typed when a send failed, to put back in the composer.
    pub unsent: Option<String>,
    /// What she typed for the message on its way (without the shared file's marker).
    pub typed: Option<String>,
    /// The turn asked for the grown-up sheet (a worry).
    pub open_help: bool,
    /// Jobs made and Google confirms from this session's turns, by reply id (cards under replies).
    pub made: HashMap<i64, Effects>,
}

#[derive(Clone, Debug)]
pub enum ChatAction {
    Switch(i64),
    Loaded(i64, Vec<Message>),
    LoadFailed(String),
    Send { text: String, now: f64 },
    /// Sending with something shared: `shown` is what the chat shows (her words and "📄 name").
    SendShown { text: String, shown: String, now: f64 },
    /// An error to show in the chat that isn't about sending (a "/" command, a file).
    Error(String),
    Turn(Box<Turn>),
    SendFailed(String),
    DismissError,
    HelpShown,
}

impl ChatState {
    pub fn new() -> Self {
        ChatState { thread: MAIN_THREAD, ..Default::default() }
    }

    pub fn busy(&self) -> bool {
        self.sending.is_some()
    }

    pub fn apply(&mut self, a: ChatAction) {
        match a {
            ChatAction::Switch(t) => {
                if t != self.thread {
                    *self = ChatState { thread: t, mood: self.mood, energy: self.energy.clone(), ..Default::default() };
                }
            }
            ChatAction::Loaded(t, messages) => {
                if t == self.thread {
                    self.messages = messages;
                    self.loaded = true;
                    self.error = None;
                }
            }
            ChatAction::LoadFailed(e) => {
                self.loaded = true;
                self.error = Some(e);
            }
            ChatAction::Send { text, now } => self.apply(ChatAction::SendShown { shown: text.clone(), text, now }),
            ChatAction::SendShown { text, shown, now } => {
                if self.sending.is_some() {
                    return; // one turn at a time
                }
                self.sending = Some(Message { id: -(now as i64), ts: now, role: "child".into(), text: shown, mode: "chat".into(), meta: None });
                self.typed = Some(text);
                self.mood = Mood::Thinking;
                self.error = None;
                self.unsent = None;
            }
            ChatAction::Error(e) => self.error = Some(e),
            ChatAction::Turn(turn) => {
                let turn = *turn;
                if !turn.effects.jobs.is_empty() || !turn.effects.confirms.is_empty() {
                    self.made.insert(turn.reply.id, turn.effects.clone());
                }
                let known: std::collections::HashSet<i64> = self.messages.iter().map(|m| m.id).collect();
                for m in [turn.child, turn.reply] {
                    if !known.contains(&m.id) {
                        self.messages.push(m);
                    }
                }
                self.sending = None;
                self.typed = None;
                self.mood = turn.mood;
                self.energy = Some(turn.energy);
                self.open_help = self.open_help || turn.open_help;
            }
            ChatAction::SendFailed(e) => {
                self.sending = None;
                self.unsent = self.typed.take();
                self.mood = Mood::Happy;
                self.error = Some(e);
            }
            ChatAction::DismissError => self.error = None,
            ChatAction::HelpShown => self.open_help = false,
        }
    }

    /// The messages to show: what's there, plus the one on its way.
    pub fn visible(&self) -> Vec<&Message> {
        self.messages.iter().chain(self.sending.iter()).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::Turn;

    fn msg(id: i64, role: &str, text: &str) -> Message {
        Message { id, role: role.into(), text: text.into(), mode: "chat".into(), ..Default::default() }
    }

    #[test]
    fn send_then_turn() {
        let mut s = ChatState::new();
        s.apply(ChatAction::Loaded(1, vec![msg(1, "companion", "hi")]));
        s.apply(ChatAction::Send { text: "hello".into(), now: 5.0 });
        assert!(s.busy());
        assert_eq!(s.mood, Mood::Thinking);
        assert_eq!(s.visible().len(), 2);
        // A second send while busy is ignored.
        s.apply(ChatAction::Send { text: "again".into(), now: 6.0 });
        assert_eq!(s.sending.as_ref().unwrap().text, "hello");
        let t = Turn { child: msg(2, "child", "hello"), reply: msg(3, "companion", "hey!"), mood: Mood::Happy, open_help: true, ..Default::default() };
        s.apply(ChatAction::Turn(Box::new(t)));
        assert!(!s.busy());
        assert_eq!(s.messages.len(), 3);
        assert!(s.open_help);
        s.apply(ChatAction::HelpShown);
        assert!(!s.open_help);
    }

    #[test]
    fn a_failed_send_puts_the_words_back() {
        let mut s = ChatState::new();
        s.apply(ChatAction::Send { text: "my words".into(), now: 1.0 });
        s.apply(ChatAction::SendFailed("Can't reach home".into()));
        assert_eq!(s.unsent.as_deref(), Some("my words"));
        assert!(s.visible().is_empty());
        assert_eq!(s.mood, Mood::Happy);
        assert!(s.error.is_some());
    }

    #[test]
    fn a_shared_file_shows_its_marker_but_only_her_words_come_back() {
        let mut s = ChatState::new();
        s.apply(ChatAction::SendShown { text: "look".into(), shown: "look\n\n📄 a.pdf".into(), now: 1.0 });
        assert_eq!(s.visible()[0].text, "look\n\n📄 a.pdf");
        s.apply(ChatAction::SendFailed("no".into()));
        assert_eq!(s.unsent.as_deref(), Some("look"));
        let mut t = Turn { child: msg(2, "child", "x"), reply: msg(3, "companion", "y"), ..Default::default() };
        t.effects.jobs.push(crate::types::MadeJob { id: 9, title: "Poster".into(), kind: "poster".into() });
        s.apply(ChatAction::Send { text: "x".into(), now: 2.0 });
        s.apply(ChatAction::Turn(Box::new(t)));
        assert_eq!(s.made[&3].jobs[0].title, "Poster");
    }

    #[test]
    fn context_ctx_and_labels() {
        let c = ChatContext::ask("study", Some(4), true, "").unwrap();
        assert_eq!(c.label, "Studying");
        assert_eq!(c.ctx(), serde_json::json!({"subjectId": 4, "coursework": true}));
        assert!(ChatContext::ask("chat", None, false, "").is_none());
    }

    #[test]
    fn switching_threads_starts_fresh_and_ignores_late_loads() {
        let mut s = ChatState::new();
        s.apply(ChatAction::Loaded(1, vec![msg(1, "child", "a")]));
        s.apply(ChatAction::Switch(7));
        assert!(s.messages.is_empty() && !s.loaded);
        s.apply(ChatAction::Loaded(1, vec![msg(1, "child", "late")]));
        assert!(s.messages.is_empty());
        s.apply(ChatAction::Loaded(7, vec![msg(9, "child", "side")]));
        assert_eq!(s.messages.len(), 1);
    }
}
