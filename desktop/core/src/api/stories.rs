//! Stories with a friend: shared stories, passages, the bible, suggestions, Google Docs
//! (server/src/routes-study.ts, server/src/study/story.ts).

use crate::http::{Client, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const ROUTES: &[&str] = &[
    "GET /api/stories",
    "POST /api/stories",
    "GET /api/stories/:id",
    "PUT /api/stories/:id",
    "DELETE /api/stories/:id",
    "POST /api/stories/:id/bible",
    "POST /api/stories/:id/google",
    "POST /api/stories/:id/import-google",
    "POST /api/stories/:id/passages",
    "POST /api/stories/:id/passages/:pid/decide",
    "POST /api/stories/:id/suggest",
];

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Story {
    pub id: i64,
    pub ts: f64,
    pub title: String,
    pub friend_label: String,
    /// light or medium
    pub voice: String,
    pub bible: String,
    pub character_ids: Vec<i64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Passage {
    pub id: i64,
    /// child, friend or pip
    pub author: String,
    pub text: String,
    /// accepted, suggested or rejected
    pub status: String,
    /// passage or edit
    pub kind: String,
    pub replaces: Option<i64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct StoryDetail {
    pub story: Story,
    pub passages: Vec<Passage>,
}

/// The bits of GET /api/google the story screen needs.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct GoogleStatus {
    pub configured: bool,
    pub connected: bool,
    pub enabled: bool,
    pub picker: bool,
}

/// One of her characters, for the "Starring" chips (just the name and icon: no pictures here).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CastMember {
    pub id: i64,
    pub name: String,
    pub icon: String,
}

pub fn list(c: &Client) -> Result<Vec<Story>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        stories: Vec<Story>,
    }
    Ok(c.get::<R>("/api/stories")?.stories)
}

pub fn create(c: &Client, title: &str, friend: &str) -> Result<Story> {
    let friend = if friend.trim().is_empty() { "my friend" } else { friend.trim() };
    c.post("/api/stories", json!({ "title": title, "friendLabel": friend }))
}

pub fn get(c: &Client, id: i64) -> Result<StoryDetail> {
    c.get(&format!("/api/stories/{id}"))
}

/// light or medium: how much Pip's edits may change.
pub fn set_voice(c: &Client, id: i64, voice: &str) -> Result<Story> {
    c.put(&format!("/api/stories/{id}"), json!({ "voice": voice }))
}

/// child or friend.
pub fn add_passage(c: &Client, id: i64, author: &str, text: &str) -> Result<Value> {
    c.post(&format!("/api/stories/{id}/passages"), json!({ "author": author, "text": text }))
}

/// continue, idea or edit (edit needs the passage).
pub fn suggest(c: &Client, id: i64, kind: &str, passage: Option<i64>) -> Result<Value> {
    let mut b = json!({ "kind": kind });
    if let Some(p) = passage {
        b["passageId"] = json!(p);
    }
    c.post(&format!("/api/stories/{id}/suggest"), b)
}

pub fn decide(c: &Client, id: i64, passage: i64, accept: bool) -> Result<Value> {
    c.post(&format!("/api/stories/{id}/passages/{passage}/decide"), json!({ "accept": accept }))
}

pub fn bible(c: &Client, id: i64) -> Result<Story> {
    c.post(&format!("/api/stories/{id}/bible"), json!({}))
}

/// Saves the story as a Google Doc in Kith/Stories; returns its link.
pub fn to_google(c: &Client, id: i64) -> Result<String> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        url: String,
    }
    Ok(c.post::<R>(&format!("/api/stories/{id}/google"), json!({}))?.url)
}

pub fn google_status(c: &Client) -> Result<GoogleStatus> {
    c.get("/api/google")
}

/// Her characters (GET /api/oc), as name and icon.
pub fn cast(c: &Client) -> Result<Vec<CastMember>> {
    #[derive(Deserialize, Default)]
    #[serde(default)]
    struct Sheet {
        name: String,
        icon: String,
    }
    #[derive(Deserialize, Default)]
    #[serde(default)]
    struct Ch {
        id: i64,
        sheet: Sheet,
    }
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        characters: Vec<Ch>,
    }
    Ok(c.get::<R>("/api/oc")?.characters.into_iter().map(|ch| CastMember { id: ch.id, name: ch.sheet.name, icon: ch.sheet.icon }).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{Canned, TestServer};
    use crate::types::AppHint;
    use crate::Token;

    #[test]
    fn a_story_and_its_passages_parse() {
        let d: StoryDetail = serde_json::from_str(r#"{"story":{"id":2,"ts":1,"title":"The Lighthouse","friendLabel":"Maya","voice":"light","bible":"","characterIds":[3]},
          "passages":[{"id":1,"story_id":2,"ts":1,"author":"child","text":"It was dark.","status":"accepted","kind":"passage","replaces":null},
                      {"id":2,"story_id":2,"ts":2,"author":"pip","text":"It was very dark.","status":"suggested","kind":"edit","replaces":1}]}"#).unwrap();
        assert_eq!(d.story.friend_label, "Maya");
        assert_eq!(d.passages[1].replaces, Some(1));
        assert_eq!(d.story.character_ids, vec![3]);
    }

    #[test]
    fn a_new_story_without_a_friend_name_says_my_friend() {
        let srv = TestServer::start(vec![Canned::json(200, r#"{"id":5,"title":"T","friendLabel":"my friend"}"#), Canned::json(200, r#"{"id":9}"#)]);
        let c = Client::new(&srv.url(), AppHint::Child, Token::default());
        assert_eq!(create(&c, "T", "  ").unwrap().id, 5);
        suggest(&c, 5, "edit", Some(3)).unwrap();
        let r = srv.requests();
        assert!(r[0].contains("\"friendLabel\":\"my friend\""));
        assert!(r[1].starts_with("POST /api/stories/5/suggest "));
        assert!(r[1].contains("\"passageId\":3"));
    }

    #[test]
    fn her_cast_comes_from_the_oc_sheets() {
        let srv = TestServer::start(vec![Canned::json(200, r#"{"characters":[{"id":3,"sheet":{"name":"Nova","icon":"🌙","thumb":"data:image/png;base64,xx"}}]}"#)]);
        let c = Client::new(&srv.url(), AppHint::Child, Token::default());
        assert_eq!(cast(&c).unwrap(), vec![CastMember { id: 3, name: "Nova".into(), icon: "🌙".into() }]);
    }
}
