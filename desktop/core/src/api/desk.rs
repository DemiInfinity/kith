//! Pip's desk: its items (html, md, svg, json), jobs, journal, and the live view of its browser.
//! The live stream itself (GET /api/desk/stream, a WebSocket) is desk_stream.rs; the window
//! manager is desk_wm.rs; what kind of thing an item is and which folder it goes in is here.
//!
//! The old polling browser routes (`/api/desk/browser/action|pointer|release|sleep`) are what the
//! web client used before the stream; the stream does all of that now, so only the visit log
//! (`GET /api/desk/browser`) and opening a page (`takeover` with a url) are used from here.

use super::enc;
use crate::http::{Client, Result};
use crate::types::{DeskEnergy, DeskStatus, Job, JournalDay};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Deserialize)]
pub struct AskReply {
    pub message: String,
}

pub fn ask_to_visit(client: &Client, url: &str, reason: &str) -> Result<AskReply> {
    client.post("/api/browser/asks", json!({ "url": url, "reason": reason }))
}

pub const ROUTES: &[&str] = &[
    "GET /api/desk",
    "GET /api/desk/today",
    "GET /api/desk/items/:id",
    "DELETE /api/desk/items/:id",
    "GET /api/desk/items/:id/frame",
    "POST /api/desk/items/:id/change",
    "POST /api/desk/items/:id/remake",
    "PUT /api/desk/items/:id/favourite",
    "PUT /api/desk/items/:id/title",
    "GET /api/desk/desktop",
    "PUT /api/desk/desktop",
    "GET /api/desk/stream",
    "POST /api/desk/items/:id/google",
    "POST /api/desk/make",
    "GET /api/desk/browser",
    "POST /api/desk/browser/action",
    "POST /api/desk/browser/pointer",
    "POST /api/desk/browser/release",
    "POST /api/desk/browser/sleep",
    "POST /api/desk/browser/takeover",
    "GET /api/pip/files",
];

/// One thing on the desk (the desk's ItemMeta).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Item {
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
    pub character_ids: Vec<i64>,
}

/// Where a desk item was saved in Google Drive.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CloudLink {
    pub item_id: String,
    pub version: i64,
    pub provider: String,
    pub url: String,
    pub extra: Option<String>,
}

/// GET /api/desk
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Desk {
    pub reachable: bool,
    pub items: Vec<Item>,
    pub status: DeskStatus,
    pub jobs: Vec<Job>,
    pub journal: Vec<JournalDay>,
    pub links: Vec<CloudLink>,
    pub energy: DeskEnergy,
}

impl Desk {
    /// The Desk screen's order: favourites first, then the newest.
    pub fn sorted_items(&self) -> Vec<Item> {
        let mut v = self.items.clone();
        v.sort_by(|a, b| b.favourite.cmp(&a.favourite).then(b.updated_at.total_cmp(&a.updated_at)));
        v
    }
    pub fn link_for(&self, id: &str) -> Option<&CloudLink> {
        self.links.iter().find(|l| l.item_id == id)
    }
}

