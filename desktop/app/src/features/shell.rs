//! The shell: where the app starts (setup, sign-in or straight in; "can't reach home"; Pip's first
//! run), the sections and navigation, who's signed in, the top bar's Pip (look, mood, what it's
//! doing) and its profile panel, the toast, signing out, and the pollers that keep it all fresh.

use crate::runtime::Ctx;
use crate::services::token_key;
use crate::{config, AppWindow, NavItem, ShellStore};
use kith_core::api;
use kith_core::http::{ApiError, Client, Token};
use kith_core::types::{AppHint, AppState, Me, Mood};
use slint::{ComponentHandle, Model, ModelRc, Timer, TimerMode, VecModel};
use std::cell::RefCell;
use std::time::Duration;

/// The sidebar, as the web's NAV in App.tsx: (id, label, icon in icons.slint, indented).
/// The child's app. Kith Parent shows `PARENT_NAV`.
pub const CHILD_NAV: &[(&str, &str, &str, bool)] = &[
    ("chat", "Chat", "chat", false),
    ("study", "Study", "study", false),
    ("languages", "Languages", "globe", false),
    ("create", "Create", "create", false),
    ("stories", "Stories with a friend", "stories", true),
    ("art", "Art", "art", true),
    ("oc", "OC workshop", "oc", true),
    // The label says the companion's own name ("My Pip").
    ("my-pip", "My Pip", "star", true),
    ("settings", "Settings", "settings", false),
];

/// Sections reached from elsewhere (the call button, Settings' pages, the profile), not the sidebar.
pub const CHILD_OTHER: &[&str] = &["talk", "desk", "personality", "memory", "shared", "google", "notifications", "connectors", "help-centre"];

/// Kith Parent's sections, as the web's parent sidebar (Parent.tsx PNAV), with its icons.
pub const PARENT_NAV: &[(&str, &str, &str, bool)] = &[
    ("parent", "Overview", "home", false),
    ("parent-reports", "Reports", "bell", false),
    ("desk", "Pip’s desk", "desk", false),
    ("parent-connectors", "Connectors", "sparkle", false),
    ("parent-skills", "Skills", "bulb", false),
    ("parent-settings", "Settings", "settings", false),
    ("help-centre", "Help", "question", false),
];

/// Where each section lives in the web app (for "Open in the web app").
pub fn web_path(section: &str) -> &'static str {
    match section {
        "talk" => "/talk",
        "study" => "/study",
        "languages" => "/languages",
        "create" => "/create",
        "stories" => "/stories",
        "art" => "/art",
        "oc" => "/oc",
        "my-pip" => "/my-pip",
        "desk" => "/desk",
        "settings" => "/settings",
        "personality" => "/me",
        "memory" => "/memory",
        "shared" => "/shared",
        "google" => "/google",
        "notifications" => "/notifications",
        "connectors" => "/connectors",
        "help-centre" => "/help",
        "parent" | "parent-reports" | "parent-connectors" | "parent-skills" | "parent-settings" => "/parent",
        _ => "/",
    }
}

/// What Pip is doing, in a few words (the web's doingText in bits.tsx): busier things first.
pub fn doing_text(st: Option<&AppState>, mood: &str) -> String {
    if let Some(st) = st {
        if st.energy.mode == "resting" {
            return "resting until the energy tops up".into();
        }
        if let Some(w) = &st.desk.working {
            return if w.status == "queued" {
                format!("about to make {}", w.title)
            } else if w.kind == "story" {
                "writing a story".into()
            } else {
                format!("making {}", w.title)
            };
        }
        if let Some(b) = &st.desk.browsing {
            if let Some(by) = b.by.as_deref().filter(|s| !s.is_empty()) {
                return format!("{by} is using its browser");
            }
            return if b.title.is_empty() { "looking something up".into() } else { format!("reading “{}”", b.title) };
        }
    }
    if mood == "thinking" {
        return "thinking…".into();
    }
    if st.is_some_and(|s| s.energy.mode == "low") {
        return "on low power, still here to chat".into();
    }
    "free to chat".into()
}

