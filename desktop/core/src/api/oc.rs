//! The OC workshop: her characters, their world, the guided interview, version history, the
//! moodboard, story seeds (server/src/routes.ts › /api/oc, server/src/routes-oc.ts,
//! server/src/desk/oc.ts). Also the workshop's own rules, ported from the web so they read the same:
//! who wrote each part (client/src/lib/authorship.ts), no real names on what leaves the workshop
//! (lib/ocExport.ts), the relationship web and timeline (lib/world.ts), what changed between
//! versions (screens/oc/History.tsx), and the few bits of the 3D look a sheet shows in words
//! (pip3d/look.ts: describeLook, speciesGuess).
//!
//! A sheet keeps every field the app doesn't know (`extra`) and the 3D look (`model`) as they came,
//! so saving from here never drops what the web's 3D maker wrote.

use crate::http::{Body, Client, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

/// The character sheet as a PDF (printing).
#[path = "oc_pdf.rs"]
pub mod pdf;

pub const ROUTES: &[&str] = &[
    "GET /api/oc",
    "POST /api/oc/backstory",
    "POST /api/oc/characters",
    "PUT /api/oc/characters/:id",
    "DELETE /api/oc/characters/:id",
    "POST /api/oc/characters/:id/google",
    "POST /api/oc/world",
    "PUT /api/oc/world/:id",
    "GET /api/oc/interview",
    "POST /api/oc/ideas",
    "POST /api/oc/characters/:id/moodboard",
    "GET /api/oc/characters/:id/moodboard.svg",
    "POST /api/oc/characters/:id/seeds",
    "GET /api/oc/characters/:id/versions",
    "POST /api/oc/characters/:id/versions/:vid/restore",
    "DELETE /api/oc/world/:id",
    // The worlds and their maps (client/src/screens/oc/Worlds.tsx, MapEditor.tsx): listed so the
    // parity check knows them; not built in the desktop app yet (parity: oc.worlds).
    "GET /api/oc/worlds",
    "POST /api/oc/worlds",
    "PUT /api/oc/worlds/:id",
    "DELETE /api/oc/worlds/:id",
    "GET /api/oc/worlds/:id/cover.svg",
    "POST /api/oc/worlds/:id/maps",
    "GET /api/oc/worlds/:id/story",
    "GET /api/oc/characters/:id/worlds",
    "PUT /api/oc/maps/:id",
    "DELETE /api/oc/maps/:id",
];

/// The personality chips (OC_TRAITS in packages/core/src/types.ts).
pub const TRAITS: &[&str] = &["kind", "brave", "shy", "funny", "clever", "curious", "dreamy", "loyal", "calm", "chaotic", "stubborn", "grumpy", "creative", "sporty"];
/// What a relationship can be (REL in OC.tsx).
pub const REL: &[&str] = &["friend", "best friend", "rival", "family", "mentor", "teammate", "nemesis", "pet", "sidekick"];
/// The written fields that are credited (CREDIT_FIELDS in lib/authorship.ts).
pub const CREDIT_FIELDS: &[&str] = &["species", "look", "personality", "powers", "likes", "dislikes", "catchphrase", "backstory", "themeSong"];

// ── Shapes ────────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Relationship {
    pub with: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub with_id: Option<i64>,
    pub kind: String,
    pub note: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Hook {
    pub title: String,
    pub pitch: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Sheet {
    pub name: String,
    pub icon: String,
    pub look: String,
    pub personality: String,
    pub powers: String,
    pub backstory: String,
    pub likes: String,
    pub dislikes: String,
    pub palette: Vec<String>,
    pub theme_song: String,
    pub relationships: Vec<Relationship>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pronouns: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub age: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub species: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub catchphrase: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub traits: Option<Vec<String>>,
    /// The 3D look, made by the web's maker: kept exactly as it came.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<Value>,
    /// A small round PNG (a data URL), made by the web from the 3D look.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumb: Option<String>,
    /// Per written field: the companion's idea she took.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pip_text: Option<BTreeMap<String, String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hooks: Option<Vec<Hook>>,
    /// Anything newer that this app doesn't know about.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for Sheet {
    /// A new character (EMPTY in OC.tsx).
    fn default() -> Self {
        Sheet {
            name: String::new(),
            icon: "⭐".into(),
            look: String::new(),
            personality: String::new(),
            powers: String::new(),
            backstory: String::new(),
            likes: String::new(),
            dislikes: String::new(),
            palette: vec![],
            theme_song: String::new(),
            relationships: vec![],
            pronouns: None,
            age: None,
            species: None,
            catchphrase: None,
            traits: None,
            model: None,
            thumb: None,
            pip_text: None,
            hooks: None,
            extra: Map::new(),
        }
    }
}

impl Sheet {
    /// One of the written fields, by its name on the server ("themeSong", "pronouns", …).
    pub fn field(&self, f: &str) -> &str {
        fn o(v: &Option<String>) -> &str {
            v.as_deref().unwrap_or("")
        }
        match f {
            "name" => &self.name,
            "icon" => &self.icon,
            "look" => &self.look,
            "personality" => &self.personality,
            "powers" => &self.powers,
            "backstory" => &self.backstory,
            "likes" => &self.likes,
            "dislikes" => &self.dislikes,
            "themeSong" => &self.theme_song,
            "pronouns" => o(&self.pronouns),
            "age" => o(&self.age),
            "species" => o(&self.species),
            "catchphrase" => o(&self.catchphrase),
            _ => "",
        }
    }

    pub fn set_field(&mut self, f: &str, v: &str) {
        let v = v.to_string();
        match f {
            "name" => self.name = v,
            "icon" => self.icon = v,
            "look" => self.look = v,
            "personality" => self.personality = v,
            "powers" => self.powers = v,
            "backstory" => self.backstory = v,
            "likes" => self.likes = v,
            "dislikes" => self.dislikes = v,
            "themeSong" => self.theme_song = v,
            "pronouns" => self.pronouns = Some(v),
            "age" => self.age = Some(v),
            "species" => self.species = Some(v),
            "catchphrase" => self.catchphrase = Some(v),
            _ => {}
        }
    }

    pub fn pip_idea(&self, f: &str) -> Option<&str> {
        self.pip_text.as_ref().and_then(|p| p.get(f)).map(String::as_str)
    }

    pub fn traits(&self) -> &[String] {
        self.traits.as_deref().unwrap_or(&[])
    }

    pub fn hooks(&self) -> &[Hook] {
        self.hooks.as_deref().unwrap_or(&[])
    }

    /// What a save sends: everything but the picture, which only the web's 3D maker makes (the
    /// server merges what's sent with what it has, so the saved picture stays).
    pub fn body(&self) -> Value {
        let mut v = serde_json::to_value(self).unwrap_or(Value::Null);
        if let Some(o) = v.as_object_mut() {
            o.remove("thumb");
        }
        v
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Character {
    pub id: i64,
    pub ts: f64,
    pub updated: f64,
    pub sheet: Sheet,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct WorldEntry {
    pub id: i64,
    /// place, event or group
    pub kind: String,
    pub name: String,
    pub note: String,
    pub when: String,
    pub x: Option<f64>,
    pub y: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct OcView {
    pub characters: Vec<Character>,
    pub world: Vec<WorldEntry>,
}

/// One of the interview's question cards.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Question {
    pub field: String,
    pub ask: String,
    pub hint: String,
    pub max: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Version {
    pub id: i64,
    pub ts: f64,
    /// As saved (compared field by field for "what changed").
    pub sheet: Value,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Seed {
    pub title: String,
    pub pitch: String,
}

/// A thing on the desk that stars her characters (the workshop's gallery).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct GalleryItem {
    pub id: String,
    pub title: String,
    pub icon: String,
    pub summary: String,
    pub character_ids: Vec<i64>,
}

// ── Routes ────────────────────────────────────────────────────────────────────────────────

pub fn view(c: &Client) -> Result<OcView> {
    c.get("/api/oc")
}

pub fn save(c: &Client, id: Option<i64>, sheet: &Sheet) -> Result<Character> {
    match id {
        Some(id) => c.put(&format!("/api/oc/characters/{id}"), sheet.body()),
        None => c.post("/api/oc/characters", sheet.body()),
    }
}

/// Just some fields (keeping story hooks, say): the server keeps the rest as it was.
pub fn save_fields(c: &Client, id: i64, fields: Value) -> Result<Character> {
    c.put(&format!("/api/oc/characters/{id}"), fields)
}

pub fn delete(c: &Client, id: i64) -> Result<Value> {
    c.delete(&format!("/api/oc/characters/{id}"))
}

pub fn questions(c: &Client) -> Result<Vec<Question>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        questions: Vec<Question>,
    }
    Ok(c.get::<R>("/api/oc/interview")?.questions)
}

/// The body for "3 ideas from Pip" (Interview.tsx's askIdeas).
pub fn ideas_body(field: &str, s: &Sheet, draft: &str) -> Value {
    json!({
        "field": field, "name": s.name, "species": s.species.clone().unwrap_or_default(), "traits": s.traits(), "look": s.look,
        "personality": s.personality, "powers": s.powers, "likes": s.likes, "backstory": s.backstory, "draft": draft,
    })
}

pub fn ideas(c: &Client, body: Value) -> Result<Vec<String>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        ideas: Vec<String>,
    }
    Ok(c.post::<R>("/api/oc/ideas", body)?.ideas)
}

/// The body for "Help me write it with Pip" (OC.tsx's helpWrite).
pub fn backstory_body(s: &Sheet) -> Value {
    json!({
        "name": s.name, "looks": describe_look(&Look::of(s)), "species": s.species.clone().unwrap_or_default(),
        "pronouns": s.pronouns.clone().unwrap_or_default(), "age": s.age.clone().unwrap_or_default(), "traits": s.traits(),
        "likes": s.likes, "dislikes": s.dislikes, "catchphrase": s.catchphrase.clone().unwrap_or_default(), "notes": s.backstory,
    })
}

pub fn backstory(c: &Client, body: Value) -> Result<String> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        text: String,
    }
    Ok(c.post::<R>("/api/oc/backstory", body)?.text)
}

