//! Settings and its pages: Settings itself (usage, the desk's rules, the pages, this app's own
//! choices), What your grown-up can see (Shared), Google, Notifications, Connectors and skills.
//!
//! Screens: ui/screens/settings.slint, shared.slint, google.slint, notifications.slint,
//! connectors.slint. Routes: kith-core api/settings.rs, help.rs, google.rs, profile.rs.

use crate::features::shell;
use crate::runtime::Ctx;
use crate::{
    config, AppWindow, ConnCard, ConnPair, ConnectorsStore, GFile, GLine, GPending, GoogleStore, NotificationsStore, SettingsStore, SharedRow, SharedStore,
    ToolRow,
};
use chrono::{Datelike, Local, TimeZone};
use kith_core::api::{google, help, settings as api};
use kith_core::types::{AppState, Energy};
use serde_json::json;
use slint::{ComponentHandle, Model, ModelRc, VecModel};

// ── Time words (bits.tsx clock, when, dayLabel) ─────────────────────────────────────────────

const DAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

fn local(ts: f64) -> Option<chrono::DateTime<Local>> {
    Local.timestamp_millis_opt(ts as i64).single()
}

/// "9am", "2:30pm"
pub fn clock(ts: f64) -> String {
    let Some(d) = local(ts) else { return String::new() };
    let (h, m) = (chrono::Timelike::hour(&d), chrono::Timelike::minute(&d));
    let h12 = if h % 12 == 0 { 12 } else { h % 12 };
    let mm = if m == 0 { String::new() } else { format!(":{m:02}") };
    format!("{h12}{mm}{}", if h < 12 { "am" } else { "pm" })
}

/// "at 2pm" today, a weekday in the coming week, else "28 Nov".
pub fn when(ts: f64) -> String {
    let Some(d) = local(ts) else { return String::new() };
    let now = Local::now();
    if d.date_naive() == now.date_naive() {
        return format!("at {}", clock(ts));
    }
    let diff = ts - now.timestamp_millis() as f64;
    if diff > 0.0 && diff < 7.0 * 86_400_000.0 {
        return DAYS[d.weekday().num_days_from_sunday() as usize].into();
    }
    d.format("%-d %b").to_string()
}

/// "Today", "Yesterday", a weekday this week, else "Friday 28 November".
pub fn day_label(ts: f64) -> String {
    let Some(d) = local(ts) else { return String::new() };
    let now = Local::now();
    if d.date_naive() == now.date_naive() {
        return "Today".into();
    }
    if Some(d.date_naive()) == now.date_naive().pred_opt() {
        return "Yesterday".into();
    }
    if (now.timestamp_millis() as f64) - ts < 6.0 * 86_400_000.0 {
        return DAYS[d.weekday().num_days_from_sunday() as usize].into();
    }
    d.format("%A %-d %B").to_string()
}

/// "Fri 28 Nov, 14:30" (en-GB weekday short, day, month short, 24-hour time).
pub fn when_long(ts: f64) -> String {
    local(ts).map(|d| d.format("%a %-d %b, %H:%M").to_string()).unwrap_or_default()
}

fn weekday(ts: f64) -> &'static str {
    local(ts).map(|d| DAYS[d.weekday().num_days_from_sunday() as usize]).unwrap_or("Monday")
}

/// The usage words (bits.tsx energyWords / UsageLimits): (mode line, few-hour line, week line).
pub fn usage_words(e: &Energy) -> (String, String, String) {
    let hours = e.window_hours.unwrap_or(5.0);
    let mode = match e.mode.as_str() {
        "low" => {
            let back = e.full_back_at.map(|t| format!(" Full power is back {}.", when(t))).unwrap_or_default();
            format!("Low power: I can still chat, just a bit simpler.{back} “Grown-up?” always works.")
        }
        "resting" => "Resting: I’m out of energy for now. “Grown-up?” always works, even while I rest.".into(),
        _ => String::new(),
    };
    let win = match e.window_frees_at {
        Some(t) => format!("Chat energy for the last {hours} hours · starts freeing up at {}", local(t).map(|d| d.format("%H:%M").to_string()).unwrap_or_default()),
        None => format!("Chat energy for any {hours} hours · all free right now"),
    };
    let week = format!("Chat energy for the week · tops up {}", weekday(e.week_resets_at));
    (mode, win, week)
}

