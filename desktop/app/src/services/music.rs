//! Listening along: asks Apple Music or Spotify whether it's playing (ported from
//! mac/src-tauri/src/music.rs). What's asked, and what Pip is told, is in kith-core (mac/music.rs).
//! It only asks an app that's already running, so it never opens Music or Spotify.

use super::{Asked, Music};
use kith_core::mac::music::{parse, refused, script};
use std::process::Command;

pub struct MacMusic;

impl Music for MacMusic {
    fn running(&self, bundle: &str) -> bool {
        #[cfg(target_os = "macos")]
        {
            use objc2_app_kit::NSRunningApplication;
            use objc2_foundation::NSString;
            !NSRunningApplication::runningApplicationsWithBundleIdentifier(&NSString::from_str(bundle)).is_empty()
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = bundle;
            false
        }
    }

    fn ask(&self, bundle: &str, songs: bool) -> Asked {
        let out = match Command::new("/usr/bin/osascript").arg("-e").arg(script(bundle, songs)).output() {
            Ok(o) => o,
            Err(_) => return Asked::Unknown,
        };
        if out.status.success() {
            return Asked::Now(parse(&String::from_utf8_lossy(&out.stdout), songs));
        }
        if refused(&String::from_utf8_lossy(&out.stderr)) { Asked::Refused } else { Asked::Unknown }
    }
}
