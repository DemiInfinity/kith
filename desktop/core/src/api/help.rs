//! Help: the help centre, messaging the grown-up, what's been shared (transparency).

use crate::http::{Client, Result};
use serde::{Deserialize, Serialize};
use serde_json::json;

pub const ROUTES: &[&str] = &["POST /api/help/message-parent", "GET /api/transparency"];

/// Grown-up? › Message your grown-up: true once it's on its way to them.
pub fn message_parent(c: &Client, text: &str) -> Result<bool> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        ok: bool,
    }
    Ok(c.post::<R>("/api/help/message-parent", json!({ "text": text }))?.ok)
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SharedReport {
    pub id: i64,
    pub ts: f64,
    /// now, today, fyi
    pub level: String,
    pub child_notice: String,
    pub parent_text: String,
    pub status: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Summary {
    pub week_start: String,
    pub text: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ToolUse {
    pub id: i64,
    pub ts: f64,
    pub connection: String,
    pub tool: String,
    pub ok: i64,
}

/// GET /api/transparency: what the grown-up can see, and everything that's been shared.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Transparency {
    pub reports: Vec<SharedReport>,
    pub summaries: Vec<Summary>,
    pub tool_log: Vec<ToolUse>,
    pub retention_days: i64,
}

pub fn transparency(c: &Client) -> Result<Transparency> {
    c.get("/api/transparency")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transparency_parses() {
        let t: Transparency = serde_json::from_str(r#"{"reports":[{"id":1,"ts":2,"level":"today","childNotice":"x","parentText":"Sam was sad","status":"sent"}],"summaries":[{"week_start":"2026-11-23","text":"A good week."}],"toolLog":[{"id":1,"ts":3,"connection":"Lights","tool":"turn_on","level":"act","args":"{}","result":"ok","ok":1}],"retentionDays":30}"#).unwrap();
        assert_eq!(t.reports[0].parent_text, "Sam was sad");
        assert_eq!(t.summaries[0].text, "A good week.");
        assert_eq!(t.tool_log[0].tool, "turn_on");
        assert_eq!(t.retention_days, 30);
    }
}
