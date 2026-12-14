//! Little comments while she creates (docs/remarks.md): the app's one hub (kith-core remarks.rs,
//! a port of lib/remarks.ts) and the bubble beside the header picture (ui/screens/remark.slint,
//! RemarkBubble.tsx). Screens call `report` with small events (never anything she typed); the
//! hub waits for a quiet moment and asks the server, which usually says nothing.
//!
//! Only the creative and study pages report (Study, Art, Stories, Languages, the OC workshop,
//! My Pip), so the bubble never sits over chat. Leaving a page drops what was waiting and the
//! bubble. Tapping it opens the main chat with a "Replying to…" chip (ctx.remarkId).

use crate::runtime::Ctx;
use crate::{AppWindow, RemarkStore, SettingsStore, ShellStore};
use kith_core::api;
use kith_core::chat::ChatContext;
use kith_core::remarks::{self as rk, Flush, Remark, RemarkEvent, RemarkHub};
use slint::{ComponentHandle, Timer, TimerMode};
use std::cell::RefCell;
use std::time::Duration;

thread_local! {
    static HUB: RefCell<RemarkHub> = RefCell::new(RemarkHub::new());
    static CTX: RefCell<Option<Ctx>> = const { RefCell::new(None) };
    /// When to ask (the hub's debounce).
    static ASK: Timer = Timer::default();
    /// How long the bubble stays.
    static SHOW: Timer = Timer::default();
    /// Five minutes with no tap, click or key on a page that reports.
    static IDLE: Timer = Timer::default();
    static IDLE_DONE: RefCell<bool> = const { RefCell::new(false) };
    /// The bubble's bounce steps.
    static BOUNCE: Timer = Timer::default();
    /// The remark showing (first time: SHOW_MS; after a hover or focus leaves: LINGER_MS).
    static SHOWING: RefCell<Option<Remark>> = const { RefCell::new(None) };
}

fn now_ms() -> f64 {
    chrono::Utc::now().timestamp_millis() as f64
}

fn ui_ctx() -> Option<(AppWindow, Ctx)> {
    let c = CTX.with(|c| c.borrow().clone())?;
    Some((c.ui.upgrade()?, c))
}

/// The screen the section in view reports as, if it's one that does.
fn screen_now(ui: &AppWindow) -> Option<&'static str> {
    let s = ui.global::<ShellStore>();
    if s.get_phase() != "app" || s.get_role() != "child" {
        return None;
    }
    rk::screen_for_section(&s.get_section())
}

/// A screen's event (docs/remarks.md's table): "study", RemarkEvent::new("study.quiz")…
pub fn report(screen: &str, e: RemarkEvent) {
    arm_idle();
    let Some(wait) = HUB.with(|h| h.borrow_mut().report(screen, e, now_ms())) else { return };
    arm_ask(wait);
}

fn arm_ask(wait: u64) {
    ASK.with(|t| t.start(TimerMode::SingleShot, Duration::from_millis(wait), fire));
}

fn fire() {
    let Some((_ui, ctx)) = ui_ctx() else { return };
    match HUB.with(|h| h.borrow_mut().flush(now_ms())) {
        Flush::Nothing => {}
        Flush::Wait(ms) => arm_ask(ms),
        Flush::Ask(batch) => ctx.api(move |c| api::remarks::ask(c, &batch), |ui, _ctx, r| {
            // Quietly: a remark is never worth an error.
            let shown = HUB.with(|h| h.borrow_mut().answered(r.ok().flatten()));
            if std::env::var_os("KITH_DEBUG").is_some() {
                eprintln!("[kith] remark: asked, {}", if shown.is_some() { "something to say" } else { "nothing to say" });
            }
            if let Some(r) = shown {
                show(ui, r);
            }
        }),
    }
}

fn show(ui: &AppWindow, r: Remark) {
    // Only on the page it's about (the bubble isn't shown in chat at all).
    if screen_now(ui).is_none() {
        return;
    }
    let s = ui.global::<RemarkStore>();
    let name = ui.global::<ShellStore>().get_pip_name().to_string();
    s.set_label(rk::bubble_label(&name, &r.text).into());
    s.set_name(name.into());
    s.set_id(r.id.as_str().into());
    // A new remark pops in again (the bubble is made afresh).
    s.set_text("".into());
    s.set_text(r.text.as_str().into());
    SHOWING.with(|x| *x.borrow_mut() = Some(r));
    start_show(rk::SHOW_MS);
    bounce(ui);
}

fn start_show(ms: u64) {
    SHOW.with(|t| {
        t.start(TimerMode::SingleShot, Duration::from_millis(ms), || {
            if let Some((ui, _)) = ui_ctx() {
                dismiss(&ui);
            }
        })
    });
}

/// The picture's tiny reaction: up, a little down, back (screens/topbar.slint skips it with
/// reduced motion).
fn bounce(ui: &AppWindow) {
    let steps = [-5.0f32, 1.0, 0.0];
    ui.global::<RemarkStore>().set_bounce(steps[0]);
    let w = ui.as_weak();
    let step = RefCell::new(1usize);
    BOUNCE.with(|t| {
        t.start(TimerMode::Repeated, Duration::from_millis(210), move || {
            let mut i = step.borrow_mut();
            if let Some(ui) = w.upgrade() {
                ui.global::<RemarkStore>().set_bounce(steps[(*i).min(2)]);
            }
            *i += 1;
            if *i >= steps.len() {
                BOUNCE.with(|b| b.stop());
            }
        })
    });
}

