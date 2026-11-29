//! The Mac's own parts (mac/src-tauri's main.rs, native.rs and music.rs, client/src/lib/native.ts
//! and music.ts), for Kith (the child's) unless it says otherwise:
//!
//! - The app menus (Kith, Edit, View, Window), the menu bar item (Open Kith, Call Pip, Quit Kith)
//!   and ⌃⌥Space from anywhere to call Pip (not in Kith Parent). services/menubar.rs builds them.
//! - Closing the window keeps Kith running in the menu bar, so notifications still arrive (the
//!   inbox keeps polling: features/inbox.rs); Quit from the menu to stop. `run` is main.rs's loop.
//! - Calendar & Reminders: off until she ticks Kith › Share Calendar & Reminders with Pip (and macOS
//!   lets Kith in); Kith › Choose What Pip Sees picks the calendars and lists, and "Pip sees: …"
//!   says exactly what's shared. While on, the coming week goes to the server every 10 minutes
//!   (PUT /api/native/calendar) while Kith is on screen, and Pip's requests to add things
//!   (GET /api/native/actions) each show the native "Add / Not now" prompt first.
//! - Listening along: whether Apple Music or Spotify is playing, asked only while Kith's window is
//!   open (every 5 seconds, 15 once nothing has played for a while) and only of an app that's
//!   already running. Settings › Music › "Let Pip know what song is playing" (off to start with)
//!   adds the title and artist. Pip's status says so, and each call turn tells the server.
//!
//! Her choices here are kept on this Mac (mac.json beside config.json), not on the server.

use crate::runtime::Ctx;
use crate::services::menubar::{Choice, MenuBar, Options};
use crate::services::Asked;
use crate::{AppWindow, SettingsStore, ShellStore, TalkStore, UpdateStore};
use chrono::{Local, TimeZone};
use kith_core::mac::calendar::{self as cal, Access, Answer, Chosen, Kind};
use kith_core::mac::music::{self, Now, PLAYERS};
use kith_core::types::{AppHint, Me};
use serde::{Deserialize, Serialize};
use slint::ComponentHandle;
use std::cell::RefCell;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// What she chose on this Mac.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Prefs {
    /// handsfree or tap (a call's way of talking).
    pub call_mode: String,
    /// The mini call's corner.
    pub corner: String,
    /// Pip's voice on this Mac (one of the six British voices).
    pub mac_voice: String,
    /// "Let Pip know what song is playing".
    pub songs: bool,
    pub share_calendar: bool,
    pub share_calendars: Chosen,
    pub share_lists: Chosen,
}

static PREFS: Mutex<Option<(PathBuf, Prefs)>> = Mutex::new(None);
/// Kith's window is on screen (not hidden or minimised): listening along and the calendar only then.
static ON_SCREEN: AtomicBool = AtomicBool::new(true);
static MUSIC: Mutex<Now> = Mutex::new(Now { playing: false, title: None, artist: None });
static MUSIC_STARTED: AtomicBool = AtomicBool::new(false);
static ACTIONS_BUSY: AtomicBool = AtomicBool::new(false);
static CHILD_ON: AtomicBool = AtomicBool::new(false);

thread_local! {
    static BAR: RefCell<Option<MenuBar>> = const { RefCell::new(None) };
    static TIMERS: RefCell<Vec<slint::Timer>> = const { RefCell::new(Vec::new()) };
}

