//! The native services, each behind a trait so features never call macOS directly and tests can
//! swap in fakes. `Services::mac()` is the real set; `Services::fake()` is for tests.
//!
//! | Trait | Mac implementation | Status |
//! |---|---|---|
//! | `SecureStore` | keychain.rs (Keychain, generic passwords) | done |
//! | `Notifier` | notify.rs (Notification Center) | done |
//! | `Desktop` | desktop.rs (open links in the browser, copy, reduce motion) | done |
//! | `FilePicker` | files.rs (the open panel; documents read on this Mac) | done |
//! | `Calendar` | not yet (port mac/src-tauri/src/eventkit.rs) | stub |
//! | `Voice` | not yet (port voice.rs + kokoro.rs) | stub |
//! | `Music` | not yet (port music.rs) | stub |

// Some services (and the fakes) are only used as their feature areas are built.
#![allow(dead_code)]

pub mod desktop;
pub mod files;
pub mod keychain;
pub mod notify;

use std::path::PathBuf;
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
}

/// Calendar & Reminders (EventKit). To be ported from mac/src-tauri/src/eventkit.rs.
pub trait Calendar: Send + Sync {
    fn available(&self) -> bool {
        false
    }
}

/// Pip's voice on this Mac (Kokoro). To be ported from mac/src-tauri/src/voice.rs and kokoro.rs.
pub trait Voice: Send + Sync {
    fn available(&self) -> bool {
        false
    }
}

/// Listening along (Apple Music, Spotify). To be ported from mac/src-tauri/src/music.rs.
pub trait Music: Send + Sync {
    fn playing(&self) -> Option<bool> {
        None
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

pub struct Services {
    pub secure: Box<dyn SecureStore>,
    pub notifier: Box<dyn Notifier>,
    pub desktop: Box<dyn Desktop>,
    pub files: Box<dyn FilePicker>,
    pub calendar: Box<dyn Calendar>,
    pub voice: Box<dyn Voice>,
    pub music: Box<dyn Music>,
}

impl Services {
    pub fn mac(bundle_id: &str) -> Services {
        Services {
            secure: Box::new(keychain::Keychain::new(bundle_id)),
            notifier: Box::new(notify::MacNotifier::new(bundle_id)),
            desktop: Box::new(desktop::MacDesktop),
            files: Box::new(files::MacFiles),
            calendar: Box::new(NotYet),
            voice: Box::new(NotYet),
            music: Box::new(NotYet),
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