/// GET /api/desk/items/:id
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Opened {
    pub meta: Item,
    pub content: String,
    pub versions: Vec<i64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Activity {
    pub id: i64,
    pub ts: f64,
    pub icon: String,
    pub text: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Budget {
    pub slice: f64,
    pub allowance_left: f64,
    pub percent: f64,
    pub can_work: bool,
    pub full: f64,
    pub low: f64,
}

/// GET /api/desk/today
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Today {
    pub activity: Vec<Activity>,
    pub budget: Budget,
    pub google: bool,
}

/// A page the desk's browser opened (GET /api/desk/browser › visits).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Visit {
    pub id: i64,
    pub ts: f64,
    pub url: String,
    pub title: String,
    pub why: String,
    pub job_id: Option<i64>,
    pub outcome: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Browser {
    pub enabled: bool,
    pub mode: String,
    pub you: String,
    pub visits: Vec<Visit>,
}

/// What to make (POST /api/desk/make).
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Make {
    pub kind: String,
    pub title: String,
    pub brief: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chapters: Option<i64>,
    pub character_ids: Vec<i64>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Saved {
    pub url: String,
    pub extra: Option<String>,
}

fn item_path(id: &str) -> String {
    format!("/api/desk/items/{}", enc(id))
}

pub fn view(c: &Client) -> Result<Desk> {
    c.get("/api/desk")
}

pub fn open(c: &Client, id: &str, v: Option<i64>) -> Result<Opened> {
    let q = v.map(|v| format!("?v={v}")).unwrap_or_default();
    c.get(&format!("{}{q}", item_path(id)))
}

pub fn favourite(c: &Client, id: &str, on: bool) -> Result<Item> {
    c.put(&format!("{}/favourite", item_path(id)), json!({ "favourite": on }))
}

pub fn rename(c: &Client, id: &str, title: &str) -> Result<Value> {
    c.put(&format!("{}/title", item_path(id)), json!({ "title": title }))
}

/// Moves it to the desk's bin.
pub fn remove(c: &Client, id: &str) -> Result<Value> {
    c.delete(&item_path(id))
}

/// Asks Pip for a new version.
pub fn change(c: &Client, id: &str, change: &str) -> Result<Job> {
    c.post(&format!("{}/change", item_path(id)), json!({ "change": change }))
}

/// "Remake for this app": an HTML item from before, made again (a new item) as a structured one.
pub fn remake(c: &Client, id: &str) -> Result<Job> {
    c.post(&format!("{}/remake", item_path(id)), json!({}))
}

/// Saves it to Google Drive (a new file; never replaces anything).
pub fn google(c: &Client, id: &str) -> Result<Saved> {
    c.post(&format!("{}/google", item_path(id)), json!({}))
}

pub fn make(c: &Client, m: &Make) -> Result<Job> {
    c.post("/api/desk/make", m)
}

pub fn today(c: &Client) -> Result<Today> {
    c.get("/api/desk/today")
}

pub fn browser(c: &Client) -> Result<Browser> {
    c.get("/api/desk/browser")
}

/// Opens a page in Pip's browser (a source link from chat), under the family's rules.
pub fn takeover(c: &Client, url: &str) -> Result<Value> {
    c.post("/api/desk/browser/takeover", json!({ "url": url }))
}

/// This person's saved window layout (`null` if none): checked by desk_wm::parse_layout.
pub fn desktop(c: &Client) -> Result<Value> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        layout: Value,
    }
    Ok(c.get::<R>("/api/desk/desktop")?.layout)
}

pub fn save_desktop(c: &Client, layout: &Value) -> Result<Value> {
    c.put("/api/desk/desktop", json!({ "layout": layout }))
}

// ── What kind of thing an item is (Desk.tsx's KIND_LABEL, apps.tsx's folders) ────────────────

/// (kind, the web's icon name, its label)
pub const KINDS: &[(&str, &str, &str)] = &[
    ("story", "stories", "Story"),
    ("adventure", "compass", "Choose-your-own adventure"),
    ("comic", "chat2", "Comic"),
    ("slides", "laptop", "Slides"),
    ("flashcards", "cards", "Flashcards"),
    ("quiz", "check", "Quiz that marks itself"),
    ("timer", "timer", "Revision timer"),
    ("game", "gamepad", "Mini game"),
    ("poster", "pin", "Poster"),
    ("card", "heart", "Card"),
    ("sketch", "pencil", "Sketch"),
    ("palette", "art", "Palette"),
    ("map", "map", "Map"),
    ("timeline", "scroll", "Timeline"),
    ("playlist", "music", "Playlist idea"),
    ("notes", "note", "Notes"),
];

pub fn kind_label(kind: &str) -> Option<&'static str> {
    KINDS.iter().find(|k| k.0 == kind).map(|k| k.2)
}

/// The glyph drawn for a kind (the web uses its own icon set; these stand in for them).
pub fn kind_glyph(kind: &str) -> &'static str {
    match kind {
        "story" => "📖",
        "adventure" => "🧭",
        "comic" => "💬",
        "slides" => "💻",
        "flashcards" => "🗂",
        "quiz" => "✅",
        "timer" => "⏱",
        "game" => "🎮",
        "poster" => "📌",
        "card" => "💜",
        "sketch" => "✏️",
        "palette" => "🎨",
        "map" => "🗺",
        "timeline" => "📜",
        "playlist" => "🎵",
        "notes" => "📝",
        _ => "✨",
    }
}

