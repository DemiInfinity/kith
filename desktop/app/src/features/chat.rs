//! Chat: the reference feature. How every screen is built:
//!
//! 1. **State** lives in kith-core (`chat::ChatState`, a reducer) and is kept here on the UI thread.
//! 2. **The screen** is `ui/screens/chat.slint` with its own global, `ChatStore`: properties the
//!    Rust side sets, callbacks it answers. The .slint file never talks to the network.
//! 3. **Wiring** (`wire`) connects ChatStore's callbacks once at start-up.
//! 4. **Requests** go through `ctx.api(job, then)`: `job` runs on a worker thread with the API
//!    client (kith-core `api::chat`), `then` runs back on the UI thread with the result.
//! 5. **Drawing**: `render` turns the state into ChatStore's models (Markdown via md.rs).
//!
//! Safety: Pip's replies are Markdown drawn by kith-core's safe parser (no HTML, only http/https/
//! mailto links, no remote images, ```md verbatim); links open in the browser after a second
//! check. A turn that asks for the grown-up sheet (openHelp) opens it; "told your grown-up"
//! answers show Pip's words and the helplines, never a red error.

use crate::runtime::Ctx;
use crate::{AppWindow, ChatMessage, ChatStore, MdRow, ThreadItem};
use kith_core::api;
use kith_core::chat::{ChatAction, ChatState, MAIN_THREAD};
use kith_core::types::{Me, Message, Mood};
use slint::{ComponentHandle, ModelRc, SharedString, VecModel};
use std::cell::RefCell;
use std::collections::HashMap;
use std::time::Duration;

thread_local! {
    static STATE: RefCell<ChatState> = RefCell::new(ChatState::new());
    /// Drawn Markdown per message id, so a long chat isn't re-parsed on every change.
    static ROWS: RefCell<HashMap<i64, ModelRc<MdRow>>> = RefCell::new(HashMap::new());
    static TITLES: RefCell<HashMap<i64, String>> = RefCell::new(HashMap::new());
    /// The main chat opened for something (Study's "Ask Pip"): mode, its ctx, and the label.
    static CONTEXT: RefCell<Option<(String, serde_json::Value, String)>> = const { RefCell::new(None) };
}

/// Another area opens a side chat (Languages' practice chats).
pub fn open_thread(ui: &AppWindow, ctx: &Ctx, id: i64, title: &str) {
    TITLES.with(|m| m.borrow_mut().insert(id, title.to_string()));
    CONTEXT.with(|c| *c.borrow_mut() = None);
    ui.global::<ChatStore>().set_show_threads(true);
    crate::features::shell::navigate(ui, ctx, "chat");
    pick(ui, ctx, id);
    refresh_threads(ctx);
}

/// Another area opens the main chat set up for it (Study: mode "study", ctx {subjectId, coursework}).
/// The label is the chat's title until she picks another chat.
pub fn open_with_context(ui: &AppWindow, ctx: &Ctx, mode: &str, extra: serde_json::Value, label: &str) {
    crate::features::shell::navigate(ui, ctx, "chat");
    pick(ui, ctx, MAIN_THREAD);
    CONTEXT.with(|c| *c.borrow_mut() = Some((mode.to_string(), extra, label.to_string())));
    render(ui);
}

fn apply(a: ChatAction) {
    STATE.with(|s| s.borrow_mut().apply(a));
}

pub fn time_of(ts_ms: f64) -> String {
    use chrono::{Local, TimeZone};
    match Local.timestamp_millis_opt(ts_ms as i64).single() {
        Some(t) if ts_ms > 0.0 => t.format("%H:%M").to_string(),
        _ => String::new(),
    }
}

fn item(m: &Message, pending: bool) -> ChatMessage {
    let mine = m.from_child();
    let rows = if mine {
        ModelRc::default()
    } else {
        ROWS.with(|r| r.borrow_mut().entry(m.id).or_insert_with(|| crate::md::rows(&m.text)).clone())
    };
    ChatMessage { id: m.id as i32, mine, pending, rows, plain: m.text.as_str().into(), time: time_of(m.ts).into() }
}

