//! Little comments while she creates: the app's one hub (client/src/lib/remarks.ts; the rules and
//! batching are kith-core's `remarks::Hub`). Screens call `report`; the timer asks the server
//! (`POST /api/pip/remark`) at a quiet moment; a remark goes to whoever `subscribe`d (the header's
//! bubble, which the chat-extras work adds to the shell). Until then nothing is subscribed and the
//! remark is only held, as on the web when no bubble is showing.
//!
//! It lives here because the OC workshop was the first screen to report; it's `pub` so Study,
//! Art, Stories, Languages and the bubble can use it, and it can move to the shell unchanged.

use crate::runtime::Ctx;
use crate::{AppWindow, ShellStore};
use kith_core::remarks::{self as hub, Due, Event, Hub, Remark};
use slint::ComponentHandle;
use std::cell::RefCell;

/// The pages the hub is active on (never over the chat).
const ACTIVE: &[&str] = &["oc", "art", "stories", "study", "languages", "my-pip", "create"];

type Listener = Box<dyn Fn(&AppWindow, &Remark)>;

thread_local! {
    static HUB: RefCell<Hub> = RefCell::new(Hub::default());
    static TIMER: slint::Timer = slint::Timer::default();
    static LISTENERS: RefCell<Vec<Listener>> = const { RefCell::new(Vec::new()) };
}

fn now() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}

/// An event from a screen ("oc", "map", "study", …).
pub fn report(ctx: &Ctx, screen: &str, e: Event) {
    if let Some(wait) = HUB.with(|h| h.borrow_mut().report(screen, e, now())) {
        arm(ctx, wait);
    }
}

/// Her setting (off, sometimes, chatty), and a chat reply on its way (hold off).
#[allow(dead_code)] // for Settings › Personality and the chat
pub fn set_level(level: &str) {
    HUB.with(|h| h.borrow_mut().set_level(level));
}
#[allow(dead_code)] // for the chat
pub fn set_busy(b: bool) {
    HUB.with(|h| h.borrow_mut().set_busy(b));
}

/// A remark to show (the bubble subscribes).
#[allow(dead_code)] // for the remark bubble
pub fn subscribe(f: impl Fn(&AppWindow, &Remark) + 'static) {
    LISTENERS.with(|l| l.borrow_mut().push(Box::new(f)));
}

pub fn signed_in(_ctx: &Ctx) {
    HUB.with(|h| *h.borrow_mut() = Hub::default());
    TIMER.with(|t| t.stop());
}

fn arm(ctx: &Ctx, ms: f64) {
    let c = ctx.clone();
    TIMER.with(|t| t.start(slint::TimerMode::SingleShot, std::time::Duration::from_millis(ms.max(0.0) as u64), move || fire(&c)));
}

fn fire(ctx: &Ctx) {
    let Some(ui) = ctx.ui.upgrade() else { return };
    // Left for the chat or a call: what was waiting is dropped.
    let section = ui.global::<ShellStore>().get_section().to_string();
    if !ACTIVE.contains(&section.as_str()) {
        HUB.with(|h| h.borrow_mut().drop_waiting());
        return;
    }
    match HUB.with(|h| h.borrow_mut().due(now())) {
        Due::Send(batch) => ctx.api(
            move |c| hub::ask(c, &batch),
            |ui, _ctx, r| {
                // Quietly: a remark is never worth an error.
                if let Some(r) = HUB.with(|h| h.borrow_mut().answered(r.ok().flatten())) {
                    LISTENERS.with(|l| l.borrow().iter().for_each(|f| f(ui, &r)));
                }
            },
        ),
        Due::Later(ms) => arm(ctx, ms),
        Due::Nothing => {}
    }
}