// ── Settings ───────────────────────────────────────────────────────────────────────────────

/// The shell's poll brought a new /api/state: Settings' usage bars.
pub fn from_state(ui: &AppWindow, st: &AppState) {
    let s = ui.global::<SettingsStore>();
    let e = &st.energy;
    let (mode, win, week) = usage_words(e);
    s.set_mode(e.mode.as_str().into());
    s.set_mode_line(mode.into());
    s.set_window_hours(e.window_hours.unwrap_or(5.0) as f32);
    s.set_window_percent(e.window_percent.unwrap_or(e.percent) as f32);
    s.set_window_sub(win.into());
    s.set_week_percent(e.week_percent.unwrap_or(e.percent) as f32);
    s.set_week_sub(week.into());
    if !s.get_loaded() {
        s.set_desk_percent(st.desk.percent as f32);
    }
}

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let s = ui.global::<SettingsStore>();
    s.set_updater(config::update_key().is_some());
    let dir = config::dir(crate::bundle_id(ctx.app));
    s.set_install_on_quit(config::load_from(&dir).install_on_quit);
    let c = ctx.clone();
    s.on_set_install_on_quit(move |on| {
        let dir = config::dir(crate::bundle_id(c.app));
        let mut saved = config::load_from(&dir);
        saved.install_on_quit = on;
        if let Err(e) = config::save_to(&dir, &saved)
            && let Some(ui) = c.ui.upgrade()
        {
            shell::toast(&ui, &format!("Couldn’t save that ({e})."), true);
        }
    });

    wire_google(ui, ctx);

    let n = ui.global::<NotificationsStore>();
    let c = ctx.clone();
    n.on_set_kind(move |kind, on| {
        let Some(me) = c.session.me() else { return };
        let mut next = me.profile.notifications.clone();
        match kind.as_str() {
            "checkins" => next.checkins = on,
            "reminders" => next.reminders = on,
            _ => next.desk_ready = on,
        }
        let body = json!({ "notifications": next });
        c.api(move |cl| kith_core::api::profile::put_profile(cl, &body), |ui, ctx, r| match r {
            Ok(p) => {
                if let Some(mut m) = ctx.session.me() {
                    m.profile = p;
                    ctx.session.set_me(Some(m));
                }
            }
            Err(e) => shell::show_error(ui, &e),
        });
    });
    let c = ctx.clone();
    n.on_test(move || {
        c.api(api::push_test, |ui, _ctx, r| {
            let msg = match r {
                // The Mac app picks it up from the server within half a minute.
                Ok(_) => "Sent! It’ll pop up within half a minute.".to_string(),
                Err(e) => e.message,
            };
            ui.global::<NotificationsStore>().set_msg(msg.into());
        });
    });
}

pub fn signed_in(ui: &AppWindow, _ctx: &Ctx, me: &kith_core::types::Me) {
    let s = ui.global::<SettingsStore>();
    s.set_loaded(false);
    let quiet = format!("{}–{}", me.quiet_hours.start, me.quiet_hours.end);
    ui.global::<SharedStore>().set_quiet(quiet.as_str().into());
    ui.global::<NotificationsStore>().set_quiet(quiet.as_str().into());
}

/// A section came into view: load what it shows.
pub fn shown(ui: &AppWindow, ctx: &Ctx, id: &str) {
    match id {
        "settings" => {
            if let Some(st) = shell::last_state() {
                from_state(ui, &st);
            }
            ctx.api(kith_core::api::profile::desk_today, |ui, _ctx, r| {
                if let Ok(t) = r {
                    let s = ui.global::<SettingsStore>();
                    s.set_desk_percent(t.budget.percent as f32);
                    s.set_loaded(true);
                }
            });
        }
        "shared" => load_shared(ctx),
        "google" => load_google(ctx),
        "notifications" => {
            let n = ui.global::<NotificationsStore>();
            n.set_msg("".into());
            if let Some(me) = ctx.session.me() {
                n.set_checkins(me.profile.notifications.checkins);
                n.set_reminders(me.profile.notifications.reminders);
                n.set_desk_ready(me.profile.notifications.desk_ready);
            }
        }
        "connectors" => load_connectors(ctx),
        _ => {}
    }
}

