//! The smaller rules of the chat screen (client/src/screens/Chat.tsx, components/ChangeCard.tsx,
//! lib/upload.ts), kept here so they're tested: what a reply's meta asks to show under it, when the
//! "I'm an AI" notice shows, the quick prompts, the share chip's checks, and what a change card says.

use serde::Deserialize;

/// Six hours without a message: a new session, so the main chat shows the notice again.
pub const SESSION_GAP_MS: f64 = 6.0 * 3_600_000.0;

/// The same limit as the server's.
pub const UPLOAD_LIMIT: u64 = 20 * 1024 * 1024;

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct MetaReport {
    pub level: String,
    pub child_notice: String,
    pub parent_text: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Source {
    pub url: String,
    pub title: String,
}

/// A message's meta (a JSON string): what shows under it.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Meta {
    pub report: Option<MetaReport>,
    pub characters: Vec<serde_json::Value>,
    pub changes: Vec<serde_json::Value>,
    pub sources: Vec<serde_json::Value>,
}

impl Meta {
    pub fn parse(meta: Option<&str>) -> Meta {
        meta.and_then(|m| serde_json::from_str(m).ok()).unwrap_or_default()
    }
    /// Character ids (whole numbers only), at most four.
    pub fn character_ids(&self) -> Vec<i64> {
        self.characters.iter().filter_map(|v| v.as_i64()).take(4).collect()
    }
    pub fn change_ids(&self) -> Vec<i64> {
        self.changes.iter().filter_map(|v| v.as_i64()).collect()
    }
    /// Where the reply's facts came from: https only, at most five looked at.
    pub fn sources(&self) -> Vec<Source> {
        self.sources
            .iter()
            .take(5)
            .filter_map(|v| serde_json::from_value::<Source>(v.clone()).ok())
            .filter(|s| s.url.starts_with("https://"))
            .collect()
    }
}

/// "en.wikipedia.org" from a link (no "www.").
pub fn host_name(url: &str) -> String {
    url::Url::parse(url).ok().and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_string())).unwrap_or_default()
}

/// The main chat shows "I'm Pip, an AI…" once a session: the first time this run, or after six quiet hours.
pub fn session_notice_needed(seen_this_run: bool, last_ts: Option<f64>, now: f64) -> bool {
    !seen_this_run || last_ts.is_none_or(|t| now - t > SESSION_GAP_MS)
}

/// The quick prompts under a short chat: (glyph, words), by mode or language.
pub fn quick(mode: &str, lang: Option<&str>) -> &'static [(&'static str, &'static str)] {
    const CHAT: &[(&str, &str)] = &[("📚", "Can you help with my homework?"), ("💬", "Can I talk something through?"), ("✨", "Write me a story"), ("🃏", "Make me some flashcards")];
    const STUDY: &[(&str, &str)] = &[("🧠", "Quiz me on what I revised today"), ("?", "Explain this simply"), ("📝", "How do I answer an 'evaluate' question?"), ("🌬️", "I'm stressed about exams")];
    const ART: &[(&str, &str)] = &[("💡", "Give me a drawing prompt"), ("🖌️", "How do I shade skin tones?"), ("🏛️", "Who should I look at for bold colour?"), ("💬", "Here's what I drew today…")];
    const ES: &[(&str, &str)] = &[("💬", "¡Hola! ¿Qué tal?"), ("?", "¿Cómo se dice “dragon”?"), ("🃏", "Quiz me on my words"), ("📝", "Can you explain the past tense?")];
    const JA: &[(&str, &str)] = &[("💬", "こんにちは！"), ("?", "How do I say “I like drawing”?"), ("🃏", "Quiz me on hiragana"), ("📝", "Let’s practise ordering ramen")];
    const ANY: &[(&str, &str)] = &[("💬", "Hi! Let’s chat"), ("?", "How do I say “dragon”?"), ("🃏", "Quiz me on my words"), ("📝", "Explain a bit of grammar")];
    const OC: &[(&str, &str)] = &[("✨", "Help me make a new OC"), ("🎨", "Make a palette for my OC"), ("🗺️", "Let's build their world"), ("🎭", "Let's play a scene")];
    if let Some(l) = lang {
        return match l {
            "es" => ES,
            "ja" => JA,
            _ => ANY,
        };
    }
    match mode {
        "study" => STUDY,
        "art" => ART,
        "oc" => OC,
        _ => CHAT,
    }
}

