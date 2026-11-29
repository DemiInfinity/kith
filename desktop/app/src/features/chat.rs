//! Chat: the reference feature, and a 1:1 port of client/src/screens/Chat.tsx (with SideChats.tsx
//! and the chat parts of App.tsx). How every screen is built:
//!
//! 1. **State** lives in kith-core (`chat::ChatState`, a reducer) and is kept here on the UI thread.
//! 2. **The screen** is `ui/screens/chat.slint` with its own global, `ChatStore`
//!    (chat-store.slint): properties the Rust side sets, callbacks it answers. The .slint files
//!    never talk to the network.
//! 3. **Wiring** (`wire`) connects ChatStore's callbacks once at start-up.
//! 4. **Requests** go through `ctx.api(job, then)`: `job` runs on a worker thread with the API
//!    client (kith-core `api::chat`), `then` runs back on the UI thread with the result.
//! 5. **Drawing**: `render` turns the state into ChatStore's models (Markdown via md.rs).
//!
//! The parts: `commands` ("/" commands and their cards), `share` (a document or photo: the open
//! panel, dropping a file on the window, POST /api/uploads), `cards` (Pip's changes, Google
//! confirms, character cards), `threads` (the docked side chats and the side chat's bar).
//!
//! For other areas: `ask` opens the main chat with a context chip (Study, Art, the OC workshop's
//! "Ask Pip"), `open_thread` opens a side chat (Languages), `take_desk_link` and
//! `take_character` hand over a source link or a character Pip's cards asked to open.
//!
//! Safety: Pip's replies are Markdown drawn by kith-core's safe parser (no HTML, only http/https/
//! mailto links, no remote images, ```md verbatim); links open in the browser after a second
//! check, and a reply's sources open in Pip's desk browser, under the family's rules. A turn that
//! asks for the grown-up sheet (openHelp) opens it; "told your grown-up" answers show Pip's words
//! and the helplines (the worry sheet), never a red error. Photos are offered only when the home
//! server checks them (me.uploads.images), and the server's detector decides.

mod cards;
mod commands;
mod share;
mod threads;

use crate::runtime::Ctx;
use crate::{AppWindow, ChatMessage, ChatStore, MdRow};
use kith_core::api;
use kith_core::chat::parts::{self, LessonPiece as Piece, Meta};
use kith_core::chat::{ChatAction, ChatContext, ChatState, MAIN_THREAD};
use kith_core::types::{Me, Message, Mood};
use slint::{ComponentHandle, ModelRc, SharedString, VecModel};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::time::Duration;

pub use share::Attachment;

thread_local! {
    static STATE: RefCell<ChatState> = RefCell::new(ChatState::new());
    /// Drawn Markdown per message id, so a long chat isn't re-parsed on every change.
    static ROWS: RefCell<HashMap<(i64, bool), ModelRc<MdRow>>> = RefCell::new(HashMap::new());
    /// What the chat is about (Ask Pip from Study, Art, the OC workshop).
    static CONTEXT: RefCell<Option<ChatContext>> = const { RefCell::new(None) };
    /// Who she is and what's on (from /api/me).
    static ME: RefCell<Option<Me>> = const { RefCell::new(None) };
    /// The "I'm an AI" notice was shown this run.
    static NOTICE_SEEN: RefCell<bool> = const { RefCell::new(false) };
    static NOTICE: RefCell<bool> = const { RefCell::new(false) };
    /// Practice replies: hints tapped open, phrases saved (by message id and piece).
    static HINTS_OPEN: RefCell<HashSet<(i64, i32)>> = RefCell::new(HashSet::new());
    static SAVED: RefCell<HashMap<(i64, i32), String>> = RefCell::new(HashMap::new());
    /// A link from a reply's sources, for the desk's browser to open.
    static DESK_LINK: RefCell<Option<String>> = const { RefCell::new(None) };
    /// A character a card asked to open in the workshop.
    static CHARACTER: RefCell<Option<i64>> = const { RefCell::new(None) };
    /// For the debug drive script.
    static DEV_CTX: RefCell<Option<Ctx>> = const { RefCell::new(None) };
}

fn apply(a: ChatAction) {
    STATE.with(|s| s.borrow_mut().apply(a));
}

pub(crate) fn pip_name() -> String {
    ME.with(|m| m.borrow().as_ref().map(|m| m.profile.name.clone()).filter(|n| !n.is_empty())).unwrap_or_else(|| "Pip".into())
}