// ── What your grown-up can see ─────────────────────────────────────────────────────────────

pub fn report_status_words(status: &str, name: &str) -> String {
    match status {
        "awaiting_reply" | "pending" | "queued" => "waiting to be sent".into(),
        "sending" => "being sent".into(),
        "delivered" | "sent" => "sent".into(),
        "child_not_told" => format!("sent — {name} may not have told you first, sorry"),
        "failed" => "couldn’t be sent yet".into(),
        s => s.replace('_', " "),
    }
}

fn load_shared(ctx: &Ctx) {
    ctx.api(help::transparency, |ui, ctx, r| {
        let Ok(t) = r else { return };
        let name = ctx.session.me().map(|m| m.profile.name).filter(|n| !n.is_empty()).unwrap_or_else(|| "Pip".into());
        let s = ui.global::<SharedStore>();
        s.set_summary(t.summaries.first().map(|x| x.text.clone()).unwrap_or_default().into());
        let reports: Vec<SharedRow> = t
            .reports
            .iter()
            .map(|r| SharedRow {
                level: r.level.as_str().into(),
                level_words: (match r.level.as_str() {
                    "now" => "right now",
                    "today" => "today",
                    "fyi" => "just so you know",
                    o => o,
                })
                .into(),
                when: format!("{} {} · {}", day_label(r.ts), when(r.ts), report_status_words(&r.status, &name)).into(),
                text: r.parent_text.as_str().into(),
            })
            .collect();
        s.set_reports(ModelRc::new(VecModel::from(reports)));
        let tools: Vec<ToolRow> = t
            .tool_log
            .iter()
            .take(20)
            .map(|l| ToolRow { ok: l.ok != 0, connection: l.connection.as_str().into(), tool: l.tool.replace('_', " ").into(), when: when(l.ts).into() })
            .collect();
        s.set_tools(ModelRc::new(VecModel::from(tools)));
        s.set_retention(if t.retention_days > 0 { t.retention_days as i32 } else { 30 });
        s.set_loaded(true);
    });
}

// ── Google ─────────────────────────────────────────────────────────────────────────────────

fn load_google(ctx: &Ctx) {
    ctx.api(google::status, |ui, _ctx, r| {
        let g = ui.global::<GoogleStore>();
        match r {
            Ok(s) => {
                g.set_configured(s.configured);
                g.set_connected(s.connected);
                g.set_email(s.email.into());
                g.set_enabled(s.enabled);
                g.set_reconnect(s.reconnect);
                g.set_picker(s.picker);
                g.set_edit(s.features.edit);
                g.set_calendar(s.features.calendar);
                g.set_tasks(s.features.tasks);
                g.set_shared_with(s.shared_with.into());
                g.set_loaded(true);
            }
            Err(e) => g.set_msg(e.message.into()),
        }
    });
    ctx.api(google::files, |ui, ctx, r| {
        let Ok(files) = r else { return };
        let name = ctx.session.me().map(|m| m.profile.name).unwrap_or_else(|| "Pip".into());
        let rows: Vec<GFile> = files
            .iter()
            .map(|f| GFile {
                id: f.id.as_str().into(),
                name: f.name.as_str().into(),
                about: format!("{} · {}", google::kind_name(&f.mime), if f.source == "picked" { "you picked it".to_string() } else { format!("{name} made it") }).into(),
                coursework: f.coursework != 0,
            })
            .collect();
        ui.global::<GoogleStore>().set_files(ModelRc::new(VecModel::from(rows)));
    });
    ctx.api(google::pending, |ui, _ctx, r| {
        let Ok(p) = r else { return };
        let rows: Vec<GPending> = p
            .iter()
            .map(|p| GPending {
                id: p.id as i32,
                icon: (match p.kind.as_str() {
                    "calendar" => "calendar",
                    "tasks" => "check",
                    _ => "note",
                })
                .into(),
                title: p.title.as_str().into(),
                lines: ModelRc::new(VecModel::from(p.lines.iter().map(|l| GLine { op: l.op.as_str().into(), text: l.text.as_str().into() }).collect::<Vec<_>>())),
                state: (if p.status == "pending" { "ask" } else { "done" }).into(),
                said: (if p.status == "applied" { p.result.as_str() } else { "" }).into(),
            })
            .collect();
        ui.global::<GoogleStore>().set_pending(ModelRc::new(VecModel::from(rows)));
    });
}

