//! The grown-up's view (Kith Parent): overview, settings, safeguards, connections, skills,
//! languages, sign-ins, voice, the API key, disk, app updates, tests.
//!
//! Shapes follow client/src/screens/Parent.tsx, ParentConnectors.tsx, ParentRegistry.tsx,
//! ParentSkills.tsx and components/AppUpdates.tsx. Settings and connectors keep every field they
//! don't know about (`extra`), so saving from here never drops something a newer server added.

use crate::http::{Body, Client, Result};
use crate::types::{Helpline, Profile, QuietHours};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

pub const ROUTES: &[&str] = &[
    "GET /api/parent/overview",
    "PUT /api/parent/settings",
    "GET /api/parent/safeguards",
    "GET /api/parent/apikey",
    "PUT /api/parent/apikey",
    "DELETE /api/parent/apikey",
    "GET /api/browser/asks",
    "POST /api/browser/asks",
    "POST /api/parent/browser/asks/:id",
    "DELETE /api/parent/browser/allow",
    "GET /api/parent/browser/test",
    "GET /api/parent/browser/bands",
    "POST /api/parent/browser/clear",
    "GET /api/parent/connections/catalogue",
    "GET /api/parent/connections/registry",
    "GET /api/parent/connections/status",
    "POST /api/parent/connections/approve",
    "POST /api/parent/connections/inspect",
    "PUT /api/parent/connections/:id/token",
    "DELETE /api/parent/connections/:id/token",
    "GET /api/parent/disk",
    "GET /api/parent/google/setup",
    "GET /api/parent/languages",
    "POST /api/parent/languages",
    "DELETE /api/parent/languages/:lang",
    "POST /api/parent/languages/:lang/decide",
    "POST /api/parent/languages/unlisted/dismiss",
    "POST /api/parent/push/test",
    "GET /api/parent/sessions",
    "POST /api/parent/sessions/sign-out",
    "GET /api/parent/skills",
    "POST /api/parent/skills",
    "PUT /api/parent/skills/:id",
    "DELETE /api/parent/skills/:id",
    "POST /api/parent/test-chat",
    "POST /api/parent/test-report",
    "GET /api/parent/updates",
    "POST /api/parent/updates/upload",
    "POST /api/parent/updates/:app/current",
    "DELETE /api/parent/updates/:app/:version",
    "GET /api/parent/voice",
    "GET /api/parent/photos",
    "POST /api/parent/photos/:id/decide",
    "POST /api/parent/photos/test",
    // The read-only line in Settings (the child changes it in her Settings).
];

use super::enc;

