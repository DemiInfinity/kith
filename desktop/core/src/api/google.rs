//! Google (Drive, Docs): connect, pick files, Pip's changes waiting for her yes.

use crate::api::profile::ChangeLine;
use crate::http::{Client, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const ROUTES: &[&str] = &[
    "GET /api/google",
    "POST /api/google/connect",
    "POST /api/google/disconnect",
    "GET /api/google/files",
    "POST /api/google/files/:id/coursework",
    "GET /api/google/pending",
    "POST /api/google/actions/:id/apply",
    "POST /api/google/actions/:id/decline",
    "GET /api/google/picker",
    "POST /api/google/picked",
    "POST /api/google/read-picked",
];

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct GoogleFeatures {
    pub edit: bool,
    pub calendar: bool,
    pub tasks: bool,
}

/// GET /api/google
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct GoogleStatus {
    pub configured: bool,
    pub connected: bool,
    pub email: String,
    pub enabled: bool,
    pub shared_with: String,
    pub picker: bool,
    pub features: GoogleFeatures,
    pub reconnect: bool,
}

pub fn status(c: &Client) -> Result<GoogleStatus> {
    c.get("/api/google")
}

/// The address to open in the browser to connect her Google account.
pub fn connect(c: &Client) -> Result<String> {
    #[derive(Deserialize)]
    struct R {
        url: String,
    }
    Ok(c.post::<R>("/api/google/connect", json!({}))?.url)
}

pub fn disconnect(c: &Client) -> Result<Value> {
    c.post("/api/google/disconnect", json!({}))
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct KnownFile {
    pub id: String,
    pub name: String,
    pub mime: String,
    /// created or picked
    pub source: String,
    pub coursework: i64,
}

pub fn files(c: &Client) -> Result<Vec<KnownFile>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        files: Vec<KnownFile>,
    }
    Ok(c.get::<R>("/api/google/files")?.files)
}

pub const DOC_MIME: &str = "application/vnd.google-apps.document";

/// The Google Docs among the files Kith knows (it made them, or she picked them on the web):
/// the ones drive.file lets Kith read without Google's Picker.
pub fn known_docs(files: &[KnownFile]) -> Vec<&KnownFile> {
    files.iter().filter(|f| f.mime == DOC_MIME).collect()
}

/// The text of one of those Docs (POST /api/google/read-picked, as the web's pickGoogleDoc
/// does after the Picker).
pub fn read_picked(c: &Client, file_id: &str, name: &str) -> Result<String> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        text: String,
    }
    Ok(c.post::<R>("/api/google/read-picked", json!({ "fileId": file_id, "name": name }))?.text)
}

pub fn set_coursework(c: &Client, id: &str, on: bool) -> Result<Value> {
    c.post(&format!("/api/google/files/{}/coursework", super::enc(id)), json!({ "coursework": on }))
}

/// A Google change waiting for her yes.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Pending {
    pub id: i64,
    pub ts: f64,
    pub kind: String,
    pub title: String,
    pub lines: Vec<ChangeLine>,
    pub status: String,
    pub result: String,
}

pub fn pending(c: &Client) -> Result<Vec<Pending>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        pending: Vec<Pending>,
    }
    Ok(c.get::<R>("/api/google/pending")?.pending)
}

/// apply or decline
pub fn act(c: &Client, id: i64, what: &str) -> Result<Value> {
    c.post(&format!("/api/google/actions/{id}/{what}"), json!({}))
}

/// What a Google file is, in a word.
pub fn kind_name(mime: &str) -> &'static str {
    match mime {
        "application/vnd.google-apps.document" => "Doc",
        "application/vnd.google-apps.spreadsheet" => "Sheet",
        "application/vnd.google-apps.presentation" => "Slides",
        _ => "file",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_docs_are_only_google_docs() {
        let f: Vec<KnownFile> = serde_json::from_str(r#"[{"id":"a","name":"Ch 1","mime":"application/vnd.google-apps.document","source":"picked","coursework":0},
          {"id":"b","name":"Sums","mime":"application/vnd.google-apps.spreadsheet","source":"created","coursework":0}]"#).unwrap();
        let d = known_docs(&f);
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].name, "Ch 1");
    }

    #[test]
    fn status_parses() {
        let s: GoogleStatus = serde_json::from_str(r#"{"configured":false,"connected":false,"email":"","enabled":false,"sharedWith":"","picker":false,"expected":"","features":{"edit":false,"calendar":false,"tasks":false},"reconnect":false}"#).unwrap();
        assert!(!s.configured);
        assert_eq!(kind_name("application/vnd.google-apps.spreadsheet"), "Sheet");
        let p: Pending = serde_json::from_str(r#"{"id":1,"ts":2,"kind":"doc-edit","title":"Change your essay","lines":[{"op":"+","text":"a new paragraph"}],"status":"pending","result":""}"#).unwrap();
        assert_eq!(p.lines[0].op, "+");
    }
}
