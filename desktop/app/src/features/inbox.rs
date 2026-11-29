//! Notifications from the server's inbox (kith-core inbox.rs): every 30 seconds while signed in,
//! the child's inbox in Kith and the parent's in Kith Parent, with the burst throttle.
//!
//! Not yet: with the window closed and the app quit there's no polling (as with the Tauri app);
//! a menu-bar item that keeps Kith running is in docs/desktop.md › Phase 2.

use crate::runtime::Ctx;
use crate::AppWindow;
use kith_core::inbox::{self, Throttle};
use std::cell::RefCell;
use std::time::{Duration, Instant};

thread_local! {
    static AT: RefCell<Option<i64>> = const { RefCell::new(None) };
    static THROTTLE: RefCell<Throttle> = RefCell::new(Throttle::default());
}

pub fn signed_in(ui: &AppWindow, ctx: &Ctx) {
    AT.with(|a| *a.borrow_mut() = None);
    poll(ui, ctx);
    let c = ctx.clone();
    crate::features::shell::every(Duration::from_secs(30), move || {
        if let Some(ui) = c.ui.upgrade() {
            poll(&ui, &c);
        }
    });
    let c = ctx.clone();
    crate::features::shell::every(Duration::from_secs(1), move || {
        let due = THROTTLE.with(|t| t.borrow_mut().due(Instant::now()));
        if let Some((n, urgent)) = due {
            c.services.notifier.show("Kith", &inbox::summary_words(n), urgent);
        }
    });
}

fn poll(_ui: &AppWindow, ctx: &Ctx) {
    let after = AT.with(|a| *a.borrow());
    ctx.api(move |c| inbox::read(c, after), |_ui, ctx, r| {
        // Not on this server yet (404) or home asleep: stay quiet and try again next time.
        let Ok((notes, at)) = r else { return };
        AT.with(|a| *a.borrow_mut() = at);
        let now = Instant::now();
        for n in notes {
            if THROTTLE.with(|t| t.borrow_mut().offer(n.urgent, now)) {
                ctx.services.notifier.show(&n.title, &n.body, n.urgent);
            }
        }
    });
}