pub fn mood_words(m: Mood, pip: &str, energy_mode: &str) -> String {
    match m {
        Mood::Thinking => format!("{pip} is thinking…"),
        Mood::Sleepy => "A bit sleepy (low power)".into(),
        Mood::Resting => "Resting for now".into(),
        Mood::Concerned => "Here for you".into(),
        _ if energy_mode == "low" => "Low power, still here".into(),
        _ => "Happy to chat".into(),
    }
}

thread_local! {
    static TIMERS: RefCell<Vec<Timer>> = const { RefCell::new(Vec::new()) };
    /// The last /api/state, for the top bar's "doing" words and Settings' usage.
    static STATE: RefCell<Option<AppState>> = const { RefCell::new(None) };
}

/// The last /api/state the shell saw.
pub fn last_state() -> Option<AppState> {
    STATE.with(|s| s.borrow().clone())
}

pub(crate) fn show_doing(ui: &AppWindow) {
    let s = ui.global::<ShellStore>();
    let st = last_state();
    let mut doing = doing_text(st.as_ref(), &s.get_mood());
    // Listening along (features/mac.rs): after anything busier, before low power.
    let music = crate::features::mac::music_now();
    if music.playing && (doing == "free to chat" || doing.starts_with("on low power")) {
        doing = kith_core::mac::music::words(&music);
    }
    s.set_doing(doing.into());
    s.set_working(st.as_ref().is_some_and(|st| st.desk.working.is_some()));
}

/// Keeps a repeating timer alive for as long as someone is signed in.
pub fn every(period: Duration, f: impl FnMut() + 'static) {
    let t = Timer::default();
    t.start(TimerMode::Repeated, period, f);
    TIMERS.with(|v| v.borrow_mut().push(t));
}

fn stop_timers() {
    TIMERS.with(|v| v.borrow_mut().clear());
}

pub fn toast(ui: &AppWindow, text: &str, error: bool) {
    let s = ui.global::<ShellStore>();
    s.set_toast(text.into());
    s.set_toast_error(error);
    let weak = ui.as_weak();
    let shown = text.to_string();
    Timer::single_shot(Duration::from_secs(if error { 8 } else { 5 }), move || {
        if let Some(ui) = weak.upgrade() {
            let s = ui.global::<ShellStore>();
            if s.get_toast() == shown.as_str() {
                s.set_toast("".into());
            }
        }
    });
}

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let s = ui.global::<ShellStore>();
    s.set_version(config::version().into());
    s.set_app_name(if ctx.app == AppHint::Parent { "Kith Parent".into() } else { "Kith".into() });
    let c = ctx.clone();
    s.on_navigate(move |id| {
        if let Some(ui) = c.ui.upgrade() {
            navigate(&ui, &c, &id);
        }
    });
    let c = ctx.clone();
    s.on_sign_out(move || {
        if let Some(ui) = c.ui.upgrade() {
            sign_out(&ui, &c);
        }
    });
    let w = ui.as_weak();
    s.on_dismiss_toast(move || {
        if let Some(ui) = w.upgrade() {
            ui.global::<ShellStore>().set_toast("".into());
        }
    });
    let c = ctx.clone();
    s.on_open_profile(move |tab| {
        if let Some(ui) = c.ui.upgrade() {
            crate::features::profile::open_panel(&ui, &c, &tab);
        }
    });
    let c = ctx.clone();
    s.on_retry(move || {
        if let Some(ui) = c.ui.upgrade() {
            retry(&ui, &c);
        }
    });
    let c = ctx.clone();
    s.on_open_web(move |section| {
        if let Some(server) = c.session.server() {
            c.services.desktop.open_url(&format!("{server}{}", web_path(&section)));
        }
    });
}