pub(crate) fn parent_label() -> String {
    ME.with(|m| m.borrow().as_ref().map(|m| m.parent_label.clone()).filter(|n| !n.is_empty())).unwrap_or_else(|| "your grown-up".into())
}

pub fn time_of(ts_ms: f64) -> String {
    use chrono::{Local, TimeZone};
    match Local.timestamp_millis_opt(ts_ms as i64).single() {
        Some(t) if ts_ms > 0.0 => t.format("%H:%M").to_string(),
        _ => String::new(),
    }
}

const DAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

fn local(ts: f64) -> Option<chrono::DateTime<chrono::Local>> {
    use chrono::TimeZone;
    chrono::Local.timestamp_millis_opt(ts as i64).single()
}

/// "Today", "Yesterday", a weekday this week, else "Monday 3 March" (bits.tsx's dayLabel).
pub fn day_label(ts: f64, now: f64) -> String {
    use chrono::Datelike;
    let (Some(d), Some(n)) = (local(ts), local(now)) else { return String::new() };
    if d.date_naive() == n.date_naive() {
        return "Today".into();
    }
    if n.date_naive().pred_opt() == Some(d.date_naive()) {
        return "Yesterday".into();
    }
    let wd = DAYS[d.weekday().num_days_from_sunday() as usize];
    if now - ts < 6.0 * 86_400_000.0 {
        return wd.into();
    }
    format!("{wd} {} {}", d.day(), d.format("%B"))
}

fn same_day(a: f64, b: f64) -> bool {
    matches!((local(a), local(b)), (Some(x), Some(y)) if x.date_naive() == y.date_naive())
}

fn now_ms() -> f64 {
    chrono::Utc::now().timestamp_millis() as f64
}

/// The context chip's mode, ctx and label: a language side chat's, or "Ask Pip"'s.
pub(crate) fn context() -> Option<ChatContext> {
    if let Some(c) = threads::language_context() {
        return Some(c);
    }
    CONTEXT.with(|c| c.borrow().clone())
}

fn lesson(m: &Message, lang: Option<&str>) -> Vec<crate::LessonPiece> {
    if m.from_child() || m.mode != "language" {
        return vec![];
    }
    parts::parse_lesson(&m.text)
        .into_iter()
        .enumerate()
        .map(|(i, p)| {
            let i = i as i32;
            let done_hint = HINTS_OPEN.with(|h| h.borrow().contains(&(m.id, i)));
            let saved = SAVED.with(|s| s.borrow().get(&(m.id, i)).cloned()).unwrap_or_default();
            let mut x = crate::LessonPiece { index: i, ..Default::default() };
            match p {
                Piece::Text(t) => {
                    x.kind = "text".into();
                    x.text = t.trim().into();
                }
                Piece::Hint(t) => {
                    x.kind = "hint".into();
                    x.text = t.into();
                    x.done = if done_hint { "open".into() } else { "".into() };
                }
                Piece::Fix { wrote, better, why } => {
                    x.kind = "fix".into();
                    x.a = wrote.into();
                    x.b = better.into();
                    x.why = why.into();
                }
                Piece::Save { front, back, reading } => {
                    x.kind = "save".into();
                    x.a = front.into();
                    x.b = back.into();
                    x.text = reading.into();
                    x.done = saved.into();
                }
            }
            let _ = lang;
            x
        })
        .filter(|x| !(x.kind == "text" && x.text.is_empty()))
        .collect()
}

fn item(m: &Message, pending: bool, day: String) -> ChatMessage {
    let mine = m.from_child();
    let rows = ROWS.with(|r| r.borrow_mut().entry((m.id, pending)).or_insert_with(|| crate::md::rows(&m.text)).clone());
    let meta = if mine { Meta::default() } else { Meta::parse(m.meta.as_deref()) };
    let lang = context().and_then(|c| c.lang);
    let pieces = lesson(m, lang.as_deref());
    let photo = if mine { parts::photo_state_of(m.meta.as_deref()) } else { None };
    ChatMessage {
        id: m.id as i32,
        mine,
        pending,
        rows,
        plain: m.text.as_str().into(),
        time: time_of(m.ts).into(),
        day: day.into(),
        lesson: ModelRc::new(VecModel::from(pieces)),
        report: meta.report.as_ref().map(|r| r.parent_text.clone()).unwrap_or_default().into(),
        cards: cards::cards_for(m, &meta),
        characters: cards::characters_for(m, &meta),
        jobs: cards::jobs_for(m),
        sources: cards::sources_for(&meta),
        photo_state: photo.unwrap_or_default().into(),
        photo_words: photo.map(|p| parts::photo_state_words(p, &parent_label(), &pip_name())).unwrap_or_default().into(),
    }
}