fn set_pending(ui: &AppWindow, id: i32, state: &str, said: &str) {
    let model = ui.global::<GoogleStore>().get_pending();
    for i in 0..model.row_count() {
        if let Some(mut p) = model.row_data(i)
            && p.id == id
        {
            p.state = state.into();
            p.said = said.into();
            model.set_row_data(i, p);
        }
    }
}

fn wire_google(ui: &AppWindow, ctx: &Ctx) {
    let g = ui.global::<GoogleStore>();
    let c = ctx.clone();
    g.on_connect(move || {
        c.api(google::connect, |ui, ctx, r| {
            let g = ui.global::<GoogleStore>();
            match r {
                Ok(url) => {
                    if ctx.services.desktop.open_url(&url) {
                        g.set_notice("Finish connecting in your browser, then come back here.".into());
                    } else {
                        g.set_msg("That link can’t be opened.".into());
                    }
                }
                Err(e) => g.set_msg(e.message.into()),
            }
        });
    });
    let c = ctx.clone();
    g.on_disconnect(move || {
        c.api(google::disconnect, |ui, ctx, r| match r {
            Ok(_) => {
                ui.global::<GoogleStore>().set_notice("".into());
                load_google(ctx);
            }
            Err(e) => shell::show_error(ui, &e),
        });
    });
    // Google's file picker is Google's own web page, so it opens in the browser (the web app's
    // Google page, where picking works); the list here catches up when she comes back.
    let c = ctx.clone();
    g.on_pick(move |_coursework| {
        if let Some(server) = c.session.server() {
            c.services.desktop.open_url(&format!("{server}/google"));
        }
        if let Some(ui) = c.ui.upgrade() {
            ui.global::<GoogleStore>().set_notice("Pick the file in your browser, then come back here.".into());
        }
    });
    let c = ctx.clone();
    g.on_coursework(move |id, on| {
        let id = id.to_string();
        c.api(move |cl| google::set_coursework(cl, &id, on), |ui, ctx, r| match r {
            Ok(_) => load_google(ctx),
            Err(e) => ui.global::<GoogleStore>().set_msg(e.message.into()),
        });
    });
    let c = ctx.clone();
    g.on_act(move |id, what| {
        if let Some(ui) = c.ui.upgrade() {
            set_pending(&ui, id, "busy", "");
        }
        let apply = what == "apply";
        let w = what.to_string();
        c.api(move |cl| google::act(cl, id as i64, &w), move |ui, _ctx, r| {
            let said = match r {
                Ok(v) if apply => v.get("message").and_then(|m| m.as_str()).unwrap_or("").to_string(),
                Ok(_) => "Okay, nothing changed.".into(),
                Err(e) if apply => e.message,
                Err(_) => "Okay, nothing changed.".into(),
            };
            set_pending(ui, id, "done", &said);
        });
    });
}

// ── Connectors and skills ──────────────────────────────────────────────────────────────────

fn conn_icon(kind: &str) -> &'static str {
    match kind {
        "kin" => "calendar",
        "mcp" => "sparkle",
        "jellyfin" => "music",
        "calculator" => "note",
        "dictionary" => "stories",
        "web" => "compass",
        "google-drive" => "cloud",
        _ => "home",
    }
}