pub fn navigate(ui: &AppWindow, ctx: &Ctx, id: &str) {
    let s = ui.global::<ShellStore>();
    let known = s.get_nav().iter().any(|n| n.id == id) || id == "chat" || (s.get_role() == "child" && CHILD_OTHER.contains(&id));
    if !known {
        return;
    }
    // Kith Parent's Settings and Connectors ask before leaving unsaved changes.
    if !crate::features::parent::may_leave(ui, ctx, id) {
        return;
    }
    // The parent's "Pip's desk" is a section of its own; the child's /desk opens the profile panel.
    if id == "desk" && s.get_role() == "child" {
        crate::features::profile::open_panel(ui, ctx, "desk");
        return;
    }
    s.set_section(id.into());
    crate::features::parent::shown(ui, ctx, id);
    if id == "chat" {
        crate::features::chat::shown(ui, ctx);
    }
    crate::features::settings::shown(ui, ctx, id);
    crate::features::profile::shown(ui, ctx, id);
    crate::features::help_centre::shown(ui, ctx, id);
    crate::features::remarks::shown(ui, ctx, id);
}

/// The first thing the app does: setup, sign-in, or straight in with the saved session.
pub fn start(ui: &AppWindow, ctx: &Ctx) {
    let saved = config::load_from(&config::dir(crate::bundle_id(ctx.app)));
    let server = config::baked_server().map(str::to_string).or(saved.server);
    let Some(server) = server.and_then(|s| kith_core::server::normalize_server(&s).ok()) else {
        set_phase(ui, "setup");
        return;
    };
    let token = ctx.services.secure.get(&token_key(&server));
    match token {
        Some(t) => resume(ui, ctx, &server, t),
        None => crate::features::signin::show(ui, ctx, &server),
    }
}

pub fn set_phase(ui: &AppWindow, phase: &str) {
    ui.global::<ShellStore>().set_phase(phase.into());
}

/// A saved session: check it still works, then go in (or back to sign-in).
fn resume(ui: &AppWindow, ctx: &Ctx, server: &str, token: String) {
    let t = Token::default();
    t.set(Some(token));
    ctx.session.set_client(Some(Client::new(server, ctx.app, t)));
    ui.global::<ShellStore>().set_server(server.into());
    let server = server.to_string();
    ctx.api(api::home::me, move |ui, ctx, r| match r {
        Ok(me) => enter(ui, ctx, me),
        Err(e) if e.code.as_deref() == Some("wrong-app") => wrong_app(ui, ctx, &e.message),
        Err(e) if e.signed_out() => {} // session_ended already sent her to sign-in
        Err(e) if e.is_offline() || e.status >= 500 => {
            // Home can't be reached (the web's CantReach): say so, try again on a tap, and by itself.
            let words = if e.is_offline() { e.message.clone() } else { format!("Kith can’t reach home right now. {}", e.message) };
            ui.global::<ShellStore>().set_cant_reach_words(words.into());
            if ui.global::<ShellStore>().get_phase() != "app" {
                set_phase(ui, "cant-reach");
            } else {
                toast(ui, &e.message, true);
            }
            let c = ctx.clone();
            Timer::single_shot(Duration::from_secs(15), move || {
                if let Some(ui) = c.ui.upgrade()
                    && ui.global::<ShellStore>().get_phase() == "cant-reach"
                {
                    retry(&ui, &c);
                }
            });
        }
        Err(e) => {
            toast(ui, &e.message, true);
            crate::features::signin::show(ui, ctx, &server);
        }
    });
}

/// "Try again" on the can't-reach screen (and every 15 seconds by itself).
fn retry(ui: &AppWindow, ctx: &Ctx) {
    if let (Some(server), Some(tok)) = (ctx.session.server(), ctx.session.token().and_then(|t| t.get())) {
        resume(ui, ctx, &server, tok);
    }
}

/// Signed in: who it is decides the app (a parent is never let into Kith, and the other way round).
pub fn signed_in(ui: &AppWindow, ctx: &Ctx, server: &str, token: &str) {
    if let Err(e) = ctx.services.secure.set(&token_key(server), token) {
        // Still signed in for now; she'll be asked again next launch.
        toast(ui, &format!("Couldn’t save the sign-in in the Keychain ({e})."), true);
    }
    resume(ui, ctx, server, token.to_string());
}