/// A photo waiting for the grown-up's OK: look for news now and then (the decision, then the
/// companion's reply to the photo, arrive as new messages). Not while a turn is being sent.
fn poll_photo(ui: &AppWindow, ctx: &Ctx) {
    let (waiting, busy, thread) = STATE.with(|s| {
        let s = s.borrow();
        (s.messages.iter().any(|m| m.from_child() && parts::photo_state_of(m.meta.as_deref()) == Some("waiting")), s.busy(), s.thread)
    });
    if !waiting || busy || ui.global::<crate::ShellStore>().get_phase() != "app" {
        return;
    }
    ctx.api(move |c| api::chat::messages(c, thread), move |ui, _ctx, r| {
        let Ok(m) = r else { return };
        if STATE.with(|s| s.borrow().busy()) {
            return;
        }
        let before = STATE.with(|s| s.borrow().messages.clone());
        if before != m {
            let error = STATE.with(|s| s.borrow().error.clone());
            apply(ChatAction::Loaded(thread, m));
            if let Some(e) = error {
                apply(ChatAction::Error(e));
            }
            render(ui);
        }
    });
}

/// Draws the state into ChatStore.
pub fn render(ui: &AppWindow) {
    let cs = ui.global::<ChatStore>();
    let now = now_ms();
    let (count, thread) = STATE.with(|s| {
        let s = s.borrow();
        let all: Vec<(&Message, bool)> = s.messages.iter().map(|m| (m, false)).chain(s.sending.iter().map(|m| (m, true))).collect();
        let items: Vec<ChatMessage> = all
            .iter()
            .enumerate()
            .map(|(i, (m, pending))| {
                let day = if i == 0 || !same_day(all[i - 1].0.ts, m.ts) { day_label(m.ts, now) } else { String::new() };
                item(m, *pending, day)
            })
            .collect();
        cs.set_messages(ModelRc::new(VecModel::from(items)));
        cs.set_loaded(s.loaded);
        cs.set_busy(s.busy());
        cs.set_error(s.error.clone().unwrap_or_default().into());
        cs.set_thread(s.thread as i32);
        (all.len(), s.thread)
    });
    cs.set_notice(thread == MAIN_THREAD && NOTICE.with(|n| *n.borrow()));
    // The context chip, and the quick prompts while the chat is short.
    let c = context();
    cs.set_has_context(c.is_some());
    if let Some(c) = &c {
        cs.set_context_label(parts::strip_leading_emoji(&c.label).into());
        cs.set_context_glyph(match c.mode.as_str() {
            "study" => "📚",
            "art" => "🎨",
            "language" => "🌐",
            "chat" => "✨",
            _ => "🧑‍🎨",
        }
        .into());
    }
    cs.set_context_coursework(c.as_ref().is_some_and(|c| c.coursework));
    cs.set_context_language(c.as_ref().is_some_and(|c| c.mode == "language"));
    let quick: Vec<crate::QuickItem> = if count < 3 {
        let mode = c.as_ref().map(|c| c.mode.clone()).unwrap_or_else(|| "chat".into());
        parts::quick(&mode, c.as_ref().and_then(|c| c.lang.as_deref())).iter().map(|(g, t)| crate::QuickItem { glyph: (*g).into(), text: (*t).into() }).collect()
    } else {
        vec![]
    };
    cs.set_quick(ModelRc::new(VecModel::from(quick)));
    share::render(ui);
    threads::render_bar(ui);
    scroll_to_end(ui);
}

/// Keep the newest message in view (and again once the layout has caught up, as cards grow).
pub(crate) fn scroll_to_end(ui: &AppWindow) {
    let cs = ui.global::<ChatStore>();
    cs.set_scroll_tick(cs.get_scroll_tick() + 1);
    for ms in [60, 300] {
        let w = ui.as_weak();
        slint::Timer::single_shot(Duration::from_millis(ms), move || {
            if let Some(ui) = w.upgrade() {
                let cs = ui.global::<ChatStore>();
                cs.set_scroll_tick(cs.get_scroll_tick() + 1);
            }
        });
    }
}

pub(crate) fn rerender(ctx: &Ctx) {
    if let Some(ui) = ctx.ui.upgrade() {
        render(&ui);
    }
}