/// A timer for as long as the app runs (not just while someone is signed in).
fn every_forever(period: Duration, f: impl FnMut() + 'static) {
    let t = slint::Timer::default();
    t.start(slint::TimerMode::Repeated, period, f);
    TIMERS.with(|v| v.borrow_mut().push(t));
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn prefs() -> Prefs {
    lock(&PREFS).as_ref().map(|p| p.1.clone()).unwrap_or_default()
}

/// Changes and saves her choices (a temporary file renamed into place).
pub fn save_prefs(f: impl FnOnce(&mut Prefs)) {
    let mut g = lock(&PREFS);
    let Some((dir, p)) = g.as_mut() else { return };
    f(p);
    let _ = std::fs::create_dir_all(&*dir);
    let tmp = dir.join(".mac.json.tmp");
    let ok = std::fs::write(&tmp, serde_json::to_vec_pretty(p).unwrap_or_default()).and_then(|_| std::fs::rename(&tmp, dir.join("mac.json")));
    if let Err(e) = ok {
        eprintln!("[kith] couldn't save settings: {e}");
    }
}

/// Reads her choices the first time they're wanted (talk.rs is wired before this area).
pub fn ensure_prefs(ctx: &Ctx) {
    if lock(&PREFS).is_none() {
        load_prefs(crate::config::dir(crate::bundle_id(ctx.app)));
    }
}

fn load_prefs(dir: PathBuf) {
    let p: Prefs = std::fs::read(dir.join("mac.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    *lock(&PREFS) = Some((dir, p));
}

/// Debug test runs (desktop/tools/drive.sh) don't ask Music, take ⌃⌥Space, or touch the calendar.
fn test_run() -> bool {
    cfg!(debug_assertions) && std::env::var_os("KITH_DEV_DRIVE").is_some()
}

/// Connects this area (once, at start-up).
pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    ensure_prefs(ctx);
    let p = prefs();
    let t = ui.global::<TalkStore>();
    t.set_songs(p.songs);
    t.on_set_songs(|on| {
        save_prefs(|p| p.songs = on);
        // Song names switched off: forget the one we had straight away.
        let mut m = lock(&MUSIC);
        *m = music::tidy(&m, on);
    });

    // Closing the window keeps Kith running in the menu bar.
    ui.window().on_close_requested(|| slint::CloseRequestResponse::HideWindow);

    // Whether the window is on screen, every couple of seconds.
    let w = ui.as_weak();
    every_forever(Duration::from_secs(2), move || {
        if let Some(ui) = w.upgrade() {
            let shown = ui.window().is_visible() && !ui.window().is_minimized();
            ON_SCREEN.store(shown, Ordering::Relaxed);
        }
    });

    // The menus, the menu bar item and ⌃⌥Space once the event loop runs (AppKit wants that).
    let c = ctx.clone();
    slint::Timer::single_shot(Duration::from_millis(0), move || build_menus(&c));
}

/// main.rs's event loop: the window, then keep running (in the menu bar) until Quit.
pub fn run(ui: &AppWindow) -> Result<(), slint::PlatformError> {
    ui.show()?;
    slint::run_event_loop_until_quit()
}

fn build_menus(ctx: &Ctx) {
    let parent = ctx.app == AppHint::Parent;
    let o = Options {
        app_name: if parent { "Kith Parent".into() } else { "Kith".into() },
        version: crate::config::version().into(),
        parent,
        share_on: prefs().share_calendar,
        updates: crate::config::update_key().map(|_| crate::config::load_from(&crate::config::dir(crate::bundle_id(ctx.app))).install_on_quit),
        can_change_server: crate::config::baked_server().is_none(),
        no_hotkey: test_run(),
    };
    let c = ctx.clone();
    let made = MenuBar::build(&o, move |choice| {
        let c = c.clone();
        let _ = slint::invoke_from_event_loop(move || {
            if let Some(ui) = c.ui.upgrade() {
                chose(&ui, &c, choice);
            }
        });
    });
    match made {
        Ok(bar) => {
            BAR.with(|b| *b.borrow_mut() = Some(bar));
            refresh_calendar_menu(ctx);
        }
        Err(e) => eprintln!("[kith] the menus didn't start: {e}"),
    }
}

/// Brings Kith's window back to the front.
pub fn show_main(ui: &AppWindow) {
    use slint::winit_030::WinitWindowAccessor;
    let _ = ui.show();
    ui.window().set_minimized(false);
    ui.window().with_winit_window(|w| w.focus_window());
    ON_SCREEN.store(true, Ordering::Relaxed);
}

fn chose(ui: &AppWindow, ctx: &Ctx, c: Choice) {
    match c {
        Choice::Open => show_main(ui),
        Choice::Quit => {
            crate::features::talk::app_going(ui, ctx);
            let _ = slint::quit_event_loop();
        }
        // ⌃⌥Space, the menu bar item and View › Call Pip: bring Kith forward and start a call.
        Choice::CallPip => {
            show_main(ui);
            if ctx.app == AppHint::Child && ui.global::<ShellStore>().get_phase() == "app" && ui.global::<ShellStore>().get_role() == "child" {
                ui.global::<ShellStore>().invoke_navigate("talk".into());
            }
        }
        Choice::CheckUpdates => {
            show_main(ui);
            ui.global::<UpdateStore>().invoke_check_now();
        }
        Choice::InstallOnQuit(_) => {
            let on = BAR.with(|b| b.borrow().as_ref().and_then(|b| b.install_on_quit.as_ref().map(|i| i.is_checked()))).unwrap_or(false);
            ui.global::<SettingsStore>().set_install_on_quit(on);
            ui.global::<SettingsStore>().invoke_set_install_on_quit(on);
        }
        Choice::ChangeServer => {
            show_main(ui);
            let server = ctx.session.server();
            crate::features::setup::show(ui, server.as_deref());
        }
        Choice::ShareCalendar(_) => {
            let on = BAR.with(|b| b.borrow().as_ref().map(|b| b.share.is_checked())).unwrap_or(false);
            set_share_calendar(ctx, on);
        }
        Choice::Source(kind, id) => toggle_source(ctx, &kind, &id),
    }
}

/// Someone signed in: Kith (the child's) starts listening along and the calendar's work.
pub fn signed_in(ui: &AppWindow, ctx: &Ctx, me: &Me) {
    let child = ctx.app == AppHint::Child && me.role == AppHint::Child;
    CHILD_ON.store(child, Ordering::Relaxed);
    ui.global::<TalkStore>().set_music_setting(child);
    BAR.with(|b| {
        if let Some(b) = b.borrow().as_ref() {
            let name = if ctx.app == AppHint::Parent || me.role == AppHint::Parent { "Kith Parent" } else { "Kith" };
            b.set_tooltip(name);
            b.call.set_enabled(child);
            b.tray_call.set_enabled(child);
            b.share.set_enabled(child);
            b.choose.set_enabled(child);
        }
    });
    if !child {
        return;
    }
    if !test_run() {
        start_music(ctx);
    }
    // The calendar: now, then every 10 minutes while she shares and Kith is on screen. Pip's
    // requests: every 30 seconds while Kith is on screen.
    sync_calendar(ctx);
    let c = ctx.clone();
    crate::features::shell::every(Duration::from_secs(600), move || {
        if ON_SCREEN.load(Ordering::Relaxed) {
            sync_calendar(&c);
        }
    });
    let c = ctx.clone();
    crate::features::shell::every(Duration::from_secs(30), move || {
        if ON_SCREEN.load(Ordering::Relaxed) {
            check_actions(&c);
        }
    });
}

// ── Listening along ──

/// What a call's turn tells the server: nothing unless music is playing.
pub fn music_for_turn() -> Option<serde_json::Value> {
    music::for_turn(&lock(&MUSIC), prefs().songs)
}

pub fn music_now() -> Now {
    lock(&MUSIC).clone()
}

fn start_music(ctx: &Ctx) {
    if MUSIC_STARTED.swap(true, Ordering::Relaxed) {
        return;
    }
    let c = ctx.clone();
    std::thread::spawn(move || {
        let mut last_played: Option<Instant> = None;
        let mut denied: Vec<&str> = vec![];
        loop {
            if !ON_SCREEN.load(Ordering::Relaxed) || !CHILD_ON.load(Ordering::Relaxed) {
                tell(&c, Now::default());
                std::thread::sleep(music::QUICK);
                continue;
            }
            let songs = prefs().songs;
            let mut now = Now::default();
            for (bundle, _) in PLAYERS {
                if denied.contains(bundle) || !c.services.music.running(bundle) {
                    continue;
                }
                match c.services.music.ask(bundle, songs) {
                    Asked::Now(n) if n.playing => {
                        now = n;
                        break;
                    }
                    Asked::Refused => denied.push(bundle),
                    _ => {}
                }
            }
            if now.playing {
                last_played = Some(Instant::now());
            }
            tell(&c, music::tidy(&now, songs));
            std::thread::sleep(music::next_wait(last_played, Instant::now()));
        }
    });
}

fn tell(ctx: &Ctx, now: Now) {
    let changed = {
        let mut m = lock(&MUSIC);
        let changed = *m != now;
        *m = now.clone();
        changed
    };
    if changed {
        ctx.on_ui(move |ui, _| {
            ui.global::<TalkStore>().set_music(now.playing);
            crate::features::talk::music_changed(ui);
        });
    }
}

// ── Calendar & Reminders ──

/// "Monday 3 March at 14:00" (her Mac's own clock).
fn when(ms: i64, all_day: bool) -> String {
    match Local.timestamp_millis_opt(ms).single() {
        Some(t) if all_day => t.format("%A %-d %B").to_string(),
        Some(t) => t.format("%A %-d %B at %H:%M").to_string(),
        None => "an unknown time".into(),
    }
}

/// Turning it on asks macOS first (once for each), and only stays on if she lets Kith in to at least one.
fn set_share_calendar(ctx: &Ctx, on: bool) {
    let c = ctx.clone();
    ctx.background(
        move || {
            !on || {
                let a = c.services.calendar.request(Kind::Event);
                let b = c.services.calendar.request(Kind::Reminder);
                a == Access::Allowed || b == Access::Allowed
            }
        },
        move |_ui, ctx, allowed| {
            let on = on && allowed;
            save_prefs(|p| p.share_calendar = on);
            BAR.with(|b| {
                if let Some(b) = b.borrow().as_ref() {
                    b.share.set_checked(on);
                }
            });
            refresh_calendar_menu(ctx);
            if !allowed {
                let _ = rfd::MessageDialog::new().set_title("Calendar & Reminders").set_description(cal::NOT_ALLOWED).set_level(rfd::MessageLevel::Info).show();
            }
            sync_calendar(ctx);
        },
    );
}

fn toggle_source(ctx: &Ctx, kind: &str, id: &str) {
    let k = if kind == "cal" { Kind::Event } else { Kind::Reminder };
    let all: Vec<String> = ctx.services.calendar.sources(k).into_iter().map(|s| s.id).collect();
    save_prefs(|p| {
        let chosen = if k == Kind::Event { &mut p.share_calendars } else { &mut p.share_lists };
        *chosen = cal::toggle(chosen, &all, id);
    });
    refresh_calendar_menu(ctx);
    sync_calendar(ctx);
}

/// Rebuilds Kith › Choose What Pip Sees from her calendars and lists, and the "Pip sees" line.
fn refresh_calendar_menu(ctx: &Ctx) {
    if ctx.app == AppHint::Parent {
        return;
    }
    let c = ctx.clone();
    ctx.background(
        move || {
            let p = prefs();
            let cals = c.services.calendar.sources(Kind::Event);
            let lists = c.services.calendar.sources(Kind::Reminder);
            let cal_ok = c.services.calendar.access(Kind::Event) == Access::Allowed;
            let list_ok = c.services.calendar.access(Kind::Reminder) == Access::Allowed;
            let sees = cal::sees_line(
                p.share_calendar,
                cal_ok.then_some((cals.as_slice(), &p.share_calendars)),
                list_ok.then_some((lists.as_slice(), &p.share_lists)),
            );
            let tick = |all: &[cal::Source], chosen: &Chosen| all.iter().map(|s| (s.id.clone(), s.title.clone(), cal::is_chosen(chosen, &s.id))).collect::<Vec<_>>();
            (p.share_calendar, sees, tick(&cals, &p.share_calendars), tick(&lists, &p.share_lists))
        },
        |_ui, _ctx, (on, sees, cals, lists)| {
            BAR.with(|b| {
                if let Some(b) = b.borrow().as_ref() {
                    b.sees.set_text(&sees);
                    b.set_sources(on, &cals, &lists);
                }
            });
        },
    );
}

/// The coming week to the server while she shares (or the server forgets its copy).
fn sync_calendar(ctx: &Ctx) {
    if ctx.app == AppHint::Parent || ctx.session.client().is_none() || !CHILD_ON.load(Ordering::Relaxed) {
        return;
    }
    let p = prefs();
    let c = ctx.clone();
    std::thread::spawn(move || {
        let Some(client) = c.session.client() else { return };
        let r = if p.share_calendar && c.services.calendar.available() {
            let now = Local::now();
            let week = now.timestamp_millis() + cal::REMINDER_DAYS * 86_400_000;
            // Reminders from the start of today, so today's (even if the time has passed) are there.
            let today = now.date_naive().and_hms_opt(0, 0, 0).and_then(|d| Local.from_local_datetime(&d).earliest()).map_or(now.timestamp_millis(), |d| d.timestamp_millis());
            let snap = c.services.calendar.snapshot(now.timestamp_millis() - 3_600_000, today, week, &p.share_calendars, &p.share_lists);
            kith_core::api::mac::put_calendar(&client, &snap).map(|_| ())
        } else {
            kith_core::api::mac::clear_calendar(&client).map(|_| ())
        };
        // Offline for a moment: next time.
        let _ = r;
    });
}

/// Pip's requests to add things: each shown as the native prompt, and what she chose sent back.
fn check_actions(ctx: &Ctx) {
    if ACTIONS_BUSY.swap(true, Ordering::Relaxed) {
        return;
    }
    ctx.api(kith_core::api::mac::actions, |ui, ctx, r| {
        let list = r.unwrap_or_default();
        let sharing = prefs().share_calendar;
        let mut answers = vec![];
        for a in list {
            // The prompt every time; nothing is added without her yes. Off: it can't be added.
            if !sharing {
                answers.push((a, None));
                continue;
            }
            show_main(ui);
            let yes = ctx.services.calendar.ask(&cal::prompt_text(&a, when));
            answers.push((a, Some(yes)));
        }
        let c = ctx.clone();
        std::thread::spawn(move || {
            if let Some(client) = c.session.client() {
                for (a, yes) in answers {
                    let result = match yes {
                        None => Answer::Failed,
                        Some(false) => Answer::Declined,
                        Some(true) => match c.services.calendar.add(&a) {
                            Ok(()) => Answer::Added,
                            Err(_) => Answer::Failed,
                        },
                    };
                    let _ = kith_core::api::mac::answer(&client, a.id(), result);
                }
            }
            ACTIONS_BUSY.store(false, Ordering::Relaxed);
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn her_choices_survive_a_restart_and_a_bad_file() {
        let d = tempfile::tempdir().unwrap();
        load_prefs(d.path().to_path_buf());
        save_prefs(|p| {
            p.call_mode = "handsfree".into();
            p.share_lists = Some(vec!["a".into()]);
        });
        load_prefs(d.path().to_path_buf());
        assert_eq!(prefs().call_mode, "handsfree");
        assert_eq!(prefs().share_lists, Some(vec!["a".to_string()]));
        assert!(!prefs().songs, "song names are off to start with");
        std::fs::write(d.path().join("mac.json"), b"{nope").unwrap();
        load_prefs(d.path().to_path_buf());
        assert_eq!(prefs(), Prefs::default());
    }

    #[test]
    fn the_prompt_says_when_in_her_own_clock() {
        let a = cal::Action::Reminder { id: 1, title: "Bins".into(), due: None };
        assert_eq!(cal::prompt_text(&a, when), "“Bins” to your reminders.");
        assert!(when(0, true).contains("1970") || when(0, true).contains("January") || when(0, true).contains("December"));
    }
}
