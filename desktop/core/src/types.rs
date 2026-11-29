//! The shapes the Kith server sends, ported from packages/core/src/types.ts.
//!
//! Every field a newer server might leave out has a default, and unknown fields are ignored, so an
//! older or newer server never makes a screen fail to load. Shapes that only one feature area uses
//! live in that area's `api/<area>.rs`; the ones here are shared by the shell and several screens.

use serde::{Deserialize, Serialize};

/// Which app this is: Kith (the child's) or Kith Parent. Sent as `X-Kith-App`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum AppHint {
    #[default]
    Child,
    Parent,
}

impl AppHint {
    pub fn as_str(self) -> &'static str {
        match self {
            AppHint::Child => "child",
            AppHint::Parent => "parent",
        }
    }
}

pub type Role = AppHint;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Mood {
    #[default]
    Happy,
    Thinking,
    Sleepy,
    Resting,
    Concerned,
    /// Anything a newer server adds.
    #[serde(other)]
    Other,
}

impl Mood {
    pub fn as_str(self) -> &'static str {
        match self {
            Mood::Happy | Mood::Other => "happy",
            Mood::Thinking => "thinking",
            Mood::Sleepy => "sleepy",
            Mood::Resting => "resting",
            Mood::Concerned => "concerned",
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct HelpWith {
    pub homework: bool,
    pub stories: bool,
    pub music: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Checkins {
    pub ask_how_things_went: bool,
    pub morning_hello: bool,
    pub water_while_revising: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct NotificationChoices {
    pub checkins: bool,
    pub reminders: bool,
    pub desk_ready: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Profile {
    pub name: String,
    /// buddy, fox, cat, dragon, robot, star, frog, owl, panda (a string, so a new look still loads).
    pub look: String,
    pub traits: Vec<String>,
    pub chatty: f64,
    pub silly: f64,
    pub detail: f64,
    pub voice: String,
    pub help_with: HelpWith,
    pub checkins: Checkins,
    pub notifications: NotificationChoices,
    pub setup_done: bool,
    /// Little comments while she creates: "off", "sometimes" or "chatty" ("" is the default, sometimes).
    pub remarks: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Helpline {
    pub name: String,
    pub number: String,
    pub sub: String,
    /// "helpline" or "emergency".
    pub kind: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct QuietHours {
    pub start: String,
    pub end: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Uploads {
    pub documents: bool,
    pub images: bool,
    pub images_reason: String,
    /// Each photo waits for the grown-up's OK before the companion sees it.
    pub photo_approval: bool,
}

/// GET /api/me
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Me {
    pub role: Role,
    pub name: String,
    pub parent_label: String,
    pub profile: Profile,
    pub helplines: Vec<Helpline>,
    pub quiet_hours: QuietHours,
    pub voices: Vec<String>,
    pub kinds: Vec<String>,
    pub looks: Vec<String>,
    pub api_ready: bool,
    pub uploads: Option<Uploads>,
    pub pip_picture: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Energy {
    /// "full", "low" or "resting".
    pub mode: String,
    pub percent: f64,
    pub full_back_at: Option<f64>,
    pub week_resets_at: f64,
    pub limited_by: Option<String>,
    /// The rolling few-hour limit and the week, separately (Settings › Usage); newer servers only.
    pub window_percent: Option<f64>,
    pub week_percent: Option<f64>,
    pub window_hours: Option<f64>,
    pub window_frees_at: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Job {
    pub id: i64,
    pub ts: f64,
    pub kind: String,
    pub title: String,
    /// queued, working, done, failed
    pub status: String,
    pub progress: f64,
    pub file_id: Option<String>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Browsing {
    pub title: String,
    pub by: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DeskState {
    pub percent: f64,
    pub working: Option<Job>,
    pub browsing: Option<Browsing>,
}

/// GET /api/state: the sidebar and the desk status, polled.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppState {
    pub energy: Energy,
    pub desk: DeskState,
    pub profile: Profile,
    pub pip_picture: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Message {
    pub id: i64,
    pub ts: f64,
    /// "child" or "companion".
    pub role: String,
    pub text: String,
    pub mode: String,
    pub meta: Option<String>,
}

impl Message {
    pub fn from_child(&self) -> bool {
        self.role == "child"
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ReportInfo {
    /// now, today, fyi
    pub level: String,
    pub child_notice: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MadeJob {
    pub id: i64,
    pub title: String,
    pub kind: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Effects {
    pub memories: Vec<String>,
    pub jobs: Vec<MadeJob>,
    pub characters: Vec<i64>,
    pub changes: Vec<i64>,
    /// Google changes waiting for her yes (shapes in api/google.rs when that area is built).
    pub confirms: Vec<serde_json::Value>,
}

/// POST /api/chat: one whole turn (the server doesn't stream).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Turn {
    pub child: Message,
    pub reply: Message,
    pub mood: Mood,
    pub energy: Energy,
    pub report: Option<ReportInfo>,
    /// The turn asked for the grown-up sheet (a worry).
    pub open_help: bool,
    pub end_call: bool,
    pub effects: Effects,
}

/// A side chat (GET /api/threads).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Thread {
    pub id: i64,
    pub ts: f64,
    pub title: String,
    pub parent_id: Option<i64>,
    /// The message a side chat was split off from.
    pub from_text: Option<String>,
    pub archived: i64,
    pub updated: f64,
    pub lang: Option<String>,
    pub topic: Option<String>,
    pub messages: i64,
    pub last: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ThreadLanguage {
    pub code: String,
    pub name: String,
    pub native: String,
    pub badge: String,
    pub voice: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Threads {
    pub threads: Vec<Thread>,
    pub languages: Vec<ThreadLanguage>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DeskItem {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub icon: String,
    /// html, md, svg or json
    pub format: String,
    pub summary: String,
    pub favourite: bool,
    pub version: i64,
    pub created_at: f64,
    pub updated_at: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DeskStatus {
    pub activity: String,
    pub progress: f64,
    pub updated_at: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DeskEnergy {
    pub percent: f64,
    pub can_work: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct JournalDay {
    pub day: String,
    pub text: String,
}

/// GET /api/desk
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DeskView {
    pub reachable: bool,
    pub items: Vec<DeskItem>,
    pub status: DeskStatus,
    pub jobs: Vec<Job>,
    pub journal: Vec<JournalDay>,
    pub energy: DeskEnergy,
}

/// GET /api/public/signin: how this server signs people in (and proof it's a Kith server).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct SignInInfo {
    pub oidc: bool,
    pub dev: bool,
    #[serde(default)]
    pub label: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_turn_from_the_server_parses_and_unknown_moods_are_happy() {
        let j = r#"{"child":{"id":1,"ts":1,"role":"child","text":"hi","mode":"chat","meta":null},
            "reply":{"id":2,"ts":2,"role":"companion","text":"**hey**","mode":"chat","meta":null},
            "mood":"dancing","energy":{"mode":"full","percent":80,"fullBackAt":null,"weekResetsAt":0,"limitedBy":null},
            "report":null,"openHelp":true,"effects":{"memories":[],"jobs":[],"characters":[]},"newField":1}"#;
        let t: Turn = serde_json::from_str(j).unwrap();
        assert_eq!(t.mood, Mood::Other);
        assert_eq!(t.mood.as_str(), "happy");
        assert!(t.open_help);
        assert_eq!(t.reply.text, "**hey**");
        assert_eq!(t.energy.percent, 80.0);
    }

    #[test]
    fn me_tolerates_missing_fields() {
        let me: Me = serde_json::from_str(r#"{"role":"child","name":"Robin","helplines":[{"name":"Childline","number":"0800 1111"}]}"#).unwrap();
        assert_eq!(me.role, AppHint::Child);
        assert_eq!(me.helplines[0].number, "0800 1111");
        assert_eq!(me.profile.look, "");
    }
}