/// How a shared file shows in the chat (the server stores the same): "📄 name" or "🖼️ name".
pub fn attachment_marker(image: bool, name: &str) -> String {
    if image { format!("🖼️ {name}") } else { format!("📄 {name}") }
}

const IMAGE_EXT: &[&str] = &["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"];

/// A guess from the name, only to say "photos are off" before uploading anything.
pub fn looks_like_image(name: &str) -> bool {
    let n = name.to_lowercase();
    IMAGE_EXT.iter().any(|e| n.ends_with(&format!(".{e}")))
}

/// Something to say before sharing a file, or None if it can go (lib/upload.ts's preflight).
pub fn preflight(name: &str, size: u64, images_on: bool, images_reason: &str) -> Option<String> {
    if size == 0 {
        return Some("That file is empty.".into());
    }
    if size > UPLOAD_LIMIT {
        return Some("That file is too big (the most is 20 MB).".into());
    }
    if looks_like_image(name) && !images_on {
        return Some(if images_reason.is_empty() { "Photos aren't switched on yet.".into() } else { images_reason.into() });
    }
    None
}

/// A photo she sent, when the grown-up OKs photos first (on her message's meta): waiting,
/// approved, declined or expired.
pub fn photo_state_of(meta: Option<&str>) -> Option<&'static str> {
    let m = meta.filter(|m| m.contains("\"photo\""))?;
    let v: serde_json::Value = serde_json::from_str(m).ok()?;
    match v.get("photo")?.get("state")?.as_str()? {
        "waiting" => Some("waiting"),
        "approved" => Some("approved"),
        "declined" => Some("declined"),
        "expired" => Some("expired"),
        _ => None,
    }
}

/// The line under her message, kindly worded (lib/upload.ts's photoStateWords).
pub fn photo_state_words(state: &str, parent: &str, companion: &str) -> String {
    match state {
        "waiting" => format!("Waiting for {parent} to OK it"),
        "approved" => format!("{parent} OK’d it, so {companion} can see it"),
        "declined" => format!("{parent} didn’t OK this one, so {companion} hasn’t seen it"),
        _ => format!("Deleted before {parent} could look. You can share it again"),
    }
}

/// The upload chip's line (Chat.tsx): "sending 40%", then "checking it’s safe…" or "reading it…".
pub fn upload_words(pct: u32, photo: bool) -> String {
    if pct < 100 {
        format!("sending {pct}%")
    } else if photo {
        "checking it’s safe…".into()
    } else {
        "reading it…".into()
    }
}