/// Draws the state into ChatStore.
pub fn render(ui: &AppWindow) {
    let cs = ui.global::<ChatStore>();
    STATE.with(|s| {
        let s = s.borrow();
        let items: Vec<ChatMessage> = s.messages.iter().map(|m| item(m, false)).chain(s.sending.iter().map(|m| item(m, true))).collect();
        cs.set_messages(ModelRc::new(VecModel::from(items)));
        cs.set_loaded(s.loaded);
        cs.set_busy(s.busy());
        cs.set_error(s.error.clone().unwrap_or_default().into());
        cs.set_thread(s.thread as i32);
        let context = CONTEXT.with(|c| c.borrow().as_ref().map(|c| c.2.clone()));
        let title = if s.thread == MAIN_THREAD { context.unwrap_or_else(|| "Chat".to_string()) } else { TITLES.with(|t| t.borrow().get(&s.thread).cloned()).unwrap_or_else(|| "Side chat".into()) };
        cs.set_thread_title(title.into());
    });
    cs.set_scroll_tick(cs.get_scroll_tick() + 1);
    // Once more after the layout has caught up with the new messages.
    let w = ui.as_weak();
    slint::Timer::single_shot(Duration::from_millis(60), move || {
        if let Some(ui) = w.upgrade() {
            let cs = ui.global::<ChatStore>();
            cs.set_scroll_tick(cs.get_scroll_tick() + 1);
        }
    });
}

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let cs = ui.global::<ChatStore>();
    let c = ctx.clone();
    cs.on_send(move |text| {
        if let Some(ui) = c.ui.upgrade() {
            send(&ui, &c, text.to_string());
        }
    });
    let w = ui.as_weak();
    cs.on_dismiss_error(move || {
        apply(ChatAction::DismissError);
        if let Some(ui) = w.upgrade() {
            render(&ui);
        }
    });
    let c = ctx.clone();
    cs.on_open_link(move |url| {
        if !c.services.desktop.open_url(&url)
            && let Some(ui) = c.ui.upgrade()
        {
            crate::features::shell::toast(&ui, "That link can’t be opened.", true);
        }
    });
    let c = ctx.clone();
    cs.on_pick_thread(move |id| {
        CONTEXT.with(|c| *c.borrow_mut() = None);
        if let Some(ui) = c.ui.upgrade() {
            pick(&ui, &c, id as i64);
        }
    });
    let c = ctx.clone();
    cs.on_new_thread(move || {
        c.api(|cl| api::chat::new_thread(cl, None, None, None), |ui, ctx, r| match r {
            Ok(t) => {
                TITLES.with(|m| m.borrow_mut().insert(t.id, t.title.clone()));
                pick(ui, ctx, t.id);
                refresh_threads(ctx);
            }
            Err(e) => crate::features::shell::show_error(ui, &e),
        });
    });
    let c = ctx.clone();
    cs.on_split(move |id| {
        c.api(move |cl| api::chat::new_thread(cl, Some(id as i64), None, None), |ui, ctx, r| match r {
            Ok(t) => {
                TITLES.with(|m| m.borrow_mut().insert(t.id, t.title.clone()));
                ui.global::<ChatStore>().set_show_threads(true);
                pick(ui, ctx, t.id);
                refresh_threads(ctx);
            }
            Err(e) => crate::features::shell::show_error(ui, &e),
        });
    });
    let c = ctx.clone();
    cs.on_refresh_threads(move || refresh_threads(&c));
    let w = ui.as_weak();
    cs.on_open_help(move || {
        if let Some(ui) = w.upgrade() {
            crate::features::help::open(&ui, "");
        }
    });
}

pub fn signed_in(ui: &AppWindow, ctx: &Ctx, me: &Me) {
    let cs = ui.global::<ChatStore>();
    cs.set_pip_name(if me.profile.name.is_empty() { "Pip".into() } else { me.profile.name.as_str().into() });
    cs.set_look(me.profile.look.as_str().into());
    STATE.with(|s| *s.borrow_mut() = ChatState::new());
    load(ui, ctx);
}