/// A call's turn (features/talk.rs): saved on the server like any chat turn, so it shows in the main
/// chat too (the call opens Grown-up? itself when the turn asks for it).
pub(crate) fn call_turn(ui: &AppWindow, t: kith_core::types::Turn) {
    let main_free = STATE.with(|s| s.borrow().thread == MAIN_THREAD && !s.borrow().busy());
    if main_free {
        apply(ChatAction::Turn(Box::new(t)));
        apply(ChatAction::HelpShown);
        render(ui);
    }
}

pub(crate) fn error(ui: &AppWindow, words: &str) {
    apply(ChatAction::Error(words.to_string()));
    ui.global::<ChatStore>().set_announce(words.into());
    render(ui);
}

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    DEV_CTX.with(|d| *d.borrow_mut() = Some(ctx.clone()));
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
    cs.on_split(move |id| {
        c.api(move |cl| api::chat::new_thread(cl, Some(id as i64), None, None), |ui, ctx, r| match r {
            Ok(t) => pick(ui, ctx, t.id),
            Err(e) => error(ui, &e.message),
        });
    });
    let c = ctx.clone();
    cs.on_go(move |to| {
        if let Some(ui) = c.ui.upgrade() {
            go(&ui, &c, &to);
        }
    });
    let w = ui.as_weak();
    cs.on_open_help(move || {
        if let Some(ui) = w.upgrade() {
            crate::features::help::open(&ui, "");
        }
    });
    let c = ctx.clone();
    cs.on_clear_context(move || {
        if let Some(ui) = c.ui.upgrade() {
            // In a language side chat, the ✕ switches that side chat back to English.
            if !threads::clear_language(&ui, &c) {
                CONTEXT.with(|x| *x.borrow_mut() = None);
                render(&ui);
            }
        }
    });
    let c = ctx.clone();
    cs.on_toggle_hints(move || {
        if let Some(ui) = c.ui.upgrade() {
            let cs = ui.global::<ChatStore>();
            cs.set_hints(!cs.get_hints());
            threads::save_prefs(&ui, &c);
            render(&ui);
        }
    });
    let w = ui.as_weak();
    cs.on_reveal_hint(move |m, i| {
        HINTS_OPEN.with(|h| h.borrow_mut().insert((m as i64, i)));
        if let Some(ui) = w.upgrade() {
            render(&ui);
        }
    });
    let c = ctx.clone();
    cs.on_save_phrase(move |m, i| save_phrase(&c, m as i64, i));
    commands::wire(ui, ctx);
    share::wire(ui, ctx);
    cards::wire(ui, ctx);
    threads::wire(ui, ctx);
}

/// Where a chat button goes: a section of this app (the web's routes, mapped).
pub(crate) fn go(ui: &AppWindow, ctx: &Ctx, to: &str) {
    crate::features::shell::navigate(ui, ctx, to);
}

pub fn signed_in(ui: &AppWindow, ctx: &Ctx, me: &Me) {
    let cs = ui.global::<ChatStore>();
    let pip = if me.profile.name.is_empty() { "Pip".to_string() } else { me.profile.name.clone() };
    cs.set_pip_name(pip.into());
    cs.set_look(me.profile.look.as_str().into());
    cs.set_parent_label(if me.parent_label.is_empty() { "your grown-up".into() } else { me.parent_label.as_str().into() });
    ME.with(|m| *m.borrow_mut() = Some(me.clone()));
    STATE.with(|s| *s.borrow_mut() = ChatState::new());
    CONTEXT.with(|c| *c.borrow_mut() = None);
    share::signed_in(ui, me);
    threads::signed_in(ui, ctx);
    cards::signed_in(ctx);
    commands::signed_in(ctx);
    load(ui, ctx);
    let c = ctx.clone();
    crate::features::shell::every(Duration::from_secs(10), move || {
        if let Some(ui) = c.ui.upgrade() {
            poll_photo(&ui, &c);
        }
    });
}

pub fn signed_out(ui: &AppWindow) {
    STATE.with(|s| *s.borrow_mut() = ChatState::new());
    ROWS.with(|r| r.borrow_mut().clear());
    CONTEXT.with(|c| *c.borrow_mut() = None);
    ME.with(|m| *m.borrow_mut() = None);
    NOTICE_SEEN.with(|n| *n.borrow_mut() = false);
    share::clear(ui);
    ui.global::<ChatStore>().set_draft("".into());
    ui.global::<ChatStore>().set_card_cmd("".into());
    render(ui);
}

