//! The native services, each behind a trait so features never call macOS directly and tests can
//! swap in fakes. `Services::mac()` is the real set; `Services::fake()` is for tests.
//!
//! | Trait | Mac implementation | Status |
//! |---|---|---|
//! | `SecureStore` | keychain.rs (Keychain, generic passwords) | done |
//! | `Notifier` | notify.rs (Notification Center) | done |
//! | `Desktop` | desktop.rs (open links in the browser, copy, reduce motion) | done |
//! | `FilePicker` | files.rs (the open panel; documents read on this Mac) | done |
//! | `Calendar` | calendar.rs (EventKit, and the Add / Not now prompt) | done |
//! | `Voice` | kokoro.rs (Pip's voice made on this Mac: Kokoro with ONNX Runtime, Apple silicon) | done |
//! | `Music` | music.rs (Apple Music and Spotify, by Apple Events) | done |
//! | `AudioIo` | audio.rs (the microphone and the speakers, cpal) | done |
//!
//! menubar.rs (the menus, the menu bar item, ⌃⌥Space) isn't behind a trait: it's only AppKit glue,
//! made once on the main thread by features/mac.rs.

// Some services (and the fakes) are only used as their feature areas are built.
#![allow(dead_code)]

pub mod audio;
pub mod calendar;
pub mod desktop;
pub mod files;
pub mod keychain;
pub mod kokoro;
pub mod menubar;
pub mod music;
pub mod notify;

use kith_core::mac::calendar::{Access, Action, Chosen, Kind, Snapshot, Source};
use kith_core::talk::call::VoiceStatus;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;

/// The Keychain (or a fake): the session token lives here, never in a file.
pub trait SecureStore: Send + Sync {
    fn get(&self, key: &str) -> Option<String>;
    fn set(&self, key: &str, value: &str) -> Result<(), String>;
    fn delete(&self, key: &str);
}

/// Mac notifications.
pub trait Notifier: Send + Sync {
    fn show(&self, title: &str, body: &str, urgent: bool);
}

/// The rest of the desktop: the browser, the clipboard, accessibility settings.
pub trait Desktop: Send + Sync {
    /// Opens an http, https or mailto link in the default browser (anything else is refused).
    fn open_url(&self, url: &str) -> bool;
    fn copy_text(&self, text: &str);
    /// System Settings › Accessibility › Display › Reduce motion.
    fn reduce_motion(&self) -> bool;
}

/// Choosing a document to share (PDF, Word, RTF, ODT, HTML, text, Markdown).
pub trait FilePicker: Send + Sync {
    fn pick_document(&self) -> Option<PathBuf>;
    /// A photo (only offered when the home server checks photos for safety).
    fn pick_photo(&self) -> Option<PathBuf> {
        None
    }
    /// A file (or a picture) on the clipboard, for pasting into the composer (Chat.tsx onPaste).
    fn pasted_file(&self) -> Option<PathBuf> {
        None
    }
}

/// Calendar & Reminders (EventKit) and the native "Add / Not now" prompt.
pub trait Calendar: Send + Sync {
    fn available(&self) -> bool {
        false
    }
    /// What macOS says, without asking.
    fn access(&self, _kind: Kind) -> Access {
        Access::Denied
    }
    /// Asks macOS (its own prompt, the first time only).
    fn request(&self, kind: Kind) -> Access {
        self.access(kind)
    }
    /// Her calendars (or reminder lists), by name.
    fn sources(&self, _kind: Kind) -> Vec<Source> {
        vec![]
    }
    /// Events from `from` to `to` and reminders due from `today` to `to` (ms), from what she shares.
    fn snapshot(&self, _from: i64, _today: i64, _to: i64, _cals: &Chosen, _lists: &Chosen) -> Snapshot {
        Snapshot::default()
    }
    fn add(&self, _a: &Action) -> Result<(), String> {
        Err("Only in the Mac app.".into())
    }
    /// The native prompt ("Pip would like to add this": Add / Not now). True: Add.
    fn ask(&self, _text: &str) -> bool {
        false
    }
}

/// Pip's voice made on this Mac (Kokoro).
pub trait Voice: Send + Sync {
    fn status(&self) -> VoiceStatus {
        VoiceStatus::default()
    }
    /// Gets it ready, fetching it the first time. Safe to call often.
    fn prepare(&self) {}
    /// One piece of Pip's reply as a WAV (with its mouth shapes). Fails unless it's ready.
    fn speak(&self, _text: &str, _voice: &str) -> Result<Vec<u8>, String> {
        Err("not-ready".into())
    }
    /// Called (on any thread) whenever the status changes.
    fn on_change(&self, _f: Box<dyn Fn(VoiceStatus) + Send + Sync>) {}
}

