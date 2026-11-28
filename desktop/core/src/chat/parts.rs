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
    const CHAT: &[(&str, &str)] = &[("📚", "Can you help with my homework?"), ("💬", "Can I talk something through?"), ("✦", "Write me a story"), ("🃏", "Make me some flashcards")];
    const STUDY: &[(&str, &str)] = &[("🧠", "Quiz me on what I revised today"), ("?", "Explain this simply"), ("📝", "How do I answer an 'evaluate' question?"), ("🌬", "I'm stressed about exams")];
    const ART: &[(&str, &str)] = &[("💡", "Give me a drawing prompt"), ("🖌", "How do I shade skin tones?"), ("🏛", "Who should I look at for bold colour?"), ("💬", "Here's what I drew today…")];
    const ES: &[(&str, &str)] = &[("💬", "¡Hola! ¿Qué tal?"), ("?", "¿Cómo se dice “dragon”?"), ("🃏", "Quiz me on my words"), ("📝", "Can you explain the past tense?")];
    const JA: &[(&str, &str)] = &[("💬", "こんにちは！"), ("?", "How do I say “I like drawing”?"), ("🃏", "Quiz me on hiragana"), ("📝", "Let’s practise ordering ramen")];
    const ANY: &[(&str, &str)] = &[("💬", "Hi! Let’s chat"), ("?", "How do I say “dragon”?"), ("🃏", "Quiz me on my words"), ("📝", "Explain a bit of grammar")];
    const OC: &[(&str, &str)] = &[("✦", "Help me make a new OC"), ("🎨", "Make a palette for my OC"), ("🗺", "Let's build their world"), ("🎭", "Let's play a scene")];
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

#[cfg(test)]
mod tests {
    use super::*;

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