pub fn versions(c: &Client, id: i64) -> Result<Vec<Version>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        versions: Vec<Version>,
    }
    Ok(c.get::<R>(&format!("/api/oc/characters/{id}/versions"))?.versions)
}

pub fn restore(c: &Client, id: i64, version: i64) -> Result<Character> {
    c.post(&format!("/api/oc/characters/{id}/versions/{version}/restore"), json!({}))
}

/// The moodboard picture, made safe to draw (see `safe_svg`).
pub fn moodboard_svg(c: &Client, id: i64, updated: f64) -> Result<String> {
    let r = c.send("GET", &format!("/api/oc/characters/{id}/moodboard.svg?v={}", updated as i64), Body::None)?;
    Ok(safe_svg(&String::from_utf8_lossy(&r.bytes)))
}

/// "Put it on the desk": returns the desk item's id.
pub fn keep_moodboard(c: &Client, id: i64) -> Result<String> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        id: String,
    }
    Ok(c.post::<R>(&format!("/api/oc/characters/{id}/moodboard"), json!({}))?.id)
}

pub fn seeds(c: &Client, id: i64) -> Result<Vec<Seed>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        seeds: Vec<Seed>,
    }
    Ok(c.post::<R>(&format!("/api/oc/characters/{id}/seeds"), json!({}))?.seeds)
}