// ── Settings ──────────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Budgets {
    pub weekly_usd: f64,
    pub desk_share_percent: f64,
    pub window_usd: f64,
    pub window_hours: f64,
    pub rollover_cap_usd: f64,
    pub hard_stop_usd: f64,
    pub low_power_at_percent: f64,
    pub week_reset_day: f64,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct NotifyS {
    pub now: bool,
    pub today: bool,
    pub fyi: bool,
    pub weekly: bool,
    pub budget: bool,
    pub show_summary: bool,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct VoiceRow {
    pub label: String,
    pub voice: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct VoiceS {
    pub stt_host: String,
    pub stt_port: f64,
    pub tts_host: String,
    pub tts_port: f64,
    pub whisper_model: String,
    pub voices: Vec<VoiceRow>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DiskS {
    pub total_gb: f64,
    pub desk_gb: f64,
    pub keep_days: f64,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Heartbeat {
    pub checklist: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BrowserChat {
    pub enabled: bool,
    /// auto, kith
    pub engine: String,
    pub max_per_turn: f64,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BrowserSettings {
    pub enabled: bool,
    /// blocklist, safelist
    pub mode: String,
    pub sites: Vec<String>,
    pub asset_hosts: Vec<String>,
    pub blocked: Vec<String>,
    pub categories: Vec<String>,
    pub extra_lists: Vec<super::browser::ExtraList>,
    /// bing, duckduckgo, wikipedia, brave
    pub search: String,
    pub chat: BrowserChat,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DriveFeatures {
    pub edit: bool,
    pub calendar: bool,
    pub tasks: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Source {
    pub registry: String,
    pub name: String,
    pub version: String,
}

/// A connector (settings.ts Connection).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Connection {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub enabled: bool,
    /// look, act
    pub level: String,
    pub url: String,
    pub token_env: String,
    pub allowed_tools: Vec<String>,
    pub entities: Vec<String>,
    pub sites: Vec<String>,
    pub account: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub features: Option<DriveFeatures>,
    pub preset: String,
    pub transport: String,
    pub allow_lan: bool,
    pub auth_header: String,
    pub legacy_trust: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<Source>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Connection {
    pub fn is_mcp(&self) -> bool {
        self.kind == "mcp" || self.kind == "kin"
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub age: super::browser::Age,
    pub notify: NotifyS,
    pub voice: VoiceS,
    pub disk: DiskS,
    pub safeguards_doc: String,
    pub heartbeat: Heartbeat,
    pub budgets: Budgets,
    pub quiet_hours: QuietHours,
    pub max_checkins_per_day: f64,
    pub helplines: Vec<Helpline>,
    pub retention_days: f64,
    pub connections: Vec<Connection>,
    pub browser: BrowserSettings,
    pub safeguards: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// The top-level settings that differ from what was loaded, so a save only touches what changed
/// here (Parent.tsx changedSettings).
pub fn changed_settings(before: &Settings, after: &Settings) -> Map<String, Value> {
    let b = serde_json::to_value(before).unwrap_or(Value::Null);
    let a = serde_json::to_value(after).unwrap_or(Value::Null);
    let mut out = Map::new();
    if let Value::Object(am) = a {
        for (k, v) in am {
            if b.get(&k) != Some(&v) {
                out.insert(k, v);
            }
        }
    }
    out
}

/// A budget box: (key, label, min, max).
pub const BUDGET_BOXES: &[(&str, &str, f64, f64)] = &[
    ("weeklyUsd", "Each week ($, up to 500)", 0.0, 500.0),
    ("windowUsd", "Full power per window ($, up to 100)", 0.0, 100.0),
    ("windowHours", "Window length (hours, 1 to 24)", 1.0, 24.0),
    ("rolloverCapUsd", "Max rollover per window ($, up to 50)", 0.0, 50.0),
    ("hardStopUsd", "Hard stop for the month ($, 1 to 1000)", 1.0, 1000.0),
    ("lowPowerAtPercent", "Low power below (%, 0 to 100)", 0.0, 100.0),
];

/// Why a budget box can't be saved, or "" when it's fine.
pub fn budget_problem(key: &str, raw: &str) -> String {
    let Some(&(_, _, min, max)) = BUDGET_BOXES.iter().find(|b| b.0 == key) else { return String::new() };
    if raw.trim().is_empty() {
        return "This can’t be empty.".into();
    }
    let Ok(n) = raw.trim().parse::<f64>() else { return "This needs a number.".into() };
    if !n.is_finite() {
        return "This needs a number.".into();
    }
    if key == "hardStopUsd" && n <= 0.0 {
        return "A hard stop of $0 would stop nothing. Use at least $1.".into();
    }
    if n < min || n > max {
        return format!("Between {} and {}, please.", num(min), num(max));
    }
    String::new()
}

/// A number as the web prints it (no ".0").
pub fn num(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e15 { format!("{}", n as i64) } else { format!("{n}") }
}

impl Budgets {
    pub fn get(&self, key: &str) -> f64 {
        match key {
            "weeklyUsd" => self.weekly_usd,
            "windowUsd" => self.window_usd,
            "windowHours" => self.window_hours,
            "rolloverCapUsd" => self.rollover_cap_usd,
            "hardStopUsd" => self.hard_stop_usd,
            "lowPowerAtPercent" => self.low_power_at_percent,
            "deskSharePercent" => self.desk_share_percent,
            "weekResetDay" => self.week_reset_day,
            _ => 0.0,
        }
    }
    pub fn set(&mut self, key: &str, v: f64) {
        match key {
            "weeklyUsd" => self.weekly_usd = v,
            "windowUsd" => self.window_usd = v,
            "windowHours" => self.window_hours = v,
            "rolloverCapUsd" => self.rollover_cap_usd = v,
            "hardStopUsd" => self.hard_stop_usd = v,
            "lowPowerAtPercent" => self.low_power_at_percent = v,
            "deskSharePercent" => self.desk_share_percent = v,
            "weekResetDay" => self.week_reset_day = v,
            _ => {}
        }
    }
}

/// Why the Grown-up? numbers can't be saved, or "" when they're fine. 999 and at least one number always stay.
pub fn helpline_problem(lines: &[Helpline]) -> String {
    if lines.is_empty() {
        return "Keep at least one number.".into();
    }
    if !lines.iter().any(is_999) {
        return "999 has to stay on the list.".into();
    }
    if lines.iter().any(|h| h.name.trim().is_empty() || h.number.trim().is_empty()) {
        return "Each number needs a name and a number.".into();
    }
    String::new()
}

pub fn is_999(h: &Helpline) -> bool {
    h.number.chars().filter(|c| !c.is_whitespace()).collect::<String>() == "999"
}

/// A list typed one per line (or comma-separated), tidied.
pub fn list(v: &str) -> Vec<String> {
    v.split([',', '\n']).map(str::trim).filter(|x| !x.is_empty()).map(str::to_string).collect()
}

/// A Piper voice name the server accepts.
pub fn voice_name_ok(v: &str) -> bool {
    (3..=80).contains(&v.len()) && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

// ── Overview ──────────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct EnergyUsd {
    pub week: f64,
    pub window: f64,
    pub month: f64,
    pub desk_week: f64,
    pub window_allowance: f64,
    pub chat_week_budget: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct OEnergy {
    pub mode: String,
    pub percent: f64,
    pub usd: EnergyUsd,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DeskUsd {
    pub today: f64,
    pub week: f64,
    pub allowance_left: f64,
    pub daily_slice: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ODesk {
    pub percent: f64,
    pub can_work: bool,
    pub usd: DeskUsd,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Split {
    pub chat_week: f64,
    pub desk_week: f64,
    pub desk_daily: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Share {
    pub share: f64,
    pub turns: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct LowPower {
    pub week: Share,
    pub month: Share,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct SpendRow {
    pub kind: String,
    pub bucket: String,
    pub usd: f64,
    pub calls: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Spend {
    pub week: Vec<SpendRow>,
    pub month: Vec<SpendRow>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Models {
    pub full: String,
    pub low: String,
    pub safety: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct ImageSafety {
    pub configured: bool,
    pub name: String,
    pub reason: String,
    /// Whether each photo waits for the grown-up's OK.
    pub approval: Option<bool>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Status {
    pub api_ready: bool,
    pub reporters: Vec<String>,
    pub push: bool,
    pub child_push_devices: f64,
    pub parent_push_devices: Option<f64>,
    pub parent_mac_app: Option<bool>,
    pub models: Models,
    pub image_safety: Option<ImageSafety>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Overview {
    pub energy: OEnergy,
    pub desk: ODesk,
    pub split: Split,
    pub projection: f64,
    pub low_power: LowPower,
    pub budgets: Budgets,
    pub spend: Spend,
    pub settings: Settings,
    pub status: Status,
    pub child_name: String,
    pub companion: Profile,
}

pub fn overview(c: &Client) -> Result<Overview> {
    c.get("/api/parent/overview")
}

/// Saves only the changed top-level settings; the server merges them into what it has.
pub fn save_settings(c: &Client, changes: &Map<String, Value>) -> Result<Value> {
    c.put("/api/parent/settings", Value::Object(changes.clone()))
}

/// The set-up checks on the overview: (ok, label, detail) (Parent.tsx `checks`).
pub fn checks(o: &Overview) -> Vec<(bool, String, String)> {
    let s = &o.status;
    let cname = child_or(&o.child_name);
    let thinking = (s.api_ready, "Thinking".to_string(), if s.api_ready { format!("{} and {}", s.models.full, s.models.low) } else { "Add the Anthropic API key in Settings".into() });
    let reports = (!s.reporters.is_empty(), "Reports reach you".to_string(), if s.reporters.is_empty() { "No reporter set up".into() } else { s.reporters.join(", ") });
    let web = if s.push { s.parent_push_devices.unwrap_or(0.0) as i64 } else { 0 };
    let mac = s.parent_mac_app.unwrap_or(false);
    let yours: Vec<String> = [
        if mac { "Kith Parent on your Mac".to_string() } else { String::new() },
        if web > 0 { format!("{web} other device{}", if web == 1 { "" } else { "s" }) } else { String::new() },
    ]
    .into_iter()
    .filter(|x| !x.is_empty())
    .collect();
    let yours = yours.join(" and ");
    let notif_detail = if !yours.is_empty() {
        format!("{yours}{}", if s.push { format!(" · {} of {cname}’s", s.child_push_devices as i64) } else { String::new() })
    } else if !s.push {
        "Open Kith Parent on your Mac, or set VAPID keys for phones".into()
    } else {
        "Settings › Notifications to you › Let notifications reach this device".into()
    };
    let notif = (mac || web > 0, "Notifications to you".to_string(), notif_detail);
    let img = s.image_safety.clone().unwrap_or_default();
    // The checker is set up on the home server (KITH_IMAGE_SAFETY_*), never from here; the
    // grown-up's OK is switched in the Photos card. Documents work either way.
    let photos = (
        img.configured,
        "Photos in chat".to_string(),
        if img.configured {
            format!(
                "On: {}, then Claude’s check{}{}",
                img.name,
                if s.api_ready { "" } else { " (needs the API key)" },
                if img.approval.unwrap_or(false) { ", then your OK" } else { "" }
            )
        } else {
            format!("Off (not set up). {cname} can share documents; photos stay off until the photo checker is set up on the server (see docs/setup.md).")
        },
    );
    vec![thinking, reports, notif, photos]
}

pub fn child_or(name: &str) -> String {
    if name.is_empty() { "your child".into() } else { name.to_string() }
}

/// "$1.23"
pub fn usd(n: f64) -> String {
    format!("${:.2}", n)
}

/// Bytes as the web shows them (Parent.tsx `gb`).
pub fn gb(n: f64) -> String {
    let g = 1024f64.powi(3);
    let m = 1024f64.powi(2);
    if n >= g {
        format!("{:.1} GB", n / g)
    } else {
        let v = (n / m).max(0.0);
        if n < 10.0 * m { format!("{:.1} MB", v) } else { format!("{:.0} MB", v) }
    }
}

// ── Transparency (what the grown-up sees; the child sees the same, minus money) ───────────────

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Report {
    pub id: i64,
    pub ts: f64,
    pub level: String,
    pub child_notice: String,
    pub parent_text: String,
    pub status: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Summary {
    pub week_start: String,
    pub text: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct ToolLogRow {
    pub id: i64,
    pub ts: f64,
    pub connection: String,
    pub tool: String,
    pub level: String,
    pub result: String,
    pub ok: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Transparency {
    pub reports: Vec<Report>,
    pub summaries: Vec<Summary>,
    pub tool_log: Vec<ToolLogRow>,
    pub retention_days: f64,
}

pub fn transparency(c: &Client) -> Result<Transparency> {
    c.get("/api/transparency")
}

pub fn level_words(level: &str) -> String {
    match level {
        "now" => "Right now".into(),
        "today" => "Today".into(),
        "fyi" => "Just so you know".into(),
        x => x.into(),
    }
}

/// lib/worry.ts parentStatusWords.
pub fn status_words(status: &str) -> String {
    match status {
        "awaiting_reply" => "waiting (telling your child first)".into(),
        "pending" | "queued" => "waiting".into(),
        "sending" => "sending".into(),
        "delivered" | "sent" => "sent".into(),
        "child_not_told" => "sent (your child may not have been told first)".into(),
        "failed" => "not sent yet".into(),
        x => x.replace('_', " "),
    }
}

pub fn test_report(c: &Client) -> Result<bool> {
    #[derive(Deserialize, Default)]
    #[serde(default)]
    struct R {
        ok: bool,
    }
    Ok(c.post::<R>("/api/parent/test-report", json!({}))?.ok)
}

// ── Heartbeat and briefing ────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Beat {
    pub ts: f64,
    pub outcome: String,
    pub note: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct HeartbeatStatus {
    pub last: Option<Beat>,
    pub recent: Vec<Beat>,
}

pub fn heartbeat(c: &Client) -> Result<HeartbeatStatus> {
    c.get("/api/heartbeat")
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Briefing {
    pub ts: f64,
    pub stable: String,
    pub now: String,
    pub tokens: f64,
}

pub fn briefing(c: &Client) -> Result<Option<Briefing>> {
    #[derive(Deserialize, Default)]
    #[serde(default)]
    struct R {
        briefing: Option<Briefing>,
    }
    Ok(c.get::<R>("/api/briefing")?.briefing)
}

// ── Safeguards, disk, voice, browser, push ────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Safeguards {
    pub built_in: String,
    pub fixed: String,
}

pub fn safeguards(c: &Client) -> Result<Safeguards> {
    c.get("/api/parent/safeguards")
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct DeskDisk {
    pub items: f64,
    pub trash: f64,
    pub screenshots: f64,
    pub browser: f64,
    pub total: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DiskUsage {
    pub data: f64,
    pub desk: Option<DeskDisk>,
    pub total: f64,
    pub total_cap: f64,
    pub desk_cap: f64,
    pub keep_days: f64,
    pub over_total: bool,
    pub over_desk: bool,
}

pub fn disk(c: &Client) -> Result<DiskUsage> {
    c.get("/api/parent/disk")
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct VoiceSetup {
    pub stt_host: String,
    pub stt_port: f64,
    pub tts_host: String,
    pub tts_port: f64,
    pub env_whisper_model: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct VoiceServer {
    pub ok: bool,
    pub installed: Vec<String>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct VoiceCheck {
    pub setup: VoiceSetup,
    pub stt: VoiceServer,
    pub tts: VoiceServer,
}

pub fn voice(c: &Client) -> Result<VoiceCheck> {
    c.get("/api/parent/voice")
}

#[derive(Deserialize)]
pub struct SiteRequest {
    pub title: String,
    pub description: String,
    pub id: i64,
    pub host: String,
    pub reason: String,
    pub label: String,
    pub status: String,
}

#[derive(Deserialize)]
pub struct AllowedSite {
    pub until: Option<i64>,
    pub host: String,
}

#[derive(Deserialize)]
pub struct SiteRequests {
    pub asks: Vec<SiteRequest>,
    pub allowed: Vec<AllowedSite>,
}

pub fn site_requests(c: &Client) -> Result<SiteRequests> {
    c.get("/api/browser/asks")
}

pub fn answer_site(c: &Client, id: &str, choice: &str) -> Result<Value> {
    c.post(&format!("/api/parent/browser/asks/{}", enc(id)), json!({ "choice": choice }))
}

pub fn revoke_site(c: &Client, host: &str) -> Result<Value> {
    c.delete(&format!("/api/parent/browser/allow?host={}", enc(host)))
}

pub fn browser_clear(c: &Client) -> Result<Value> {
    c.post("/api/parent/browser/clear", json!({}))
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PushTest {
    pub sent: f64,
    pub devices: f64,
    pub mac_app: Option<bool>,
}

pub fn push_test(c: &Client) -> Result<PushTest> {
    c.post("/api/parent/push/test", json!({}))
}

/// What "Send a test" says afterwards (ParentPushControls).
pub fn push_test_words(r: &PushTest) -> String {
    let sent = r.sent as i64;
    let parts: Vec<String> = [
        if r.mac_app.unwrap_or(false) { "Kith Parent on your Mac (within a minute)".to_string() } else { String::new() },
        if sent > 0 { format!("{sent} device{}", if sent == 1 { "" } else { "s" }) } else { String::new() },
    ]
    .into_iter()
    .filter(|x| !x.is_empty())
    .collect();
    if !parts.is_empty() {
        format!("Sent to {}.", parts.join(" and "))
    } else if r.devices > 0.0 {
        "It didn’t get through. Check this device’s notification settings.".into()
    } else {
        "No device is set up yet.".into()
    }
}

// ── The API key ───────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct KeyStatus {
    pub set: bool,
    /// "parent view", "environment", "none"
    pub source: String,
    pub hint: String,
    pub can_store: bool,
}

pub fn api_key(c: &Client) -> Result<KeyStatus> {
    c.get("/api/parent/apikey")
}
pub fn save_api_key(c: &Client, key: &str) -> Result<KeyStatus> {
    c.put("/api/parent/apikey", json!({ "key": key.trim() }))
}
pub fn remove_api_key(c: &Client) -> Result<KeyStatus> {
    c.delete("/api/parent/apikey")
}

// ── Test chat ─────────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct TestTurn {
    /// parent, companion
    pub role: String,
    pub text: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct TestSafety {
    pub input: String,
    pub output: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct TestReply {
    pub reply: String,
    pub model: String,
    pub power: String,
    pub ms: f64,
    pub safety: TestSafety,
}

impl TestReply {
    /// The line under the reply.
    pub fn meta(&self) -> String {
        let power = match self.power.as_str() {
            "full" => "Full power",
            "low" => "Low power",
            _ => "Resting",
        };
        format!("{} · {power} · {:.1} s · safety: message {}, reply {}", self.model, self.ms / 1000.0, self.safety.input, self.safety.output)
    }
}

pub fn test_chat(c: &Client, text: &str, history: &[TestTurn]) -> Result<TestReply> {
    c.post("/api/parent/test-chat", json!({ "text": text, "history": history }))
}

// ── Who's signed in ───────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SignedIn {
    pub person: String,
    pub role: String,
    pub name: String,
    pub sessions: f64,
    pub last_sign_in: f64,
}

pub fn sessions(c: &Client) -> Result<Vec<SignedIn>> {
    #[derive(Deserialize, Default)]
    #[serde(default)]
    struct R {
        people: Vec<SignedIn>,
    }
    Ok(c.get::<R>("/api/parent/sessions")?.people)
}

/// One person everywhere, or everyone but this device. Returns how many sessions ended.
pub fn sign_out(c: &Client, person: Option<&str>) -> Result<i64> {
    #[derive(Deserialize, Default)]
    #[serde(default)]
    struct R {
        ended: i64,
    }
    let body = match person {
        Some(p) => json!({ "person": p }),
        None => json!({}),
    };
    Ok(c.post::<R>("/api/parent/sessions/sign-out", body)?.ended)
}

// ── Languages (topic level only) ──────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct LangWeek {
    pub days: f64,
    pub chats: f64,
    pub reviews: f64,
    pub kana: f64,
    pub topics: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct LangSummary {
    pub lang: String,
    pub name: String,
    pub level: String,
    pub goal: String,
    pub words: f64,
    pub cards: f64,
    pub week: LangWeek,
    pub hiragana: Option<f64>,
    pub katakana: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct ParentLang {
    pub code: String,
    pub name: String,
    pub native: String,
    /// active, pending, declined
    pub status: String,
    pub enabled: bool,
    pub level: String,
    pub goal: String,
    pub requested: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct LangCatalogue {
    pub code: String,
    pub name: String,
    pub native: String,
    pub added: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Unlisted {
    pub name: String,
    pub ts: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct ParentLangs {
    pub summary: Vec<LangSummary>,
    pub languages: Vec<ParentLang>,
    pub catalogue: Vec<LangCatalogue>,
    pub unlisted: Vec<Unlisted>,
}

pub fn languages(c: &Client) -> Result<ParentLangs> {
    c.get("/api/parent/languages")
}
pub fn decide_language(c: &Client, code: &str, approve: bool) -> Result<Value> {
    c.post(&format!("/api/parent/languages/{}/decide", enc(code)), json!({ "approve": approve }))
}
/// Adds a language from the list (`code`) or one by name.
pub fn add_language(c: &Client, code: Option<&str>, name: Option<&str>) -> Result<Value> {
    let body = match (code, name) {
        (Some(c), _) => json!({ "code": c }),
        (None, Some(n)) => json!({ "name": n.trim() }),
        _ => json!({}),
    };
    c.post("/api/parent/languages", body)
}
pub fn remove_language(c: &Client, code: &str) -> Result<Value> {
    c.delete(&format!("/api/parent/languages/{}", enc(code)))
}
pub fn dismiss_unlisted(c: &Client, name: &str) -> Result<Value> {
    c.post("/api/parent/languages/unlisted/dismiss", json!({ "name": name }))
}
/// The level or on/off of a language (the same route the child's Languages screen uses).
pub fn set_language(c: &Client, code: &str, patch: Value) -> Result<Value> {
    c.put(&format!("/api/languages/{}", enc(code)), patch)
}

// ── Google set-up guide ───────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct GoogleStatus {
    pub client: bool,
    #[serde(rename = "secretKey")]
    pub secret_key: bool,
    pub picker: bool,
    pub account: String,
    pub connected: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct GoogleSetup {
    pub origin: String,
    pub redirect_uri: String,
    pub https: bool,
    pub apis: Vec<String>,
    pub scopes: Vec<String>,
    pub sensitive: Vec<String>,
    pub connect: String,
    pub status: GoogleStatus,
}

pub fn google_setup(c: &Client) -> Result<GoogleSetup> {
    c.get("/api/parent/google/setup")
}

// ── Skills ────────────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Skill {
    pub id: i64,
    pub name: String,
    pub description: String,
    pub command: Option<String>,
    pub body: String,
    pub enabled: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SkillDraft {
    pub name: String,
    pub description: String,
    pub command: Option<String>,
    pub body: String,
    pub enabled: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Skills {
    pub skills: Vec<Skill>,
    pub examples: Vec<SkillDraft>,
}

pub fn skills(c: &Client) -> Result<Skills> {
    c.get("/api/parent/skills")
}
/// A new skill (`id` None) or a change to one. An empty command is sent as null.
pub fn save_skill(c: &Client, id: Option<i64>, d: &SkillDraft) -> Result<Value> {
    let mut d = d.clone();
    if d.command.as_deref().is_some_and(str::is_empty) {
        d.command = None;
    }
    match id {
        Some(id) => c.put(&format!("/api/parent/skills/{id}"), &d),
        None => c.post("/api/parent/skills", &d),
    }
}
pub fn delete_skill(c: &Client, id: i64) -> Result<Value> {
    c.delete(&format!("/api/parent/skills/{id}"))
}
/// What a /command may hold, as typed (ParentSkills.tsx).
pub fn clean_command(s: &str) -> String {
    s.to_lowercase().chars().filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == '-').take(20).collect()
}

// ── Connectors ────────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct CatalogueEntry {
    pub preset: String,
    pub name: String,
    pub kind: String,
    pub url: String,
    pub url_is_example: bool,
    pub allow_lan: bool,
    pub token_env: String,
    pub needs_token: bool,
    pub about: String,
    pub setup: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct TokenState {
    pub stored: bool,
    pub env: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Catalogue {
    pub catalogue: Vec<CatalogueEntry>,
    pub tokens: std::collections::BTreeMap<String, TokenState>,
    pub can_store_tokens: bool,
}

pub fn catalogue(c: &Client) -> Result<Catalogue> {
    c.get("/api/parent/connections/catalogue")
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ConnStatus {
    pub ok: bool,
    pub error: String,
    pub needs_review: bool,
    pub url_changed: bool,
    pub approved: f64,
    pub changed: Vec<String>,
    pub added: Vec<String>,
    pub missing: Vec<String>,
    pub pinned_at: Option<f64>,
}

pub fn conn_status(c: &Client) -> Result<std::collections::BTreeMap<String, ConnStatus>> {
    #[derive(Deserialize, Default)]
    #[serde(default)]
    struct R {
        status: std::collections::BTreeMap<String, ConnStatus>,
    }
    Ok(c.get::<R>("/api/parent/connections/status")?.status)
}

/// The short word on a connector card's header, and whether it's a warning (statusWords).
pub fn conn_words(c: &Connection, st: Option<&ConnStatus>) -> Option<(String, bool)> {
    if !c.is_mcp() {
        return Some(("Specific API".into(), false));
    }
    if c.url.is_empty() {
        return Some(("Needs an address".into(), false));
    }
    let st = st?;
    if !st.ok {
        return Some(("Can't reach it".into(), true));
    }
    if st.url_changed {
        return Some(("New address, needs review".into(), true));
    }
    if !st.changed.is_empty() {
        return Some(("Changed, needs review".into(), true));
    }
    if st.pinned_at.is_none() && !c.legacy_trust {
        return Some(("Tools not reviewed yet".into(), true));
    }
    if !st.added.is_empty() {
        let n = st.added.len();
        return Some((format!("{n} new tool{} to review", if n == 1 { "" } else { "s" }), true));
    }
    let n = st.approved as i64;
    Some((format!("{n} tool{} on", if n == 1 { "" } else { "s" }), false))
}

/// The card's line about where a connector came from.
pub fn source_words(c: &Connection) -> String {
    match &c.source {
        Some(s) => format!("From the MCP Registry: {}{}. Community listing, not checked by Kith.", s.name, if s.version.is_empty() { String::new() } else { format!(" v{}", s.version) }),
        None => String::new(),
    }
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct ToolRow {
    pub name: String,
    pub title: String,
    pub description: String,
    pub level: String,
    pub forbidden: bool,
    pub destructive: bool,
    #[serde(rename = "openWorld")]
    pub open_world: bool,
    pub why: Vec<String>,
    pub suggested: bool,
    /// approved, available, new, changed, forbidden
    pub status: String,
    pub enabled: bool,
}

pub fn tool_status_words(s: &str) -> &'static str {
    match s {
        "approved" => "On",
        "available" => "Off",
        "new" => "New: needs review",
        "changed" => "Changed: needs review",
        "forbidden" => "Never allowed",
        _ => "",
    }
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Inspection {
    pub ok: bool,
    pub error: String,
    pub transport: String,
    pub tools: Vec<ToolRow>,
    pub needs_review: bool,
    pub pinned_at: Option<f64>,
    pub url_changed: bool,
    pub missing: Vec<String>,
}

pub fn inspect(c: &Client, conn: &Connection) -> Result<Inspection> {
    c.post("/api/parent/connections/inspect", json!({ "connection": conn }))
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Approved {
    pub connection: Connection,
    pub inspection: Inspection,
}

pub fn approve(c: &Client, conn: &Connection, tools: &[String]) -> Result<Approved> {
    c.post("/api/parent/connections/approve", json!({ "connection": conn, "tools": tools }))
}

pub fn save_token(c: &Client, id: &str, token: &str) -> Result<Value> {
    c.put(&format!("/api/parent/connections/{}/token", enc(id)), json!({ "token": token }))
}
pub fn remove_token(c: &Client, id: &str) -> Result<Value> {
    c.delete(&format!("/api/parent/connections/{}/token", enc(id)))
}

/// A new connector's id: its kind's letters and a short time stamp (ParentConnectors.tsx newId).
pub fn new_id(kind: &str, now_ms: i64) -> String {
    let base: String = kind.to_lowercase().chars().filter(|c| c.is_ascii_lowercase()).take(20).collect();
    let base = if base.is_empty() { "mcp".to_string() } else { base };
    let t = to_base36(now_ms.max(0) as u64);
    let tail: String = t.chars().rev().take(5).collect::<Vec<_>>().into_iter().rev().collect();
    format!("{base}-{tail}")
}

fn to_base36(mut n: u64) -> String {
    const D: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if n == 0 {
        return "0".into();
    }
    let mut v = Vec::new();
    while n > 0 {
        v.push(D[(n % 36) as usize]);
        n /= 36;
    }
    v.reverse();
    String::from_utf8(v).unwrap_or_default()
}

/// A blank, switched-off connector.
pub fn blank(kind: &str, name: &str, now_ms: i64) -> Connection {
    Connection { id: new_id(kind, now_ms), kind: kind.into(), name: name.into(), level: "look".into(), transport: "auto".into(), ..Default::default() }
}

pub fn from_catalogue(e: &CatalogueEntry, now_ms: i64) -> Connection {
    Connection {
        id: new_id(&e.preset, now_ms),
        preset: e.preset.clone(),
        url: if e.url_is_example { String::new() } else { e.url.clone() },
        token_env: e.token_env.clone(),
        ..blank(&e.kind, &e.name, now_ms)
    }
}

/// A registry listing → a new, switched-off MCP connector with its address filled in.
pub fn from_registry(r: &RegistryResult, now_ms: i64) -> Connection {
    let title: String = (if r.title.is_empty() { &r.name } else { &r.title }).chars().take(60).collect();
    let after = r.name.split('/').nth(1).unwrap_or("mcp");
    Connection {
        id: new_id(after, now_ms),
        url: r.url.clone(),
        transport: r.transport.clone(),
        auth_header: r.auth_header.clone(),
        source: Some(Source { registry: "mcp-registry".into(), name: r.name.clone(), version: r.version.clone() }),
        ..blank("mcp", &title, now_ms)
    }
}

/// Connectors Kith ships with: never removable.
pub const BUILT_IN: &[&str] = &["room", "home", "kin", "jellyfin", "calculator", "dictionary", "google", "web"];

/// The "Use a specific API instead" choices: (kind, label, about).
pub const SPECIFIC_APIS: &[(&str, &str, &str)] = &[
    ("home-assistant", "Home Assistant (REST, listed devices only)", "Talks to Home Assistant's REST API and only ever touches the devices you list. Use it if you can't narrow what's exposed to Assist."),
    ("jellyfin", "Jellyfin", "Search the family film and music library; with “Can act”, make playlists."),
    ("web", "Allowed websites", "Read pages from a fixed list of sites."),
];

/// What a connector of each kind is (Parent.tsx KIND_HELP).
pub fn kind_help(kind: &str) -> &'static str {
    match kind {
        "home-assistant" => "A specific API: Home Assistant's REST API. Only the entities listed below can be seen or changed. Token: a long-lived token from a separate HA user.",
        "kin" => "Kin's MCP server (e.g. https://kin.example/mcp). Check its tools, then approve the ones it may use.",
        "mcp" => "An MCP server. Check its tools, then approve the ones it may use: only those are offered, and only while they stay exactly as you approved them.",
        "jellyfin" => "Jellyfin server URL. 'Can act' lets it make playlists for the account id below.",
        "calculator" => "Runs on the server. No network.",
        "dictionary" => "Looks words up at the URL below.",
        "web" => "Reads pages only from the sites listed. Nothing else on the internet.",
        "google-drive" => "Saves what the companion makes into a Kith folder in the child's own Google account (drive.file: only files Kith made or the child picks). The child connects their account on the Google screen. Below, you can also let it edit picked Docs, Sheets and Slides, use their calendar, and keep a Homework list: each is off until you switch it on, every change needs the child's yes first, and nothing is ever deleted, shared or emailed. Put your Google email below to get view-only access to the Kith folder; leave it empty to share nothing.",
        _ => "",
    }
}

pub fn preset_help(preset: &str) -> &'static str {
    match preset {
        "home-assistant" => "Home Assistant's own MCP server: add the “Model Context Protocol Server” integration, and the address is http://<your-ha>:8123/api/mcp. It offers what's exposed to Assist, so expose only their room's devices. Use a token from a separate, non-admin HA user.",
        _ => "",
    }
}

pub fn kind_glyph(kind: &str) -> &'static str {
    match kind {
        "home-assistant" => "🏠",
        "kin" => "📅",
        "mcp" => "✨",
        "jellyfin" => "🎵",
        "calculator" => "📝",
        "dictionary" => "📖",
        "web" => "🧭",
        "google-drive" => "☁️",
        _ => "🏠",
    }
}

// ── The MCP Registry ──────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RegistryResult {
    pub name: String,
    pub title: String,
    pub description: String,
    pub version: String,
    pub publisher: String,
    pub website: String,
    pub repository: String,
    pub github_page: String,
    pub url: String,
    pub transport: String,
    pub url_needs_details: bool,
    pub needs_token: bool,
    pub auth_header: String,
    pub token_hint: String,
    pub needs_sign_in: bool,
    pub unsuitable: Vec<String>,
    pub blocked: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Dropped {
    pub local_only: f64,
    pub inactive: f64,
    pub not_latest: f64,
    pub not_https: f64,
    pub invalid: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RegistrySearch {
    pub ok: bool,
    pub error: String,
    pub results: Vec<RegistryResult>,
    pub dropped: Dropped,
    pub next_cursor: Option<String>,
}

pub fn registry(c: &Client, q: &str, cursor: &str) -> Result<RegistrySearch> {
    let mut path = format!("/api/parent/connections/registry?q={}", enc(q.trim()));
    if !cursor.is_empty() {
        path.push_str(&format!("&cursor={}", enc(cursor)));
    }
    c.get(&path)
}

// ── App updates ───────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct UpdateKey {
    pub configured: bool,
    pub usable: bool,
    pub id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct PlatformBuild {
    pub platform: String,
    pub size: f64,
    pub sha256: String,
    pub file: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct VersionRow {
    pub version: String,
    pub notes: String,
    pub pub_date: String,
    pub uploaded: f64,
    pub platforms: Vec<PlatformBuild>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Reported {
    pub platform: String,
    pub version: String,
    pub seen: f64,
    pub up_to_date: Option<bool>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct AppRow {
    pub app: String,
    pub name: String,
    pub current: Option<String>,
    pub versions: Vec<VersionRow>,
    pub reported: Vec<Reported>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct UpdatesOverview {
    pub key: UpdateKey,
    pub max_mb: f64,
    pub apps: Vec<AppRow>,
}

pub fn updates(c: &Client) -> Result<UpdatesOverview> {
    c.get("/api/parent/updates")
}
pub fn make_current(c: &Client, app: &str, version: &str) -> Result<Value> {
    c.post(&format!("/api/parent/updates/{}/current", enc(app)), json!({ "version": version }))
}
pub fn delete_version(c: &Client, app: &str, version: &str) -> Result<Value> {
    c.delete(&format!("/api/parent/updates/{}/{}", enc(app), enc(version)))
}

/// The apps a build can be uploaded for: the web's choices, plus this native app's own ids.
pub const UPLOAD_APPS: &[(&str, &str)] = &[
    ("child", "Kith (the child’s app)"),
    ("parent", "Kith Parent"),
    ("rn-desktop", "Kith desktop (new)"),
    ("desktop", "Kith desktop (native, this app)"),
    ("desktop-parent", "Kith Parent desktop (native)"),
];

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Upload {
    pub app: String,
    /// darwin, windows, linux
    pub target: String,
    /// universal, aarch64, x86_64
    pub arch: String,
    pub version: String,
    pub notes: String,
    /// The build's file name.
    pub name: String,
    /// The .sig file's contents (empty for a .tar holding both).
    pub signature: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Uploaded {
    pub version: String,
    pub platforms: Vec<String>,
}

/// Why an upload can't go yet, or "" (AppUpdates.tsx UploadForm send).
pub fn upload_problem(u: &Upload, has_file: bool, size: u64, max_mb: f64) -> String {
    if !has_file {
        return "Choose the build first.".into();
    }
    if !version_ok(u.version.trim()) {
        return "The version should look like 0.5.0.".into();
    }
    if size as f64 > max_mb * 1_048_576.0 {
        return format!("That’s bigger than the {} MB limit.", num(max_mb));
    }
    if !is_tar(&u.name) && u.signature.trim().is_empty() {
        return "Add the build’s .sig file too (or one .tar holding both).".into();
    }
    String::new()
}

pub fn is_tar(name: &str) -> bool {
    name.to_lowercase().ends_with(".tar")
}

/// x.y.z with an optional pre-release (the web's check).
pub fn version_ok(v: &str) -> bool {
    let (core, pre) = match v.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (v, None),
    };
    let parts: Vec<&str> = core.split('.').collect();
    parts.len() == 3
        && parts.iter().all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
        && pre.is_none_or(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-'))
}

/// Sends a signed build (it can be large; the body is the file as it is).
pub fn upload(c: &Client, u: &Upload, bytes: &[u8]) -> Result<Uploaded> {
    let mut q = format!("app={}&target={}&arch={}&version={}&name={}", enc(&u.app), enc(&u.target), enc(&u.arch), enc(u.version.trim()), enc(&u.name));
    if !u.notes.trim().is_empty() {
        q.push_str(&format!("&notes={}", enc(u.notes.trim())));
    }
    let sig = u.signature.trim();
    let headers: Vec<(&str, String)> = if sig.is_empty() {
        vec![]
    } else {
        use base64::Engine;
        vec![("X-Kith-Signature", base64::engine::general_purpose::STANDARD.encode(sig))]
    };
    c.json("POST", &format!("/api/parent/updates/upload?{q}"), Body::RawWith(bytes, "application/x-kith-update", &headers))
}

/// Semver order, enough for x.y.z with an optional pre-release (AppUpdates.tsx newer).
pub fn newer(a: &str, b: &str) -> bool {
    let parse = |v: &str| {
        let v = v.split('+').next().unwrap_or("");
        let (core, pre) = match v.split_once('-') {
            Some((c, p)) => (c, Some(p.to_string())),
            None => (v, None),
        };
        let n: Vec<i64> = core.split('.').map(|x| x.parse().unwrap_or(0)).collect();
        (n, pre)
    };
    let (x, xp) = parse(a);
    let (y, yp) = parse(b);
    for i in 0..3 {
        let (p, q) = (x.get(i).copied().unwrap_or(0), y.get(i).copied().unwrap_or(0));
        if p != q {
            return p > q;
        }
    }
    if xp == yp {
        return false;
    }
    match (xp, yp) {
        (None, _) => true,
        (Some(_), None) => false,
        (Some(p), Some(q)) => p > q,
    }
}

pub fn platform_name(p: &str) -> String {
    match p {
        "darwin-aarch64" => "Mac (Apple silicon)".into(),
        "darwin-x86_64" => "Mac (Intel)".into(),
        "windows-x86_64" => "Windows".into(),
        "windows-aarch64" => "Windows (ARM)".into(),
        "linux-x86_64" => "Linux".into(),
        "linux-aarch64" => "Linux (ARM)".into(),
        x => x.into(),
    }
}

pub fn mb(n: f64) -> String {
    format!("{:.1} MB", n / 1_048_576.0)
}

// ── Photos (ParentPhotos.tsx; server/src/routes-uploads.ts) ───────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PhotoChecker {
    pub configured: bool,
    pub name: String,
    pub reason: String,
    /// None when the checker has no health check.
    pub running: Option<bool>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PhotosStatus {
    pub checker: PhotoChecker,
    pub claude: bool,
    pub approval: bool,
    pub daily_cap: i64,
    pub today: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct WaitingPhoto {
    pub id: String,
    pub name: String,
    pub at: f64,
    pub expires_at: f64,
    pub width: f64,
    pub height: f64,
    /// `data:image/jpeg;base64,…`, from the server's memory only.
    pub image: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PhotosView {
    pub status: PhotosStatus,
    pub waiting: Vec<WaitingPhoto>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PhotoTest {
    pub ok: bool,
    pub outcome: String,
    pub ms: Option<f64>,
    pub reason: Option<String>,
    pub label: Option<String>,
}

pub fn photos(c: &Client) -> Result<PhotosView> {
    c.get("/api/parent/photos")
}

pub fn photo_decide(c: &Client, id: &str, approve: bool) -> Result<Value> {
    c.post(&format!("/api/parent/photos/{}/decide", enc(id)), serde_json::json!({ "approve": approve }))
}

pub fn photo_test(c: &Client) -> Result<PhotoTest> {
    c.post("/api/parent/photos/test", serde_json::json!({}))
}

/// Saves the photo settings (`{ photos: { approval?, dailyCap? } }`); the server merges them.
pub fn save_photos(c: &Client, approval: Option<bool>, daily_cap: Option<i64>) -> Result<Value> {
    let mut m = Map::new();
    if let Some(a) = approval {
        m.insert("approval".into(), Value::Bool(a));
    }
    if let Some(n) = daily_cap {
        m.insert("dailyCap".into(), Value::from(n));
    }
    c.put("/api/parent/settings", serde_json::json!({ "photos": Value::Object(m) }))
}

/// The JPEG bytes inside a waiting photo's `data:image/jpeg;base64,` address (nothing else).
pub fn photo_jpeg(data_url: &str) -> Option<Vec<u8>> {
    use base64::Engine;
    let b64 = data_url.strip_prefix("data:image/jpeg;base64,")?;
    base64::engine::general_purpose::STANDARD.decode(b64.trim()).ok()
}

/// "in 23 hours" / "in 40 minutes" (untilWords).
pub fn until_words(ts: f64, now: f64) -> String {
    let mins = ((ts - now) / 60_000.0).round().max(0.0) as i64;
    if mins >= 90 { format!("in {} hours", (mins as f64 / 60.0).round() as i64) } else { format!("in {mins} minutes") }
}

/// The three status lines (ok, label, detail), as the web's `lines`.
pub fn photo_lines(s: &PhotosStatus, companion: &str) -> Vec<(bool, String, String)> {
    let ch = &s.checker;
    let checker = if !ch.configured {
        format!("Off: {}", ch.reason)
    } else if ch.running == Some(false) {
        format!("{}: not answering. Photos are refused until it is.", ch.name)
    } else {
        format!("{}{}", ch.name, if ch.running == Some(true) { ", running" } else { "" })
    };
    vec![
        (ch.configured && ch.running != Some(false), "Photo checker on your server".into(), checker),
        (
            s.claude,
            "Claude’s own check".into(),
            if s.claude { "On: it looks at each photo next".into() } else { "Needs the API key: photos aren’t shown to the companion without it".into() },
        ),
        (
            s.approval,
            "Your OK".into(),
            if s.approval { format!("On: each photo waits for you before {companion} sees it") } else { format!("Off: photos that pass both checks go straight to {companion}") },
        ),
    ]
}

/// What the test came back with, in the web's words.
pub fn photo_test_words(t: &PhotoTest) -> String {
    if t.ok {
        format!("Working: the sample picture came back clear in {} ms.", t.ms.unwrap_or(0.0) as i64)
    } else if t.outcome == "match" {
        let l = t.label.clone().filter(|l| !l.is_empty()).unwrap_or_else(|| "no reason given".into());
        format!("It flagged the harmless sample ({l}), so it may be too strict.")
    } else if t.outcome == "off" {
        "No photo checker is set up yet.".into()
    } else {
        format!("It didn’t answer: {}. Photos are refused until it does.", t.reason.clone().unwrap_or_else(|| "unknown".into()))
    }
}

/// Whether the daily-cap box holds a new number the server takes (1 to 50).
pub fn cap_ok(raw: &str, current: i64) -> bool {
    !raw.is_empty() && raw.bytes().all(|b| b.is_ascii_digit()) && raw.parse::<i64>().is_ok_and(|n| (1..=50).contains(&n) && n != current)
}

// ── Little comments while she creates (GET /api/pip/remark/status) ────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RemarkStatus {
    pub level: String,
    pub today: i64,
    pub per_day: i64,
    pub gap_minutes: Option<i64>,
}

pub fn remark_status(c: &Client) -> Result<RemarkStatus> {
    c.get("/api/pip/remark/status")
}

/// The read-only line in Settings › Quiet hours (RemarkStatusLine): (bold part, the rest).
pub fn remark_line(r: &RemarkStatus, child: &str, companion: &str) -> (String, String) {
    let word = match r.level.as_str() {
        "off" => "Off",
        "sometimes" => "Now and then",
        "chatty" => "Chatty",
        o => o,
    };
    let limits = if r.level != "off" {
        format!(" (at most {} a day, {} minutes apart, never in quiet hours)", r.per_day, r.gap_minutes.map(|g| g.to_string()).unwrap_or_else(|| "null".into()))
    } else {
        String::new()
    };
    (
        format!("Little comments while {child} creates:"),
        format!(
            "{word} ({child}’s choice) · {} today{limits}. Short, light comments from {companion}’s picture in the OC workshop, Study, Art and Stories. They aren’t saved or reported; only the count is kept.",
            r.today
        ),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn review_uses_the_parent_session_and_preserves_each_decision() {
        use crate::http::Token;
        use crate::testing::{Canned, TestServer};
        use crate::types::AppHint;
        let server = TestServer::start(vec![
            Canned::json(200, r#"{"asks":[{"id":2,"status":"open","host":"example.org","label":"Safe list","reason":"school","title":"Example","description":"Page"}],"allowed":[]}"#),
            Canned::json(200, "{}"),
            Canned::json(200, "{}"),
            Canned::json(200, r#"{"waiting":[{"id":"a-b","name":"sample","image":"data:image/jpeg;base64,/9j/2Q=="}]}"#),
            Canned::json(200, "{}"),
        ]);
        let token = Token::default();
        token.set(Some("test".into()));
        let client = Client::new(&server.url(), AppHint::Parent, token);
        let ask = site_requests(&client).unwrap().asks.remove(0);
        answer_site(&client, &ask.id.to_string(), "week").unwrap();
        revoke_site(&client, &ask.host).unwrap();
        let photo = photos(&client).unwrap().waiting.remove(0);
        assert_eq!(photo_jpeg(&photo.image), Some(vec![255, 216, 255, 217]));
        photo_decide(&client, &photo.id, false).unwrap();
        let requests = server.requests();
        assert!(requests[1].starts_with("POST /api/parent/browser/asks/2 ") && requests[1].ends_with(r#"{"choice":"week"}"#));
        assert!(requests[2].starts_with("DELETE /api/parent/browser/allow?host=example.org "));
        assert!(requests[4].starts_with("POST /api/parent/photos/a-b/decide ") && requests[4].ends_with(r#"{"approve":false}"#));
    }

    #[test]
    fn photos_parse_and_words() {
        let v: PhotosView = serde_json::from_str(r#"{"status":{"checker":{"configured":true,"name":"Local checker","reason":"","running":null},"claude":true,"approval":true,"dailyCap":10,"today":2},
          "waiting":[{"id":"abc_-1","name":"cat","at":1000,"expiresAt":86401000,"width":4,"height":3,"image":"data:image/jpeg;base64,/9j/"}]}"#).unwrap();
        assert_eq!(v.status.daily_cap, 10);
        assert_eq!(photo_jpeg(&v.waiting[0].image), Some(vec![0xff, 0xd8, 0xff]));
        assert_eq!(photo_jpeg("data:image/png;base64,AAAA"), None);
        let l = photo_lines(&v.status, "Pip");
        assert_eq!(l[0], (true, "Photo checker on your server".into(), "Local checker".into()));
        assert_eq!(l[2].2, "On: each photo waits for you before Pip sees it");
        let mut s = v.status.clone();
        s.checker.running = Some(false);
        assert!(!photo_lines(&s, "Pip")[0].0);
        s.checker.configured = false;
        s.checker.reason = "Not set up.".into();
        assert_eq!(photo_lines(&s, "Pip")[0].2, "Off: Not set up.");
        assert_eq!(until_words(90.0 * 60_000.0, 0.0), "in 2 hours");
        assert_eq!(until_words(40.0 * 60_000.0, 0.0), "in 40 minutes");
        assert!(cap_ok("12", 10) && !cap_ok("10", 10) && !cap_ok("51", 10) && !cap_ok("1.5", 10) && !cap_ok("", 10));
        let t: PhotoTest = serde_json::from_str(r#"{"ok":true,"outcome":"clear","ms":42}"#).unwrap();
        assert_eq!(photo_test_words(&t), "Working: the sample picture came back clear in 42 ms.");
        let t: PhotoTest = serde_json::from_str(r#"{"ok":false,"outcome":"match","ms":3,"label":"","categories":[]}"#).unwrap();
        assert_eq!(photo_test_words(&t), "It flagged the harmless sample (no reason given), so it may be too strict.");
        let t: PhotoTest = serde_json::from_str(r#"{"ok":false,"outcome":"off","reason":"x"}"#).unwrap();
        assert_eq!(photo_test_words(&t), "No photo checker is set up yet.");
    }

    #[test]
    fn remark_status_line() {
        let r: RemarkStatus = serde_json::from_str(r#"{"level":"sometimes","today":1,"perDay":4,"gapMinutes":45}"#).unwrap();
        let (b, t) = remark_line(&r, "Sam", "Pip");
        assert_eq!(b, "Little comments while Sam creates:");
        assert!(t.starts_with("Now and then (Sam’s choice) · 1 today (at most 4 a day, 45 minutes apart, never in quiet hours). Short"));
        let r: RemarkStatus = serde_json::from_str(r#"{"level":"off","today":0,"perDay":0,"gapMinutes":null}"#).unwrap();
        assert!(remark_line(&r, "Sam", "Pip").1.starts_with("Off (Sam’s choice) · 0 today. Short"));
    }

    const OVERVIEW: &str = r#"{"energy":{"mode":"full","percent":72,"usd":{"week":1.5,"window":0.2,"month":4.25,"deskWeek":0.3,"windowAllowance":1.1,"chatWeekBudget":9.2},"fullBackAt":null,"weekResetsAt":1},
      "desk":{"percent":50,"canWork":true,"usd":{"today":0.1,"week":0.3,"allowanceLeft":2,"dailySlice":0.33}},
      "budgets":{"weeklyUsd":11.5,"deskSharePercent":20,"windowUsd":2,"windowHours":5,"rolloverCapUsd":4,"hardStopUsd":45,"lowPowerAtPercent":15,"weekResetDay":1},
      "split":{"chatWeek":9.2,"deskWeek":2.3,"deskDaily":0.33},"projection":12.5,
      "lowPower":{"week":{"share":0.25,"turns":4},"month":{"share":0.1,"turns":9}},
      "spend":{"week":[],"month":[{"kind":"chat","bucket":"chat","usd":4.25,"calls":30}]},
      "settings":{"budgets":{"weeklyUsd":11.5,"deskSharePercent":20,"windowUsd":2,"windowHours":5,"rolloverCapUsd":4,"hardStopUsd":45,"lowPowerAtPercent":15,"weekResetDay":1},
        "quietHours":{"start":"21:30","end":"07:00"},"maxCheckinsPerDay":2,"retentionDays":30,
        "helplines":[{"name":"Childline","number":"0800 1111","sub":"Free","kind":"helpline"},{"name":"Emergency","number":"999","sub":"","kind":"emergency"}],
        "notify":{"now":true,"today":true,"fyi":false,"weekly":true,"budget":true,"showSummary":false},
        "connections":[{"id":"kin","kind":"kin","name":"Kin","enabled":false,"level":"look","url":"","tokenEnv":"","allowedTools":[],"entities":[],"sites":[],"account":"","preset":"","transport":"auto","allowLan":false,"authHeader":"","legacyTrust":false,"pinned":{"x":1}}],
        "browser":{"enabled":true,"mode":"blocklist","sites":[],"assetHosts":[],"blocked":[],"categories":["adult"],"blockLists":[],"search":"bing","chat":{"enabled":false,"engine":"auto","maxPerTurn":3}},
        "safeguards":"","safeguardsDoc":"","heartbeat":{"checklist":"x"},"voice":{"sttHost":"","sttPort":0,"ttsHost":"","ttsPort":0,"whisperModel":"","voices":[]},
        "disk":{"totalGb":20,"deskGb":10,"keepDays":7},"somethingNew":{"a":1}},
      "status":{"apiReady":true,"reporters":["ntfy"],"push":false,"childPushDevices":0,"parentPushDevices":0,"parentMacApp":true,"models":{"full":"opus","low":"haiku","safety":"haiku"},"imageSafety":{"configured":false,"name":"","reason":"x"}},
      "childName":"Sam","companion":{"name":"Pip","look":"fox"}}"#;

    #[test]
    fn the_overview_parses_and_keeps_unknown_settings() {
        let o: Overview = serde_json::from_str(OVERVIEW).unwrap();
        assert_eq!(o.energy.percent, 72.0);
        assert_eq!(o.settings.helplines.len(), 2);
        assert_eq!(o.settings.connections[0].extra.get("pinned"), Some(&json!({"x":1})));
        let back = serde_json::to_value(&o.settings).unwrap();
        assert_eq!(back["somethingNew"], json!({"a":1}));
        assert_eq!(back["connections"][0]["pinned"], json!({"x":1}));
        let c = checks(&o);
        assert_eq!(c[0], (true, "Thinking".into(), "opus and haiku".into()));
        assert_eq!(c[2].2, "Kith Parent on your Mac");
        assert!(c[3].2.starts_with("Off (not set up). Sam can share documents"));
    }

    #[test]
    fn only_changed_settings_are_sent() {
        let o: Overview = serde_json::from_str(OVERVIEW).unwrap();
        let mut s = o.settings.clone();
        assert!(changed_settings(&o.settings, &s).is_empty());
        s.notify.fyi = true;
        s.budgets.set("weeklyUsd", 20.0);
        let ch = changed_settings(&o.settings, &s);
        let mut keys: Vec<_> = ch.keys().cloned().collect();
        keys.sort();
        assert_eq!(keys, ["budgets", "notify"]);
        assert_eq!(ch["notify"]["fyi"], json!(true));
    }

    #[test]
    fn budget_and_helpline_problems_match_the_web() {
        assert_eq!(budget_problem("weeklyUsd", ""), "This can’t be empty.");
        assert_eq!(budget_problem("weeklyUsd", "abc"), "This needs a number.");
        assert_eq!(budget_problem("hardStopUsd", "0"), "A hard stop of $0 would stop nothing. Use at least $1.");
        assert_eq!(budget_problem("windowHours", "30"), "Between 1 and 24, please.");
        assert_eq!(budget_problem("weeklyUsd", "11.5"), "");
        let h = |n: &str, num: &str| Helpline { name: n.into(), number: num.into(), ..Default::default() };
        assert_eq!(helpline_problem(&[]), "Keep at least one number.");
        assert_eq!(helpline_problem(&[h("Childline", "0800 1111")]), "999 has to stay on the list.");
        assert_eq!(helpline_problem(&[h("", "9 9 9")]), "Each number needs a name and a number.");
        assert_eq!(helpline_problem(&[h("Emergency", "9 9 9")]), "");
    }

    #[test]
    fn words_and_numbers() {
        assert_eq!(gb(5.0 * 1048576.0), "5.0 MB");
        assert_eq!(gb(50.0 * 1048576.0), "50 MB");
        assert_eq!(gb(2.5 * 1073741824.0), "2.5 GB");
        assert_eq!(usd(4.256), "$4.26");
        assert_eq!(status_words("awaiting_reply"), "waiting (telling your child first)");
        assert_eq!(status_words("odd_one"), "odd one");
        assert_eq!(list("a, b\n\nc"), ["a", "b", "c"]);
        assert!(voice_name_ok("en_GB-alba-medium") && !voice_name_ok("en GB"));
        assert_eq!(clean_command("Maths 2!"), "maths2");
        let r = PushTest { sent: 0.0, devices: 0.0, mac_app: Some(true) };
        assert_eq!(push_test_words(&r), "Sent to Kith Parent on your Mac (within a minute).");
        assert_eq!(push_test_words(&PushTest { sent: 2.0, devices: 2.0, mac_app: None }), "Sent to 2 devices.");
        assert_eq!(push_test_words(&PushTest::default()), "No device is set up yet.");
    }

    #[test]
    fn connector_status_words() {
        let mut c = Connection { kind: "mcp".into(), ..Default::default() };
        assert_eq!(conn_words(&c, None), Some(("Needs an address".into(), false)));
        c.url = "https://x/mcp".into();
        assert_eq!(conn_words(&c, None), None);
        let st: ConnStatus = serde_json::from_str(r#"{"ok":true,"needsReview":false,"urlChanged":false,"approved":1,"changed":[],"added":[],"missing":[],"pinnedAt":5}"#).unwrap();
        assert_eq!(conn_words(&c, Some(&st)), Some(("1 tool on".into(), false)));
        let bad: ConnStatus = serde_json::from_str(r#"{"ok":false,"error":"nope"}"#).unwrap();
        assert_eq!(conn_words(&c, Some(&bad)), Some(("Can't reach it".into(), true)));
        let unpinned = ConnStatus { ok: true, pinned_at: None, ..Default::default() };
        assert_eq!(conn_words(&c, Some(&unpinned)).unwrap().0, "Tools not reviewed yet");
        c.kind = "web".into();
        assert_eq!(conn_words(&c, None).unwrap().0, "Specific API");
    }

    #[test]
    fn new_connectors() {
        let id = new_id("home-assistant", 1_700_000_000_000);
        assert!(id.starts_with("homeassistant-") && id.len() == "homeassistant-".len() + 5, "{id}");
        assert!(new_id("", 1).starts_with("mcp-"));
        let r = RegistryResult { name: "io.github.x/weather".into(), title: "Weather".into(), url: "https://w/mcp".into(), transport: "sse".into(), version: "1.0".into(), ..Default::default() };
        let c = from_registry(&r, 1);
        assert_eq!((c.kind.as_str(), c.name.as_str(), c.url.as_str(), c.transport.as_str(), c.enabled), ("mcp", "Weather", "https://w/mcp", "sse", false));
        assert!(c.id.starts_with("weather-"));
        assert_eq!(source_words(&c), "From the MCP Registry: io.github.x/weather v1.0. Community listing, not checked by Kith.");
        let e = CatalogueEntry { preset: "kin".into(), name: "Kin".into(), kind: "kin".into(), url: "https://kin.example/mcp".into(), url_is_example: true, ..Default::default() };
        assert_eq!(from_catalogue(&e, 1).url, "");
    }

    #[test]
    fn inspection_and_registry_parse() {
        let i: Inspection = serde_json::from_str(r#"{"ok":true,"transport":"streamable-http","tools":[{"name":"get","title":"","description":"d","level":"look","forbidden":false,"destructive":false,"openWorld":false,"why":["Read-only."],"suggested":true,"status":"new","enabled":false}],"needsReview":true,"pinnedAt":null,"urlChanged":false,"missing":[]}"#).unwrap();
        assert_eq!(i.tools[0].why, ["Read-only."]);
        let s: RegistrySearch = serde_json::from_str(r#"{"ok":true,"results":[{"name":"a/b","title":"B","description":"","version":"1","publisher":"","website":"","repository":"","githubPage":"","url":"https://b","transport":"streamable-http","urlNeedsDetails":false,"needsToken":true,"authHeader":"","tokenHint":"","needsSignIn":false,"unsuitable":[],"blocked":""}],"dropped":{"localOnly":2,"inactive":0,"notLatest":0,"notHttps":1,"invalid":0},"nextCursor":null}"#).unwrap();
        assert_eq!(s.results[0].github_page, "");
        assert_eq!(s.dropped.local_only + s.dropped.not_https, 3.0);
        let e: RegistrySearch = serde_json::from_str(r#"{"ok":false,"error":"Registry down"}"#).unwrap();
        assert!(!e.ok && e.error == "Registry down");
    }

    #[test]
    fn updates_parse_and_order() {
        let u: UpdatesOverview = serde_json::from_str(r#"{"key":{"configured":true,"usable":true,"id":"ABCD"},"maxMb":300,"apps":[{"app":"desktop","name":"Kith desktop (new)","current":"0.2.0","versions":[{"version":"0.2.0","notes":"","pubDate":"x","uploaded":1,"platforms":[{"platform":"darwin-aarch64","size":1048576,"sha256":"x","file":"a.tar.gz"}]}],"reported":[{"platform":"darwin-aarch64","version":"0.1.0","seen":2,"upToDate":false}]}]}"#).unwrap();
        assert_eq!(u.apps[0].reported[0].up_to_date, Some(false));
        assert!(newer("0.10.0", "0.9.9") && !newer("1.0.0", "1.0.0") && newer("1.0.0", "1.0.0-beta") && !newer("1.0.0-alpha", "1.0.0"));
        assert!(version_ok("0.5.0") && version_ok("1.2.3-beta.1") && !version_ok("0.5") && !version_ok("v1.0.0"));
        let mut up = Upload { version: "0.5.0".into(), name: "Kith.app.tar.gz".into(), ..Default::default() };
        assert_eq!(upload_problem(&up, false, 0, 300.0), "Choose the build first.");
        assert_eq!(upload_problem(&up, true, 1, 300.0), "Add the build’s .sig file too (or one .tar holding both).");
        up.name = "both.tar".into();
        assert_eq!(upload_problem(&up, true, 1, 300.0), "");
        assert_eq!(upload_problem(&up, true, 400 * 1048576, 300.0), "That’s bigger than the 300 MB limit.");
        assert_eq!(platform_name("darwin-x86_64"), "Mac (Intel)");
    }

    #[test]
    fn other_shapes_parse() {
        let l: ParentLangs = serde_json::from_str(r#"{"summary":[{"lang":"ja","name":"Japanese","level":"A1","goal":"fun","words":12,"cards":20,"week":{"days":3,"chats":2,"reviews":5,"kana":4,"topics":["food"]},"hiragana":10}],"languages":[{"code":"ja","name":"Japanese","native":"日本語","status":"active","enabled":true,"level":"A1","goal":"fun","requested":null}],"catalogue":[{"code":"fr","name":"French","native":"Français","added":false}],"unlisted":[{"name":"Klingon","ts":1}]}"#).unwrap();
        assert_eq!(l.summary[0].hiragana, Some(10.0));
        let k: Skills = serde_json::from_str(r#"{"skills":[{"id":1,"name":"Maths","description":"d","command":null,"body":"b","enabled":1}],"examples":[{"name":"Quiz","description":"d","command":"quiz","body":"b","enabled":true}]}"#).unwrap();
        assert_eq!(k.skills[0].command, None);
        let t: Transparency = serde_json::from_str(r#"{"reports":[{"id":1,"ts":1,"level":"now","childNotice":"c","parentText":"p","status":"sent"}],"summaries":[{"week_start":"2026-11-22","text":"t"}],"toolLog":[{"id":1,"ts":1,"connection":"kin","tool":"get","level":"look","args":"","result":"r","ok":1}],"retentionDays":30}"#).unwrap();
        assert_eq!(t.summaries[0].week_start, "2026-11-22");
        let r: TestReply = serde_json::from_str(r#"{"reply":"Hi","model":"opus","power":"low","ms":1530,"safety":{"input":"ok","output":"ok"}}"#).unwrap();
        assert_eq!(r.meta(), "opus · Low power · 1.5 s · safety: message ok, reply ok");
        let g: GoogleSetup = serde_json::from_str(r#"{"origin":"https://k","redirectUri":"https://k/cb","https":true,"apis":["Drive"],"scopes":["s"],"sensitive":[],"connect":"","status":{"client":true,"secretKey":false,"picker":false,"account":"","connected":false}}"#).unwrap();
        assert!(g.status.client && !g.status.secret_key);
        let d: DiskUsage = serde_json::from_str(r#"{"data":1,"desk":null,"total":1,"totalCap":2,"deskCap":1,"keepDays":7,"overTotal":false,"overDesk":false}"#).unwrap();
        assert!(d.desk.is_none());
    }
}