/// What a connector lets Pip do (Connectors.tsx WHAT).
pub fn conn_what(kind: &str, n: &str, act: bool) -> String {
    match kind {
        "home-assistant" if act => format!("{n} can check and change the things in your room that you asked about (like your lights)."),
        "home-assistant" => format!("{n} can check the things in your room, but not change them."),
        "kin" => format!("{n} can look at the family calendar, chores and reminders."),
        "mcp" if act => format!("{n} can use this service’s tools listed below."),
        "mcp" => format!("{n} can look things up with this service’s tools listed below."),
        "jellyfin" if act => format!("{n} can find films and music, and make you playlists."),
        "jellyfin" => format!("{n} can find films and music for you."),
        "calculator" => format!("{n} can do exact maths."),
        "dictionary" => format!("{n} can look up what words mean."),
        "web" => format!("{n} can read the websites listed here."),
        "google-drive" => format!("{n} can save what it makes to the Kith folder in your Google Drive."),
        _ => format!("{n} can use this."),
    }
}

fn pairs(cards: Vec<ConnCard>) -> ModelRc<ConnPair> {
    let mut out = Vec::new();
    let mut it = cards.into_iter();
    while let Some(a) = it.next() {
        let b = it.next();
        out.push(ConnPair { has_b: b.is_some(), a, b: b.unwrap_or_default() });
    }
    ModelRc::new(VecModel::from(out))
}

fn load_connectors(ctx: &Ctx) {
    ctx.api(api::connectors, |ui, ctx, r| {
        let n = ctx.session.me().map(|m| m.profile.name).unwrap_or_else(|| "Pip".into());
        let list = r.unwrap_or_default();
        let cards: Vec<ConnCard> = list
            .iter()
            .map(|c| ConnCard {
                icon: conn_icon(&c.kind).into(),
                name: c.name.as_str().into(),
                act: c.level == "act",
                what: conn_what(&c.kind, &n, c.level == "act").into(),
                tools: ModelRc::new(VecModel::from(c.tools.iter().map(|t| t.replace('_', " ").into()).collect::<Vec<slint::SharedString>>())),
                command: "".into(),
            })
            .collect();
        let s = ui.global::<ConnectorsStore>();
        s.set_connectors(pairs(cards));
        s.set_loaded(true);
    });
    ctx.api(api::skills, |ui, _ctx, r| {
        let Ok(list) = r else { return };
        let s = ui.global::<ConnectorsStore>();
        s.set_example(list.iter().find_map(|k| k.command.clone()).unwrap_or_else(|| "quiz".into()).into());
        s.set_has_skills(!list.is_empty());
        let cards: Vec<ConnCard> = list
            .iter()
            .map(|k| ConnCard { icon: "bulb".into(), name: k.name.as_str().into(), act: false, what: k.description.as_str().into(), tools: ModelRc::default(), command: k.command.clone().unwrap_or_default().into() })
            .collect();
        s.set_skills(pairs(cards));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clock_words_match_the_web() {
        let t = Local.with_ymd_and_hms(2026, 11, 28, 9, 0, 0).unwrap().timestamp_millis() as f64;
        assert_eq!(clock(t), "9am");
        let t = Local.with_ymd_and_hms(2026, 11, 28, 14, 5, 0).unwrap().timestamp_millis() as f64;
        assert_eq!(clock(t), "2:05pm");
        assert_eq!(when_long(t), "Sat 28 Nov, 14:05");
    }

    #[test]
    fn usage_words_when_resting_and_free() {
        let e = Energy { mode: "resting".into(), ..Default::default() };
        let (mode, win, week) = usage_words(&e);
        assert!(mode.starts_with("Resting: "));
        assert_eq!(win, "Chat energy for any 5 hours · all free right now");
        assert!(week.starts_with("Chat energy for the week · tops up "));
    }

    #[test]
    fn connector_words() {
        assert_eq!(conn_what("home-assistant", "Pip", false), "Pip can check the things in your room, but not change them.");
        assert_eq!(conn_what("new-thing", "Pip", true), "Pip can use this.");
        assert_eq!(report_status_words("child_not_told", "Pip"), "sent — Pip may not have told you first, sorry");
    }
}
