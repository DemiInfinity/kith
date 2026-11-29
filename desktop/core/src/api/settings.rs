//! Settings: notifications (push is web-only; the app reads the inbox), connectors she can see,
//! what Pip sees (shared). The connectors and skills routes are listed under chat.

use crate::http::{Client, Result};
use serde::{Deserialize, Serialize};
use serde_json::json;

pub const ROUTES: &[&str] = &["POST /api/push/subscribe", "POST /api/push/unsubscribe", "POST /api/push/test"];

/// Sends a test notification; how many devices it went to (the Mac app picks it up from the inbox).
pub fn push_test(c: &Client) -> Result<i64> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        sent: i64,
    }
    Ok(c.post::<R>("/api/push/test", json!({}))?.sent)
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Connector {
    pub id: String,
    pub kind: String,
    pub name: String,
    /// look or act
    pub level: String,
    pub tools: Vec<String>,
}

pub fn connectors(c: &Client) -> Result<Vec<Connector>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        connectors: Vec<Connector>,
    }
    Ok(c.get::<R>("/api/connectors")?.connectors)
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn connectors_and_skills_parse() {
        let c: Connector = serde_json::from_str(r#"{"id":"c1","kind":"home-assistant","name":"Lights","level":"act","tools":[]}"#).unwrap();
        assert_eq!(c.level, "act");
        let s: Skill = serde_json::from_str(r#"{"id":2,"name":"Quiz me","description":"Makes a quiz","command":null}"#).unwrap();
        assert!(s.command.is_none());
    }
}