/// A new story starring the character, from a seed: the cast and the bible filled in
/// (storyFromSeed in Extras.tsx).
pub fn story_from_seed(ch: &Character, seed: &Seed) -> Value {
    let s = &ch.sheet;
    let kind = [s.species.clone().unwrap_or_default(), s.pronouns.clone().unwrap_or_default()].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(", ");
    let bible = format!("Cast: {}{}\nThe idea: {}", s.name, if kind.is_empty() { String::new() } else { format!(" ({kind})") }, seed.pitch);
    json!({ "title": cut(&seed.title, 80), "friendLabel": "my friend", "characterIds": [ch.id], "bible": cut(&bible, 4000) })
}

/// Starts the story (Stories with a cast); returns its id.
pub fn start_story(c: &Client, body: Value) -> Result<i64> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        id: i64,
    }
    Ok(c.post::<R>("/api/stories", body)?.id)
}

/// A place, event or group (EntryEditor's save in World.tsx).
pub fn world_body(kind: &str, name: &str, note: &str, when: &str, pin: Option<(f64, f64)>) -> Value {
    let mut b = json!({ "kind": kind, "name": name.trim(), "note": note, "when": when });
    if let (Some((x, y)), "place") = (pin, kind) {
        b["x"] = json!(x);
        b["y"] = json!(y);
    }
    b
}

pub fn save_world(c: &Client, id: Option<i64>, body: Value) -> Result<Value> {
    match id {
        Some(id) => c.put(&format!("/api/oc/world/{id}"), body),
        None => c.post("/api/oc/world", body),
    }
}

pub fn delete_world(c: &Client, id: i64) -> Result<Value> {
    c.delete(&format!("/api/oc/world/{id}"))
}

/// The desk's things that star her characters (the gallery).
pub fn gallery(c: &Client) -> Result<Vec<GalleryItem>> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        items: Vec<GalleryItem>,
    }
    Ok(c.get::<R>("/api/desk")?.items.into_iter().filter(|i| !i.character_ids.is_empty()).collect())
}