/// The chat screen came back into view.
pub fn shown(ui: &AppWindow, _ctx: &Ctx) {
    render(ui);
}

/// "Ask Pip" from Study, Art or the OC workshop: the main chat, with a context chip.
#[allow(dead_code)] // for the areas that open chat (Study, Art, the OC workshop, Languages, the desk)
pub fn ask(ui: &AppWindow, ctx: &Ctx, c: ChatContext) {
    CONTEXT.with(|x| *x.borrow_mut() = Some(c));
    if STATE.with(|s| s.borrow().thread) != MAIN_THREAD {
        pick(ui, ctx, MAIN_THREAD);
    }
    go(ui, ctx, "chat");
    render(ui);
}

/// Opens a side chat (Languages' "practise in chat", or anything else that made one).
#[allow(dead_code)] // for the areas that open chat (Study, Art, the OC workshop, Languages, the desk)
pub fn open_thread(ui: &AppWindow, ctx: &Ctx, id: i64) {
    pick(ui, ctx, id);
    go(ui, ctx, "chat");
}

/// A reply's source link, waiting for the desk's browser (taken once).
#[allow(dead_code)] // for the areas that open chat (Study, Art, the OC workshop, Languages, the desk)
pub fn take_desk_link() -> Option<String> {
    DESK_LINK.with(|d| d.borrow_mut().take())
}

/// A character a chat card asked to open in the workshop (taken once).
#[allow(dead_code)] // for the areas that open chat (Study, Art, the OC workshop, Languages, the desk)
pub fn take_character() -> Option<i64> {
    CHARACTER.with(|d| d.borrow_mut().take())
}

fn load(ui: &AppWindow, ctx: &Ctx) {
    let thread = STATE.with(|s| s.borrow().thread);
    NOTICE.with(|n| *n.borrow_mut() = false);
    render(ui);
    ctx.api(move |c| api::chat::messages(c, thread), move |ui, _ctx, r| {
        match r {
            Ok(m) => {
                if thread == MAIN_THREAD {
                    let seen = NOTICE_SEEN.with(|n| *n.borrow());
                    if parts::session_notice_needed(seen, m.last().map(|x| x.ts), now_ms()) {
                        NOTICE.with(|n| *n.borrow_mut() = true);
                        NOTICE_SEEN.with(|n| *n.borrow_mut() = true);
                    }
                }
                apply(ChatAction::Loaded(thread, m))
            }
            Err(e) => apply(ChatAction::LoadFailed(e.message)),
        }
        render(ui);
    });
}

pub(crate) fn pick(ui: &AppWindow, ctx: &Ctx, id: i64) {
    apply(ChatAction::Switch(id));
    let cs = ui.global::<ChatStore>();
    cs.set_card_cmd("".into());
    cs.set_picked(0);
    load(ui, ctx);
    threads::refresh(ctx);
}

fn set_mood(ui: &AppWindow, mood: Mood) {
    crate::features::shell::set_mood(ui, mood);
    ui.global::<ChatStore>().set_mood(mood.as_str().into());
}

