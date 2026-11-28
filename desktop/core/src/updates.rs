//! Updates from home (docs/updates.md › 7), without Tauri: the same JSON feed and minisign keys as
//! the Tauri Mac apps, checked here.
//!
//! - The public key is baked in at build time (`KITH_UPDATE_PUBLIC_KEY`). No key, no updater. A key
//!   is never taken from the server or the feed.
//! - The feed is derived from the server address the app is set up for:
//!   `<server>/api/public/updates/desktop/darwin/<aarch64|x86_64>/latest.json?current=<version>`.
//!   https, or plain http only on this Mac or the home network (server::normalize_server).
//! - 204 is "up to date". A 200 is offered if its version is newer, or if `rollback` is true (the
//!   grown-up rolled back; accepted from the home feed only, still signed with the family's key).
//! - The download must come from the server's own origin (no redirects are followed), must match
//!   `size` and `sha256` when given, and must carry a minisign signature from the baked-in key
//!   (prehashed BLAKE2b, "ED"; legacy signatures are refused). The signature is mandatory: nothing
//!   is unpacked, opened or run before it checks out.
//! - Installing (install.rs) unpacks the verified archive next to the app, checks the bundle id and
//!   version, swaps it in atomically and keeps the old one until the swap succeeds.

use crate::http::agent;
use crate::server::normalize_server;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::time::Duration;

/// The update feed's id for this app (server/src/updates/store.ts › KNOWN_APPS).
pub const APP_ID: &str = "desktop";
/// Kith Parent's, when it's built (docs/desktop.md › Kith Parent).
pub const PARENT_APP_ID: &str = "desktop-parent";

/// One platform's answer (Tauri's dynamic update format).
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Release {
    pub version: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub pub_date: String,
    pub url: String,
    /// The .sig file's contents, base64 (minisign's signature file).
    pub signature: String,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub size: Option<u64>,
    #[serde(default)]
    pub rollback: bool,
}

#[derive(Debug, PartialEq, thiserror::Error)]
pub enum UpdateError {
    #[error("this build has no update key, so updates are off")]
    NoKey,
    #[error("the update address isn't allowed: {0}")]
    BadFeed(String),
    #[error("couldn't reach home to check for updates")]
    Offline,
    #[error("home answered {0}")]
    Status(u16),
    #[error("the update feed didn't make sense")]
    BadAnswer,
    #[error("the download isn't on the home server")]
    OffOrigin,
    #[error("the download is the wrong size")]
    Size,
    #[error("the download doesn't match its checksum")]
    Checksum,
    #[error("the update isn't signed with the family's key")]
    Signature,
    #[error("couldn't install the update: {0}")]
    Install(String),
}

/// `darwin`, `windows` or `linux`; the processor as the feed names it.
pub fn platform() -> (&'static str, &'static str) {
    let target = match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "windows",
        _ => "linux",
    };
    let arch = match std::env::consts::ARCH {
        "aarch64" => "aarch64",
        "x86" => "i686",
        "arm" => "armv7",
        _ => "x86_64",
    };
    (target, arch)
}

/// The feed address for this app on this server, or why not.
pub fn feed_url(server: &str, app_id: &str, current: &str) -> Result<String, UpdateError> {
    let server = normalize_server(server).map_err(|e| UpdateError::BadFeed(e.to_string()))?;
    let (target, arch) = platform();
    Ok(format!("{server}/api/public/updates/{app_id}/{target}/{arch}/latest.json?current={current}"))
}

fn parse_version(v: &str) -> Option<semver::Version> {
    semver::Version::parse(v.trim().trim_start_matches('v')).ok()
}

/// Whether to offer this release to a copy running `current`.
pub fn should_offer(current: &str, r: &Release, home_feed: bool) -> bool {
    match (parse_version(current), parse_version(&r.version)) {
        (Some(c), Some(n)) => n > c || (r.rollback && home_feed && n != c),
        _ => false,
    }
}

/// Asks the feed. Ok(None): nothing to do.
pub fn check(feed: &str) -> Result<Option<Release>, UpdateError> {
    let mut r = agent()
        .get(feed)
        .config()
        .timeout_global(Some(Duration::from_secs(20)))
        .build()
        .call()
        .map_err(|_| UpdateError::Offline)?;
    match r.status().as_u16() {
        204 => Ok(None),
        200 => {
            let body = r.body_mut().with_config().limit(256 * 1024).read_to_string().map_err(|_| UpdateError::BadAnswer)?;
            serde_json::from_str(&body).map(Some).map_err(|_| UpdateError::BadAnswer)
        }
        s => Err(UpdateError::Status(s)),
    }
}

/// The download must be on the home server's own origin.
pub fn same_origin(download: &str, server: &str) -> bool {
    match (url::Url::parse(download), url::Url::parse(server)) {
        (Ok(d), Ok(s)) => d.origin() == s.origin() && matches!(d.scheme(), "http" | "https"),
        _ => false,
    }
}