fn cut(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

// ── Who wrote what (lib/authorship.ts) ────────────────────────────────────────────────────

/// The words in some text, lower-cased (letters, numbers and apostrophes).
pub fn words(s: &str) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    for ch in s.to_lowercase().chars() {
        if ch.is_alphanumeric() || ch == '\'' {
            cur.push(ch);
        } else if !cur.is_empty() {
            out.push(std::mem::take(&mut cur));
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// The length of the longest common subsequence of two word lists.
pub fn lcs(a: &[String], b: &[String]) -> usize {
    if a.is_empty() || b.is_empty() {
        return 0;
    }
    let mut prev = vec![0usize; b.len() + 1];
    for x in a {
        let mut cur = vec![0usize; b.len() + 1];
        for (j, y) in b.iter().enumerate() {
            cur[j + 1] = if x == y { prev[j] + 1 } else { prev[j + 1].max(cur[j]) };
        }
        prev = cur;
    }
    prev[b.len()]
}

/// Words in one field: (hers, the companion's).
pub fn field_share(text: &str, pip: Option<&str>) -> (usize, usize) {
    let w = words(text);
    let p = pip.map(|p| lcs(&w, &words(p))).unwrap_or(0);
    (w.len() - p, p)
}

/// "you", "pip" or "both"; None when the field is empty.
pub fn field_credit(text: &str, pip: Option<&str>) -> Option<&'static str> {
    let (child, p) = field_share(text, pip);
    if child + p == 0 {
        return None;
    }
    Some(if p == 0 {
        "you"
    } else if child == 0 {
        "pip"
    } else {
        "both"
    })
}

/// The words of a field's credit tag: "you", "you + Pip" or "Pip’s idea" (empty for none).
pub fn credit_words(sheet: &Sheet, field: &str, companion: &str) -> String {
    match field_credit(sheet.field(field), sheet.pip_idea(field)) {
        Some("you") => "you".into(),
        Some("both") => format!("you + {companion}"),
        Some(_) => format!("{companion}’s idea"),
        None => String::new(),
    }
}

/// "You wrote N%": her share of the words on the sheet (None with no words yet).
pub fn you_wrote(sheet: &Sheet) -> Option<i64> {
    let (mut child, mut pip) = (0, 0);
    for f in CREDIT_FIELDS {
        let (c, p) = field_share(sheet.field(f), sheet.pip_idea(f));
        child += c;
        pip += p;
    }
    (child + pip > 0).then(|| js_round(child as f64 / (child + pip) as f64 * 100.0) as i64)
}

/// Taking an idea into a field: kept as the companion's part of it.
pub fn take_idea(sheet: &mut Sheet, field: &str, idea: &str) {
    sheet.set_field(field, idea);
    sheet.pip_text.get_or_insert_with(BTreeMap::new).insert(field.into(), idea.into());
}

/// Writing her own answer from scratch: the field is all hers again.
pub fn own_answer(sheet: &mut Sheet, field: &str, text: &str) {
    sheet.set_field(field, text);
    let p = sheet.pip_text.get_or_insert_with(BTreeMap::new);
    p.remove(field);
}

/// Typing in the interview's answer box (Interview.tsx's `type`): editing the companion's idea
/// keeps the credit honest word by word; writing into an empty field is her own answer.
pub fn type_answer(sheet: &mut Sheet, field: &str, text: &str) {
    if sheet.pip_idea(field).is_some_and(|p| !p.is_empty()) && !sheet.field(field).is_empty() {
        sheet.set_field(field, text);
    } else {
        own_answer(sheet, field, text);
    }
}

/// Math.round: halves go up.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

// ── No real names on what leaves the workshop (lib/ocExport.ts) ───────────────────────────

/// The real names to keep out (first names and full names, ignoring tiny ones), longest first.
pub fn real_names(names: &[&str]) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    let mut add = |s: &str| {
        if !out.iter().any(|x| x == s) {
            out.push(s.to_string());
        }
    };
    for n in names {
        let t = n.trim();
        if t.chars().count() < 2 {
            continue;
        }
        add(t);
        for part in t.split_whitespace() {
            if part.chars().count() >= 2 {
                add(part);
            }
        }
    }
    out.sort_by_key(|s| std::cmp::Reverse(s.chars().count()));
    out
}

/// The text with each real name (a whole word, any case) replaced by "…".
pub fn scrub_names(text: &str, names: &[String]) -> String {
    let mut t = text.to_string();
    for n in names {
        t = scrub_one(&t, n);
    }
    t
}

fn scrub_one(text: &str, name: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let pat: Vec<char> = name.chars().collect();
    let eq = |a: char, b: char| a == b || a.to_lowercase().eq(b.to_lowercase());
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        let before_ok = i == 0 || !chars[i - 1].is_alphanumeric();
        let fits = i + pat.len() <= chars.len() && (0..pat.len()).all(|k| eq(chars[i + k], pat[k]));
        let after_ok = i + pat.len() >= chars.len() || !chars[i + pat.len()].is_alphanumeric();
        if before_ok && fits && after_ok && !pat.is_empty() {
            out.push('…');
            i += pat.len();
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

// ── The world (lib/world.ts) ──────────────────────────────────────────────────────────────

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WebNode {
    pub id: i64,
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct WebEdge {
    pub from: i64,
    pub to: i64,
    pub kinds: Vec<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct WebLeaf {
    pub from: i64,
    pub name: String,
    pub kind: String,
    pub x: f64,
    pub y: f64,
}

fn r1(x: f64) -> f64 {
    js_round(x * 10.0) / 10.0
}

/// Characters round a circle (one alone sits in the middle), in the order given.
pub fn web_layout(ids: &[i64], size: f64, radius: f64) -> Vec<WebNode> {
    let c = size / 2.0;
    if ids.len() == 1 {
        return vec![WebNode { id: ids[0], x: c, y: c }];
    }
    let n = ids.len() as f64;
    ids.iter()
        .enumerate()
        .map(|(i, &id)| {
            let a = -std::f64::consts::FRAC_PI_2 + (i as f64 * 2.0 * std::f64::consts::PI) / n;
            WebNode { id, x: r1(c + radius * a.cos()), y: r1(c + radius * a.sin()) }
        })
        .collect()
}

/// The lines between linked characters (one per pair, every kind on it) and leaves for people who
/// aren't OCs, just outside their character.
pub fn web_links(chars: &[(i64, Vec<Relationship>)], nodes: &[WebNode], size: f64) -> (Vec<WebEdge>, Vec<WebLeaf>) {
    let at = |id: i64| nodes.iter().find(|n| n.id == id).copied();
    let mut edges: Vec<WebEdge> = vec![];
    let mut leaves = vec![];
    let c = size / 2.0;
    for (id, rels) in chars {
        let linked = |r: &Relationship| r.with_id.is_some_and(|w| at(w).is_some() && w != *id);
        for r in rels.iter().filter(|r| linked(r)) {
            let w = r.with_id.unwrap_or_default();
            let (a, b) = if *id < w { (*id, w) } else { (w, *id) };
            match edges.iter_mut().find(|e| e.from == a && e.to == b) {
                Some(e) => {
                    if !e.kinds.contains(&r.kind) {
                        e.kinds.push(r.kind.clone());
                    }
                }
                None => edges.push(WebEdge { from: a, to: b, kinds: vec![r.kind.clone()] }),
            }
        }
        let Some(me) = at(*id) else { continue };
        let free: Vec<&Relationship> = rels.iter().filter(|r| r.with_id != Some(*id) && !linked(r) && !r.with.trim().is_empty()).take(4).collect();
        let base = if me.x == c && me.y == c { -std::f64::consts::FRAC_PI_2 } else { (me.y - c).atan2(me.x - c) };
        let n = free.len() as f64;
        for (i, r) in free.iter().enumerate() {
            let a = base + (i as f64 - (n - 1.0) / 2.0) * 0.55;
            let d = size * 0.2;
            leaves.push(WebLeaf { from: *id, name: r.with.trim().into(), kind: r.kind.clone(), x: r1(me.x + d * a.cos()), y: r1(me.y + d * a.sin()) });
        }
    }
    (edges, leaves)
}

/// The first number in "Year 3" or "Day 12, morning".
pub fn when_number(when: &str) -> Option<f64> {
    let b = when.as_bytes();
    let mut i = 0;
    while i < b.len() {
        let neg = b[i] == b'-' && i + 1 < b.len() && b[i + 1].is_ascii_digit();
        if b[i].is_ascii_digit() || neg {
            let start = i;
            i += if neg { 1 } else { 0 };
            while i < b.len() && b[i].is_ascii_digit() {
                i += 1;
            }
            if i + 1 < b.len() && b[i] == b'.' && b[i + 1].is_ascii_digit() {
                i += 1;
                while i < b.len() && b[i].is_ascii_digit() {
                    i += 1;
                }
            }
            return when[start..i].parse().ok();
        }
        i += 1;
    }
    None
}

/// Events with a number in their "when" first, in number order; the rest in the order added.
pub fn timeline_order(events: &[WorldEntry]) -> Vec<WorldEntry> {
    let mut v = events.to_vec();
    v.sort_by(|a, b| {
        use std::cmp::Ordering::*;
        match (when_number(&a.when), when_number(&b.when)) {
            (Some(x), Some(y)) if x != y => x.partial_cmp(&y).unwrap_or(Equal),
            (Some(_), None) => Less,
            (None, Some(_)) => Greater,
            _ => a.id.cmp(&b.id),
        }
    });
    v
}

// ── Version history (History.tsx) ─────────────────────────────────────────────────────────

const LABELS: &[(&str, &str)] = &[
    ("name", "name"),
    ("species", "species"),
    ("pronouns", "pronouns"),
    ("age", "age"),
    ("catchphrase", "catchphrase"),
    ("traits", "traits"),
    ("personality", "personality"),
    ("powers", "powers"),
    ("likes", "likes"),
    ("dislikes", "dislikes"),
    ("backstory", "backstory"),
    ("look", "look notes"),
    ("model", "3D look"),
    ("palette", "palette"),
    ("themeSong", "theme song"),
    ("relationships", "relationships"),
    ("hooks", "story hooks"),
    ("icon", "icon"),
];

fn falsy(v: &Value) -> bool {
    match v {
        Value::Null => true,
        Value::Bool(b) => !b,
        Value::Number(n) => n.as_f64() == Some(0.0),
        Value::String(s) => s.is_empty(),
        _ => false,
    }
}

/// What's different between a version and the one before it.
pub fn changed_fields(now: &Value, before: Option<&Value>) -> Vec<String> {
    let Some(before) = before else { return vec!["first save".into()] };
    LABELS
        .iter()
        .filter(|(k, _)| {
            let a = now.get(*k).unwrap_or(&Value::Null);
            let b = before.get(*k).unwrap_or(&Value::Null);
            !(a == b || (falsy(a) && falsy(b)))
        })
        .map(|(_, l)| l.to_string())
        .collect()
}

/// "name, palette and 2 more" (or "saved again").
pub fn changed_words(changed: &[String]) -> String {
    if changed.is_empty() {
        return "saved again".into();
    }
    let mut s = changed.iter().take(4).cloned().collect::<Vec<_>>().join(", ");
    if changed.len() > 4 {
        s.push_str(&format!(" and {} more", changed.len() - 4));
    }
    s
}

/// "just now", "5 min ago", "3 h ago", "2 days ago" (`ago` in pip3d/Maker.tsx).
pub fn ago(ms: f64, now_ms: f64) -> String {
    let m = js_round((now_ms - ms) / 60000.0);
    if m < 1.0 {
        "just now".into()
    } else if m < 60.0 {
        format!("{m} min ago")
    } else if m < 1440.0 {
        format!("{} h ago", js_round(m / 60.0))
    } else {
        format!("{} days ago", js_round(m / 1440.0))
    }
}

// ── The 3D look, in words (pip3d/look.ts) ─────────────────────────────────────────────────

/// The parts of a 3D look the sheet puts into words.
#[derive(Clone, Debug, PartialEq)]
pub struct Look {
    pub kind: String,
    pub style: String,
    pub palette: String,
    pub pattern: String,
    pub ears: String,
    pub wear: Vec<String>,
    pub hair: String,
    pub hair_style: String,
    pub eyes: String,
}

const PALETTES: &[(&str, &str)] = &[("pip", "Pip pink"), ("mint", "Mint"), ("sunset", "Sunset"), ("sky", "Sky"), ("lemon", "Lemon"), ("snow", "Snowy"), ("galaxy", "Galaxy")];

impl Look {
    /// normaliseLook(model ?? NEW_CHARACTER): a saved look, or a new character's (chibi).
    pub fn of(s: &Sheet) -> Look {
        let r = s.model.as_ref().and_then(Value::as_object);
        let base_kind = if r.is_some() { "blob" } else { "chibi" };
        let pick = |k: &str, list: &[&str], d: &str| -> String {
            r.and_then(|o| o.get(k)).and_then(Value::as_str).filter(|v| list.contains(v)).unwrap_or(d).to_string()
        };
        let wear = r.and_then(|o| o.get("wear")).and_then(Value::as_array).map(|a| {
            let mut w: Vec<String> = vec![];
            for x in a.iter().filter_map(Value::as_str) {
                if ["beanie", "scarf", "glasses", "headphones"].contains(&x) && !w.iter().any(|y| y == x) {
                    w.push(x.into());
                }
            }
            w
        });
        Look {
            kind: pick("kind", &["blob", "chibi"], base_kind),
            style: pick("style", &["glossy", "clay", "plush"], "glossy"),
            palette: pick("palette", &PALETTES.iter().map(|p| p.0).collect::<Vec<_>>(), "pip"),
            pattern: pick("pattern", &["plain", "galaxy", "spots", "stripes"], "plain"),
            ears: pick("ears", &["none", "wolf", "fox", "bunny", "bear", "cat"], "none"),
            wear: wear.unwrap_or_default(),
            hair: pick("hair", &["dark", "brown", "blonde", "orange", "silver", "pink", "blue", "purple", "red"], "dark"),
            hair_style: pick("hairStyle", &["short", "long", "twin", "bob", "ponytail", "buns", "curly", "braids"], "long"),
            eyes: pick("eyesC", &["amber", "blue", "green", "violet", "red", "brown", "grey"], "amber"),
        }
    }
}

pub fn describe_look(l: &Look) -> String {
    let wear = if l.wear.is_empty() { String::new() } else { format!(" · {}", l.wear.join(", ")) };
    if l.kind == "chibi" {
        let hair = match l.hair_style.as_str() {
            "twin" => "twin tails".to_string(),
            "curly" => "curly hair".to_string(),
            s => format!("{s} hair"),
        };
        let ears = if l.ears == "none" { "human".to_string() } else { format!("{} ears and tail", l.ears) };
        return format!("Anime chibi · {} {hair} · {ears} · {} eyes{wear}", l.hair, l.eyes);
    }
    let finish = match l.style.as_str() {
        "clay" => "Soft clay",
        "plush" => "Plush",
        _ => "Glossy toy",
    };
    let pal = PALETTES.iter().find(|p| p.0 == l.palette).map(|p| p.1).unwrap_or("Pip pink").to_lowercase();
    let colour = if l.pattern == "galaxy" { "galaxy".to_string() } else if l.pattern == "plain" { pal } else { format!("{pal} {}", l.pattern) };
    let ears = if l.ears == "none" { "no ears".to_string() } else { format!("{} ears", l.ears) };
    format!("{finish} · {colour} · {ears}{wear}")
}

pub fn species_guess(l: &Look) -> String {
    if l.kind == "chibi" {
        return if l.ears == "none" { "human".into() } else { format!("{} {}", l.ears, if l.ears == "bear" { "cub" } else { "kemonomimi" }) };
    }
    format!("{}blob creature", if l.ears == "none" { String::new() } else { format!("{}-eared ", l.ears) })
}

/// "wolf girl · she/her" under a character's card.
pub fn kind_line(s: &Sheet) -> String {
    let species = s.species.clone().filter(|x| !x.is_empty()).unwrap_or_else(|| species_guess(&Look::of(s)));
    [species, s.pronouns.clone().unwrap_or_default()].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · ")
}

/// "wolf girl · she/her · age 14" at the top of the sheet.
pub fn sheet_kind(s: &Sheet) -> String {
    let age = s.age.clone().filter(|a| !a.is_empty()).map(|a| format!("age {a}")).unwrap_or_default();
    [s.species.clone().unwrap_or_default(), s.pronouns.clone().unwrap_or_default(), age].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · ")
}

// ── Pictures ──────────────────────────────────────────────────────────────────────────────

/// The PNG inside a saved thumbnail (`data:image/png;base64,…`), checked to really be a PNG.
pub fn thumb_png(url: Option<&str>) -> Option<Vec<u8>> {
    use base64::Engine;
    let b64 = url?.strip_prefix("data:image/png;base64,")?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64.trim()).ok()?;
    bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]).then_some(bytes)
}

/// The moodboard SVG with nothing that could run or reach out: scripts, styles, foreign objects,
/// images and declarations go, as do event attributes and any link or `url()` that isn't to
/// something inside the picture. (The server only draws shapes and her words; this is belt and
/// braces before Slint draws it.)
pub fn safe_svg(svg: &str) -> String {
    const DROP: &[&str] = &["script", "style", "foreignobject", "image", "iframe", "object", "embed", "audio", "video", "a", "use", "feimage", "animate", "set", "animatemotion", "animatetransform"];
    let mut out = String::with_capacity(svg.len());
    let mut rest = svg;
    // How deep we are inside an element being dropped.
    let mut skipping: Vec<String> = vec![];
    while let Some(lt) = rest.find('<') {
        if skipping.is_empty() {
            out.push_str(&rest[..lt]);
        }
        rest = &rest[lt..];
        if rest.starts_with("<!--") {
            rest = rest.find("-->").map(|e| &rest[e + 3..]).unwrap_or("");
            continue;
        }
        if rest.starts_with("<!") || rest.starts_with("<?") {
            // A DOCTYPE with its own declarations ([…]) ends at "]>".
            let gt = rest.find('>').unwrap_or(rest.len());
            let end = match rest.find('[') {
                Some(b) if b < gt => rest.find("]>").map(|e| e + 2),
                _ => (gt < rest.len()).then_some(gt + 1),
            };
            rest = end.map(|e| &rest[e..]).unwrap_or("");
            continue;
        }
        let end = tag_end(rest);
        let tag = &rest[..end];
        rest = &rest[end..];
        let closing = tag.starts_with("</");
        let name: String = tag.trim_start_matches('<').trim_start_matches('/').chars().take_while(|c| c.is_alphanumeric() || *c == ':' || *c == '-').collect::<String>().to_lowercase();
        let local = name.rsplit(':').next().unwrap_or("").to_string();
        let self_closing = tag.trim_end_matches('>').trim_end().ends_with('/');
        if !skipping.is_empty() {
            if !closing && !self_closing && DROP.contains(&local.as_str()) {
                skipping.push(local);
            } else if closing && skipping.last() == Some(&local) {
                skipping.pop();
            }
            continue;
        }
        if DROP.contains(&local.as_str()) {
            if !closing && !self_closing {
                skipping.push(local);
            }
            continue;
        }
        if closing {
            out.push_str(&format!("</{name}>"));
        } else {
            out.push_str(&clean_tag(tag, &name, self_closing));
        }
    }
    if skipping.is_empty() {
        out.push_str(rest);
    }
    out
}

/// Where a tag ends (the first `>` outside quotes).
fn tag_end(s: &str) -> usize {
    let mut q: Option<char> = None;
    for (i, c) in s.char_indices() {
        match (q, c) {
            (None, '"' | '\'') => q = Some(c),
            (Some(x), _) if c == x => q = None,
            (None, '>') => return i + 1,
            _ => {}
        }
    }
    s.len()
}

/// A start tag with only its safe attributes.
fn clean_tag(tag: &str, name: &str, self_closing: bool) -> String {
    let inner = tag.trim_start_matches('<').trim_end_matches('>').trim_end_matches('/');
    let mut s = &inner[name.len().min(inner.len())..];
    let mut out = format!("<{name}");
    loop {
        s = s.trim_start();
        if s.is_empty() {
            break;
        }
        let n_end = s.find(|c: char| c == '=' || c.is_whitespace()).unwrap_or(s.len());
        let attr = &s[..n_end];
        s = s[n_end..].trim_start();
        let mut value: Option<&str> = None;
        if let Some(r) = s.strip_prefix('=') {
            let r = r.trim_start();
            if let Some(q) = r.chars().next().filter(|c| *c == '"' || *c == '\'') {
                let close = r[1..].find(q).map(|i| i + 1).unwrap_or(r.len());
                value = Some(&r[1..close.min(r.len())]);
                s = if close < r.len() { &r[close + 1..] } else { "" };
            } else {
                let e = r.find(char::is_whitespace).unwrap_or(r.len());
                value = Some(&r[..e]);
                s = &r[e..];
            }
        }
        if attr.is_empty() {
            // Something odd (a stray quote): stop here rather than guess.
            break;
        }
        let a = attr.to_lowercase();
        let v = value.unwrap_or("");
        let lv = v.to_lowercase().replace(char::is_whitespace, "");
        let bad = a.starts_with("on")
            || ((a == "href" || a.ends_with(":href") || a == "src") && !v.starts_with('#'))
            || (lv.contains("url(") && !lv.contains("url(#"))
            || lv.contains("@import")
            || lv.contains("javascript:");
        if !bad {
            out.push_str(&format!(" {attr}=\"{}\"", v.replace('"', "&quot;")));
        }
    }
    out.push_str(if self_closing { "/>" } else { ">" });
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sheet(v: Value) -> Sheet {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn parses_the_workshop_and_keeps_what_it_doesnt_know() {
        let j = json!({
            "characters": [{ "id": 4, "ts": 1, "updated": 2, "sheet": {
                "name": "Luna", "icon": "🌙", "look": "", "personality": "", "powers": "", "backstory": "Lighthouse town.", "likes": "", "dislikes": "",
                "palette": ["#D9A3E0"], "themeSong": "", "relationships": [{ "with": "Kit", "withId": 5, "kind": "rival", "note": "" }],
                "species": "wolf girl", "pronouns": "she/her", "traits": ["brave"], "model": { "kind": "chibi", "ears": "wolf", "future": 1 },
                "thumb": "data:image/png;base64,AAAA", "pipText": { "backstory": "Lighthouse town." }, "hooks": [{ "title": "The storm", "pitch": "x" }],
                "somethingNew": true
            }}],
            "world": [{ "id": 1, "kind": "place", "name": "Lantern Bay", "note": "", "when": "", "x": 20, "y": 30 }]
        });
        let v: OcView = serde_json::from_value(j).unwrap();
        let s = &v.characters[0].sheet;
        assert_eq!(s.relationships[0].with_id, Some(5));
        assert_eq!(s.extra.get("somethingNew"), Some(&json!(true)));
        assert_eq!(v.world[0].x, Some(20.0));
        let body = s.body();
        assert_eq!(body["model"]["future"], json!(1), "the 3D look goes back as it came");
        assert_eq!(body["somethingNew"], json!(true));
        assert!(body.get("thumb").is_none(), "the picture isn't sent back");
        assert_eq!(body["themeSong"], json!(""));
        assert_eq!(kind_line(s), "wolf girl · she/her");
    }

    #[test]
    fn a_new_sheet_sends_what_the_web_sends() {
        let b = Sheet { name: "Kit".into(), ..Default::default() }.body();
        assert_eq!(b["icon"], json!("⭐"));
        assert!(b.get("pronouns").is_none());
        assert!(b.get("model").is_none());
        assert_eq!(b["relationships"], json!([]));
    }

    #[test]
    fn credits_follow_the_words() {
        let mut s = Sheet::default();
        assert_eq!(you_wrote(&s), None);
        take_idea(&mut s, "species", "a forest spirit");
        assert_eq!(field_credit(&s.species.clone().unwrap(), s.pip_idea("species")), Some("pip"));
        assert_eq!(credit_words(&s, "species", "Pip"), "Pip’s idea");
        assert_eq!(you_wrote(&s), Some(0));
        type_answer(&mut s, "species", "a sleepy forest spirit");
        assert_eq!(credit_words(&s, "species", "Pip"), "you + Pip");
        assert_eq!(you_wrote(&s), Some(25));
        own_answer(&mut s, "species", "robot");
        assert_eq!(credit_words(&s, "species", "Pip"), "you");
        assert_eq!(s.pip_idea("species"), None);
        // Typing into an empty field is her own answer.
        let mut t = Sheet::default();
        type_answer(&mut t, "likes", "ramen");
        assert_eq!(t.pip_idea("likes"), None);
        assert_eq!(words("Don't STOP, me-now"), vec!["don't", "stop", "me", "now"]);
        assert_eq!(lcs(&words("a b c d"), &words("a c d e")), 3);
    }

    #[test]
    fn real_names_stay_off_the_sheet() {
        let names = real_names(&["Sam Lee", "x"]);
        assert_eq!(names, vec!["Sam Lee", "Sam", "Lee"]);
        assert_eq!(scrub_names("Luna and sam lee met Samantha. SAM!", &names), "Luna and … met Samantha. …!");
    }

    #[test]
    fn the_web_and_timeline_are_worked_out_like_the_web() {
        let n = web_layout(&[1], 400.0, 128.0);
        assert_eq!(n, vec![WebNode { id: 1, x: 200.0, y: 200.0 }]);
        let n = web_layout(&[1, 2], 400.0, 128.0);
        assert_eq!((n[0].x, n[0].y), (200.0, 72.0));
        assert_eq!((n[1].x, n[1].y), (200.0, 328.0));
        let rel = |w: &str, id: Option<i64>, k: &str| Relationship { with: w.into(), with_id: id, kind: k.into(), note: String::new() };
        let chars = vec![(1, vec![rel("Kit", Some(2), "rival"), rel("Mum", None, "family")]), (2, vec![rel("Luna", Some(1), "friend"), rel("Luna", Some(1), "rival")])];
        let (edges, leaves) = web_links(&chars, &n, 400.0);
        assert_eq!(edges, vec![WebEdge { from: 1, to: 2, kinds: vec!["rival".into(), "friend".into()] }]);
        assert_eq!(leaves.len(), 1);
        assert_eq!(leaves[0].name, "Mum");
        assert_eq!((leaves[0].x, leaves[0].y), (200.0, -8.0));

        assert_eq!(when_number("Year 3"), Some(3.0));
        assert_eq!(when_number("Day -2.5 dawn"), Some(-2.5));
        assert_eq!(when_number("the storm"), None);
        let ev = |id, when: &str| WorldEntry { id, kind: "event".into(), when: when.into(), ..Default::default() };
        let order: Vec<i64> = timeline_order(&[ev(1, "the storm"), ev(2, "Year 10"), ev(3, "Year 2"), ev(4, "later"), ev(5, "Year 2")]).iter().map(|e| e.id).collect();
        assert_eq!(order, vec![3, 5, 2, 1, 4]);
    }

    #[test]
    fn history_says_what_changed() {
        assert_eq!(changed_fields(&json!({"name": "A"}), None), vec!["first save"]);
        let now = json!({ "name": "A", "backstory": "", "palette": ["#FFFFFF"], "model": {"kind": "blob"}, "traits": [] });
        let before = json!({ "name": "A", "palette": [], "model": {"kind": "chibi"} });
        // An empty string is the same as nothing; an empty list isn't (as on the web).
        assert_eq!(changed_fields(&now, Some(&before)), vec!["traits", "3D look", "palette"]);
        assert_eq!(changed_words(&[]), "saved again");
        let many: Vec<String> = ["a", "b", "c", "d", "e", "f"].iter().map(|s| s.to_string()).collect();
        assert_eq!(changed_words(&many), "a, b, c, d and 2 more");
        assert_eq!(ago(0.0, 20_000.0), "just now");
        assert_eq!(ago(0.0, 5.0 * 60_000.0), "5 min ago");
        assert_eq!(ago(0.0, 150.0 * 60_000.0), "3 h ago");
        assert_eq!(ago(0.0, 3.0 * 1440.0 * 60_000.0), "3 days ago");
    }

    #[test]
    fn the_look_in_words() {
        let s = Sheet::default();
        assert_eq!(species_guess(&Look::of(&s)), "human");
        assert_eq!(describe_look(&Look::of(&s)), "Anime chibi · dark long hair · human · amber eyes");
        let s = sheet(json!({ "name": "B", "model": { "ears": "fox", "palette": "mint", "pattern": "spots", "wear": ["scarf", "scarf", "cape"] } }));
        assert_eq!(species_guess(&Look::of(&s)), "fox-eared blob creature");
        assert_eq!(describe_look(&Look::of(&s)), "Glossy toy · mint spots · fox ears · scarf");
        let s = sheet(json!({ "name": "C", "model": { "kind": "chibi", "ears": "bear" }, "pronouns": "they/them" }));
        assert_eq!(kind_line(&s), "bear cub · they/them");
        let s = sheet(json!({ "name": "C", "species": "robot", "age": "300" }));
        assert_eq!(sheet_kind(&s), "robot · age 300");
    }

    #[test]
    fn seeds_start_a_story_with_a_cast() {
        let ch = Character { id: 7, sheet: sheet(json!({ "name": "Luna", "species": "wolf girl", "pronouns": "she/her" })), ..Default::default() };
        let b = story_from_seed(&ch, &Seed { title: "The storm".into(), pitch: "Luna chases a kite.".into() });
        assert_eq!(b, json!({ "title": "The storm", "friendLabel": "my friend", "characterIds": [7], "bible": "Cast: Luna (wolf girl, she/her)\nThe idea: Luna chases a kite." }));
        assert_eq!(world_body("place", " Bay ", "", "", Some((10.0, 20.0)))["x"], json!(10.0));
        assert!(world_body("event", "Race", "", "Year 1", Some((10.0, 20.0))).get("x").is_none());
    }

    #[test]
    fn only_real_pngs_come_out_of_a_thumbnail() {
        use base64::Engine;
        let png = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0];
        let url = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png));
        assert_eq!(thumb_png(Some(&url)).unwrap(), png.to_vec());
        assert_eq!(thumb_png(Some("data:image/png;base64,AAAA")), None);
        assert_eq!(thumb_png(Some("https://example.com/a.png")), None);
        assert_eq!(thumb_png(None), None);
    }

    #[test]
    fn the_moodboard_is_made_safe_to_draw() {
        let svg = r##"<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)" viewBox="0 0 10 10"><script>alert(1)</script><rect width="10" height="10" fill="#1C1219"/><image href="https://evil.example/x.png"/><g filter="url(https://evil.example/f)" clip-path="url(#c)"><text x="1" y="2" fill="#FBEAF6">Luna &amp; Kit</text></g><foreignObject><div>hi</div></foreignObject><use href="#c"/></svg>"##;
        let out = safe_svg(svg);
        assert!(!out.contains("script") && !out.contains("alert"));
        assert!(!out.contains("evil") && !out.contains("ENTITY") && !out.contains("passwd"));
        assert!(!out.contains("foreignObject") && !out.contains("<div"));
        assert!(out.contains(r##"<rect width="10" height="10" fill="#1C1219"/>"##));
        assert!(out.contains(r##"<g clip-path="url(#c)">"##), "{out}");
        assert!(out.contains("Luna &amp; Kit</text>"));
        assert!(out.starts_with(r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">"##), "{out}");
    }
}
