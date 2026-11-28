//! Links open in the default browser (only http, https and mailto, checked again here), copying
//! goes to the clipboard, and Reduce motion is read from macOS.

use super::Desktop;
use kith_core::markdown::safe_href;
use std::io::Write;
use std::process::{Command, Stdio};

pub struct MacDesktop;

/// Only these ever leave the app for the browser.
pub fn openable(url: &str) -> Option<String> {
    safe_href(url)
}

impl Desktop for MacDesktop {
    fn open_url(&self, url: &str) -> bool {
        let Some(url) = openable(url) else { return false };
        // `open` with the address as its own argument: never through a shell.
        Command::new("/usr/bin/open").arg(&url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().is_ok()
    }

    fn copy_text(&self, text: &str) {
        if let Ok(mut c) = Command::new("/usr/bin/pbcopy").stdin(Stdio::piped()).spawn() {
            if let Some(mut i) = c.stdin.take() {
                let _ = i.write_all(text.as_bytes());
            }
            let _ = c.wait();
        }
    }

    fn reduce_motion(&self) -> bool {
        #[cfg(target_os = "macos")]
        {
            objc2_app_kit::NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion()
        }
        #[cfg(not(target_os = "macos"))]
        false
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_web_and_mail_links_open() {
        assert!(super::openable("https://childline.org.uk").is_some());
        assert!(super::openable("mailto:help@example.com").is_some());
        assert!(super::openable("file:///etc/passwd").is_none());
        assert!(super::openable("javascript:alert(1)").is_none());
        assert!(super::openable("-a Calculator").is_none());
        assert!(super::openable("kith://signin").is_none());
    }
}