/// Downloads the archive (into memory: builds are tens of MB).
pub fn download(r: &Release, server: &str) -> Result<Vec<u8>, UpdateError> {
    if !same_origin(&r.url, server) {
        return Err(UpdateError::OffOrigin);
    }
    let mut resp = agent()
        .get(&r.url)
        .config()
        .timeout_global(Some(Duration::from_secs(600)))
        .build()
        .call()
        .map_err(|_| UpdateError::Offline)?;
    if resp.status().as_u16() != 200 {
        return Err(UpdateError::Status(resp.status().as_u16()));
    }
    let limit = r.size.unwrap_or(500 * 1024 * 1024).min(1024 * 1024 * 1024) + 1;
    resp.body_mut().with_config().limit(limit).read_to_vec().map_err(|_| UpdateError::Offline)
}

/// Checks a download against its size, checksum and signature. The signature is mandatory.
pub fn verify(bytes: &[u8], r: &Release, public_key: &str) -> Result<(), UpdateError> {
    if r.size.is_some_and(|s| s != bytes.len() as u64) {
        return Err(UpdateError::Size);
    }
    if let Some(want) = &r.sha256 {
        let got: String = Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect();
        if !got.eq_ignore_ascii_case(want.trim()) {
            return Err(UpdateError::Checksum);
        }
    }
    verify_signature(bytes, &r.signature, public_key)
}

/// A key or signature as Tauri writes them: base64 of minisign's text file. A bare minisign key
/// line ("RWS…") is accepted too.
fn decode_box(s: &str) -> Option<String> {
    let s = s.trim();
    if let Ok(bytes) = STANDARD.decode(s)
        && let Ok(text) = String::from_utf8(bytes)
        && text.contains('\n')
    {
        return Some(text);
    }
    s.contains('\n').then(|| s.to_string())
}

pub fn verify_signature(bytes: &[u8], signature: &str, public_key: &str) -> Result<(), UpdateError> {
    let pk = match decode_box(public_key) {
        Some(text) => minisign_verify::PublicKey::decode(&text),
        None => minisign_verify::PublicKey::from_base64(public_key.trim()),
    }
    .map_err(|_| UpdateError::NoKey)?;
    let sig = decode_box(signature).and_then(|t| minisign_verify::Signature::decode(&t).ok()).ok_or(UpdateError::Signature)?;
    // false: legacy (non-prehashed) signatures are refused.
    pk.verify(bytes, &sig, false).map_err(|_| UpdateError::Signature)
}

#[cfg(test)]
mod tests {
    use super::*;

    // A real key and signature made by `cargo tauri signer` (the server's test fixtures).
    const PK: &str = include_str!("../fixtures/k.pub");
    const SIG: &str = include_str!("../fixtures/f.tar.gz.sig");
    const FILE: &[u8] = include_bytes!("../fixtures/f.tar.gz");

    #[test]
    fn a_real_tauri_signature_checks_out() {
        assert_eq!(verify_signature(FILE, SIG, PK), Ok(()));
        let mut r = release("1.0.0", false);
        r.signature = SIG.to_string();
        r.size = Some(FILE.len() as u64);
        assert_eq!(verify(FILE, &r, PK), Ok(()));
        assert_eq!(verify(b"something else", &Release { size: None, ..r }, PK), Err(UpdateError::Signature));
    }

    fn release(version: &str, rollback: bool) -> Release {
        Release { version: version.into(), notes: String::new(), pub_date: String::new(), url: "https://h/x".into(), signature: String::new(), sha256: None, size: None, rollback }
    }

    #[test]
    fn offers_newer_and_home_rollbacks_only() {
        assert!(should_offer("0.1.0", &release("0.2.0", false), true));
        assert!(!should_offer("0.2.0", &release("0.2.0", false), true));
        assert!(!should_offer("0.3.0", &release("0.2.0", false), true));
        assert!(should_offer("0.3.0", &release("0.2.0", true), true));
        assert!(!should_offer("0.3.0", &release("0.2.0", true), false));
        assert!(!should_offer("0.1.0", &release("nonsense", false), true));
    }

    #[test]
    fn feed_follows_the_server_rules() {
        let u = feed_url("http://localhost:8787", APP_ID, "0.1.0").unwrap();
        assert!(u.starts_with("http://localhost:8787/api/public/updates/desktop/"));
        assert!(u.ends_with("/latest.json?current=0.1.0"));
        assert!(feed_url("http://ai.example.com", APP_ID, "0.1.0").is_err());
        assert!(same_origin("https://ai.example.com/api/public/updates/desktop/files/x", "https://ai.example.com"));
        assert!(!same_origin("https://evil.example/x", "https://ai.example.com"));
        assert!(!same_origin("http://ai.example.com/x", "https://ai.example.com"));
    }

    #[test]
    fn size_and_checksum_are_checked_before_the_signature() {
        let mut r = release("1.0.0", false);
        r.size = Some(3);
        assert_eq!(verify(b"four", &r, PK), Err(UpdateError::Size));
        r.size = None;
        r.sha256 = Some("00".into());
        assert_eq!(verify(b"four", &r, PK), Err(UpdateError::Checksum));
    }

    #[test]
    fn unsigned_or_wrongly_signed_is_refused() {
        let mut r = release("1.0.0", false);
        r.signature = String::new();
        assert_eq!(verify(b"x", &r, PK), Err(UpdateError::Signature));
        r.signature = STANDARD.encode("untrusted comment: x\nnot a signature\n");
        assert_eq!(verify(b"x", &r, PK), Err(UpdateError::Signature));
        assert_eq!(verify_signature(b"x", "", "not a key"), Err(UpdateError::NoKey));
    }
}
