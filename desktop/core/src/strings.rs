//! Words that come from Rust rather than a .slint file (where they're wrapped in @tr()).
//!
//! Kept in one place so they can be translated later: each is a plain function, so a translation
//! table (gettext, like Slint's own @tr) can be slotted in behind them without touching callers.
//! The server's own words (errors, Pip's replies) are shown as they come.

pub fn thinking(name: &str) -> String {
    format!("{name} is thinking")
}

pub fn signed_out() -> &'static str {
    "You’ve been signed out. Sign in again to carry on."
}

pub fn update_ready(version: &str) -> String {
    format!("Kith {version} is ready to install.")
}

pub fn update_installed(version: &str) -> String {
    format!("Kith {version} is installed. It starts next time Kith opens.")
}

pub fn coming_soon(section: &str) -> String {
    format!("{section} is coming soon to the desktop app. It works in the web app for now.")
}

/// "Pip sees: …" style names for the sections.
pub fn section_name(id: &str) -> &'static str {
    match id {
        "chat" => "Chat",
        "talk" => "Call",
        "study" => "Study",
        "languages" => "Languages",
        "create" => "Create",
        "stories" => "Stories with a friend",
        "art" => "Art",
        "oc" => "OC workshop",
        "my-pip" => "My Pip",
        "desk" => "The desk",
        "settings" => "Settings",
        "personality" => "Personality",
        "memory" => "What Pip remembers",
        "shared" => "What’s shared",
        "google" => "Google",
        "notifications" => "Notifications",
        "connectors" => "Connectors",
        "help" => "Help",
        "parent" => "Grown-up view",
        _ => "This",
    }
}
