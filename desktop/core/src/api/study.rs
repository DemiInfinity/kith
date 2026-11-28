//! GCSE study: subjects, flashcards, practice, focus, the help log (server/src/routes-study.ts,
//! server/src/study/study.ts).

use crate::http::{Client, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const ROUTES: &[&str] = &[
    "GET /api/study",
    "PUT /api/study/profile",
    "POST /api/study/subjects",
    "PUT /api/study/subjects/:id",
    "DELETE /api/study/subjects/:id",
    "POST /api/study/cards",
    "GET /api/study/cards/due",
    "POST /api/study/cards/:id/review",
    "POST /api/study/cards/generate",
    "POST /api/study/focus",
    "POST /api/study/practice",
    "POST /api/study/practice/mark",
    "GET /api/study/help-log",
];

/// The exam boards the server accepts (BOARDS in study.ts), used until the view says otherwise.
pub const BOARDS: &[&str] = &["AQA", "Pearson Edexcel", "OCR", "WJEC Eduqas", "WJEC", "CCEA", "Other"];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct StudyProfile {
    pub curriculum: String,
    pub year: String,
    pub latest_study: String,
}

impl Default for StudyProfile {
    fn default() -> Self {
        StudyProfile { curriculum: "GCSE".into(), year: String::new(), latest_study: "21:00".into() }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SubjectDate {
    /// mock, exam or deadline
    pub kind: String,
    pub label: String,
    /// yyyy-mm-dd
    pub date: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Subject {
    pub name: String,
    pub board: String,
    pub coursework: bool,
    pub coursework_note: String,
    pub confidence: i64,
    pub dates: Vec<SubjectDate>,
}

impl Default for Subject {
    /// A new subject (BLANK in Study.tsx).
    fn default() -> Self {
        Subject { name: String::new(), board: "AQA".into(), coursework: false, coursework_note: String::new(), confidence: 3, dates: vec![] }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SubjectRow {
    pub id: i64,
    pub subject: Subject,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Countdown {
    pub subject_id: i64,
    pub subject: String,
    pub kind: String,
    pub label: String,
    pub date: String,
    pub days: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PlanSession {
    pub subject_id: i64,
    pub subject: String,
    pub minutes: i64,
    pub why: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PlanDay {
    pub date: String,
    pub sessions: Vec<PlanSession>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CardCount {
    pub subject_id: Option<i64>,
    pub total: i64,
    /// SQL SUM: null when there's nothing to add up.
    pub due: Option<i64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct StudyView {
    pub profile: StudyProfile,
    pub boards: Vec<String>,
    pub subjects: Vec<SubjectRow>,
    pub countdowns: Vec<Countdown>,
    pub plan: Vec<PlanDay>,
    pub cards: Vec<CardCount>,
    pub focus_minutes_today: f64,
    pub too_late: bool,
    pub help_log_count: i64,
}

impl StudyView {
    /// Cards due across every subject (the number on the Cards tab).
    pub fn due(&self) -> i64 {
        self.cards.iter().map(|c| c.due.unwrap_or(0)).sum()
    }
    pub fn subject(&self, id: i64) -> Option<&SubjectRow> {
        self.subjects.iter().find(|s| s.id == id)
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Card {
    pub id: i64,
    pub front: String,
    pub back: String,
    pub topic: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Practice {
    pub question: String,
    pub marks: i64,
    pub mark_scheme: Vec<String>,
    pub command_word: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MarkPoint {
    pub point: String,
    pub met: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Marked {
    pub score: f64,
    pub out_of: f64,
    pub points: Vec<MarkPoint>,
    pub next_step: String,
    pub encouragement: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FocusDone {
    pub minutes_today: f64,
    pub too_late: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct HelpLogEntry {
    pub id: i64,
    pub ts: f64,
    pub subject: String,
    pub asked: String,
    pub help: String,
}

pub fn view(c: &Client) -> Result<StudyView> {
    c.get("/api/study")
}

pub fn save_profile(c: &Client, p: &StudyProfile) -> Result<StudyProfile> {
    c.put("/api/study/profile", p)
}

/// A new subject (`id` None) or changes to one.
pub fn save_subject(c: &Client, id: Option<i64>, s: &Subject) -> Result<SubjectRow> {
    match id {
        Some(id) => c.put(&format!("/api/study/subjects/{id}"), s),
        None => c.post("/api/study/subjects", s),
    }
}

pub fn delete_subject(c: &Client, id: i64) -> Result<Value> {
    c.delete(&format!("/api/study/subjects/{id}"))
}

pub fn due_cards(c: &Client, subject: Option<i64>) -> Result<Vec<Card>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        cards: Vec<Card>,
    }
    let q = subject.map(|s| format!("?subjectId={s}")).unwrap_or_default();
    Ok(c.get::<R>(&format!("/api/study/cards/due{q}"))?.cards)
}

/// again, hard, good or easy.
pub fn review(c: &Client, card: i64, grade: &str) -> Result<Value> {
    c.post(&format!("/api/study/cards/{card}/review"), json!({ "grade": grade }))
}

/// Cards she wrote herself.
pub fn add_card(c: &Client, subject: Option<i64>, front: &str, back: &str) -> Result<Value> {
    c.post("/api/study/cards", json!({ "subjectId": subject, "topic": "", "cards": [{ "front": front, "back": back }] }))
}

/// Pip makes `count` cards on a topic (Low power). Returns how many were added.
pub fn generate(c: &Client, subject: Option<i64>, topic: &str, count: i64) -> Result<i64> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        added: i64,
    }
    Ok(c.post::<R>("/api/study/cards/generate", json!({ "subjectId": subject, "topic": topic, "count": count }))?.added)
}

pub fn practice(c: &Client, subject: i64, topic: &str, marks: i64) -> Result<Practice> {
    c.post("/api/study/practice", json!({ "subjectId": subject, "topic": topic, "marks": marks }))
}

pub fn mark(c: &Client, subject: i64, q: &Practice, answer: &str) -> Result<Marked> {
    c.post("/api/study/practice/mark", json!({ "subjectId": subject, "question": q.question, "marks": q.marks, "markScheme": q.mark_scheme, "answer": answer }))
}

pub fn focus(c: &Client, minutes: i64, subject: Option<i64>) -> Result<FocusDone> {
    c.post("/api/study/focus", json!({ "minutes": minutes, "subjectId": subject }))
}

pub fn help_log(c: &Client) -> Result<Vec<HelpLogEntry>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        entries: Vec<HelpLogEntry>,
    }
    Ok(c.get::<R>("/api/study/help-log")?.entries)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{Canned, TestServer};
    use crate::types::AppHint;
    use crate::Token;

    #[test]
    fn the_study_view_parses_with_nulls_and_gaps() {
        let v: StudyView = serde_json::from_str(r#"{
            "profile": {"curriculum":"GCSE","year":"Year 10","latestStudy":"21:00"},
            "boards": ["AQA","OCR"],
            "subjects": [{"id":1,"subject":{"name":"Biology","board":"AQA","coursework":false,"courseworkNote":"","confidence":2,"dates":[{"kind":"exam","label":"","date":"2027-05-14"}]}}],
            "countdowns": [{"subjectId":1,"subject":"Biology","kind":"exam","label":"","date":"2027-05-14","days":167}],
            "plan": [{"date":"2026-11-28","sessions":[{"subjectId":1,"subject":"Biology","minutes":25,"why":"exam in 24 weeks"}]},{"date":"2026-11-29","sessions":[]}],
            "cards": [{"subject_id":1,"total":12,"due":5},{"subject_id":null,"total":3,"due":null}],
            "focusMinutesToday": 25, "tooLate": false, "helpLogCount": 2
        }"#).unwrap();
        assert_eq!(v.due(), 5);
        assert_eq!(v.subject(1).unwrap().subject.confidence, 2);
        assert_eq!(v.plan[0].sessions[0].minutes, 25);
        assert_eq!(v.profile.latest_study, "21:00");
        let blank: StudyView = serde_json::from_str("{}").unwrap();
        assert_eq!(blank.profile.curriculum, "GCSE");
    }

    #[test]
    fn a_subject_is_sent_in_the_servers_shape() {
        let s = Subject { name: "Art".into(), coursework: true, ..Default::default() };
        let v = serde_json::to_value(&s).unwrap();
        assert_eq!(v["courseworkNote"], "");
        assert_eq!(v["board"], "AQA");
        assert_eq!(v["confidence"], 3);
    }

    #[test]
    fn marking_and_the_help_log_parse() {
        let m: Marked = serde_json::from_str(r#"{"score":3,"outOf":4,"points":[{"point":"osmosis is water","met":true}],"nextStep":"Say partially permeable","encouragement":"Nearly!"}"#).unwrap();
        assert_eq!(m.points.len(), 1);
        assert_eq!(m.out_of, 4.0);
        let p: Practice = serde_json::from_str(r#"{"question":"Explain osmosis","marks":4,"markScheme":["a","b"],"commandWord":"Explain"}"#).unwrap();
        assert_eq!(p.command_word, "Explain");
    }

    #[test]
    fn due_cards_ask_for_one_subject() {
        let srv = TestServer::start(vec![Canned::json(200, r#"{"cards":[{"id":4,"subject_id":1,"topic":"cells","front":"Q","back":"A","ease":2.5}]}"#)]);
        let c = Client::new(&srv.url(), AppHint::Child, Token::default());
        let cards = due_cards(&c, Some(1)).unwrap();
        assert_eq!(cards[0].id, 4);
        assert!(srv.requests()[0].starts_with("GET /api/study/cards/due?subjectId=1 "));
    }
}
