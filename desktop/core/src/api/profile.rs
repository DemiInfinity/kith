//! Pip itself: Edit Pip (profile, personality), its soul and identity, its look and picture, what
//! it remembers, the changes it asked for. Also the profile panel's tabs (Today, Scheduled, Who Pip
//! is), whose routes are listed under the desk and create areas.

use crate::http::{Client, Result};
use crate::types::Profile;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const ROUTES: &[&str] = &[
    "POST /api/pip/remark",
    "GET /api/pip/remark/status",
    "GET /api/pip/wardrobe",
    "PUT /api/pip/wardrobe",
    "GET /api/pip/routine",
    "PUT /api/pip/routine",
    "POST /api/pip/wear-today",
    "PUT /api/profile",
    "GET /api/profile/sample",
    "GET /api/memories",
    "POST /api/memories",
    "DELETE /api/memories/:id",
    "GET /api/pip/changes",
    // :action is accept, decline or undo
    "POST /api/pip/changes/:id/:action",
    "PUT /api/pip/identity",
    "PUT /api/pip/soul",
    "GET /api/pip/look",
    "PUT /api/pip/look",
    "GET /api/pip/picture.png",
    // The scene composer's comic panel, saved on the desk (Scene.tsx).
    "POST /api/pip/panel",
];

/// Saves the whole profile, or just the fields in `patch` (the server merges).
pub fn put_profile(c: &Client, patch: &Value) -> Result<Profile> {
    c.put("/api/profile", patch)
}

/// The profile as the server takes it (Edit Pip saves all of it, the name trimmed, "Pip" if empty).
pub fn profile_body(p: &Profile) -> Value {
    let mut v = serde_json::to_value(p).unwrap_or(Value::Null);
    let name = p.name.trim();
    v["name"] = json!(if name.is_empty() { "Pip" } else { name });
    v
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Memory {
    pub id: i64,
    pub ts: f64,
    pub icon: String,
    pub text: String,
    pub about_date: Option<String>,
}

pub fn memories(c: &Client) -> Result<Vec<Memory>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        memories: Vec<Memory>,
    }
    Ok(c.get::<R>("/api/memories")?.memories)
}

pub fn add_memory(c: &Client, text: &str) -> Result<Value> {
    c.post("/api/memories", json!({ "text": text }))
}

pub fn forget(c: &Client, id: i64) -> Result<Value> {
    c.delete(&format!("/api/memories/{id}"))
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ChangeLine {
    /// + added, - removed, ~ changed, · a note
    pub op: String,
    pub text: String,
}

/// Something Pip asked to change about itself, or changed (with Undo).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PipChange {
    pub id: i64,
    pub ts: f64,
    /// soul, memory, personality, checkins
    pub kind: String,
    pub status: String,
    pub title: String,
    pub lines: Vec<ChangeLine>,
    pub why: String,
    pub result: String,
    pub can_undo: bool,
}

pub fn changes(c: &Client, kind: &str) -> Result<Vec<PipChange>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        changes: Vec<PipChange>,
    }
    Ok(c.get::<R>(&format!("/api/pip/changes?kind={}", super::enc(kind)))?.changes)
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct ChangeDone {
    pub change: PipChange,
    pub profile: Option<Profile>,
}

/// accept, decline or undo.
pub fn change_action(c: &Client, id: i64, action: &str) -> Result<ChangeDone> {
    c.post(&format!("/api/pip/changes/{id}/{action}"), json!({}))
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct FileMemory {
    pub id: i64,
    pub icon: String,
    pub text: String,
    pub date: Option<String>,
}

/// GET /api/pip/files: who Pip is (soul, identity, notes, memory, the recent-chats summary).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PipFiles {
    pub soul: String,
    pub soul_is_default: bool,
    pub identity: String,
    pub identity_notes: String,
    pub memories: Vec<FileMemory>,
    pub summary: String,
}

pub fn files(c: &Client) -> Result<PipFiles> {
    c.get("/api/pip/files")
}

pub fn put_soul(c: &Client, text: &str) -> Result<PipFiles> {
    c.put("/api/pip/soul", json!({ "text": text }))
}

pub fn put_identity(c: &Client, notes: &str) -> Result<PipFiles> {
    c.put("/api/pip/identity", json!({ "notes": notes }))
}

/// GET /api/pip/look: her saved 3D look (only whether there is one matters here).
pub fn has_3d_look(c: &Client) -> Result<bool> {
    let v: Value = c.get("/api/pip/look")?;
    Ok(!v.get("look").is_none_or(Value::is_null))
}

// ── The profile panel's Today and Scheduled tabs ─────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Activity {
    pub id: i64,
    pub ts: f64,
    pub icon: String,
    pub text: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DeskBudget {
    pub percent: f64,
}