pub fn dismiss(ui: &AppWindow) {
    SHOW.with(|t| t.stop());
    SHOWING.with(|x| *x.borrow_mut() = None);
    ui.global::<RemarkStore>().set_text("".into());
}

/// Her setting changed (or came with /api/me).
pub fn set_level(ui: &AppWindow, level: &str) {
    HUB.with(|h| h.borrow_mut().set_level(level));
    if level == "off" {
        dismiss(ui);
    }
}

/// A section came into view: the bubble goes, and leaving the pages that report drops what was waiting.
pub fn shown(ui: &AppWindow, _ctx: &Ctx, section: &str) {
    dismiss(ui);
    ui.global::<RemarkStore>().set_nopic(section == "my-pip");
    IDLE_DONE.with(|d| *d.borrow_mut() = false);
    if rk::screen_for_section(section).is_none() {
        HUB.with(|h| h.borrow_mut().drop_waiting());
        IDLE.with(|t| t.stop());
    } else {
        arm_idle();
    }
}

/// Idling: a few minutes on a page that reports with no tap, click or key (only that something
/// happened is noticed, never which key) counts as one "idle" event, once per visit.
fn arm_idle() {
    let Some((ui, _)) = ui_ctx() else { return };
    if screen_now(&ui).is_none() || IDLE_DONE.with(|d| *d.borrow()) {
        IDLE.with(|t| t.stop());
        return;
    }
    IDLE.with(|t| {
        t.start(TimerMode::SingleShot, Duration::from_millis(rk::IDLE_MS), || {
            let Some((ui, _)) = ui_ctx() else { return };
            let Some(screen) = screen_now(&ui) else { return };
            if !ui.window().is_visible() || ui.window().is_minimized() {
                return;
            }
            IDLE_DONE.with(|d| *d.borrow_mut() = true);
            report(screen, RemarkEvent::new("idle"));
        })
    });
}

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    CTX.with(|c| *c.borrow_mut() = Some(ctx.clone()));
    let s = ui.global::<RemarkStore>();
    let w = ui.as_weak();
    s.on_dismiss(move || {
        if let Some(ui) = w.upgrade() {
            dismiss(&ui);
        }
    });
    s.on_hold(|held| {
        if held {
            SHOW.with(|t| t.stop());
        } else if SHOWING.with(|x| x.borrow().is_some()) {
            start_show(rk::LINGER_MS);
        }
    });
    let c = ctx.clone();
    s.on_answer(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let id = ui.global::<RemarkStore>().get_id().to_string();
        let text = HUB.with(|h| h.borrow().get(&id).map(|r| r.text.clone()));
        dismiss(&ui);
        ui.global::<ShellStore>().set_profile_open(false);
        if let Some(cx) = ChatContext::remark(&id, text.as_deref()) {
            crate::features::chat::ask(&ui, &c, cx);
        }
    });
    // Settings › Little comments while you create (Profile.tsx's RemarkSetting).
    let c = ctx.clone();
    ui.global::<SettingsStore>().on_set_remarks(move |level| {
        let Some(ui) = c.ui.upgrade() else { return };
        let level = level.to_string();
        ui.global::<SettingsStore>().set_remarks(level.as_str().into());
        set_level(&ui, &level);
        let body = serde_json::json!({ "remarks": level });
        c.api(move |cl| api::profile::put_profile(cl, &body), |ui, ctx, r| match r {
            Ok(p) => {
                if let Some(mut m) = ctx.session.me() {
                    m.profile = p;
                    ctx.session.set_me(Some(m));
                }
            }
            Err(e) => crate::features::shell::show_error(ui, &e),
        });
    });
    // Any tap, click or key re-arms the idle wait.
    crate::window_events::add(|_w, ev| {
        use slint::winit_030::winit::event::WindowEvent;
        if matches!(ev, WindowEvent::KeyboardInput { .. } | WindowEvent::MouseInput { .. }) {
            arm_idle();
        }
    });
}

pub fn signed_in(ui: &AppWindow, _ctx: &Ctx, me: &kith_core::types::Me) {
    HUB.with(|h| *h.borrow_mut() = RemarkHub::new());
    let level = if me.profile.remarks.is_empty() { "sometimes" } else { me.profile.remarks.as_str() };
    set_level(ui, level);
    ui.global::<SettingsStore>().set_remarks(level.into());
    let s = ui.global::<RemarkStore>();
    s.set_look(me.profile.look.as_str().into());
    dismiss(ui);
}

/// For the debug drive script: show a remark as if the server had said it.
pub fn dev_show(ui: &AppWindow, text: &str) {
    let r = Remark { id: "devremark01".into(), text: text.into(), mood: None, gesture: None };
    if let Some(r) = HUB.with(|h| h.borrow_mut().answered(Some(r))) {
        show(ui, r);
    }
}