/// The line under an item's name (Desk.tsx's subtitle).
pub fn subtitle(it: &Item) -> String {
    if !it.summary.is_empty() {
        return it.summary.clone();
    }
    kind_label(&it.kind).map(|l| l.to_lowercase()).unwrap_or_else(|| it.kind.clone())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Folder {
    All,
    Favourites,
    Stories,
    Revision,
    Art,
    Games,
}

/// Files' folders, in the web's order, with their names.
pub const FOLDERS: &[(Folder, &str, &str)] = &[
    (Folder::All, "all", "Everything"),
    (Folder::Favourites, "favourites", "Favourites"),
    (Folder::Stories, "stories", "Stories"),
    (Folder::Revision, "revision", "Revision"),
    (Folder::Art, "art", "Art & OCs"),
    (Folder::Games, "games", "Games & things"),
];

impl Folder {
    pub fn from_id(id: &str) -> Folder {
        FOLDERS.iter().find(|f| f.1 == id).map(|f| f.0).unwrap_or(Folder::All)
    }
    pub fn label(self) -> &'static str {
        FOLDERS.iter().find(|f| f.0 == self).map(|f| f.2).unwrap_or("Everything")
    }
}

/// Which folder an item lives in (apps.tsx's folderOf).
pub fn folder_of(it: &Item) -> Folder {
    const REVISION: &[&str] = &["notes", "flashcards", "quiz", "timer", "timeline", "slides"];
    const STORY: &[&str] = &["story", "adventure", "comic"];
    const ART: &[&str] = &["sketch", "palette", "map"];
    let k = it.kind.as_str();
    if !it.character_ids.is_empty() || ART.contains(&k) {
        Folder::Art
    } else if STORY.contains(&k) {
        Folder::Stories
    } else if REVISION.contains(&k) {
        Folder::Revision
    } else {
        Folder::Games
    }
}

pub fn in_folder(it: &Item, f: Folder) -> bool {
    match f {
        Folder::All => true,
        Folder::Favourites => it.favourite,
        other => folder_of(it) == other,
    }
}

