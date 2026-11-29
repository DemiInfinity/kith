//! "/" commands in the composer (client/src/screens/Chat.tsx's BUILTIN and slash menu): Kith's own
//! built-ins, then the skills her grown-up wrote that have a command. Info built-ins show a card
//! in the chat (no energy used); the rest just do the thing.

/// (command, name, description, glyph): in the web app's order.
pub const BUILTIN: &[(&str, &str, &str, &str)] = &[
    ("help", "Commands", "Everything you can type after /", "?"),
    ("usage", "Usage", "How much energy is left", "🔋"),
    ("connectors", "Connectors", "What’s connected, like MCP servers", "✨"),
    ("skills", "Skills", "Skills and their commands", "💡"),
    ("reload-skills", "Reload skills", "Get the latest skills from your grown-up", "🔄"),
    ("memory", "Memory", "What’s remembered about you", "🧠"),
    ("schedule", "Scheduled", "Reminders and things you asked for", "📅"),
    ("es", "Español", "A side chat in Spanish", "🌐"),
    ("ja", "日本語", "A side chat in Japanese", "🌐"),
    ("desk", "Desk", "Open the desk", "🖥️"),
    ("new", "New side chat", "Start a side chat", "➕"),
    ("call", "Call", "Start a call", "📞"),
    ("grownup", "Grown-up?", "Message a grown-up or a helpline", "🧡"),
    ("settings", "Settings", "Open settings", "⚙️"),
];

/// One row of the slash menu.
#[derive(Clone, Debug, PartialEq)]
pub struct Command {
    pub cmd: String,
    pub name: String,
    pub desc: String,
    pub glyph: String,
    /// From a skill her grown-up wrote (picking it puts "/cmd " in the box rather than running it).
    pub skill: bool,
}

/// Every command: the built-ins, then skills with a command (name, description, command).
pub fn all(skills: &[(String, String, String)]) -> Vec<Command> {
    BUILTIN
        .iter()
        .map(|(c, n, d, g)| Command { cmd: (*c).into(), name: (*n).into(), desc: (*d).into(), glyph: (*g).into(), skill: false })
        .chain(skills.iter().map(|(n, d, c)| Command { cmd: c.clone(), name: n.clone(), desc: d.clone(), glyph: "💡".into(), skill: true }))
        .collect()
}

/// The menu shows while the box holds only "/" and letters, digits or dashes.
pub fn matches(text: &str, all: &[Command]) -> Vec<Command> {
    let Some(rest) = text.strip_prefix('/') else { return vec![] };
    if !rest.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return vec![];
    }
    let q = rest.to_lowercase();
    all.iter().filter(|k| k.cmd.starts_with(&q)).cloned().collect()
}

/// The built-in typed (exactly "/name", spaces after allowed), if it is one.
pub fn builtin(text: &str) -> Option<&'static str> {
    let t = text.trim();
    let rest = t.strip_prefix('/')?;
    if rest.is_empty() || !rest.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return None;
    }
    let cmd = rest.to_lowercase();
    BUILTIN.iter().find(|b| b.0 == cmd).map(|b| b.0)
}

/// What a built-in's card is titled with (glyph, name).
pub fn title(cmd: &str) -> (&'static str, &'static str) {
    BUILTIN.iter().find(|b| b.0 == cmd).map(|b| (b.3, b.1)).unwrap_or(("", ""))
}

/// "/reload-skills": "Got the latest: 2 skills on, with /quiz, /plan." (the web's words).
pub fn reload_words(skills: &[(String, Option<String>)]) -> String {
    if skills.is_empty() {
        return "No skills are on right now.".into();
    }
    let n = skills.len();
    let cmds: Vec<String> = skills.iter().filter_map(|(_, c)| c.as_ref().map(|c| format!("/{c}"))).collect();
    let with = if cmds.is_empty() { String::new() } else { format!(", with {}", cmds.join(", ")) };
    format!("Got the latest: {n} skill{} on{with}.", if n == 1 { "" } else { "s" })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_menu_follows_what_is_typed() {
        let a = all(&[("Quiz me".into(), "A quick quiz".into(), "quiz".into())]);
        assert_eq!(matches("/", &a).len(), BUILTIN.len() + 1);
        let s: Vec<String> = matches("/s", &a).into_iter().map(|c| c.cmd).collect();
        assert_eq!(s, ["skills", "schedule", "settings"]);
        assert!(matches("/q", &a)[0].skill);
        assert!(matches("/es hola", &a).is_empty());
        assert!(matches("hi", &a).is_empty());
        assert_eq!(matches("/NEW", &a)[0].cmd, "new");
    }

    #[test]
    fn built_ins_are_exact() {
        assert_eq!(builtin("/help "), Some("help"));
        assert_eq!(builtin("/Usage"), Some("usage"));
        assert_eq!(builtin("/quiz"), None);
        assert_eq!(builtin("/help me"), None);
        assert_eq!(builtin("help"), None);
    }

    #[test]
    fn reload_words_match_the_web() {
        assert_eq!(reload_words(&[]), "No skills are on right now.");
        assert_eq!(reload_words(&[("a".into(), None)]), "Got the latest: 1 skill on.");
        assert_eq!(reload_words(&[("a".into(), Some("quiz".into())), ("b".into(), None)]), "Got the latest: 2 skills on, with /quiz.");
    }
}
