//! Mac notifications (Notification Center). Urgent ones (the parent's "report now") play a sound.
//! Shown from a worker thread so a slow Notification Center never holds up the window.

use super::Notifier;

pub struct MacNotifier {
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    ready: bool,
}

impl MacNotifier {
    pub fn new(bundle_id: &str) -> MacNotifier {
        // Only a real Kith.app can post as itself; run from `cargo run` it posts as Terminal's.
        #[cfg(target_os = "macos")]
        let ready = if kith_core::install::running_bundle().is_some() {
            mac_notification_sys::set_application(bundle_id).is_ok()
        } else {
            mac_notification_sys::set_application("com.apple.Terminal").is_ok()
        };
        #[cfg(not(target_os = "macos"))]
        let ready = {
            let _ = bundle_id;
            false
        };
        MacNotifier { ready }
    }
}

impl Notifier for MacNotifier {
    fn show(&self, title: &str, body: &str, urgent: bool) {
        #[cfg(target_os = "macos")]
        if self.ready {
            let (title, body) = (title.to_string(), body.to_string());
            std::thread::spawn(move || {
                let mut n = mac_notification_sys::Notification::new();
                n.asynchronous(true);
                if urgent {
                    n.sound("Glass");
                }
                if let Err(e) = mac_notification_sys::send_notification(&title, None, &body, Some(&n))
                    && std::env::var_os("KITH_DEBUG").is_some()
                {
                    eprintln!("[kith] notification: {e}");
                }
            });
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (title, body, urgent);
    }
}