#[cfg(test)]
#[test]
fn photo_states_follow_the_web() {
    assert_eq!(photo_state_of(Some(r#"{"photo":{"state":"waiting","id":"x"}}"#)), Some("waiting"));
    assert_eq!(photo_state_of(Some(r#"{"photo":{"state":"odd"}}"#)), None);
    assert_eq!(photo_state_of(Some("{}")), None);
    assert_eq!(photo_state_of(None), None);
    assert_eq!(photo_state_words("waiting", "Mum", "Pip"), "Waiting for Mum to OK it");
    assert_eq!(photo_state_words("approved", "Mum", "Pip"), "Mum OK’d it, so Pip can see it");
    assert_eq!(photo_state_words("declined", "Mum", "Pip"), "Mum didn’t OK this one, so Pip hasn’t seen it");
    assert_eq!(photo_state_words("expired", "Mum", "Pip"), "Deleted before Mum could look. You can share it again");
    assert_eq!(upload_words(40, true), "sending 40%");
    assert_eq!(upload_words(100, true), "checking it’s safe…");
    assert_eq!(upload_words(100, false), "reading it…");
}

/// What happened to one of Pip's changes, in a few words (ChangeCard's outcome()).
pub fn change_outcome(kind: &str, status: &str, result: &str, name: &str) -> String {
    let failed = |fallback: &str| if result.is_empty() { fallback.to_string() } else { result.to_string() };
    match (kind, status) {
        ("soul", "accepted") => "Done: my soul’s changed. Thank you!".into(),
        ("soul", "declined") => "Okay, I left my soul as it was.".into(),
        ("soul", "expired") => "This one ran out, so nothing changed.".into(),
        ("soul", "replaced") => "I asked something newer instead.".into(),
        ("soul", "failed") => failed("Nothing changed."),
        ("memory", "accepted") => format!("Remembered. You can see it in What {name} remembers."),
        ("memory", "declined") => "Okay, I won’t remember that.".into(),
        ("memory", "expired") => "This one ran out, so I didn’t remember it.".into(),
        ("memory", "failed") => failed("I didn’t remember it."),
        ("soul" | "memory", _) => String::new(),
        (_, "undone") => "Undone: it’s back how it was.".into(),
        _ => String::new(),
    }
}

/// A context chip's label without a leading emoji ("📚 Maths" → "Maths").
pub fn strip_leading_emoji(label: &str) -> String {
    let t = label.trim_start();
    let mut chars = t.char_indices().peekable();
    let Some((_, first)) = chars.peek().copied() else { return String::new() };
    let pictographic = (first as u32) >= 0x2190 && !first.is_alphanumeric();
    if !pictographic {
        return t.to_string();
    }
    chars.next();
    let rest: String = chars.map(|(_, c)| c).collect();
    rest.trim_start_matches('\u{FE0F}').trim_start().to_string()
}

/// A piece of a language practice reply (client/src/lib/kana.ts's parseLesson).
#[derive(Clone, Debug, PartialEq)]
pub enum LessonPiece {
    Text(String),
    /// ((an English hint))
    Hint(String),
    /// [[fix: wrote → better | why]]
    Fix { wrote: String, better: String, why: String },
    /// [[save: front | back | reading]]
    Save { front: String, back: String, reading: String },
}

/// Splits a practice reply into its pieces.
pub fn parse_lesson(text: &str) -> Vec<LessonPiece> {
    let mut out = Vec::new();
    let mut last = 0;
    let mut i = 0;
    let push_text = |out: &mut Vec<LessonPiece>, s: &str| {
        if !s.is_empty() {
            out.push(LessonPiece::Text(s.to_string()));
        }
    };
    while i < text.len() {
        let rest = &text[i..];
        if let Some(inner) = rest.strip_prefix("((")
            && let Some(end) = inner.get(1..).and_then(|s| s.find("))")).map(|e| e + 1)
        {
            push_text(&mut out, &text[last..i]);
            out.push(LessonPiece::Hint(inner[..end].trim().to_string()));
            i += 2 + end + 2;
            last = i;
            continue;
        }
        if let Some(inner) = rest.strip_prefix("[[") {
            let body = inner.trim_start();
            let kind = if body.starts_with("fix") { Some("fix") } else if body.starts_with("save") { Some("save") } else { None };
            if let Some(k) = kind {
                let after = body[k.len()..].trim_start();
                if let Some(after) = after.strip_prefix(':')
                    && let Some(end) = after.get(1..).and_then(|s| s.find("]]")).map(|e| e + 1)
                {
                    let content = &after[..end];
                    push_text(&mut out, &text[last..i]);
                    let parts: Vec<&str> = content.split('|').map(str::trim).collect();
                    if k == "fix" {
                        let pair = parts[0];
                        let (wrote, better) = match pair.split_once('→').or_else(|| pair.split_once("->")) {
                            Some((a, b)) => (a.trim().to_string(), b.trim().to_string()),
                            None => (pair.trim().to_string(), String::new()),
                        };
                        out.push(LessonPiece::Fix { wrote, better, why: parts.get(1).unwrap_or(&"").to_string() });
                    } else {
                        let front = parts[0].to_string();
                        let back = parts.get(1).unwrap_or(&"").to_string();
                        if !front.is_empty() && !back.is_empty() {
                            out.push(LessonPiece::Save { front, back, reading: parts.get(2).unwrap_or(&"").to_string() });
                        }
                    }
                    // Past the content and its "]]".
                    i = (after.as_ptr() as usize - text.as_ptr() as usize) + end + 2;
                    last = i;
                    continue;
                }
            }
        }
        i += rest.chars().next().map_or(1, char::len_utf8);
    }
    push_text(&mut out, &text[last..]);
    out
}

pub fn has_kana(s: &str) -> bool {
    s.chars().any(|c| ('\u{3041}'..='\u{30FF}').contains(&c))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lessons_split_like_the_web() {
        let p = parse_lesson("¡Hola! ((Hello!)) Yo [[fix: soy bien → estoy bien | feelings use estar]] ok [[save: el dragón | the dragon]] [[save: x]]");
        assert_eq!(p[0], LessonPiece::Text("¡Hola! ".into()));
        assert_eq!(p[1], LessonPiece::Hint("Hello!".into()));
        assert_eq!(p[3], LessonPiece::Fix { wrote: "soy bien".into(), better: "estoy bien".into(), why: "feelings use estar".into() });
        assert_eq!(p[5], LessonPiece::Save { front: "el dragón".into(), back: "the dragon".into(), reading: String::new() });
        assert_eq!(p.len(), 7);
        assert_eq!(parse_lesson("plain"), vec![LessonPiece::Text("plain".into())]);
        assert!(has_kana("こんにちは") && !has_kana("hola"));
    }

    #[test]
    fn meta_shows_what_the_web_shows() {
        let m = Meta::parse(Some(r#"{"changes":[1,"x",2],"characters":[1,2.5,3,4,5,6],"sources":[{"url":"https://www.bbc.co.uk/x","title":"BBC"},{"url":"http://bad","title":"no"}],"report":{"level":"fyi","childNotice":"c","parentText":"p"}}"#));
        assert_eq!(m.change_ids(), [1, 2]);
        assert_eq!(m.character_ids(), [1, 3, 4, 5]);
        assert_eq!(m.sources().len(), 1);
        assert_eq!(host_name(&m.sources()[0].url), "bbc.co.uk");
        assert_eq!(m.report.unwrap().parent_text, "p");
        assert_eq!(Meta::parse(Some("not json")), Meta::default());
        assert_eq!(Meta::parse(None), Meta::default());
    }

    #[test]
    fn the_notice_shows_once_a_session() {
        assert!(session_notice_needed(false, Some(10.0), 20.0));
        assert!(!session_notice_needed(true, Some(10.0), 20.0));
        assert!(session_notice_needed(true, Some(0.0), SESSION_GAP_MS + 1.0));
        assert!(session_notice_needed(true, None, 5.0));
    }

    #[test]
    fn photos_are_stopped_before_upload_when_off() {
        assert_eq!(preflight("a.pdf", 0, false, "").as_deref(), Some("That file is empty."));
        assert!(preflight("a.pdf", UPLOAD_LIMIT + 1, false, "").unwrap().contains("too big"));
        assert_eq!(preflight("cat.HEIC", 10, false, "Off for now.").as_deref(), Some("Off for now."));
        assert_eq!(preflight("cat.jpg", 10, true, ""), None);
        assert_eq!(preflight("notes.docx", 10, false, ""), None);
    }

    #[test]
    fn change_outcomes() {
        assert_eq!(change_outcome("memory", "accepted", "", "Pip"), "Remembered. You can see it in What Pip remembers.");
        assert_eq!(change_outcome("soul", "failed", "", "Pip"), "Nothing changed.");
        assert_eq!(change_outcome("personality", "undone", "", "Pip"), "Undone: it’s back how it was.");
        assert_eq!(change_outcome("soul", "pending", "", "Pip"), "");
    }

    #[test]
    fn quick_prompts_and_labels() {
        assert_eq!(quick("chat", None)[0].1, "Can you help with my homework?");
        assert_eq!(quick("language", Some("es"))[0].1, "¡Hola! ¿Qué tal?");
        assert_eq!(quick("language", Some("fr"))[0].1, "Hi! Let’s chat");
        assert_eq!(strip_leading_emoji("📚 Maths"), "Maths");
        assert_eq!(strip_leading_emoji("Art"), "Art");
        assert_eq!(attachment_marker(false, "a.pdf"), "📄 a.pdf");
    }
}