/// What Apple Music or Spotify said.
pub enum Asked {
    Now(kith_core::mac::music::Now),
    /// She said no to Kith asking (don't ask that app again this run).
    Refused,
    Unknown,
}

/// Listening along (Apple Music, Spotify).
pub trait Music: Send + Sync {
    fn running(&self, _bundle: &str) -> bool {
        false
    }
    fn ask(&self, _bundle: &str, _songs: bool) -> Asked {
        Asked::Unknown
    }
}

/// An open microphone: dropping it closes it.
pub trait MicStream: Send {}

/// The microphone and the speakers, for calls.
pub trait AudioIo: Send + Sync {
    /// macOS has said no to the microphone (asking again won't help).
    fn mic_refused(&self) -> bool {
        false
    }
    /// Opens the microphone (asking macOS the first time); mono frames go to `frame` on the audio
    /// thread. Returns the stream and its sample rate.
    fn open_mic(&self, _frame: Box<dyn FnMut(Vec<f32>) + Send>) -> Result<(Box<dyn MicStream>, u32), String> {
        Err("not allowed".into())
    }
    /// Plays mono samples, blocking until they're done or `stop` is set; `at` hears how far it's
    /// got (in samples of `samples`) many times a second.
    fn play(&self, _samples: &[f32], _rate: u32, _stop: &AtomicBool, _at: &mut dyn FnMut(usize)) -> Result<(), String> {
        Err("No speakers here.".into())
    }
}

/// Not built yet: does nothing, and says so.
pub struct NotYet;
impl FilePicker for NotYet {
    fn pick_document(&self) -> Option<PathBuf> {
        None
    }
}
impl Calendar for NotYet {}
impl Voice for NotYet {}
impl Music for NotYet {}
impl AudioIo for NotYet {}

pub struct Services {
    pub secure: Box<dyn SecureStore>,
    pub notifier: Box<dyn Notifier>,
    pub desktop: Box<dyn Desktop>,
    pub files: Box<dyn FilePicker>,
    pub calendar: Box<dyn Calendar>,
    pub voice: Box<dyn Voice>,
    pub music: Box<dyn Music>,
    pub audio: Box<dyn AudioIo>,
}

impl Services {
    pub fn mac(bundle_id: &str) -> Services {
        Services {
            secure: Box::new(keychain::Keychain::new(bundle_id)),
            notifier: Box::new(notify::MacNotifier::new(bundle_id)),
            desktop: Box::new(desktop::MacDesktop),
            files: Box::new(files::MacFiles),
            calendar: Box::new(calendar::MacCalendar),
            voice: Box::new(kokoro::MacVoice::new(crate::config::dir(bundle_id), bundle_id == crate::config::BUNDLE_ID)),
            music: Box::new(music::MacMusic),
            audio: Box::new(audio::CpalAudio),
        }
    }

    #[cfg(test)]
    pub fn fake() -> Services {
        Services {
            secure: Box::new(MemoryStore::default()),
            notifier: Box::new(MemoryNotifier::default()),
            desktop: Box::new(desktop::MacDesktop),
            files: Box::new(NotYet),
            calendar: Box::new(NotYet),
            voice: Box::new(NotYet),
            music: Box::new(NotYet),
            audio: Box::new(NotYet),
        }
    }
}

/// An in-memory SecureStore (tests, and a fallback if the Keychain refuses).
#[derive(Default)]
pub struct MemoryStore(Mutex<std::collections::HashMap<String, String>>);
impl SecureStore for MemoryStore {
    fn get(&self, key: &str) -> Option<String> {
        self.0.lock().ok()?.get(key).cloned()
    }
    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        self.0.lock().map_err(|e| e.to_string())?.insert(key.into(), value.into());
        Ok(())
    }
    fn delete(&self, key: &str) {
        if let Ok(mut m) = self.0.lock() {
            m.remove(key);
        }
    }
}

#[derive(Default)]
pub struct MemoryNotifier(pub Mutex<Vec<(String, String, bool)>>);
impl Notifier for MemoryNotifier {
    fn show(&self, title: &str, body: &str, urgent: bool) {
        if let Ok(mut v) = self.0.lock() {
            v.push((title.into(), body.into(), urgent));
        }
    }
}

/// The Keychain key for a server's session token.
pub fn token_key(server: &str) -> String {
    format!("session:{server}")
}