pub fn signed_out(ui: &AppWindow) {
    STATE.with(|s| *s.borrow_mut() = ChatState::new());
    ROWS.with(|r| r.borrow_mut().clear());
    ui.global::<ChatStore>().set_draft("".into());
    render(ui);
}

/// The chat screen came back into view.
pub fn shown(ui: &AppWindow, _ctx: &Ctx) {
    render(ui);
}

fn load(ui: &AppWindow, ctx: &Ctx) {
    let thread = STATE.with(|s| s.borrow().thread);
    render(ui);
    ctx.api(move |c| api::chat::messages(c, thread), move |ui, _ctx, r| {
        match r {
            Ok(m) => apply(ChatAction::Loaded(thread, m)),
            Err(e) => apply(ChatAction::LoadFailed(e.message)),
        }
        render(ui);
    });
}

fn pick(ui: &AppWindow, ctx: &Ctx, id: i64) {
    apply(ChatAction::Switch(id));
    load(ui, ctx);
}

fn refresh_threads(ctx: &Ctx) {
    ctx.api(api::chat::threads, |ui, _ctx, r| {
        let Ok(t) = r else { return };
        let badge = |lang: &Option<String>| lang.as_ref().and_then(|l| t.languages.iter().find(|x| &x.code == l)).map(|x| x.badge.clone()).unwrap_or_default();
        let items: Vec<ThreadItem> = t
            .threads
            .iter()
            .map(|th| {
                TITLES.with(|m| m.borrow_mut().insert(th.id, th.title.clone()));
                let last: String = th.last.clone().unwrap_or_default().chars().take(60).collect();
                ThreadItem { id: th.id as i32, title: if th.id == MAIN_THREAD { "Main chat".into() } else { th.title.as_str().into() }, last: last.into(), badge: badge(&th.lang).into() }
            })
            .collect();
        ui.global::<ChatStore>().set_threads(ModelRc::new(VecModel::from(items)));
        render(ui);
    });
}

fn send(ui: &AppWindow, ctx: &Ctx, typed: String) {
    let text = typed.trim().to_string();
    if text.is_empty() || STATE.with(|s| s.borrow().busy()) {
        return;
    }
    let now = chrono::Utc::now().timestamp_millis() as f64;
    apply(ChatAction::Send { text: text.clone(), now });
    ui.global::<ChatStore>().set_draft(SharedString::default());
    crate::features::shell::set_mood(ui, Mood::Thinking);
    render(ui);
    let thread = STATE.with(|s| s.borrow().thread);
    let (mode, mode_ctx) = CONTEXT.with(|c| c.borrow().as_ref().filter(|_| thread == MAIN_THREAD).map(|c| (Some(c.0.clone()), Some(c.1.clone()))).unwrap_or_default());
    let req = api::chat::Send { text, thread, mode, ctx: mode_ctx, ..Default::default() };
    ctx.api(move |c| api::chat::send(c, &req), move |ui, _ctx, r| {
        match r {
            Ok(turn) => {
                let mood = turn.mood;
                let open = turn.open_help;
                let notice = turn.report.as_ref().map(|r| r.child_notice.clone()).unwrap_or_default();
                apply(ChatAction::Turn(Box::new(turn)));
                crate::features::shell::set_mood(ui, mood);
                if open {
                    apply(ChatAction::HelpShown);
                    crate::features::help::open(ui, &notice);
                }
            }
            Err(e) => {
                apply(ChatAction::SendFailed(e.message.clone()));
                crate::features::shell::set_mood(ui, Mood::Happy);
                // What she typed goes back in the box (unless she's already typing something new).
                let cs = ui.global::<ChatStore>();
                if cs.get_draft().trim().is_empty()
                    && let Some(t) = STATE.with(|s| s.borrow().unsent.clone())
                {
                    cs.set_draft(t.into());
                }
                if let Some(told) = &e.told {
                    crate::features::help::open_told(ui, told);
                }
            }
        }
        render(ui);
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn times_are_local_hours_and_minutes() {
        assert_eq!(super::time_of(0.0), "");
        assert_eq!(super::time_of(1_795_888_430_000.0).len(), 5);
    }
}
