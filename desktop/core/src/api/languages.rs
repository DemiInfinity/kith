//! Languages (parent-approved): cards, kana, starters, ask, language side chats
//! (server/src/routes-study.ts, server/src/study/languages.ts).

use crate::http::{Client, Result};
use crate::types::Thread;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const ROUTES: &[&str] = &[
    "GET /api/languages",
    "PUT /api/languages/:lang",
    "POST /api/languages/:lang/cards",
    "GET /api/languages/:lang/cards/due",
    "POST /api/languages/:lang/cards/generate",
    "POST /api/languages/:lang/dismiss",
    "POST /api/languages/:lang/starter",
    "POST /api/languages/ask",
    "POST /api/languages/cards/:id/review",
    "POST /api/languages/kana",
];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct LangProfile {
    /// active, pending (waiting for the grown-up) or declined.
    pub status: String,
    pub enabled: bool,
    /// A1, A2 or B1
    pub level: String,
    /// school or fun
    pub goal: String,
    pub board: String,
    /// Foundation or Higher
    pub tier: String,
    /// spain or latam (Spanish only)
    pub variety: String,
    /// light, half or full
    pub immersion: String,
    pub romaji: bool,
    pub interests: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requested: Option<f64>,
}

impl Default for LangProfile {
    fn default() -> Self {
        LangProfile {
            status: "active".into(),
            enabled: true,
            level: "A1".into(),
            goal: "fun".into(),
            board: String::new(),
            tier: "Foundation".into(),
            variety: "spain".into(),
            immersion: "half".into(),
            romaji: true,
            interests: String::new(),
            requested: None,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct LangWeek {
    pub days: i64,
    pub chats: i64,
    pub reviews: i64,
    pub kana: i64,
    pub topics: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct LangCards {
    pub total: i64,
    pub due: i64,
    pub known: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct LangInfo {
    pub lang: String,
    pub name: String,
    pub native: String,
    pub badge: String,
    pub voice: String,
    pub romanisation: String,
    pub starters: bool,
    pub profile: LangProfile,
    pub cards: LangCards,
    pub week: LangWeek,
    pub topic: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Summary {
    pub lang: String,
    pub name: String,
    pub level: String,
    pub words: i64,
    pub week: LangWeek,
    pub hiragana: Option<i64>,
    pub katakana: Option<i64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CatalogueItem {
    pub code: String,
    pub name: String,
    pub native: String,
    pub badge: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct KanaProgress {
    pub kana: String,
    /// 0 or 1 (SQLite).
    pub learned: i64,
    pub streak: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct View {
    pub languages: Vec<LangInfo>,
    pub catalogue: Vec<CatalogueItem>,
    pub kana: Vec<KanaProgress>,
    pub summary: Vec<Summary>,
}

impl View {
    pub fn info(&self, lang: &str) -> Option<&LangInfo> {
        self.languages.iter().find(|l| l.lang == lang)
    }
    /// The kana she has learned (filled in on the chart).
    pub fn learned_kana(&self) -> Vec<String> {
        self.kana.iter().filter(|k| k.learned != 0).map(|k| k.kana.clone()).collect()
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct LangCard {
    pub id: i64,
    pub lang: String,
    pub front: String,
    pub back: String,
    /// Null for cards without a reading.
    pub reading: Option<String>,
}

/// What "Add a language" sends.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Ask {
    pub language: String,
    pub level: String,
    pub goal: String,
    pub board: String,
    pub tier: String,
    pub interests: String,
}

pub fn view(c: &Client) -> Result<View> {
    c.get("/api/languages")
}

pub fn save_profile(c: &Client, lang: &str, p: &LangProfile) -> Result<Value> {
    c.put(&format!("/api/languages/{}", super::enc(lang)), p)
}

/// Asks her grown-up for a new language. Returns the words to show ("I've asked…").
pub fn ask(c: &Client, a: &Ask) -> Result<String> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        message: String,
    }
    let mut b = json!({ "language": a.language, "level": a.level, "goal": a.goal, "interests": a.interests });
    if a.goal == "school" {
        b["board"] = json!(a.board);
        b["tier"] = json!(a.tier);
    }
    Ok(c.post::<R>("/api/languages/ask", b)?.message)
}

/// Tidies away a language her grown-up said no to.
pub fn dismiss(c: &Client, lang: &str) -> Result<Value> {
    c.post(&format!("/api/languages/{}/dismiss", super::enc(lang)), json!({}))
}

pub fn starter(c: &Client, lang: &str) -> Result<Value> {
    c.post(&format!("/api/languages/{}/starter", super::enc(lang)), json!({}))
}

pub fn due_cards(c: &Client, lang: &str) -> Result<Vec<LangCard>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        cards: Vec<LangCard>,
    }
    Ok(c.get::<R>(&format!("/api/languages/{}/cards/due", super::enc(lang)))?.cards)
}

pub fn review(c: &Client, card: i64, grade: &str) -> Result<Value> {
    c.post(&format!("/api/languages/cards/{card}/review"), json!({ "grade": grade }))
}

pub fn generate(c: &Client, lang: &str, topic: &str, count: i64) -> Result<i64> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        added: i64,
    }
    Ok(c.post::<R>(&format!("/api/languages/{}/cards/generate", super::enc(lang)), json!({ "topic": topic, "count": count }))?.added)
}

/// One card she wrote herself (the reading is left out when empty).
pub fn add_card(c: &Client, lang: &str, front: &str, back: &str, reading: &str) -> Result<Value> {
    let mut card = json!({ "front": front, "back": back });
    if !reading.is_empty() {
        card["reading"] = json!(reading);
    }
    c.post(&format!("/api/languages/{}/cards", super::enc(lang)), json!({ "cards": [card] }))
}

/// A kana answered: right or not. Returns whether it's now learned.
pub fn mark_kana(c: &Client, kana: &str, correct: bool) -> Result<bool> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        learned: bool,
    }
    Ok(c.post::<R>("/api/languages/kana", json!({ "kana": kana, "correct": correct }))?.learned)
}

/// A practice side chat in this language on today's topic (Languages.tsx's `chat`).
pub fn practice_chat(c: &Client, l: &LangInfo) -> Result<Thread> {
    let title: String = format!("{} · {}", l.native, l.topic).chars().take(60).collect();
    c.post("/api/threads", json!({ "lang": l.lang, "topic": l.topic, "title": title }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{Canned, TestServer};
    use crate::types::AppHint;
    use crate::Token;

    #[test]
    fn the_languages_view_parses() {
        let v: View = serde_json::from_str(r#"{
          "languages":[{"lang":"es","name":"Spanish","native":"Español","badge":"ES","voice":"es-ES","romanisation":"","starters":true,
             "profile":{"status":"active","enabled":true,"level":"A1","goal":"fun","board":"","tier":"Foundation","variety":"spain","immersion":"half","romaji":true,"interests":""},
             "cards":{"total":0,"due":0,"known":0},"week":{"days":0,"chats":0,"reviews":0,"kana":0,"topics":[]},"topic":"music"},
            {"lang":"fr","name":"French","native":"Français","badge":"FR","voice":"fr-FR","romanisation":"","starters":false,
             "profile":{"status":"pending","enabled":true,"level":"A1","goal":"fun","requested":1795888430000},"cards":{"total":0,"due":0,"known":0},"week":{},"topic":"food"}],
          "catalogue":[{"code":"de","name":"German","native":"Deutsch","badge":"DE"}],
          "kana":[{"kana":"あ","learned":1,"streak":3,"right":3,"seen":3},{"kana":"い","learned":0,"streak":1}],
          "summary":[{"lang":"ja","name":"Japanese","level":"A1","goal":"fun","words":3,"cards":25,"week":{"days":2,"chats":1,"reviews":4,"kana":6,"topics":["food"]},"hiragana":5,"katakana":0}]
        }"#).unwrap();
        assert_eq!(v.info("fr").unwrap().profile.status, "pending");
        assert_eq!(v.learned_kana(), vec!["あ".to_string()]);
        assert_eq!(v.summary[0].hiragana, Some(5));
        let c: LangCard = serde_json::from_str(r#"{"id":1,"lang":"es","front":"el gato","back":"the cat","reading":null}"#).unwrap();
        assert_eq!(c.reading, None);
    }

    #[test]
    fn asking_only_sends_the_board_for_school() {
        let srv = TestServer::start(vec![Canned::json(200, r#"{"message":"I've asked your grown-up."}"#), Canned::json(200, r#"{"message":"ok"}"#)]);
        let c = Client::new(&srv.url(), AppHint::Child, Token::default());
        let a = Ask { language: "French".into(), level: "A1".into(), goal: "fun".into(), board: "AQA".into(), tier: "Higher".into(), interests: "".into() };
        assert_eq!(ask(&c, &a).unwrap(), "I've asked your grown-up.");
        ask(&c, &Ask { goal: "school".into(), ..a }).unwrap();
        let r = srv.requests();
        assert!(!r[0].contains("\"board\""));
        assert!(r[1].contains("\"board\":\"AQA\""));
    }

    #[test]
    fn a_practice_chat_has_the_language_topic_and_title() {
        let srv = TestServer::start(vec![Canned::json(200, r#"{"id":7,"title":"Español · music","lang":"es"}"#)]);
        let c = Client::new(&srv.url(), AppHint::Child, Token::default());
        let l = LangInfo { lang: "es".into(), native: "Español".into(), topic: "music".into(), ..Default::default() };
        assert_eq!(practice_chat(&c, &l).unwrap().id, 7);
        let r = &srv.requests()[0];
        assert!(r.starts_with("POST /api/threads "));
        assert!(r.contains("\"title\":\"Español · music\""));
        assert!(r.contains("\"topic\":\"music\""));
    }
}