/// GET /api/desk/today: what Pip did today, and the desk's budget for the day.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DeskToday {
    pub activity: Vec<Activity>,
    pub budget: DeskBudget,
}

pub fn desk_today(c: &Client) -> Result<DeskToday> {
    c.get("/api/desk/today")
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Beat {
    pub ts: f64,
    pub outcome: String,
    pub note: String,
}

/// GET /api/heartbeat
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Heartbeat {
    pub every_minutes: f64,
    pub last: Option<Beat>,
    pub next: f64,
}

pub fn heartbeat(c: &Client) -> Result<Heartbeat> {
    c.get("/api/heartbeat")
}

/// One of her own reminders or scheduled makes (GET /api/schedules).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Mine {
    pub id: i64,
    pub title: String,
    /// reminder or make
    pub kind: String,
    pub at: f64,
    pub repeat: String,
    pub active: i64,
}

pub fn schedules(c: &Client) -> Result<Vec<Mine>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        schedules: Vec<Mine>,
    }
    Ok(c.get::<R>("/api/schedules")?.schedules)
}

pub fn set_schedule_active(c: &Client, id: i64, active: bool) -> Result<Value> {
    c.patch(&format!("/api/schedules/{id}"), json!({ "active": active }))
}

pub fn delete_schedule(c: &Client, id: i64) -> Result<Value> {
    c.delete(&format!("/api/schedules/{id}"))
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Toggles {
    pub ask_how_things_went: bool,
    pub morning_hello: bool,
    pub water_while_revising: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Upcoming {
    pub date: String,
    pub text: String,
    pub icon: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct CheckinPlan {
    pub toggles: Toggles,
    pub quiet_hours: crate::types::QuietHours,
    pub max_per_day: i64,
    pub upcoming: Vec<Upcoming>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Routine {
    pub icon: String,
    pub what: String,
    pub when: String,
}

/// GET /api/pip/schedule: desk jobs, check-ins and routines.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PipSchedule {
    pub jobs: Vec<crate::types::Job>,
    pub checkins: CheckinPlan,
    pub routines: Vec<Routine>,
}

pub fn pip_schedule(c: &Client) -> Result<PipSchedule> {
    c.get("/api/pip/schedule")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_servers_shapes_parse() {
        let f: PipFiles = serde_json::from_str(r##"{"soul":"I'm Pip.","soulIsDefault":true,"identity":"# Pip","identityNotes":"","memories":[{"id":1,"icon":"💭","text":"Has a maths test on Friday","date":null}],"summary":"","childName":"Sam"}"##).unwrap();
        assert!(f.soul_is_default);
        assert_eq!(f.memories[0].text, "Has a maths test on Friday");
        let s: PipSchedule = serde_json::from_str(r#"{"jobs":[],"checkins":{"toggles":{"askHowThingsWent":true,"morningHello":false,"waterWhileRevising":true},"quietHours":{"start":"22:00","end":"07:00"},"maxPerDay":2,"upcoming":[],"recent":[]},"routines":[{"icon":"📔","what":"Write in its journal","when":"Evenings after 8pm, on days you chatted"}]}"#).unwrap();
        assert_eq!(s.checkins.max_per_day, 2);
        assert!(s.checkins.toggles.water_while_revising);
        assert_eq!(s.routines[0].what, "Write in its journal");
        let h: Heartbeat = serde_json::from_str(r#"{"everyMinutes":30,"checklist":"x","last":{"ts":1,"outcome":"asleep","note":"quiet hours"},"next":2,"recent":[]}"#).unwrap();
        assert_eq!(h.last.unwrap().outcome, "asleep");
        let t: DeskToday = serde_json::from_str(r#"{"activity":[{"id":3,"ts":5,"icon":"🎨","text":"Made a poster"}],"budget":{"slice":0.2,"percent":100,"canWork":true},"power":{}}"#).unwrap();
        assert_eq!(t.budget.percent, 100.0);
        let m: Vec<Memory> = serde_json::from_str(r#"[{"id":1,"ts":1795892841733,"icon":"💭","text":"x","about_date":null,"asked":0}]"#).unwrap();
        assert_eq!(m[0].id, 1);
        let c: ChangeDone = serde_json::from_str(r#"{"change":{"id":4,"kind":"personality","status":"undone","title":"How I talk","lines":[{"op":"~","text":"a bit sillier"}],"why":"","result":"","canUndo":false}}"#).unwrap();
        assert_eq!(c.change.lines[0].text, "a bit sillier");
        assert!(c.profile.is_none());
    }

    #[test]
    fn an_empty_name_is_saved_as_pip() {
        let p = Profile { name: "  ".into(), ..Default::default() };
        assert_eq!(profile_body(&p)["name"], "Pip");
        assert_eq!(profile_body(&p)["setupDone"], false);
    }
}