fn wrong_app(ui: &AppWindow, _ctx: &Ctx, words: &str) {
    ui.global::<ShellStore>().set_wrong_words(words.into());
    set_phase(ui, "wrong-app");
}

/// The person is known: fill the shell and start the features that poll.
pub fn enter(ui: &AppWindow, ctx: &Ctx, me: Me) {
    let role_ok = me.role == ctx.app;
    if !role_ok {
        let words = if ctx.app == AppHint::Child { kith_core::auth::sign_in_words(Some("use-parent-app")) } else { kith_core::auth::sign_in_words(Some("use-child-app")) };
        wrong_app(ui, ctx, words);
        return;
    }
    let s = ui.global::<ShellStore>();
    let pip = if me.profile.name.is_empty() { "Pip".to_string() } else { me.profile.name.clone() };
    s.set_role(me.role.as_str().into());
    s.set_name(me.name.as_str().into());
    s.set_pip_name(pip.as_str().into());
    s.set_look(me.profile.look.as_str().into());
    s.set_mood("happy".into());
    s.set_mood_words(mood_words(Mood::Happy, &pip, "full").into());
    s.set_parent_label(if me.parent_label.is_empty() { "your grown-up".into() } else { me.parent_label.as_str().into() });
    s.set_profile_open(false);
    STATE.with(|st| *st.borrow_mut() = None);
    show_doing(ui);
    let nav = if me.role == AppHint::Parent { PARENT_NAV } else { CHILD_NAV };
    let items: Vec<NavItem> = nav
        .iter()
        .map(|(id, label, glyph, sub)| NavItem { id: (*id).into(), label: label.replace("Pip", &pip).into(), glyph: (*glyph).into(), sub: *sub })
        .collect();
    s.set_nav(ModelRc::new(VecModel::from(items)));
    s.set_section(if me.role == AppHint::Parent { "parent".into() } else { "chat".into() });
    ctx.session.set_me(Some(me.clone()));
    // First run: Pip isn't set up yet, so she meets it first (the web's Meet).
    if me.role == AppHint::Child && !me.profile.setup_done {
        crate::features::profile::meet(ui, ctx, &me);
        set_phase(ui, "meet");
    } else {
        set_phase(ui, "app");
    }
    crate::features::titlebar::refresh(ui);

    stop_timers();
    crate::features::help::signed_in(ui, ctx, &me);
    if me.role == AppHint::Child {
        crate::features::chat::signed_in(ui, ctx, &me);
        crate::features::desk_panel::signed_in(ui, ctx);
        poll_state(ui, ctx);
        let c = ctx.clone();
        every(Duration::from_secs(20), move || {
            if let Some(ui) = c.ui.upgrade() {
                poll_state(&ui, &c);
            }
        });
    }
    crate::features::inbox::signed_in(ui, ctx);
    crate::features::wire_signed_in(ui, ctx, &me);
}

/// The sidebar's energy, look and desk status (GET /api/state).
pub fn poll_state(_ui: &AppWindow, ctx: &Ctx) {
    ctx.api(api::home::state, |ui, ctx, r| {
        let Ok(st) = r else { return };
        let s = ui.global::<ShellStore>();
        s.set_energy(st.energy.percent as f32);
        s.set_energy_mode(st.energy.mode.as_str().into());
        if !st.profile.look.is_empty() {
            s.set_look(st.profile.look.as_str().into());
        }
        // The face: resting or sleepy (low power) from the energy, unless a chat turn says otherwise.
        let mood = match st.energy.mode.as_str() {
            "resting" => Mood::Resting,
            "low" => Mood::Sleepy,
            _ => Mood::Happy,
        };
        if s.get_mood() != "thinking" && s.get_mood() != "concerned" {
            s.set_mood(mood.as_str().into());
            s.set_mood_words(mood_words(mood, &s.get_pip_name(), &st.energy.mode).into());
        }
        if !st.profile.name.is_empty() {
            s.set_pip_name(st.profile.name.as_str().into());
        }
        STATE.with(|x| *x.borrow_mut() = Some(st.clone()));
        show_doing(ui);
        crate::features::settings::from_state(ui, &st);
        crate::features::desk_panel::from_state(ui, ctx, &st);
    });
}