fn send(ui: &AppWindow, ctx: &Ctx, typed: String) {
    let shared = share::attachment();
    let text = typed.trim().to_string();
    let body = if text.is_empty() && shared.is_some() { "Can you have a look at this?".to_string() } else { text };
    if body.is_empty() || STATE.with(|s| s.borrow().busy()) || share::uploading() {
        return;
    }
    if shared.is_none() && commands::run_builtin(ui, ctx, &body) {
        return;
    }
    let now = now_ms();
    let shown = match &shared {
        Some(a) => format!("{body}\n\n{}", parts::attachment_marker(a.is_image(), a.name())),
        None => body.clone(),
    };
    apply(ChatAction::SendShown { text: body.clone(), shown, now });
    let cs = ui.global::<ChatStore>();
    cs.set_draft(SharedString::default());
    commands::update_slash(ui, "");
    share::set(ui, None);
    set_mood(ui, Mood::Thinking);
    render(ui);
    let thread = STATE.with(|s| s.borrow().thread);
    let c = context();
    let mut req = api::chat::Send { text: body, thread, mode: c.as_ref().map(|c| c.mode.clone()), ctx: c.as_ref().map(ChatContext::ctx), ..Default::default() };
    match &shared {
        Some(Attachment::Document { name, text, .. }) => req.file = Some(api::chat::SharedFile { name: name.clone(), text: text.clone() }),
        Some(Attachment::Image { id, .. }) => req.image = Some(id.clone()),
        None => {}
    }
    ctx.api(move |c| api::chat::send(c, &req), move |ui, ctx, r| {
        let cs = ui.global::<ChatStore>();
        match r {
            Ok(turn) => {
                let mood = turn.mood;
                let open = turn.open_help;
                let reply = turn.reply.text.clone();
                let changed = !turn.effects.changes.is_empty();
                let made_character = !turn.effects.characters.is_empty();
                apply(ChatAction::Turn(Box::new(turn)));
                set_mood(ui, mood);
                cs.set_announce(format!("{}: {reply}", pip_name()).into());
                if changed {
                    cards::load_changes(ctx);
                }
                if made_character {
                    cards::load_characters(ctx);
                }
                // The energy in the sidebar, and the profile if Pip tweaked how it talks.
                crate::features::shell::poll_state(ui, ctx);
                if open {
                    apply(ChatAction::HelpShown);
                    crate::features::help::open(ui, "");
                }
            }
            Err(e) => {
                apply(ChatAction::SendFailed(e.message.clone()));
                set_mood(ui, Mood::Happy);
                // What she typed goes back in the box (unless she's already typing something new).
                if cs.get_draft().trim().is_empty()
                    && let Some(t) = STATE.with(|s| s.borrow().unsent.clone())
                {
                    cs.set_draft(t.into());
                }
                // A photo is used up once the server has it, so it isn't put back if it's gone.
                if e.code.as_deref() != Some("image-gone") && share::attachment().is_none() {
                    share::set(ui, shared);
                }
                cs.set_announce(e.message.as_str().into());
                if let Some(told) = &e.told {
                    // The worry sheet shows Pip's words: no red error as well.
                    apply(ChatAction::DismissError);
                    crate::features::help::open_told(ui, told);
                }
            }
        }
        render(ui);
    });
}

fn save_phrase(ctx: &Ctx, msg: i64, index: i32) {
    let piece = STATE.with(|s| {
        let s = s.borrow();
        let m = s.messages.iter().find(|m| m.id == msg)?;
        match parts::parse_lesson(&m.text).into_iter().nth(index as usize)? {
            Piece::Save { front, back, reading } => Some((front, back, reading)),
            _ => None,
        }
    });
    let Some((front, back, reading)) = piece else { return };
    let lang = context().and_then(|c| c.lang).unwrap_or_else(|| if parts::has_kana(&front) { "ja".into() } else { "es".into() });
    ctx.api(move |c| api::chat::save_phrase(c, &lang, &front, &back, &reading), move |ui, _ctx, r| {
        let words = match r {
            Ok(n) if n > 0 => "Saved as a card".to_string(),
            Ok(_) => "Already a card".to_string(),
            Err(e) => e.message,
        };
        SAVED.with(|s| s.borrow_mut().insert((msg, index), words));
        render(ui);
    });
}

/// Debug builds' drive script: "Ask Pip" with a context (study, art, oc; study1 is coursework).
#[cfg(debug_assertions)]
pub fn dev_ask(ui: &AppWindow, mode: &str) {
    let coursework = mode.ends_with('1');
    let c = ChatContext::ask(mode.trim_end_matches('1'), None, coursework, if mode.starts_with("study") { "📚 Maths" } else { "" });
    CONTEXT.with(|x| *x.borrow_mut() = c);
    render(ui);
}

/// Debug builds' drive script: share a file as if it had been picked or dropped.
#[cfg(debug_assertions)]
pub fn dev_share(ui: &AppWindow, path: &str) {
    if let Some(ctx) = DEV_CTX.with(|d| d.borrow().clone()) {
        share::add_file(ui, &ctx, std::path::Path::new(path));
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn times_are_local_hours_and_minutes() {
        assert_eq!(super::time_of(0.0), "");
        assert_eq!(super::time_of(1_795_888_430_000.0).len(), 5);
    }

    #[test]
    fn day_labels() {
        let now = 1_795_888_430_000.0;
        assert_eq!(super::day_label(now - 1000.0, now), "Today");
        assert_eq!(super::day_label(now - 86_400_000.0, now), "Yesterday");
        assert!(super::DAYS.contains(&super::day_label(now - 3.0 * 86_400_000.0, now).as_str()));
        assert!(super::day_label(now - 40.0 * 86_400_000.0, now).contains(' '));
    }
}
