//! Pip listens along (Kith, the child's app only): whether Apple Music or Spotify is playing.
//! Ported from mac/src-tauri/src/music.rs and client/src/lib/music.ts.
//!
//! - Asked only while Kith's window is open, every 5 seconds (every 15 once nothing has played for
//!   a couple of minutes), and only of an app that's already running: Kith checks the running apps
//!   first, and the script itself checks again, so it never opens Music or Spotify.
//! - The question goes by Apple Events (osascript). macOS asks her once per app; if she says no,
//!   Kith stops asking that app for the rest of the run and Pip just doesn't react.
//! - Playing or not. The song's title and artist only while she has switched on "Let Pip know
//!   what song is playing" (off to start with), and they're not even asked for otherwise.

use serde::Serialize;
use std::time::{Duration, Instant};

pub const PLAYERS: &[(&str, &str)] = &[("com.apple.Music", "Apple Music"), ("com.spotify.client", "Spotify")];
pub const QUICK: Duration = Duration::from_secs(5);
pub const RESTING: Duration = Duration::from_secs(15);
/// Nothing played for this long: ask less often.
pub const QUIET_AFTER: Duration = Duration::from_secs(120);

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Now {
    pub playing: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artist: Option<String>,
}

/// The AppleScript for one player. With `songs` off it asks only whether it's playing.
pub fn script(bundle: &str, songs: bool) -> String {
    let what = if songs { r#""playing" & linefeed & (name of current track) & linefeed & (artist of current track)"# } else { r#""playing""# };
    format!(
        r#"if application id "{bundle}" is running then
  tell application id "{bundle}"
    if player state is playing then return {what}
  end tell
end if
return "stopped""#
    )
}

/// What osascript said, made into what Pip is told. Titles and artists are trimmed and kept short,
/// and only kept when `songs` is on.
pub fn parse(out: &str, songs: bool) -> Now {
    let mut lines = out.lines();
    if lines.next().map(str::trim) != Some("playing") {
        return Now::default();
    }
    let clip = |s: Option<&str>| s.map(|s| s.trim().chars().take(120).collect::<String>()).filter(|s| !s.is_empty() && s != "missing value");
    if !songs {
        return Now { playing: true, title: None, artist: None };
    }
    Now { playing: true, title: clip(lines.next()), artist: clip(lines.next()) }
}

/// macOS's "not allowed to send Apple events" (she said no, or it's switched off in Settings).
pub fn refused(stderr: &str) -> bool {
    stderr.contains("-1743") || stderr.contains("-10004")
}

pub fn next_wait(last_played: Option<Instant>, now: Instant) -> Duration {
    match last_played {
        Some(t) if now.duration_since(t) < QUIET_AFTER => QUICK,
        _ => RESTING,
    }
}

/// Only what she allows: the song's name goes when she's switched it on, never otherwise
/// (music.ts tidy). The artist only rides along with a title.
pub fn tidy(n: &Now, songs: bool) -> Now {
    if !n.playing {
        return Now::default();
    }
    if !songs {
        return Now { playing: true, title: None, artist: None };
    }
    let clip = |s: &Option<String>| s.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(120).collect::<String>());
    let title = clip(&n.title);
    let artist = if title.is_some() { clip(&n.artist) } else { None };
    Now { playing: true, title, artist }
}

/// What a chat turn tells the server: nothing unless music is playing.
pub fn for_turn(n: &Now, songs: bool) -> Option<serde_json::Value> {
    n.playing.then(|| serde_json::to_value(tidy(n, songs)).unwrap_or_default())
}

/// The status line's words, e.g. "listening to music with you".
pub fn words(n: &Now) -> String {
    if !n.playing {
        return String::new();
    }
    match &n.title {
        Some(t) => format!("listening to “{t}” with you"),
        None => "listening to music with you".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_opens_the_player_and_only_asks_for_the_song_when_allowed() {
        let s = script("com.apple.Music", false);
        assert!(s.starts_with(r#"if application id "com.apple.Music" is running then"#));
        assert!(!s.contains("current track"));
        assert!(script("com.spotify.client", true).contains("name of current track"));
    }

    #[test]
    fn reads_what_osascript_says() {
        assert_eq!(parse("stopped\n", true), Now::default());
        assert_eq!(parse("", false), Now::default());
        assert_eq!(parse("playing\n", false), Now { playing: true, title: None, artist: None });
        assert_eq!(parse("playing\nSong\nBand\n", false), Now { playing: true, title: None, artist: None });
        assert_eq!(parse("playing\n Song \nBand\n", true), Now { playing: true, title: Some("Song".into()), artist: Some("Band".into()) });
        assert_eq!(parse("playing\nmissing value\n\n", true), Now { playing: true, title: None, artist: None });
        assert_eq!(parse(&format!("playing\n{}\nx", "a".repeat(500)), true).title.unwrap().len(), 120);
    }

    #[test]
    fn a_no_from_her_is_recognised() {
        assert!(refused("execution error: Not authorised to send Apple events to Music. (-1743)"));
        assert!(!refused("execution error: Music got an error: Can't get current track. (-1728)"));
    }

    #[test]
    fn asks_less_often_when_nothing_has_played_for_a_while() {
        let now = Instant::now();
        assert_eq!(next_wait(None, now), RESTING);
        assert_eq!(next_wait(Some(now), now), QUICK);
        assert_eq!(next_wait(now.checked_sub(Duration::from_secs(300)), now), RESTING);
    }

    #[test]
    fn pip_is_told_only_what_she_allows() {
        let song = Now { playing: true, title: Some(" Song ".into()), artist: Some("Band".into()) };
        assert_eq!(tidy(&song, false), Now { playing: true, title: None, artist: None });
        assert_eq!(tidy(&song, true), Now { playing: true, title: Some("Song".into()), artist: Some("Band".into()) });
        assert_eq!(tidy(&Now { playing: true, title: None, artist: Some("Band".into()) }, true).artist, None);
        assert_eq!(for_turn(&Now::default(), true), None);
        assert_eq!(for_turn(&song, false), Some(serde_json::json!({ "playing": true })));
        assert_eq!(words(&tidy(&song, true)), "listening to “Song” with you");
        assert_eq!(words(&tidy(&song, false)), "listening to music with you");
        assert_eq!(words(&Now::default()), "");
    }
}
