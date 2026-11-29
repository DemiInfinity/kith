//! What's baked into the build and what the app keeps between launches.
//!
//! - Baked in (environment variables at build time): `KITH_SERVER` locks the child's build to one
//!   server (no "Change server"); `KITH_UPDATE_PUBLIC_KEY` turns the updater on.
//! - Saved: the server address, in `~/Library/Application Support/<bundle id>/config.json`,
//!   written to a temporary file and renamed into place so it's never half-written. The session
//!   token is never here: it's in the Keychain (services::keychain).

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// The bundle id (docs/desktop.md › Open questions: taking over app.kith.mac).
pub const BUNDLE_ID: &str = "app.kith.desktop";
pub const PARENT_BUNDLE_ID: &str = "app.kith.desktop.parent";

pub fn baked_server() -> Option<&'static str> {
    option_env!("KITH_SERVER").filter(|s| !s.trim().is_empty())
}

pub fn update_key() -> Option<&'static str> {
    option_env!("KITH_UPDATE_PUBLIC_KEY").filter(|s| !s.trim().is_empty())
}

pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Saved {
    pub server: Option<String>,
    /// Install updates quietly when Kith quits instead of asking.
    pub install_on_quit: bool,
    /// The live desk's picture quality: auto, high or saver (BrowserApp keeps "kith-desk-quality"
    /// in localStorage). None is auto.
    pub desk_quality: Option<String>,
}

/// `KITH_CONFIG_DIR` puts the saved settings somewhere else (for trying things out and tests).
pub fn dir(bundle_id: &str) -> PathBuf {
    if let Some(d) = std::env::var_os("KITH_CONFIG_DIR") {
        return PathBuf::from(d);
    }
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    home.join("Library/Application Support").join(bundle_id)
}

pub fn load_from(dir: &std::path::Path) -> Saved {
    std::fs::read(dir.join("config.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn save_to(dir: &std::path::Path, s: &Saved) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let tmp = dir.join(".config.json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(s).unwrap_or_default())?;
    std::fs::rename(tmp, dir.join("config.json"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_and_loads_and_survives_a_bad_file() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(load_from(d.path()), Saved::default());
        let s = Saved { server: Some("https://ai.example.com".into()), install_on_quit: true, desk_quality: Some("saver".into()) };
        save_to(d.path(), &s).unwrap();
        assert_eq!(load_from(d.path()), s);
        std::fs::write(d.path().join("config.json"), b"{nope").unwrap();
        assert_eq!(load_from(d.path()), Saved::default());
    }
}