/// Pip's mood from a chat turn (or "thinking" while it's on its way).
pub fn set_mood(ui: &AppWindow, mood: Mood) {
    let s = ui.global::<ShellStore>();
    s.set_mood(mood.as_str().into());
    let mode = s.get_energy_mode();
    s.set_mood_words(mood_words(mood, &s.get_pip_name(), &mode).into());
    show_doing(ui);
}

fn forget(ui: &AppWindow, ctx: &Ctx) -> Option<String> {
    stop_timers();
    let server = ctx.session.server();
    if let Some(s) = &server {
        ctx.services.secure.delete(&token_key(s));
    }
    ctx.session.set_client(None);
    ctx.session.set_me(None);
    STATE.with(|st| *st.borrow_mut() = None);
    ui.global::<ShellStore>().set_profile_open(false);
    crate::features::parent::clear_reviews(ui);
    crate::features::chat::signed_out(ui);
    server
}

/// Sign out here and on the server; the provider's own sign-out page opens in the browser.
pub fn sign_out(ui: &AppWindow, ctx: &Ctx) {
    let token = ctx.session.token().and_then(|t| t.get());
    let Some(server) = forget(ui, ctx) else {
        set_phase(ui, "setup");
        return;
    };
    if let Some(t) = token {
        let s2 = server.clone();
        ctx.background(move || kith_core::auth::native_sign_out(&s2, &t), |_, ctx, redirect| {
            if let Some(u) = redirect {
                ctx.services.desktop.open_url(&u);
            }
        });
    }
    crate::features::signin::show(ui, ctx, &server);
}

/// A 401: the session ended somewhere else. Back to sign-in, kindly.
pub fn session_ended(ui: &AppWindow, ctx: &Ctx) {
    if let Some(server) = forget(ui, ctx) {
        crate::features::signin::show(ui, ctx, &server);
        toast(ui, kith_core::strings::signed_out(), false);
    }
}

/// Errors a screen shows as a toast.
pub fn show_error(ui: &AppWindow, e: &ApiError) {
    if !e.signed_out() {
        toast(ui, &e.message, true);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use kith_core::types::{Browsing, Job};

    #[test]
    fn doing_words_follow_the_web() {
        let mut st = AppState::default();
        st.energy.mode = "full".into();
        assert_eq!(doing_text(Some(&st), "happy"), "free to chat");
        assert_eq!(doing_text(None, "thinking"), "thinking…");
        st.desk.browsing = Some(Browsing { title: "Owls".into(), by: None });
        assert_eq!(doing_text(Some(&st), "happy"), "reading “Owls”");
        st.desk.working = Some(Job { title: "a quiz".into(), kind: "quiz".into(), status: "working".into(), ..Default::default() });
        assert_eq!(doing_text(Some(&st), "happy"), "making a quiz");
        st.energy.mode = "resting".into();
        assert_eq!(doing_text(Some(&st), "happy"), "resting until the energy tops up");
    }

    #[test]
    fn the_sidebar_is_the_webs() {
        let ids: Vec<&str> = CHILD_NAV.iter().map(|n| n.0).collect();
        assert_eq!(ids, ["chat", "study", "languages", "create", "stories", "art", "oc", "my-pip", "settings"]);
        let icons = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/ui/components/icons.slint")).unwrap();
        for (_, _, icon, _) in CHILD_NAV.iter().chain(PARENT_NAV) {
            assert!(icons.contains(&format!("root.name == \"{icon}\"")), "no icon {icon}");
        }
    }

    #[test]
    fn every_child_section_has_a_web_path_and_a_screen() {
        let app = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/ui/app.slint")).unwrap();
        let ids = CHILD_NAV.iter().chain(PARENT_NAV).map(|n| n.0).chain(CHILD_OTHER.iter().copied());
        for id in ids {
            assert!(app.contains(&format!("if s == \"{id}\"")), "no screen for {id}");
            if id != "chat" {
                assert_ne!(web_path(id), "/", "no web path for {id}");
            }
        }
    }
}