/// The plain-text preview the desk panel shows (DeskAside): Markdown without its marks, else the
/// summary, at most 320 characters.
pub fn preview(o: &Opened) -> String {
    let text = if o.meta.format == "md" {
        o.content.chars().filter(|c| !matches!(c, '#' | '*' | '_' | '>' | '`')).collect::<String>()
    } else if o.meta.summary.is_empty() {
        "Open it to have a go.".to_string()
    } else {
        o.meta.summary.clone()
    };
    text.chars().take(320).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{Canned, TestServer};
    use crate::types::AppHint;
    use crate::Token;

    const DESK: &str = r#"{"reachable":true,"items":[
        {"id":"q1","kind":"quiz","title":"Victorians quiz","icon":"✅","format":"html","summary":"10 questions","favourite":false,"version":2,"createdAt":1,"updatedAt":5,"characterIds":[]},
        {"id":"n1","kind":"notes","title":"Notes","icon":"📝","format":"md","summary":"","favourite":true,"version":1,"createdAt":1,"updatedAt":2,"characterIds":[]},
        {"id":"s1","kind":"story","title":"Moth","icon":"📖","format":"md","summary":"","favourite":false,"version":1,"createdAt":1,"updatedAt":9,"characterIds":[3]}],
      "status":{"activity":"drawing","progress":40,"updatedAt":3},
      "jobs":[{"id":7,"ts":1,"kind":"quiz","title":"A quiz","status":"working","progress":40,"file_id":null,"error":null}],
      "journal":[{"day":"2026-11-28","text":"I drew a moth."}],
      "links":[{"item_id":"n1","version":1,"provider":"google","url":"https://docs.google.com/x","extra":null}],
      "energy":{"percent":62,"canWork":true}}"#;

    #[test]
    fn the_desk_parses_and_sorts_favourites_first() {
        let d: Desk = serde_json::from_str(DESK).unwrap();
        assert!(d.reachable);
        assert_eq!(d.jobs[0].status, "working");
        assert_eq!(d.links[0].item_id, "n1");
        assert!(d.energy.can_work);
        let ids: Vec<_> = d.sorted_items().into_iter().map(|i| i.id).collect();
        assert_eq!(ids, ["n1", "s1", "q1"]);
        assert!(d.link_for("n1").is_some() && d.link_for("q1").is_none());
    }

    #[test]
    fn an_unreachable_desk_still_parses() {
        let d: Desk = serde_json::from_str(r#"{"reachable":false,"items":[],"status":{"activity":"","progress":0,"updatedAt":0},"jobs":[],"journal":[],"energy":{"percent":0,"canWork":false}}"#).unwrap();
        assert!(!d.reachable && d.links.is_empty());
    }

    #[test]
    fn folders_follow_the_web() {
        let d: Desk = serde_json::from_str(DESK).unwrap();
        let f: Vec<_> = d.items.iter().map(folder_of).collect();
        assert_eq!(f, [Folder::Revision, Folder::Revision, Folder::Art]);
        assert!(in_folder(&d.items[1], Folder::Favourites) && !in_folder(&d.items[0], Folder::Favourites));
        assert_eq!(folder_of(&Item { kind: "comic".into(), ..Default::default() }), Folder::Stories);
        assert_eq!(folder_of(&Item { kind: "game".into(), ..Default::default() }), Folder::Games);
        assert_eq!(Folder::from_id("art").label(), "Art & OCs");
        assert_eq!(Folder::from_id("nope"), Folder::All);
    }

    #[test]
    fn subtitles_and_previews() {
        let d: Desk = serde_json::from_str(DESK).unwrap();
        assert_eq!(subtitle(&d.items[0]), "10 questions");
        assert_eq!(subtitle(&d.items[1]), "notes");
        assert_eq!(subtitle(&Item { kind: "weird".into(), ..Default::default() }), "weird");
        let o = Opened { meta: d.items[1].clone(), content: "# Hi\n**bold** `x`".into(), versions: vec![1] };
        assert_eq!(preview(&o), " Hi\nbold x");
        let h = Opened { meta: Item { format: "html".into(), ..Default::default() }, ..Default::default() };
        assert_eq!(preview(&h), "Open it to have a go.");
    }

    #[test]
    fn routes_send_what_the_server_expects() {
        let s = TestServer::start(vec![
            Canned::json(200, r#"{"meta":{"id":"a b","format":"md","version":2},"content":"hi","versions":[1,2]}"#),
            Canned::json(200, r#"{"id":"a b","favourite":true}"#),
            Canned::json(200, r#"{"id":7,"status":"queued","title":"A change"}"#),
            Canned::json(200, r#"{"url":"https://docs.google.com/d/1","extra":null}"#),
            Canned::json(200, r#"{"id":8,"status":"queued"}"#),
            Canned::json(200, r#"{"layout":null}"#),
        ]);
        let c = Client::new(&s.url(), AppHint::Child, Token::default());
        let o = open(&c, "a b", Some(1)).unwrap();
        assert_eq!(o.versions, [1, 2]);
        assert!(favourite(&c, "a b", true).unwrap().favourite);
        assert_eq!(change(&c, "a b", "harder").unwrap().id, 7);
        assert!(google(&c, "a b").unwrap().url.starts_with("https://"));
        let m = Make { kind: "quiz".into(), title: "Q".into(), brief: "b".into(), chapters: None, character_ids: vec![] };
        assert_eq!(make(&c, &m).unwrap().id, 8);
        assert!(desktop(&c).unwrap().is_null());
        let r = s.requests();
        assert!(r[0].starts_with("GET /api/desk/items/a+b?v=1 "), "{}", r[0]);
        assert!(r[1].starts_with("PUT /api/desk/items/a+b/favourite ") && r[1].contains(r#"{"favourite":true}"#));
        assert!(r[2].starts_with("POST /api/desk/items/a+b/change ") && r[2].contains(r#""change":"harder""#));
        assert!(r[3].starts_with("POST /api/desk/items/a+b/google "));
        assert!(r[4].contains(r#""characterIds":[]"#) && !r[4].contains("chapters"));
        assert!(r.iter().skip(1).take(4).all(|q| q.to_ascii_lowercase().contains("x-kith: 1")));
    }
}
