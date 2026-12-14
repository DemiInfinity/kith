//! Kith Parent: the grown-up's view (client/src/screens/Parent.tsx, ParentConnectors.tsx,
//! ParentRegistry.tsx, ParentSkills.tsx, components/AppUpdates.tsx).
//!
//! Screens: ui/screens/parent*.slint (ParentStore). Routes and shapes: kith-core api/parent.rs.
//!
//! - **Overview** polls every 30 seconds (money, set-up checks, tiles, storage, reports, the weekly
//!   summary, where it went, the tools Pip used). The test chat is private and never sees her chats.
//! - **Settings** and **Connectors** are one form, like the web's SettingsForm: it starts from the
//!   latest settings each time either tab opens, and Save sends only the top-level settings that
//!   changed (so two tabs or two devices can't overwrite each other). Leaving with unsaved changes
//!   asks first.
//! - Every web `confirm()` is the confirm sheet (`confirm`).
//! - App updates upload a signed build picked with the Mac's file panel (`BuildPicker`).
//!
//! Nothing from the child's chats is shown beyond what the web shows the parent: reports, the
//! weekly summary, language topics, the tool log and the last briefing (built from settings).

use crate::runtime::Ctx;
use kith_core::api::browser;
use crate::PBrowserRule;
use crate::{
    AppWindow, PBeat, PBudgetBox, PCatItem, PCheckItem, PConn, PDiskInfo, PForm, PHelpline, PLangAsk, PLangItem, PPerson, PRegItem, PReportItem, PReviewRow, PSkillItem, PSpendItem,
    PSummaryItem, PTestMsg, PTileItem, PToolItem, PToolLogItem, PUpApp, PUpVersion, PVoiceRow, ParentStore, ShellStore,
};
use kith_core::api::parent::{self as p, Connection, Settings};
use kith_core::types::{AppHint, Helpline, Me};
use slint::{ComponentHandle, Model, ModelRc, SharedString, VecModel};
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::PathBuf;
use std::rc::Rc;
use std::time::Duration;

mod photos;

/// Picks a file with the Mac's open panel (a trait so tests and other platforms can swap it).
pub trait BuildPicker {
    fn pick(&self, title: &str, extensions: &[&str]) -> Option<PathBuf>;
}

/// The native open panel (rfd → NSOpenPanel), run on the UI thread.
pub struct RfdPicker;
impl BuildPicker for RfdPicker {
    fn pick(&self, title: &str, extensions: &[&str]) -> Option<PathBuf> {
        let mut d = rfd::FileDialog::new().set_title(title);
        if !extensions.is_empty() {
            d = d.add_filter(title, extensions);
        }
        d.pick_file()
    }
}

#[derive(Default, Clone)]
struct ConnUi {
    open: bool,
    advanced: bool,
    token_draft: String,
    token_msg: String,
    busy: bool,
    msg: String,
    insp: Option<p::Inspection>,
    insp_error: String,
    pick: BTreeSet<String>,
}

#[derive(Default)]
struct St {
    bands: Option<browser::Bands>,
    me_pip: String,
    overview: Option<p::Overview>,
    transparency: Option<p::Transparency>,
    disk: Option<p::DiskUsage>,
    // The form (Settings and Connectors)
    form_ready: bool,
    base: Settings,
    cur: Settings,
    braw: Vec<String>,
    built_in: String,
    voices: Vec<p::VoiceRow>,
    conn_ui: HashMap<String, ConnUi>,
    catalogue: p::Catalogue,
    status: BTreeMap<String, p::ConnStatus>,
    google: Option<p::GoogleSetup>,
    // Registry
    reg: Vec<p::RegistryResult>,
    reg_next: Option<(String, String)>,
    reg_left: i64,
    // Test chat
    test: Vec<(p::TestTurn, String)>,
    test_busy: bool,
    // Languages, skills, updates
    langs: p::ParentLangs,
    skills: p::Skills,
    updates: p::UpdatesOverview,
    up_file: Option<PathBuf>,
    up_sig: Option<PathBuf>,
}

type Then = Box<dyn FnOnce(&AppWindow, &Ctx)>;

thread_local! {
    static ST: RefCell<St> = RefCell::new(St::default());
    static CONFIRM: RefCell<Option<Then>> = RefCell::new(None);
    static COLS: RefCell<Vec<Rc<VecModel<PConn>>>> = const { RefCell::new(Vec::new()) };
}

fn st<R>(f: impl FnOnce(&mut St) -> R) -> R {
    ST.with(|s| f(&mut s.borrow_mut()))
}

fn model<T: Clone + 'static>(v: Vec<T>) -> ModelRc<T> {
    ModelRc::new(VecModel::from(v))
}

fn ss(s: impl AsRef<str>) -> SharedString {
    s.as_ref().into()
}

// ── Times as the web shows them (components/bits.tsx) ────────────────────────────────────────

const DAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

fn local(ts: f64) -> Option<chrono::DateTime<chrono::Local>> {
    use chrono::TimeZone;
    chrono::Local.timestamp_millis_opt(ts as i64).single()
}

/// "3pm", "3:05pm"
pub fn clock(ts: f64) -> String {
    use chrono::Timelike;
    let Some(d) = local(ts) else { return String::new() };
    let (h, m) = (d.hour(), d.minute());
    let h12 = if h % 12 == 0 { 12 } else { h % 12 };
    format!("{h12}{}{}", if m > 0 { format!(":{m:02}") } else { String::new() }, if h < 12 { "am" } else { "pm" })
}

/// "at 3pm" today, a weekday soon, else "5 Nov".
pub fn when(ts: f64) -> String {
    use chrono::Datelike;
    let (Some(d), now) = (local(ts), chrono::Local::now()) else { return String::new() };
    if d.date_naive() == now.date_naive() {
        return format!("at {}", clock(ts));
    }
    let now_ms = now.timestamp_millis() as f64;
    if ts > now_ms && ts - now_ms < 7.0 * 86_400_000.0 {
        return DAYS[d.weekday().num_days_from_sunday() as usize].into();
    }
    d.format("%-d %b").to_string()
}

/// "Today", "Yesterday", a weekday this week, else "Monday 3 November".
pub fn day_label(ts: f64) -> String {
    use chrono::Datelike;
    let (Some(d), now) = (local(ts), chrono::Local::now()) else { return String::new() };
    if d.date_naive() == now.date_naive() {
        return "Today".into();
    }
    if now.date_naive().pred_opt() == Some(d.date_naive()) {
        return "Yesterday".into();
    }
    if (now.timestamp_millis() as f64) - ts < 6.0 * 86_400_000.0 {
        return DAYS[d.weekday().num_days_from_sunday() as usize].into();
    }
    d.format("%A %-d %B").to_string()
}

fn pct(a: f64, b: f64) -> f32 {
    (a / b.max(1.0) * 100.0).min(100.0) as f32
}

fn child(st: &St) -> String {
    p::child_or(st.overview.as_ref().map(|o| o.child_name.as_str()).unwrap_or(""))
}

fn pip(st: &St) -> String {
    let n = st.overview.as_ref().map(|o| o.companion.name.clone()).unwrap_or_default();
    if !n.is_empty() {
        n
    } else if !st.me_pip.is_empty() {
        st.me_pip.clone()
    } else {
        "Pip".into()
    }
}

// ── The confirm sheet ─────────────────────────────────────────────────────────────────────────

fn confirm(ui: &AppWindow, text: &str, then: impl FnOnce(&AppWindow, &Ctx) + 'static) {
    CONFIRM.with(|c| *c.borrow_mut() = Some(Box::new(then)));
    let ps = ui.global::<ParentStore>();
    ps.set_confirm_text(text.into());
    ps.set_confirm_open(true);
}

// ── Navigation (called by the shell) ──────────────────────────────────────────────────────────

fn form_tab(id: &str) -> bool {
    id == "parent-settings" || id == "parent-connectors"
}

/// Whether the shell may leave the current section for `id`; asks first if Settings or Connectors
/// has unsaved changes (and then navigates by itself).
pub fn may_leave(ui: &AppWindow, _ctx: &Ctx, id: &str) -> bool {
    let current = ui.global::<ShellStore>().get_section().to_string();
    if current == id || !form_tab(&current) || !ui.global::<ParentStore>().get_dirty() {
        return true;
    }
    let to = id.to_string();
    confirm(ui, "You have unsaved changes on this tab. Leave without saving them?", move |ui, ctx| {
        ui.global::<ParentStore>().set_dirty(false);
        crate::features::shell::navigate(ui, ctx, &to);
    });
    false
}

/// A section came into view.
pub fn shown(ui: &AppWindow, ctx: &Ctx, id: &str) {
    if id != "parent-settings" {
        clear_reviews(ui);
    }
    match id {
        "parent" => {
            load(ctx);
            load_langs(ctx);
        }
        "parent-reports" => load(ctx),
        "parent-settings" | "parent-connectors" => {
            st(|s| s.form_ready = false);
            ui.global::<ParentStore>().set_save_msg("".into());
            init_form(ui);
            if id == "parent-settings" {
                load_settings_extras(ctx);
                photos::load_remarks(ctx);
            } else {
                load_connector_extras(ctx);
            }
        }
        "parent-skills" => load_skills(ctx),
        _ => {}
    }
}

// ── Loading ───────────────────────────────────────────────────────────────────────────────────

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    wire_shared(ui, ctx);
    wire_overview(ui, ctx);
    wire_form(ui, ctx);
    wire_settings_cards(ui, ctx);
    wire_connectors(ui, ctx);
    wire_skills(ui, ctx);
    wire_updates(ui, ctx);
    photos::wire(ui, ctx);
}

pub fn signed_in(ui: &AppWindow, ctx: &Ctx, me: &Me) {
    if me.role != AppHint::Parent {
        return;
    }
    st(|s| {
        *s = St::default();
        s.me_pip = me.profile.name.clone();
    });
    let ps = ui.global::<ParentStore>();
    ps.set_loaded(false);
    photos::reset(ui);
    ps.set_pip_name(ss(if me.profile.name.is_empty() { "Pip" } else { &me.profile.name }));
    ps.set_look(ss(&me.profile.look));
    ps.set_test_msgs(model(vec![]));
    ps.set_editing(-1);
    ps.set_up_app_labels(model(p::UPLOAD_APPS.iter().map(|a| ss(a.1)).collect()));
    ps.set_up_app_values(model(p::UPLOAD_APPS.iter().map(|a| ss(a.0)).collect()));
    load(ctx);
    load_langs(ctx);
    let c = ctx.clone();
    crate::features::shell::every(Duration::from_secs(30), move || load(&c));
}

/// The overview, what's been shared and the disk (the web's 30-second poll).
fn load(ctx: &Ctx) {
    ctx.api(p::overview, |ui, ctx, r| match r {
        Ok(o) => {
            st(|s| s.overview = Some(o));
            render_overview(ui);
            if !st(|s| s.form_ready) {
                init_form(ui);
            }
            let _ = ctx;
        }
        Err(e) => crate::features::shell::show_error(ui, &e),
    });
    ctx.api(p::transparency, |ui, _, r| {
        if let Ok(t) = r {
            st(|s| s.transparency = Some(t));
            render_overview(ui);
        }
    });
    load_disk(ctx);
    photos::load(ctx);
}

fn load_disk(ctx: &Ctx) {
    ctx.api(p::disk, |ui, _, r| {
        if let Ok(d) = r {
            st(|s| s.disk = Some(d));
            render_disk(ui);
        }
    });
}

// ── Overview ──────────────────────────────────────────────────────────────────────────────────

fn power_word(mode: &str) -> &'static str {
    match mode {
        "full" => "Full power",
        "low" => "Low power",
        _ => "Resting",
    }
}

fn render_overview(ui: &AppWindow) {
    let ps = ui.global::<ParentStore>();
    st(|s| {
        let pipn = pip(s);
        let cname = child(s);
        ps.set_pip_name(ss(&pipn));
        ps.set_child_name(ss(&cname));
        if let Some(o) = &s.overview {
            ps.set_loaded(true);
            if !o.companion.look.is_empty() {
                ps.set_look(ss(&o.companion.look));
            }
            let mode = if o.energy.mode.is_empty() { "full" } else { o.energy.mode.as_str() };
            ps.set_mode(ss(mode));
            ps.set_power(ss(format!("{} · {}%", power_word(mode), p::num(o.energy.percent))));
            ps.set_api_ready(o.status.api_ready);
            ps.set_month(ss(p::usd(o.energy.usd.month)));
            ps.set_hard_stop(ss(p::usd(o.budgets.hard_stop_usd)));
            let hs = o.budgets.hard_stop_usd.max(0.01);
            ps.set_month_pct((o.energy.usd.month / hs * 100.0).min(100.0) as f32);
            ps.set_proj_pct((o.projection / hs * 100.0).min(100.0) as f32);
            ps.set_projection(ss(p::usd(o.projection)));
            ps.set_checks(model(p::checks(o).into_iter().map(|(ok, l, d)| PCheckItem { ok, label: ss(l), detail: ss(d) }).collect()));
            let tile = |glyph: &str, label: String, v: f64, cap: f64, sub: String| PTileItem {
                glyph: ss(glyph),
                label: ss(label),
                value: ss(p::usd(v)),
                cap: ss(format!("of {}", p::usd(cap))),
                pct: if cap > 0.0 { (v / cap * 100.0).min(100.0) as f32 } else { 0.0 },
                sub: ss(sub),
                sky: false,
            };
            let lp = &o.low_power;
            let tiles = vec![
                tile("💬", "Chat this week".into(), o.energy.usd.week, o.split.chat_week, format!("{cname} sees {}, {}%", power_word(mode), p::num(o.energy.percent))),
                tile("🕐", format!("Last {} hours", p::num(o.budgets.window_hours)), o.energy.usd.window, o.energy.usd.window_allowance, "incl. rollover from quieter windows".into()),
                tile("🖥️", "Desk this week".into(), o.desk.usd.week, o.split.desk_week, format!("{} today · {} a day", p::usd(o.desk.usd.today), p::usd(o.split.desk_daily))),
                PTileItem {
                    glyph: ss("🔋"),
                    label: ss("Low power"),
                    value: ss(format!("{}%", (lp.week.share * 100.0).round())),
                    cap: ss("of turns this week"),
                    pct: (lp.week.share * 100.0).round() as f32,
                    sub: ss(format!("{}% this month ({} turns)", (lp.month.share * 100.0).round(), p::num(lp.month.turns))),
                    sky: true,
                },
            ];
            ps.set_tiles(model(tiles));
            ps.set_spend(model(
                o.spend.month.iter().map(|r| PSpendItem { kind: ss(&r.kind), bucket: ss(&r.bucket), calls: ss(p::num(r.calls)), cost: ss(p::usd(r.usd)) }).collect(),
            ));
        }
        if let Some(t) = &s.transparency {
            ps.set_transparency_loaded(true);
            ps.set_now_reports(t.reports.iter().filter(|r| r.level == "now").count() as i32);
            ps.set_reports(model(
                t.reports
                    .iter()
                    .map(|r| PReportItem {
                        level: ss(&r.level),
                        words: ss(p::level_words(&r.level)),
                        text: ss(&r.parent_text),
                        when: ss(format!("{}, {} · {}", day_label(r.ts), clock(r.ts), p::status_words(&r.status))),
                    })
                    .collect(),
            ));
            ps.set_summaries(model(t.summaries.iter().map(|x| PSummaryItem { week: ss(&x.week_start), text: ss(&x.text) }).collect()));
            ps.set_tool_log(model(
                t.tool_log
                    .iter()
                    .take(50)
                    .map(|l| PToolLogItem {
                        when: ss(when(l.ts)),
                        connection: ss(&l.connection),
                        tool: ss(&l.tool),
                        level: ss(&l.level),
                        ok: ss(if l.ok != 0.0 { "ok" } else { "failed" }),
                        result: ss(&l.result),
                    })
                    .collect(),
            ));
        }
    });
}

fn disk_info(u: &p::DiskUsage) -> PDiskInfo {
    let line = format!(
        "Kith’s data {}{}. Trash goes after {} days.",
        p::gb(u.data),
        match &u.desk {
            Some(d) => format!(" · desk files {} · trash {} · browser data {}", p::gb(d.items), p::gb(d.trash), p::gb(d.browser)),
            None => " · desk not reachable right now".into(),
        },
        p::num(u.keep_days)
    );
    let warn = if u.over_total || u.over_desk {
        format!(
            "{}, so new desk work waits. Delete things on the desk, or raise the limit below.",
            if u.over_desk { "The desk’s files have reached their limit" } else { "Kith has reached its disk budget" }
        )
    } else {
        String::new()
    };
    PDiskInfo {
        total: ss(p::gb(u.total)),
        cap: ss(p::gb(u.total_cap)),
        total_pct: pct(u.total, u.total_cap),
        over_total: u.over_total,
        has_desk: u.desk.is_some(),
        desk: ss(u.desk.as_ref().map(|d| format!("{} of {}", p::gb(d.items), p::gb(u.desk_cap))).unwrap_or_default()),
        desk_pct: u.desk.as_ref().map(|d| pct(d.items, u.desk_cap)).unwrap_or(0.0),
        over_desk: u.over_desk,
        line: ss(line),
        warn: ss(warn),
    }
}

fn render_disk(ui: &AppWindow) {
    let ps = ui.global::<ParentStore>();
    st(|s| {
        if let Some(d) = &s.disk {
            ps.set_disk(disk_info(d));
            ps.set_has_disk(true);
        }
    });
}

fn render_test(ui: &AppWindow) {
    let ps = ui.global::<ParentStore>();
    st(|s| {
        ps.set_test_msgs(model(
            s.test.iter().map(|(t, meta)| PTestMsg { mine: t.role == "parent", rows: crate::md::rows(&t.text), plain: ss(&t.text), meta: ss(meta) }).collect(),
        ));
        ps.set_test_busy(s.test_busy);
    });
    ps.set_test_tick(ps.get_test_tick() + 1);
    let w = ui.as_weak();
    slint::Timer::single_shot(Duration::from_millis(60), move || {
        if let Some(ui) = w.upgrade() {
            let ps = ui.global::<ParentStore>();
            ps.set_test_tick(ps.get_test_tick() + 1);
        }
    });
}

fn go_add_key(ui: &AppWindow, ctx: &Ctx) {
    crate::features::shell::navigate(ui, ctx, "parent-settings");
    let ps = ui.global::<ParentStore>();
    ps.set_jump("set-claude".into());
    ps.set_jump_tick(ps.get_jump_tick() + 1);
}

fn wire_shared(ui: &AppWindow, ctx: &Ctx) {
    let ps = ui.global::<ParentStore>();
    let c = ctx.clone();
    ps.on_confirm_yes(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        ui.global::<ParentStore>().set_confirm_open(false);
        if let Some(f) = CONFIRM.with(|x| x.borrow_mut().take()) {
            f(&ui, &c);
        }
    });
    let w = ui.as_weak();
    ps.on_confirm_no(move || {
        CONFIRM.with(|x| x.borrow_mut().take());
        if let Some(ui) = w.upgrade() {
            ui.global::<ParentStore>().set_confirm_open(false);
        }
    });
    let c = ctx.clone();
    ps.on_add_key(move || {
        if let Some(ui) = c.ui.upgrade() {
            go_add_key(&ui, &c);
        }
    });
    let c = ctx.clone();
    ps.on_open_link(move |u| {
        if !c.services.desktop.open_url(&u)
            && let Some(ui) = c.ui.upgrade()
        {
            crate::features::shell::toast(&ui, "That link can’t be opened.", true);
        }
    });
    let c = ctx.clone();
    ps.on_copy(move |v| {
        c.services.desktop.copy_text(&v);
        let Some(ui) = c.ui.upgrade() else { return };
        ui.global::<ParentStore>().set_copied(v.clone());
        let w = ui.as_weak();
        slint::Timer::single_shot(Duration::from_millis(1500), move || {
            if let Some(ui) = w.upgrade() {
                ui.global::<ParentStore>().set_copied("".into());
            }
        });
    });
}

fn wire_overview(ui: &AppWindow, ctx: &Ctx) {
    let ps = ui.global::<ParentStore>();
    let c = ctx.clone();
    ps.on_send_test_report(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        ui.global::<ParentStore>().set_test_report_msg("Sending…".into());
        c.api(p::test_report, |ui, _, r| {
            let m = match r {
                Ok(true) => "Delivered.".to_string(),
                Ok(false) => "It didn’t get through: check the reporter settings.".to_string(),
                Err(e) => e.message,
            };
            ui.global::<ParentStore>().set_test_report_msg(ss(m));
        });
    });
    // Try a chat
    let c = ctx.clone();
    ps.on_test_send(move |t| {
        let Some(ui) = c.ui.upgrade() else { return };
        let body = t.trim().to_string();
        if body.is_empty() || st(|s| s.test_busy) {
            return;
        }
        let ps = ui.global::<ParentStore>();
        ps.set_test_draft("".into());
        ps.set_test_error("".into());
        let history: Vec<p::TestTurn> = st(|s| {
            let h = s.test.iter().map(|(t, _)| t.clone()).collect();
            s.test.push((p::TestTurn { role: "parent".into(), text: body.clone() }, String::new()));
            s.test_busy = true;
            h
        });
        render_test(&ui);
        c.api(move |cl| p::test_chat(cl, &body, &history), |ui, _, r| {
            match r {
                Ok(rep) => st(|s| s.test.push((p::TestTurn { role: "companion".into(), text: rep.reply.clone() }, rep.meta()))),
                Err(e) => ui.global::<ParentStore>().set_test_error(ss(e.message)),
            }
            st(|s| s.test_busy = false);
            render_test(ui);
        });
    });
    let w = ui.as_weak();
    ps.on_test_clear(move || {
        st(|s| s.test.clear());
        if let Some(ui) = w.upgrade() {
            ui.global::<ParentStore>().set_test_error("".into());
            render_test(&ui);
        }
    });
    // Languages
    let c = ctx.clone();
    ps.on_lang_decide(move |code, approve| lang_act(&c, move |cl| p::decide_language(cl, &code, approve)));
    let c = ctx.clone();
    ps.on_lang_add_unlisted(move |name| lang_act(&c, move |cl| p::add_language(cl, None, Some(&name))));
    let c = ctx.clone();
    ps.on_lang_dismiss(move |name| lang_act(&c, move |cl| p::dismiss_unlisted(cl, &name)));
    let c = ctx.clone();
    ps.on_lang_level(move |code, level| lang_act(&c, move |cl| p::set_language(cl, &code, serde_json::json!({ "level": level.as_str() }))));
    let c = ctx.clone();
    ps.on_lang_enable(move |code, on| lang_act(&c, move |cl| p::set_language(cl, &code, serde_json::json!({ "enabled": on }))));
    let c = ctx.clone();
    ps.on_lang_remove(move |code, name| {
        let Some(ui) = c.ui.upgrade() else { return };
        let who = st(|s| s.overview.as_ref().map(|o| o.child_name.clone()).unwrap_or_default());
        let who = if who.is_empty() { "your child".to_string() } else { who };
        confirm(&ui, &format!("Take {name} off {who}’s list? Their cards and progress are kept in case it comes back."), move |_, ctx| {
            lang_act(ctx, move |cl| p::remove_language(cl, &code));
        });
    });
    let c = ctx.clone();
    ps.on_lang_add_it(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let ps = ui.global::<ParentStore>();
        let add = ps.get_lang_add().to_string();
        let custom = ps.get_lang_custom().trim().to_string();
        if add.is_empty() || (add == "__other" && custom.chars().count() < 2) {
            return;
        }
        ps.set_lang_add("".into());
        ps.set_lang_custom("".into());
        lang_act(&c, move |cl| if add == "__other" { p::add_language(cl, None, Some(&custom)) } else { p::add_language(cl, Some(&add), None) });
    });
}

fn lang_act(ctx: &Ctx, job: impl FnOnce(&kith_core::Client) -> kith_core::http::Result<serde_json::Value> + Send + 'static) {
    if let Some(ui) = ctx.ui.upgrade() {
        ui.global::<ParentStore>().set_lang_error("".into());
    }
    ctx.api(job, |ui, ctx, r| {
        if let Err(e) = r {
            ui.global::<ParentStore>().set_lang_error(ss(e.message));
        }
        load_langs(ctx);
    });
}

fn load_langs(ctx: &Ctx) {
    ctx.api(p::languages, |ui, _, r| {
        if let Ok(l) = r {
            st(|s| s.langs = l);
            render_langs(ui);
        }
    });
}

fn render_langs(ui: &AppWindow) {
    let ps = ui.global::<ParentStore>();
    st(|s| {
        let v = &s.langs;
        // The web hands this card "your child" when there's no name, so that's what it says.
        let who = child(s);
        let comp = pip(s);
        let mut asks: Vec<PLangAsk> = v
            .languages
            .iter()
            .filter(|l| l.status == "pending")
            .map(|l| PLangAsk {
                code: ss(&l.code),
                title: ss(format!("{who} would like to learn {}", l.name)),
                rest: ss(format!(" ({}, {}). Nothing is practised until you say yes.", l.level, if l.goal == "school" { "for school" } else { "for fun" })),
                unlisted: false,
                name: ss(&l.name),
            })
            .collect();
        asks.extend(v.unlisted.iter().map(|u| PLangAsk {
            code: ss(""),
            title: ss(format!("{who} asked to learn {}", u.name)),
            rest: ss(format!(", which isn’t on Kith’s list. Add it if you’re happy for {comp} to teach it.")),
            unlisted: true,
            name: ss(&u.name),
        }));
        ps.set_lang_asks(model(asks));
        ps.set_langs(model(
            v.languages
                .iter()
                .filter(|l| l.status == "active")
                .map(|l| {
                    let sm = v.summary.iter().find(|x| x.lang == l.code);
                    let line = match sm {
                        Some(sm) => format!(
                            "· {} words learned{}",
                            p::num(sm.words),
                            sm.hiragana.map(|h| format!(" · {} of 46 hiragana", p::num(h))).unwrap_or_default()
                        ),
                        None => "· switched off".into(),
                    };
                    let week = sm
                        .map(|sm| {
                            let d = sm.week.days as i64;
                            format!(
                                "{d} {} of practice · {} practice chats with {comp}{}",
                                if d == 1 { "day" } else { "days" },
                                p::num(sm.week.chats),
                                if sm.week.topics.is_empty() { String::new() } else { format!(" · topics: {}", sm.week.topics.join(", ")) }
                            )
                        })
                        .unwrap_or_default();
                    PLangItem {
                        code: ss(&l.code),
                        name: ss(&l.name),
                        native: ss(&l.native),
                        sub: ss(if l.native != l.name { l.name.as_str() } else { "" }),
                        line: ss(line),
                        week: ss(week),
                        level: ss(&l.level),
                        enabled: l.enabled,
                    }
                })
                .collect(),
        ));
        let addable: Vec<&p::LangCatalogue> = v.catalogue.iter().filter(|c| !c.added).collect();
        let mut labels = vec![ss("Add a language…")];
        let mut values = vec![ss("")];
        for c in addable {
            labels.push(ss(if c.native == c.name { c.name.clone() } else { format!("{} · {}", c.name, c.native) }));
            values.push(ss(&c.code));
        }
        labels.push(ss("Another language…"));
        values.push(ss("__other"));
        ps.set_lang_add_labels(model(labels));
        ps.set_lang_add_values(model(values));
        ps.set_langs_loaded(true);
    });
}

// ── The settings form ─────────────────────────────────────────────────────────────────────────

fn effective_band(age: &browser::Age) -> &str {
    use chrono::Datelike;
    let today = chrono::Local::now();
    age.effective(today.year(), today.month() as i32)
}

fn render_rules(ui: &AppWindow) {
    let ps = ui.global::<ParentStore>();
    st(|s| {
        let Some(meta) = &s.bands else { return };
        let band = effective_band(&s.cur.age);
        ps.set_band_info(ss(if band.is_empty() {
            "Set a birth year or choose a band to apply age defaults.".into()
        } else {
            format!("Current band: {band}. Changing bands resets the categories below.")
        }));
        ps.set_browser_rules(model(meta.categories.iter().map(|category| {
            let locked = category.tier == "primary";
            PBrowserRule {
                key: ss(&category.key),
                label: ss(&category.label),
                locked,
                checked: locked || s.cur.browser.categories.contains(&category.key),
            }
        }).collect()));
    });
}

fn load_bands(ctx: &Ctx) {
    ctx.api(browser::bands, |ui, _, result| match result {
        Ok(meta) => {
            st(|s| s.bands = Some(meta));
            render_rules(ui);
        }
        Err(err) => ui.global::<ParentStore>().set_band_info(ss(err.message)),
    });
}

fn wire_browser_rules(ui: &AppWindow, ctx: &Ctx) {
    use chrono::Datelike;
    let ps = ui.global::<ParentStore>();
    let first_year = chrono::Local::now().year() - 5;
    ps.set_first_year(first_year);
    ps.set_birth_years(model(std::iter::once(ss("Not set")).chain((2000..=first_year).rev().map(|year| ss(year.to_string()))).collect()));
    let c = ctx.clone();
    ps.on_load_bands(move || load_bands(&c));
    let w = ui.as_weak();
    ps.on_pick_band(move || {
        let Some(ui) = w.upgrade() else { return };
        let f = ui.global::<ParentStore>().get_form();
        st(|s| {
            let age = browser::Age { band: f.band.to_string(), birth_year: f.birth_year, birth_month: f.birth_month };
            let next = effective_band(&age);
            if next != effective_band(&s.cur.age) && let Some(meta) = &s.bands {
                s.cur.browser.categories = meta.categories_for(next);
            }
            s.cur.age = age;
        });
        render_rules(&ui);
        touched(&ui);
    });
    let w = ui.as_weak();
    ps.on_toggle_rule(move |key, enabled| {
        let Some(ui) = w.upgrade() else { return };
        st(|s| {
            let Some(meta) = &s.bands else { return };
            if !meta.categories.iter().any(|item| item.key == key.as_str() && item.tier != "primary") { return; }
            s.cur.browser.categories.retain(|k| k != key.as_str());
            if enabled { s.cur.browser.categories.push(key.to_string()); }
        });
        render_rules(&ui);
        touched(&ui);
    });
    let c = ctx.clone();
    ps.on_test_site(move |site| {
        let Some(ui) = c.ui.upgrade() else { return };
        let ps = ui.global::<ParentStore>();
        let site = site.trim().to_owned();
        if site.is_empty() || ps.get_testing_site() { return; }
        ps.set_testing_site(true);
        ps.set_site_result(ss("Checking saved rules…"));
        c.api(move |client| browser::test_site(client, &site), |ui, _, result| {
            let ps = ui.global::<ParentStore>();
            ps.set_testing_site(false);
            ps.set_site_result(ss(result.unwrap_or_else(|e| e.message)));
        });
    });
}

/// Starts the form from the latest settings (a fresh SettingsForm on the web).
fn init_form(ui: &AppWindow) {
    let ready = st(|s| {
        let Some(o) = &s.overview else { return false };
        s.base = o.settings.clone();
        s.cur = o.settings.clone();
        s.braw = p::BUDGET_BOXES.iter().map(|(k, ..)| p::num(o.settings.budgets.get(k))).collect();
        s.voices = (0..3).map(|i| o.settings.voice.voices.get(i).cloned().unwrap_or_default()).collect();
        s.conn_ui.clear();
        s.form_ready = true;
        true
    });
    if ready {
        render_form(ui);
        render_conns(ui);
        update_dirty(ui);
    }
}

fn render_form(ui: &AppWindow) {
    let ps = ui.global::<ParentStore>();
    st(|s| {
        let c = &s.cur;
        let b = &c.browser;
        let doc = if c.safeguards_doc.is_empty() { s.built_in.clone() } else { c.safeguards_doc.clone() };
        ps.set_form(PForm {
            notify_now: c.notify.now,
            notify_today: c.notify.today,
            notify_fyi: c.notify.fyi,
            notify_weekly: c.notify.weekly,
            notify_budget: c.notify.budget,
            show_summary: c.notify.show_summary,
            checklist: ss(&c.heartbeat.checklist),
            desk_share: c.budgets.desk_share_percent as f32,
            reset_day: ss(p::num(c.budgets.week_reset_day)),
            whisper: ss(&c.voice.whisper_model),
            stt_host: ss(&c.voice.stt_host),
            stt_port: ss(if c.voice.stt_port > 0.0 { p::num(c.voice.stt_port) } else { String::new() }),
            tts_host: ss(&c.voice.tts_host),
            tts_port: ss(if c.voice.tts_port > 0.0 { p::num(c.voice.tts_port) } else { String::new() }),
            total_gb: ss(p::num(c.disk.total_gb)),
            desk_gb: ss(p::num(c.disk.desk_gb)),
            keep_days: ss(p::num(c.disk.keep_days)),
            quiet_start: ss(&c.quiet_hours.start),
            quiet_end: ss(&c.quiet_hours.end),
            checkins: ss(p::num(c.max_checkins_per_day)),
            retention: ss(p::num(c.retention_days)),
            doc: ss(doc),
            family: ss(&c.safeguards),
            web_enabled: b.enabled,
            web_mode: ss(if b.mode.is_empty() { "blocklist" } else { &b.mode }),
            birth_year: c.age.birth_year,
            birth_month: c.age.birth_month,
            band: ss(&c.age.band),
            blocked: ss(b.blocked.join("\n")),
            block_lists: ss(b.extra_lists.iter().map(|l| format!("{} {}", l.url, l.category)).collect::<Vec<_>>().join("\n")),
            sites: ss(b.sites.join("\n")),
            asset_hosts: ss(b.asset_hosts.join("\n")),
            search: ss(&b.search),
            chat_enabled: b.chat.enabled,
            chat_engine: ss(if b.chat.engine.is_empty() { "auto" } else { &b.chat.engine }),
            chat_max: ss(p::num(b.chat.max_per_turn)),
        });
        ps.set_budgets(model(
            p::BUDGET_BOXES
                .iter()
                .enumerate()
                .map(|(i, (k, label, ..))| {
                    let raw = s.braw.get(i).cloned().unwrap_or_default();
                    PBudgetBox { key: ss(k), label: ss(label), error: ss(p::budget_problem(k, &raw)), raw: ss(raw) }
                })
                .collect(),
        ));
        ps.set_voices(model(s.voices.iter().map(|v| PVoiceRow { label: ss(&v.label), voice: ss(&v.voice) }).collect()));
        render_helplines_into(&ps, &c.helplines);
    });
    render_rules(ui);
}

fn render_helplines_into(ps: &ParentStore, lines: &[Helpline]) {
    let one = lines.len() <= 1;
    ps.set_helplines(model(
        lines
            .iter()
            .map(|h| {
                let n = p::is_999(h);
                PHelpline {
                    name: ss(&h.name),
                    number: ss(&h.number),
                    sub: ss(&h.sub),
                    kind: ss(if h.kind.is_empty() { "helpline" } else { &h.kind }),
                    locked: n || one,
                    title: ss(if n { "999 always stays" } else if one { "Keep at least one number" } else { "" }),
                }
            })
            .collect(),
    ));
}

/// Reads the form back into `cur` (the parts edited in place).
fn read_form(ui: &AppWindow) {
    let f = ui.global::<ParentStore>().get_form();
    st(|s| {
        let built_in = s.built_in.clone();
        let c = &mut s.cur;
        c.notify.now = f.notify_now;
        c.notify.today = f.notify_today;
        c.notify.fyi = f.notify_fyi;
        c.notify.weekly = f.notify_weekly;
        c.notify.budget = f.notify_budget;
        c.notify.show_summary = f.show_summary;
        c.heartbeat.checklist = f.checklist.to_string();
        c.budgets.desk_share_percent = (f.desk_share as f64).round();
        c.budgets.week_reset_day = f.reset_day.parse().unwrap_or(c.budgets.week_reset_day);
        c.voice.whisper_model = f.whisper.to_string();
        c.voice.stt_host = f.stt_host.trim().to_string();
        c.voice.stt_port = f.stt_port.trim().parse().unwrap_or(0.0);
        c.voice.tts_host = f.tts_host.trim().to_string();
        c.voice.tts_port = f.tts_port.trim().parse().unwrap_or(0.0);
        c.disk.total_gb = f.total_gb.trim().parse::<f64>().ok().filter(|n| *n != 0.0).unwrap_or(1.0).max(1.0);
        c.disk.desk_gb = f.desk_gb.trim().parse::<f64>().ok().filter(|n| *n != 0.0).unwrap_or(0.5).max(0.5);
        c.disk.keep_days = f.keep_days.trim().parse::<f64>().ok().filter(|n| *n != 0.0).unwrap_or(7.0).clamp(1.0, 90.0);
        c.quiet_hours.start = f.quiet_start.trim().to_string();
        c.quiet_hours.end = f.quiet_end.trim().to_string();
        c.max_checkins_per_day = f.checkins.trim().parse::<f64>().unwrap_or(0.0).clamp(0.0, 2.0);
        c.retention_days = f.retention.trim().parse::<f64>().unwrap_or(1.0).clamp(1.0, 30.0);
        c.safeguards_doc = if f.doc.as_str() == built_in { String::new() } else { f.doc.to_string() };
        c.safeguards = f.family.to_string();
        let b = &mut c.browser;
        b.enabled = f.web_enabled;
        b.mode = f.web_mode.to_string();
        b.blocked = p::list(&f.blocked);
        b.extra_lists = f.block_lists.lines().filter_map(|line| {
            let mut parts = line.split_whitespace();
            Some(browser::ExtraList { url: parts.next()?.into(), category: parts.next().unwrap_or("adult").into() })
        }).collect();
        b.sites = p::list(&f.sites);
        b.asset_hosts = p::list(&f.asset_hosts);
        b.search = f.search.to_string();
        b.chat.enabled = f.chat_enabled;
        b.chat.engine = f.chat_engine.to_string();
        b.chat.max_per_turn = f.chat_max.trim().parse::<f64>().ok().filter(|n| *n != 0.0).unwrap_or(1.0).round().clamp(1.0, 10.0);
    });
}

/// What stops a save, if anything (budgets, then the Grown-up? numbers), only on the Settings tab.
fn blocked_words(on_settings: bool) -> (String, String) {
    st(|s| {
        if !on_settings {
            return (String::new(), String::new());
        }
        let help = p::helpline_problem(&s.cur.helplines);
        let budget_bad = p::BUDGET_BOXES.iter().enumerate().any(|(i, (k, ..))| !p::budget_problem(k, s.braw.get(i).map(String::as_str).unwrap_or("")).is_empty());
        let blocked = if budget_bad {
            "Fix the budget boxes marked above first.".to_string()
        } else if !help.is_empty() {
            format!("Grown-up? numbers: {help}")
        } else {
            String::new()
        };
        (blocked, help)
    })
}

fn update_dirty(ui: &AppWindow) {
    let ps = ui.global::<ParentStore>();
    let on_settings = ui.global::<ShellStore>().get_section() == "parent-settings";
    let dirty = st(|s| {
        let boxes = p::BUDGET_BOXES.iter().enumerate().any(|(i, (k, ..))| s.braw.get(i).map(String::as_str) != Some(p::num(s.base.budgets.get(k)).as_str()));
        !p::changed_settings(&s.base, &s.cur).is_empty() || boxes
    });
    let (blocked, help) = blocked_words(on_settings);
    ps.set_dirty(dirty);
    ps.set_blocked(ss(blocked));
    ps.set_helpline_error(ss(help));
    st(|s| {
        let b = &s.cur.budgets;
        ps.set_doc_edited(!s.cur.safeguards_doc.is_empty());
        ps.set_split_line(ss(format!(
            "That’s ${:.2} a week for chat and calls, and ${:.2} a day for the desk (unused days roll on within the week).",
            b.weekly_usd * (1.0 - b.desk_share_percent / 100.0),
            b.weekly_usd * b.desk_share_percent / 100.0 / 7.0
        )));
    });
}

fn touched(ui: &AppWindow) {
    read_form(ui);
    update_dirty(ui);
}

fn save(ui: &AppWindow, ctx: &Ctx) {
    read_form(ui);
    let on_settings = ui.global::<ShellStore>().get_section() == "parent-settings";
    let ps = ui.global::<ParentStore>();
    let (blocked, _) = blocked_words(on_settings);
    if !blocked.is_empty() {
        ps.set_save_msg(ss(blocked));
        return;
    }
    let (body, cur) = st(|s| (p::changed_settings(&s.base, &s.cur), s.cur.clone()));
    if body.is_empty() {
        st(|s| {
            s.base = s.cur.clone();
            s.braw = p::BUDGET_BOXES.iter().map(|(k, ..)| p::num(s.cur.budgets.get(k))).collect();
        });
        ps.set_save_msg("Nothing to save.".into());
        render_form(ui);
        update_dirty(ui);
        return;
    }
    ps.set_saving(true);
    ctx.api(move |c| p::save_settings(c, &body), move |ui, ctx, r| {
        let ps = ui.global::<ParentStore>();
        ps.set_saving(false);
        match r {
            Ok(_) => {
                st(|s| {
                    s.base = cur.clone();
                    s.braw = p::BUDGET_BOXES.iter().map(|(k, ..)| p::num(cur.budgets.get(k))).collect();
                });
                ps.set_save_msg("Saved.".into());
                update_dirty(ui);
                load(ctx);
                if ui.global::<ShellStore>().get_section() == "parent-connectors" {
                    load_status(ctx);
                    load_catalogue(ctx);
                }
            }
            Err(e) => ps.set_save_msg(ss(e.message)),
        }
    });
}

fn wire_form(ui: &AppWindow, ctx: &Ctx) {
    wire_browser_rules(ui, ctx);
    let ps = ui.global::<ParentStore>();
    let w = ui.as_weak();
    ps.on_touched(move || {
        if let Some(ui) = w.upgrade() {
            touched(&ui);
        }
    });
    let c = ctx.clone();
    ps.on_save(move || {
        if let Some(ui) = c.ui.upgrade() {
            save(&ui, &c);
        }
    });
    let w = ui.as_weak();
    ps.on_budget_edit(move |i, t| {
        let Some(ui) = w.upgrade() else { return };
        let i = i as usize;
        let Some((k, ..)) = p::BUDGET_BOXES.get(i) else { return };
        st(|s| {
            if let Some(r) = s.braw.get_mut(i) {
                *r = t.to_string();
            }
            if p::budget_problem(k, &t).is_empty() {
                s.cur.budgets.set(k, t.trim().parse().unwrap_or(0.0));
            }
        });
        // Only this box's error changes: update its row in place so typing isn't interrupted.
        let ps = ui.global::<ParentStore>();
        let m = ps.get_budgets();
        if let Some(mut row) = m.row_data(i) {
            row.raw = t.clone();
            row.error = ss(p::budget_problem(k, &t));
            m.set_row_data(i, row);
        }
        touched(&ui);
    });
    let w = ui.as_weak();
    ps.on_voice_edit(move |i, field, t| {
        let Some(ui) = w.upgrade() else { return };
        st(|s| {
            if let Some(v) = s.voices.get_mut(i as usize) {
                if field == "label" {
                    v.label = t.to_string();
                } else {
                    v.voice = t.trim().to_string();
                }
            }
            // Only complete rows are saved; half-typed ones wait until they're done.
            s.cur.voice.voices = s.voices.iter().filter(|x| !x.label.trim().is_empty() && p::voice_name_ok(&x.voice)).cloned().collect();
        });
        touched(&ui);
    });
    let w = ui.as_weak();
    ps.on_helpline_edit(move |i, field, t| {
        let Some(ui) = w.upgrade() else { return };
        let relock = st(|s| {
            let Some(h) = s.cur.helplines.get_mut(i as usize) else { return false };
            let was = p::is_999(h);
            match field.as_str() {
                "name" => h.name = t.to_string(),
                "number" => h.number = t.to_string(),
                "sub" => h.sub = t.to_string(),
                _ => h.kind = t.to_string(),
            }
            was != p::is_999(h)
        });
        if relock {
            // Whether this one may be removed changed (it became, or stopped being, 999).
            let ps = ui.global::<ParentStore>();
            let m = ps.get_helplines();
            let lines = st(|s| s.cur.helplines.clone());
            let one = lines.len() <= 1;
            if let (Some(mut row), Some(h)) = (m.row_data(i as usize), lines.get(i as usize)) {
                let n = p::is_999(h);
                row.locked = n || one;
                row.title = ss(if n { "999 always stays" } else if one { "Keep at least one number" } else { "" });
                m.set_row_data(i as usize, row);
            }
        }
        touched(&ui);
    });
    let w = ui.as_weak();
    ps.on_helpline_remove(move |i| {
        let Some(ui) = w.upgrade() else { return };
        let Some(h) = st(|s| s.cur.helplines.get(i as usize).cloned()) else { return };
        let words = format!(
            "Remove {}{} from the Grown-up? sheet? Your child won’t see it any more once you save.",
            if h.name.is_empty() { "this number" } else { &h.name },
            if h.number.is_empty() { String::new() } else { format!(" ({})", h.number) }
        );
        confirm(&ui, &words, move |ui, _| {
            st(|s| {
                if (i as usize) < s.cur.helplines.len() {
                    s.cur.helplines.remove(i as usize);
                }
            });
            let lines = st(|s| s.cur.helplines.clone());
            render_helplines_into(&ui.global::<ParentStore>(), &lines);
            touched(ui);
        });
    });
    let w = ui.as_weak();
    ps.on_helpline_add(move || {
        let Some(ui) = w.upgrade() else { return };
        st(|s| s.cur.helplines.push(Helpline { kind: "helpline".into(), ..Default::default() }));
        let lines = st(|s| s.cur.helplines.clone());
        render_helplines_into(&ui.global::<ParentStore>(), &lines);
        touched(&ui);
    });
    let w = ui.as_weak();
    ps.on_reset_doc(move || {
        let Some(ui) = w.upgrade() else { return };
        confirm(&ui, "Go back to the built-in safeguards?", |ui, _| {
            let ps = ui.global::<ParentStore>();
            let mut f = ps.get_form();
            f.doc = ss(st(|s| s.built_in.clone()));
            ps.set_form(f);
            touched(ui);
        });
    });
    let c = ctx.clone();
    ps.on_review_load(move || load_reviews(&c));
    let c = ctx.clone();
    ps.on_review_decide(move |kind, id, choice| {
        let Some(ui) = c.ui.upgrade() else { return };
        let ps = ui.global::<ParentStore>();
        if ps.get_review_busy() { return; }
        ps.set_review_busy(true);
        let generation = ps.get_review_generation();
        c.api(move |client| match kind.as_str() {
            "site" => p::answer_site(client, id.as_str(), choice.as_str()),
            _ => p::revoke_site(client, id.as_str()),
        }, move |ui, ctx, result| {
            let ps = ui.global::<ParentStore>();
            if generation != ps.get_review_generation() { return; }
            ps.set_review_busy(false);
            match result {
                Ok(_) => load_reviews(ctx),
                Err(err) => ps.set_review_msg(ss(err.message)),
            }
        });
    });
    let c = ctx.clone();
    ps.on_clear_browser(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        confirm(&ui, "Clear the desk browser’s saved data? Sites will forget their settings, and open tabs close.", |_, ctx| {
            ctx.api(p::browser_clear, |ui, _, r| {
                let m = match r {
                    Ok(_) => "The desk browser’s saved data is cleared.".to_string(),
                    Err(e) => e.message,
                };
                ui.global::<ParentStore>().set_save_msg(ss(m));
            });
        });
    });
}

// ── Settings: the cards that load their own things ────────────────────────────────────────────

pub fn clear_reviews(ui: &AppWindow) {
    let ps = ui.global::<ParentStore>();
    ps.set_review_items(model(vec![]));
    ps.set_review_msg("".into());
    ps.set_review_busy(false);
    ps.set_review_generation(ps.get_review_generation().wrapping_add(1));
}

fn load_reviews(ctx: &Ctx) {
    let Some(ui) = ctx.ui.upgrade() else { return };
    let ps = ui.global::<ParentStore>();
    if ps.get_review_busy() { return; }
    ps.set_review_busy(true);
    ps.set_review_msg(ss("Loading requests…"));
    let generation = ps.get_review_generation();
    ctx.api(p::site_requests, move |ui, _, response| {
        let ps = ui.global::<ParentStore>();
        if generation != ps.get_review_generation() { return; }
        ps.set_review_busy(false);
        let mut rows = Vec::new();
        let mut errors = Vec::new();
        match response {
            Ok(sites) => {
                for ask in sites.asks.into_iter().filter(|a| a.status == "open") {
                    let detail = [ask.reason, ask.title, ask.description].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n");
                    rows.push(PReviewRow { kind: ss("site"), id: ss(ask.id.to_string()), label: ss(format!("{} · {}", ask.host, ask.label)), detail: ss(detail), ..Default::default() });
                }
                for site in sites.allowed {
                    rows.push(PReviewRow { kind: ss("allowed"), id: ss(&site.host), label: ss(site.host), detail: ss(site.until.map(|t| format!("Until {}", when(t as f64))).unwrap_or_else(|| "Always allowed".into())), ..Default::default() });
                }
            }
            Err(e) => errors.push(e.message),
        }
        if rows.is_empty() && errors.is_empty() { errors.push("No waiting requests or allowed sites.".into()); }
        ps.set_review_msg(ss(errors.join(" ")));
        ps.set_review_items(model(rows));
    });
}

fn load_settings_extras(ctx: &Ctx) {
    load_bands(ctx);
    load_reviews(ctx);
    ctx.api(p::safeguards, |ui, _, r| {
        if let Ok(sg) = r {
            st(|s| s.built_in = sg.built_in.clone());
            let ps = ui.global::<ParentStore>();
            ps.set_fixed_core(ss(&sg.fixed));
            // The document box shows the built-in text when nothing's been edited.
            let mut f = ps.get_form();
            if st(|s| s.cur.safeguards_doc.is_empty()) {
                f.doc = ss(&sg.built_in);
                ps.set_form(f);
            }
            update_dirty(ui);
        }
    });
    load_disk(ctx);
    load_key(ctx);
    ctx.api(p::heartbeat, |ui, _, r| {
        let beats = r.map(|h| h.recent).unwrap_or_default();
        ui.global::<ParentStore>().set_beats(model(
            beats.iter().map(|b| PBeat { when: ss(when(b.ts)), outcome: ss(&b.outcome), note: ss(&b.note) }).collect(),
        ));
    });
    load_sessions(ctx);
    load_updates(ctx);
}

fn load_key(ctx: &Ctx) {
    ctx.api(p::api_key, |ui, _, r| {
        if let Ok(k) = r {
            render_key(ui, &k);
        }
    });
}

fn render_key(ui: &AppWindow, k: &p::KeyStatus) {
    let ps = ui.global::<ParentStore>();
    ps.set_key_loaded(true);
    ps.set_key_set(k.set);
    ps.set_key_hint(ss(format!("Key {} is set ({})", k.hint, if k.source == "parent view" { "saved here" } else { "from the server’s environment" })));
    ps.set_key_from_here(k.source == "parent view");
    ps.set_key_can_store(k.can_store);
}

fn load_sessions(ctx: &Ctx) {
    ctx.api(p::sessions, |ui, _, r| {
        let ps = ui.global::<ParentStore>();
        match r {
            Ok(people) => {
                let cn = st(|s| child(s));
                ps.set_people(model(
                    people
                        .iter()
                        .map(|x| {
                            let n = x.sessions as i64;
                            PPerson {
                                person: ss(&x.person),
                                name: ss(if !x.name.is_empty() { x.name.clone() } else if x.role == "child" { cn.clone() } else { "Grown-up".into() }),
                                app: ss(if x.role == "child" { "Kith" } else { "Kith Parent" }),
                                line: ss(format!(
                                    "{n} {} · last signed in {} {}",
                                    if n == 1 { "device" } else { "devices" },
                                    day_label(x.last_sign_in).to_lowercase(),
                                    when(x.last_sign_in)
                                )),
                            }
                        })
                        .collect(),
                ));
                ps.set_sessions_loaded(true);
            }
            Err(e) if e.status == 404 => ps.set_sessions_gone(true),
            Err(_) => {}
        }
    });
}

fn wire_settings_cards(ui: &AppWindow, ctx: &Ctx) {
    let ps = ui.global::<ParentStore>();
    // The API key
    let c = ctx.clone();
    ps.on_key_save(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let ps = ui.global::<ParentStore>();
        let key = ps.get_key_draft().trim().to_string();
        if key.is_empty() {
            return;
        }
        ps.set_key_busy(true);
        ps.set_key_msg("Checking the key with Anthropic…".into());
        c.api(move |cl| p::save_api_key(cl, &key), |ui, ctx, r| {
            let ps = ui.global::<ParentStore>();
            ps.set_key_busy(false);
            match r {
                Ok(k) => {
                    render_key(ui, &k);
                    ps.set_key_draft("".into());
                    ps.set_key_msg(ss(format!("Saved. {} can think now.", st(|s| pip(s)))));
                    load(ctx);
                }
                Err(e) => ps.set_key_msg(ss(e.message)),
            }
        });
    });
    let c = ctx.clone();
    ps.on_key_remove(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        confirm(&ui, "Remove the key saved here?", |_, ctx| {
            ctx.api(p::remove_api_key, |ui, ctx, r| {
                let ps = ui.global::<ParentStore>();
                match r {
                    Ok(k) => {
                        render_key(ui, &k);
                        ps.set_key_msg("Removed.".into());
                        load(ctx);
                    }
                    Err(e) => ps.set_key_msg(ss(e.message)),
                }
            });
        });
    });
    // Notifications to you
    let c = ctx.clone();
    ps.on_push_test(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        ui.global::<ParentStore>().set_push_msg("Sending…".into());
        c.api(p::push_test, |ui, _, r| {
            let m = match r {
                Ok(t) => p::push_test_words(&t),
                Err(e) => e.message,
            };
            ui.global::<ParentStore>().set_push_msg(ss(m));
        });
    });
    // The voice servers
    let c = ctx.clone();
    ps.on_voice_check(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        ui.global::<ParentStore>().set_voice_busy(true);
        c.api(p::voice, |ui, _, r| {
            let ps = ui.global::<ParentStore>();
            ps.set_voice_busy(false);
            match r {
                Ok(v) => {
                    let loaded = v.stt.installed.clone();
                    ps.set_voice_has(true);
                    ps.set_stt_ok(v.stt.ok);
                    ps.set_stt_title(ss(format!("Listening ({}:{})", v.setup.stt_host, p::num(v.setup.stt_port))));
                    ps.set_stt_line(ss(if v.stt.ok {
                        format!("Model loaded: {}", if loaded.is_empty() { "unknown".to_string() } else { loaded.join(", ") })
                    } else {
                        v.stt.error.clone().unwrap_or_default()
                    }));
                    ps.set_tts_ok(v.tts.ok);
                    ps.set_tts_title(ss(format!("Speaking ({}:{})", v.setup.tts_host, p::num(v.setup.tts_port))));
                    ps.set_tts_line(ss(if v.tts.ok { format!("{} English voices available", v.tts.installed.len()) } else { v.tts.error.clone().unwrap_or_default() }));
                    let model_name = st(|s| s.cur.voice.whisper_model.clone());
                    ps.set_voice_mismatch(ss(if v.stt.ok && !model_name.is_empty() && !loaded.contains(&model_name) {
                        format!(
                            "The listening server has {} loaded, not {model_name}. The bundled Whisper loads one model when it starts: set KITH_WHISPER_MODEL={model_name} in .env, then docker compose --profile voice up -d whisper. A shared Wyoming server uses whatever models it has.",
                            loaded.join(", ")
                        )
                    } else {
                        String::new()
                    }));
                }
                Err(_) => ps.set_voice_has(false),
            }
        });
    });
    // Who's signed in
    let c = ctx.clone();
    ps.on_sign_out_person(move |person, name, app| {
        let Some(ui) = c.ui.upgrade() else { return };
        let person = person.to_string();
        // A grown-up without a name is "this grown-up" here (the row says "Grown-up").
        let unnamed = app == "Kith Parent" && st(|s| s.overview.is_some()) && name == "Grown-up";
        let name = if unnamed { "this grown-up".to_string() } else { name.to_string() };
        confirm(&ui, &format!("Sign out {name} on every device? They’ll need to sign in again."), move |ui, ctx| {
            sign_out(ui, ctx, Some(person));
        });
    });
    let c = ctx.clone();
    ps.on_sign_out_everyone(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        confirm(&ui, "Sign out everyone, everywhere, except this device? They’ll need to sign in again.", |ui, ctx| sign_out(ui, ctx, None));
    });
}

fn sign_out(ui: &AppWindow, ctx: &Ctx, person: Option<String>) {
    ui.global::<ParentStore>().set_sessions_msg("".into());
    ctx.api(move |c| p::sign_out(c, person.as_deref()), |ui, ctx, r| {
        let m = match r {
            Ok(0) => "Nobody else was signed in.".to_string(),
            Ok(n) => format!("Signed out {n} {}.", if n == 1 { "session" } else { "sessions" }),
            Err(e) => e.message,
        };
        ui.global::<ParentStore>().set_sessions_msg(ss(m));
        load_sessions(ctx);
    });
}

// ── App updates ───────────────────────────────────────────────────────────────────────────────

fn load_updates(ctx: &Ctx) {
    ctx.api(p::updates, |ui, _, r| match r {
        Ok(u) => {
            st(|s| s.updates = u);
            render_updates(ui);
        }
        Err(e) if e.status == 404 => ui.global::<ParentStore>().set_updates_gone(true),
        Err(_) => {}
    });
}

fn render_updates(ui: &AppWindow) {
    let ps = ui.global::<ParentStore>();
    st(|s| {
        let o = &s.updates;
        ps.set_updates_loaded(true);
        ps.set_key_usable(o.key.usable);
        ps.set_key_line(ss(if o.key.usable {
            format!("Update key {}. Builds up to {} MB.", o.key.id.clone().unwrap_or_default(), p::num(o.max_mb))
        } else if o.key.configured {
            "KITH_UPDATE_PUBLIC_KEY isn’t a valid update public key.".into()
        } else {
            "Uploads are off until the server has your update public key: set KITH_UPDATE_PUBLIC_KEY in .env (the same key as updatePublicKey in mac/kith.config.json) and restart Kith.".into()
        }));
        let apps: Vec<PUpApp> = o
            .apps
            .iter()
            .filter(|a| !a.versions.is_empty() || !a.reported.is_empty())
            .map(|a| {
                let cur = a.current.clone();
                let versions: Vec<PUpVersion> = a
                    .versions
                    .iter()
                    .map(|v| PUpVersion {
                        app: ss(&a.app),
                        name: ss(&a.name),
                        version: ss(&v.version),
                        current: cur.as_deref() == Some(v.version.as_str()),
                        line: ss(format!(
                            "{} · {} · uploaded {} {}",
                            v.platforms.iter().map(|x| p::platform_name(&x.platform)).collect::<Vec<_>>().join(", "),
                            v.platforms.first().map(|x| p::mb(x.size)).unwrap_or_default(),
                            day_label(v.uploaded).to_lowercase(),
                            when(v.uploaded)
                        )),
                        notes: ss(&v.notes),
                        roll_back: cur.as_deref().is_some_and(|c| p::newer(c, &v.version)),
                    })
                    .collect();
                let reported = if a.reported.is_empty() {
                    String::new()
                } else {
                    format!(
                        "Last reported: {}.",
                        a.reported
                            .iter()
                            .map(|r| format!(
                                "{} on {}{}, {} {}",
                                p::platform_name(&r.platform),
                                r.version,
                                match r.up_to_date {
                                    Some(true) => " (up to date)",
                                    Some(false) => " (not yet updated)",
                                    None => "",
                                },
                                day_label(r.seen).to_lowercase(),
                                when(r.seen)
                            ))
                            .collect::<Vec<_>>()
                            .join("; ")
                    )
                };
                PUpApp { name: ss(&a.name), versions: model(versions), reported: ss(reported) }
            })
            .collect();
        ps.set_up_apps(model(apps));
    });
}

fn file_name(pth: &Option<PathBuf>) -> String {
    pth.as_ref().and_then(|x| x.file_name()).map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
}

fn wire_updates(ui: &AppWindow, ctx: &Ctx) {
    let ps = ui.global::<ParentStore>();
    let w = ui.as_weak();
    ps.on_up_pick_file(move || {
        let Some(ui) = w.upgrade() else { return };
        let picked = RfdPicker.pick("The build (.app.tar.gz, or a .tar with its .sig)", &["gz", "tar", "zip", "msi", "exe", "AppImage", "dmg"]);
        if picked.is_some() {
            st(|s| s.up_file = picked);
        }
        let name = st(|s| file_name(&s.up_file));
        let ps = ui.global::<ParentStore>();
        ps.set_up_is_tar(p::is_tar(&name));
        ps.set_up_file(ss(name));
    });
    let w = ui.as_weak();
    ps.on_up_pick_sig(move || {
        let Some(ui) = w.upgrade() else { return };
        let picked = RfdPicker.pick("Its signature (.sig)", &["sig"]);
        if picked.is_some() {
            st(|s| s.up_sig = picked);
        }
        ui.global::<ParentStore>().set_up_sig(ss(st(|s| file_name(&s.up_sig))));
    });
    let c = ctx.clone();
    ps.on_up_send(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let ps = ui.global::<ParentStore>();
        ps.set_up_form_msg("".into());
        let (file, sig, max_mb) = st(|s| (s.up_file.clone(), s.up_sig.clone(), s.updates.max_mb));
        let name = file_name(&file);
        let size = file.as_ref().and_then(|f| std::fs::metadata(f).ok()).map(|m| m.len()).unwrap_or(0);
        let signature = if p::is_tar(&name) { String::new() } else { sig.as_ref().and_then(|x| std::fs::read_to_string(x).ok()).unwrap_or_default().trim().to_string() };
        let u = p::Upload {
            app: ps.get_up_app().to_string(),
            target: ps.get_up_target().to_string(),
            arch: ps.get_up_arch().to_string(),
            version: ps.get_up_version().trim().to_string(),
            notes: ps.get_up_notes().to_string(),
            name,
            signature,
        };
        let problem = p::upload_problem(&u, file.is_some(), size, max_mb);
        if !problem.is_empty() {
            ps.set_up_form_msg(ss(problem));
            return;
        }
        let Some(file) = file else { return };
        ps.set_up_busy(true);
        c.api(
            move |cl| {
                let bytes = std::fs::read(&file).map_err(|e| kith_core::ApiError::new(format!("Couldn’t read that file ({e})."), 0, None))?;
                p::upload(cl, &u, &bytes)
            },
            |ui, ctx, r| {
                let ps = ui.global::<ParentStore>();
                ps.set_up_busy(false);
                match r {
                    Ok(up) => {
                        ps.set_up_form_msg(ss(format!(
                            "Uploaded {} for {}. The apps will pick it up within a day.",
                            up.version,
                            up.platforms.iter().map(|x| p::platform_name(x)).collect::<Vec<_>>().join(" and ")
                        )));
                        st(|s| {
                            s.up_file = None;
                            s.up_sig = None;
                        });
                        ps.set_up_file("".into());
                        ps.set_up_sig("".into());
                        ps.set_up_is_tar(false);
                        ps.set_up_version("".into());
                        ps.set_up_notes("".into());
                        load_updates(ctx);
                    }
                    Err(e) => ps.set_up_form_msg(ss(e.message)),
                }
            },
        );
    });
    let c = ctx.clone();
    ps.on_up_make_current(move |app, name, version, back| {
        let done = if back { format!("Going back to {name} {version}: the apps will install it at their next check.") } else { format!("{name} {version} is now handed out.") };
        up_act(&c, done, move |cl| p::make_current(cl, &app, &version));
    });
    let c = ctx.clone();
    ps.on_up_delete(move |app, name, version| {
        let Some(ui) = c.ui.upgrade() else { return };
        confirm(&ui, &format!("Delete {name} {version} from the server?"), move |_, ctx| {
            up_act(ctx, format!("Deleted {name} {version}."), move |cl| p::delete_version(cl, &app, &version));
        });
    });
}

fn up_act(ctx: &Ctx, done: String, job: impl FnOnce(&kith_core::Client) -> kith_core::http::Result<serde_json::Value> + Send + 'static) {
    if let Some(ui) = ctx.ui.upgrade() {
        ui.global::<ParentStore>().set_up_msg("".into());
    }
    ctx.api(job, move |ui, ctx, r| {
        ui.global::<ParentStore>().set_up_msg(ss(match r {
            Ok(_) => done,
            Err(e) => e.message,
        }));
        load_updates(ctx);
    });
}

// ── Connectors ────────────────────────────────────────────────────────────────────────────────

fn load_connector_extras(ctx: &Ctx) {
    load_catalogue(ctx);
    load_status(ctx);
    if let Some(ui) = ctx.ui.upgrade() {
        let ps = ui.global::<ParentStore>();
        ps.set_briefing_sub("Loading…".into());
        ps.set_briefing_text("".into());
    }
    ctx.api(p::briefing, |ui, _, r| {
        let ps = ui.global::<ParentStore>();
        let comp = st(|s| pip(s));
        match r.ok().flatten() {
            Some(b) => {
                ps.set_briefing_sub(ss(format!(
                    "From its last turn ({}, about {} tokens). It’s built from these settings each turn, so {comp} only offers what’s really on. No chat text is in it.",
                    when(b.ts),
                    p::num(b.tokens)
                )));
                ps.set_briefing_text(ss(format!("{}\n\n{}", b.stable, b.now)));
            }
            None => ps.set_briefing_sub(ss(format!("Shown after {comp}’s next chat."))),
        }
    });
    ctx.api(p::google_setup, |ui, _, r| {
        if let Ok(g) = r {
            render_google(ui, &g);
            st(|s| s.google = Some(g));
        }
    });
}

fn render_google(ui: &AppWindow, g: &p::GoogleSetup) {
    let ps = ui.global::<ParentStore>();
    let t = &g.status;
    let tick = |ok: bool, d: String| PCheckItem { ok, label: ss(""), detail: ss(d) };
    ps.set_google_ticks(model(vec![
        tick(t.client, format!("Google client {}", if t.client { "is set" } else { "not set yet" })),
        tick(t.secret_key, format!("Encryption key (KITH_SECRET_KEY) {}", if t.secret_key { "is set" } else { "not set: scripts/setup-secrets.sh makes it" })),
        tick(t.picker, format!("Google Picker {}", if t.picker { "is set" } else { "not set (optional, for picking files)" })),
        tick(
            t.connected,
            format!(
                "{}{}",
                if t.connected { "Your child has connected" } else { "Your child hasn’t connected yet" },
                if t.account.is_empty() { String::new() } else { format!(" (only {} is allowed)", t.account) }
            ),
        ),
    ]));
    ps.set_google_connect(ss(&g.connect));
    ps.set_google_https(g.https);
    ps.set_google_origin(ss(&g.origin));
    ps.set_google_redirect(ss(&g.redirect_uri));
    ps.set_google_apis(ss(g.apis.join(", ")));
    ps.set_google_scopes(model(g.scopes.iter().map(ss).collect()));
    ps.set_google_sensitive(!g.sensitive.is_empty());
    ps.set_google_loaded(true);
}

fn load_catalogue(ctx: &Ctx) {
    ctx.api(p::catalogue, |ui, _, r| {
        if let Ok(c) = r {
            ui.global::<ParentStore>().set_catalogue(model(c.catalogue.iter().map(|e| PCatItem { preset: ss(&e.preset), name: ss(&e.name), about: ss(&e.about) }).collect()));
            st(|s| s.catalogue = c);
            render_conns(ui);
        }
    });
}

fn load_status(ctx: &Ctx) {
    ctx.api(p::conn_status, |ui, _, r| {
        if let Ok(m) = r {
            st(|s| s.status = m);
            render_conns(ui);
        }
    });
}

fn conn_item(s: &St, i: usize, c: &Connection) -> PConn {
    let u = s.conn_ui.get(&c.id).cloned().unwrap_or_default();
    let cat = s.catalogue.catalogue.iter().find(|e| !c.preset.is_empty() && e.preset == c.preset);
    let about = {
        let src = p::source_words(c);
        if !src.is_empty() {
            src
        } else if !p::preset_help(&c.preset).is_empty() {
            p::preset_help(&c.preset).into()
        } else if let Some(e) = cat {
            e.about.clone()
        } else {
            p::kind_help(&c.kind).into()
        }
    };
    let words = p::conn_words(c, s.status.get(&c.id));
    let tok = s.catalogue.tokens.get(&c.id).cloned().unwrap_or_default();
    let token_where = if tok.stored {
        "A token is saved on the server.".to_string()
    } else if tok.env {
        format!("Using the token in {}.", c.token_env)
    } else {
        "No token yet.".into()
    };
    let (has_insp, insp_url_changed, insp_missing, tools) = match &u.insp {
        Some(ins) if ins.ok => {
            let tools: Vec<PToolItem> = ins
                .tools
                .iter()
                .map(|t| {
                    let needs_act = t.level == "act" && c.level != "act";
                    let mut why = t.why.join(" ");
                    if needs_act && !t.forbidden {
                        why.push_str(" Switch the connector to “Can act” to allow it.");
                    }
                    PToolItem {
                        name: ss(&t.name),
                        title: ss(if t.title.is_empty() { &t.name } else { &t.title }),
                        sub: ss(if t.level == "look" { "Look only" } else { "Can act" }),
                        status: ss(p::tool_status_words(&t.status)),
                        status_kind: if t.status == "changed" || t.status == "new" {
                            1
                        } else if t.forbidden {
                            2
                        } else {
                            0
                        },
                        description: ss(&t.description),
                        why: ss(why),
                        checked: u.pick.contains(&t.name) && !t.forbidden,
                        disabled: t.forbidden || needs_act,
                        forbidden: t.forbidden,
                    }
                })
                .collect();
            (true, ins.url_changed, ins.missing.join(", "), tools)
        }
        _ => (false, false, String::new(), vec![]),
    };
    let f = c.features.clone().unwrap_or_default();
    PConn {
        idx: i as i32,
        id: ss(&c.id),
        glyph: ss(p::kind_glyph(&c.kind)),
        name: ss(&c.name),
        enabled: c.enabled,
        level: ss(&c.level),
        status: ss(words.as_ref().map(|w| w.0.clone()).unwrap_or_default()),
        status_warn: words.map(|w| w.1).unwrap_or(false),
        about: ss(about),
        kind: ss(&c.kind),
        is_mcp: c.is_mcp(),
        url: ss(&c.url),
        token_env: ss(&c.token_env),
        auth_header: ss(&c.auth_header),
        transport: ss(if c.transport.is_empty() { "auto" } else { &c.transport }),
        allow_lan: c.allow_lan,
        entities: ss(c.entities.join(", ")),
        sites: ss(c.sites.join(", ")),
        account: ss(&c.account),
        f_edit: f.edit,
        f_calendar: f.calendar,
        f_tasks: f.tasks,
        removable: !p::BUILT_IN.contains(&c.id.as_str()),
        open: u.open,
        advanced: u.advanced,
        setup: ss(cat.map(|e| e.setup.iter().enumerate().map(|(i, t)| format!("{}. {t}", i + 1)).collect::<Vec<_>>().join("\n")).unwrap_or_default()),
        token_where: ss(token_where),
        token_stored: tok.stored,
        token_draft: ss(&u.token_draft),
        token_msg: ss(&u.token_msg),
        can_store: s.catalogue.can_store_tokens,
        legacy: ss(if c.legacy_trust {
            format!("Set up before tool reviews: the tools you'd listed ({}) keep working until you review them.", c.allowed_tools.join(", "))
        } else {
            String::new()
        }),
        busy: u.busy,
        msg: ss(&u.msg),
        has_insp,
        insp_error: ss(&u.insp_error),
        insp_url_changed,
        insp_missing: ss(insp_missing),
        tools: model(tools),
        picked: u.pick.len() as i32,
    }
}

/// Draws every connector card again (after adding, removing, approving, loading).
fn render_conns(ui: &AppWindow) {
    let ps = ui.global::<ParentStore>();
    let cols: Vec<Rc<VecModel<PConn>>> = (0..3).map(|_| Rc::new(VecModel::default())).collect();
    st(|s| {
        for (i, c) in s.cur.connections.iter().enumerate() {
            cols[i % 3].push(conn_item(s, i, c));
        }
        ps.set_conns_full(s.cur.connections.len() >= 20);
    });
    ps.set_conn_cols(model(cols.iter().map(|m| ModelRc::from(m.clone())).collect()));
    COLS.with(|c| *c.borrow_mut() = cols);
}

/// Redraws one card in place, so a field being typed in keeps its focus.
fn render_conn(ui: &AppWindow, i: usize) {
    let item = st(|s| s.cur.connections.get(i).map(|c| conn_item(s, i, c)));
    let Some(item) = item else { return };
    let done = COLS.with(|c| {
        let c = c.borrow();
        match c.get(i % 3) {
            Some(m) if i / 3 < m.row_count() => {
                m.set_row_data(i / 3, item);
                true
            }
            _ => false,
        }
    });
    if !done {
        render_conns(ui);
    }
}

fn conn_id(i: i32) -> Option<String> {
    st(|s| s.cur.connections.get(i as usize).map(|c| c.id.clone()))
}

fn with_ui(id: &str, f: impl FnOnce(&mut ConnUi)) {
    st(|s| f(s.conn_ui.entry(id.to_string()).or_default()));
}

fn add_conn(ui: &AppWindow, c: Connection) {
    let full = st(|s| s.cur.connections.len() >= 20);
    if full {
        return;
    }
    let id = c.id.clone();
    st(|s| s.cur.connections.push(c));
    with_ui(&id, |u| u.open = true);
    render_conns(ui);
    touched(ui);
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn run_registry(ui: &AppWindow, ctx: &Ctx, query: String, cursor: String) {
    let ps = ui.global::<ParentStore>();
    let t = query.trim().to_string();
    if !t.is_empty() && t.chars().count() < 3 {
        ps.set_reg_msg("Type at least 3 letters.".into());
        return;
    }
    ps.set_reg_busy(true);
    ps.set_reg_msg("".into());
    let (q2, c2) = (t.clone(), cursor.clone());
    ctx.api(move |cl| p::registry(cl, &q2, &c2), move |ui, _, r| {
        let ps = ui.global::<ParentStore>();
        ps.set_reg_busy(false);
        match r {
            Ok(r) if !r.ok => {
                ps.set_reg_msg(ss(&r.error));
                if cursor.is_empty() {
                    st(|s| s.reg.clear());
                }
            }
            Ok(r) => {
                st(|s| {
                    if cursor.is_empty() {
                        s.reg = r.results.clone();
                        s.reg_left = 0;
                    } else {
                        for x in &r.results {
                            if !s.reg.iter().any(|p| p.name == x.name) {
                                s.reg.push(x.clone());
                            }
                        }
                    }
                    s.reg_left += (r.dropped.local_only + r.dropped.not_https) as i64;
                    s.reg_next = r.next_cursor.clone().map(|c| (t.clone(), c));
                });
                if r.results.is_empty() && cursor.is_empty() {
                    ps.set_reg_msg("Nothing hosted matches that. The registry searches server names, so try a shorter word.".into());
                }
            }
            Err(e) => ps.set_reg_msg(ss(e.message)),
        }
        render_registry(ui);
    });
}

fn render_registry(ui: &AppWindow) {
    let ps = ui.global::<ParentStore>();
    st(|s| {
        ps.set_reg_results(model(
            s.reg
                .iter()
                .map(|r| PRegItem {
                    name: ss(&r.name),
                    title: ss(&r.title),
                    meta: ss(format!("{}{}", r.name, if r.version.is_empty() { String::new() } else { format!(" · v{}", r.version) })),
                    description: ss(&r.description),
                    unsuitable: ss(r.unsuitable.join(", ")),
                    signin: r.needs_sign_in,
                    blocked: ss(&r.blocked),
                    token: ss(if r.needs_token {
                        format!(
                            "Needs a token{}{}",
                            if r.auth_header.is_empty() { String::new() } else { format!(" (sent in {})", r.auth_header) },
                            if r.token_hint.is_empty() { ".".to_string() } else { format!(": {}", r.token_hint) }
                        )
                    } else {
                        String::new()
                    }),
                    details: r.url_needs_details,
                    github: ss(&r.github_page),
                    website: ss(&r.website),
                    repository: ss(&r.repository),
                })
                .collect(),
        ));
        let left = s.reg_left;
        ps.set_reg_left(ss(if !s.reg.is_empty() || left > 0 {
            if left > 0 {
                format!(
                    "{left} more {} shown: they only run as code you'd download, or aren't on https.",
                    if left == 1 { "listing isn't" } else { "listings aren't" }
                )
            } else {
                String::new()
            }
        } else {
            String::new()
        }));
        ps.set_reg_more(s.reg_next.is_some());
    });
}

fn wire_connectors(ui: &AppWindow, ctx: &Ctx) {
    let ps = ui.global::<ParentStore>();
    let w = ui.as_weak();
    ps.on_conn_add_mcp(move || {
        if let Some(ui) = w.upgrade() {
            add_conn(&ui, p::blank("mcp", "MCP server", now_ms()));
        }
    });
    let w = ui.as_weak();
    ps.on_conn_add_preset(move |preset| {
        let Some(ui) = w.upgrade() else { return };
        let e = st(|s| s.catalogue.catalogue.iter().find(|e| e.preset == preset.as_str()).cloned());
        if let Some(e) = e {
            add_conn(&ui, p::from_catalogue(&e, now_ms()));
        }
    });
    let w = ui.as_weak();
    ps.on_conn_add_kind(move |kind, label| {
        if let Some(ui) = w.upgrade() {
            add_conn(&ui, p::blank(&kind, &label, now_ms()));
        }
    });
    let w = ui.as_weak();
    ps.on_conn_text(move |i, field, v| {
        let Some(ui) = w.upgrade() else { return };
        let Some(id) = conn_id(i) else { return };
        if field == "token" {
            with_ui(&id, |u| u.token_draft = v.to_string());
            render_conn(&ui, i as usize);
            return;
        }
        st(|s| {
            let Some(c) = s.cur.connections.get_mut(i as usize) else { return };
            match field.as_str() {
                "name" => c.name = v.to_string(),
                "url" => c.url = v.to_string(),
                "tokenEnv" => c.token_env = v.to_string(),
                "authHeader" => c.auth_header = v.to_string(),
                "transport" => c.transport = v.to_string(),
                "entities" => c.entities = p::list(&v),
                "sites" => c.sites = p::list(&v),
                "account" => c.account = v.to_string(),
                _ => {}
            }
        });
        render_conn(&ui, i as usize);
        touched(&ui);
    });
    let w = ui.as_weak();
    ps.on_conn_bool(move |i, field, v| {
        let Some(ui) = w.upgrade() else { return };
        let Some(id) = conn_id(i) else { return };
        match field.as_str() {
            "open" => with_ui(&id, |u| u.open = v),
            "advanced" => with_ui(&id, |u| u.advanced = v),
            _ => st(|s| {
                let Some(c) = s.cur.connections.get_mut(i as usize) else { return };
                match field.as_str() {
                    "enabled" => c.enabled = v,
                    "act" => c.level = if v { "act".into() } else { "look".into() },
                    "lan" => c.allow_lan = v,
                    "edit" | "calendar" | "tasks" => {
                        let mut f = c.features.clone().unwrap_or_default();
                        match field.as_str() {
                            "edit" => f.edit = v,
                            "calendar" => f.calendar = v,
                            _ => f.tasks = v,
                        }
                        c.features = Some(f);
                    }
                    _ => {}
                }
            }),
        }
        render_conn(&ui, i as usize);
        touched(&ui);
    });
    let w = ui.as_weak();
    ps.on_conn_tool(move |i, name, on| {
        let Some(ui) = w.upgrade() else { return };
        let Some(id) = conn_id(i) else { return };
        with_ui(&id, |u| {
            if on {
                u.pick.insert(name.to_string());
            } else {
                u.pick.remove(name.as_str());
            }
        });
        render_conn(&ui, i as usize);
    });
    let c = ctx.clone();
    ps.on_conn_check(move |i| {
        let Some(ui) = c.ui.upgrade() else { return };
        let Some(conn) = st(|s| s.cur.connections.get(i as usize).cloned()) else { return };
        let id = conn.id.clone();
        with_ui(&id, |u| {
            u.busy = true;
            u.msg.clear();
            u.insp = None;
            u.insp_error.clear();
        });
        render_conn(&ui, i as usize);
        let c2 = conn.clone();
        c.api(move |cl| p::inspect(cl, &c2), move |ui, _, r| {
            with_ui(&id, |u| {
                u.busy = false;
                match r {
                    Ok(ins) if ins.ok => {
                        let first = ins.pinned_at.is_none() && conn.allowed_tools.is_empty();
                        u.pick = ins.tools.iter().filter(|t| !t.forbidden && (conn.allowed_tools.contains(&t.name) || (first && t.suggested))).map(|t| t.name.clone()).collect();
                        u.insp = Some(ins);
                    }
                    Ok(ins) => u.insp_error = ins.error,
                    Err(e) => u.msg = e.message,
                }
            });
            render_conns(ui);
        });
    });
    let c = ctx.clone();
    ps.on_conn_approve(move |i| {
        let Some(ui) = c.ui.upgrade() else { return };
        let Some(conn) = st(|s| s.cur.connections.get(i as usize).cloned()) else { return };
        let id = conn.id.clone();
        let tools: Vec<String> = st(|s| s.conn_ui.get(&id).map(|u| u.pick.iter().cloned().collect()).unwrap_or_default());
        let n = tools.len();
        with_ui(&id, |u| {
            u.busy = true;
            u.msg.clear();
        });
        render_conn(&ui, i as usize);
        c.api(move |cl| p::approve(cl, &conn, &tools), move |ui, ctx, r| {
            match r {
                Ok(a) => {
                    // Approving saved this one connector on the server: take it as saved here too.
                    st(|s| {
                        let saved = a.connection.clone();
                        for l in [&mut s.cur.connections, &mut s.base.connections] {
                            match l.iter_mut().find(|x| x.id == saved.id) {
                                Some(x) => *x = saved.clone(),
                                None => l.push(saved.clone()),
                            }
                        }
                    });
                    with_ui(&id, |u| {
                        u.busy = false;
                        u.insp = Some(a.inspection);
                        u.msg = format!("Saved: {n} tool{} on. If the server changes them, they'll wait here for you.", if n == 1 { "" } else { "s" });
                    });
                    load_status(ctx);
                }
                Err(e) => with_ui(&id, |u| {
                    u.busy = false;
                    u.msg = e.message;
                }),
            }
            render_conns(ui);
            update_dirty(ui);
        });
    });
    let c = ctx.clone();
    ps.on_conn_token_save(move |i| {
        let Some(id) = conn_id(i) else { return };
        let tok = st(|s| s.conn_ui.get(&id).map(|u| u.token_draft.clone()).unwrap_or_default());
        with_ui(&id, |u| u.token_msg.clear());
        let id2 = id.clone();
        c.api(move |cl| p::save_token(cl, &id2, &tok), move |ui, ctx, r| {
            with_ui(&id, |u| match r {
                Ok(_) => {
                    u.token_draft.clear();
                    u.token_msg = "Token saved on the server.".into();
                }
                Err(e) => u.token_msg = e.message,
            });
            render_conns(ui);
            load_catalogue(ctx);
            load_status(ctx);
        });
    });
    let c = ctx.clone();
    ps.on_conn_token_remove(move |i| {
        let Some(id) = conn_id(i) else { return };
        let id2 = id.clone();
        c.api(move |cl| p::remove_token(cl, &id2), move |ui, ctx, r| {
            with_ui(&id, |u| {
                u.token_msg = match r {
                    Ok(_) => "Token removed.".into(),
                    Err(e) => e.message,
                }
            });
            render_conns(ui);
            load_catalogue(ctx);
            load_status(ctx);
        });
    });
    let w = ui.as_weak();
    ps.on_conn_remove(move |i| {
        let Some(ui) = w.upgrade() else { return };
        let Some(name) = st(|s| s.cur.connections.get(i as usize).map(|c| c.name.clone())) else { return };
        confirm(&ui, &format!("Remove {name}?"), move |ui, _| {
            st(|s| {
                if (i as usize) < s.cur.connections.len() {
                    s.cur.connections.remove(i as usize);
                }
            });
            render_conns(ui);
            touched(ui);
        });
    });
    let w = ui.as_weak();
    ps.on_briefing_toggled(move |_| {
        let _ = w.upgrade();
    });
    // The MCP Registry
    let c = ctx.clone();
    ps.on_reg_search(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let q = ui.global::<ParentStore>().get_reg_q().to_string();
        run_registry(&ui, &c, q, String::new());
    });
    let c = ctx.clone();
    ps.on_reg_next(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        if let Some((q, cur)) = st(|s| s.reg_next.clone()) {
            run_registry(&ui, &c, q, cur);
        }
    });
    let w = ui.as_weak();
    ps.on_reg_use(move |name| {
        let Some(ui) = w.upgrade() else { return };
        if let Some(r) = st(|s| s.reg.iter().find(|x| x.name == name.as_str()).cloned()) {
            add_conn(&ui, p::from_registry(&r, now_ms()));
        }
    });
}

// ── Skills ────────────────────────────────────────────────────────────────────────────────────

fn load_skills(ctx: &Ctx) {
    ctx.api(p::skills, |ui, _, r| {
        st(|s| s.skills = r.unwrap_or_default());
        render_skills(ui);
    });
}

fn render_skills(ui: &AppWindow) {
    let ps = ui.global::<ParentStore>();
    st(|s| {
        let cols: Vec<Vec<PSkillItem>> = (0..3)
            .map(|c| {
                s.skills
                    .skills
                    .iter()
                    .enumerate()
                    .filter(|(i, _)| i % 3 == c)
                    .map(|(_, k)| PSkillItem {
                        id: k.id as i32,
                        name: ss(&k.name),
                        command: ss(k.command.clone().unwrap_or_default()),
                        description: ss(&k.description),
                        enabled: k.enabled != 0.0,
                    })
                    .collect()
            })
            .collect();
        ps.set_skill_cols(model(cols.into_iter().map(model).collect()));
        ps.set_skill_count(s.skills.skills.len() as i32);
        ps.set_examples(model(s.skills.examples.iter().filter(|e| !s.skills.skills.iter().any(|k| k.name == e.name)).map(|e| ss(&e.name)).collect()));
        ps.set_skills_loaded(true);
    });
}

fn set_draft(ps: &ParentStore, d: &p::SkillDraft) {
    ps.set_d_name(ss(&d.name));
    ps.set_d_command(ss(d.command.clone().unwrap_or_default()));
    ps.set_d_description(ss(&d.description));
    ps.set_d_body(ss(&d.body));
    ps.set_d_enabled(d.enabled);
    ps.set_d_error("".into());
}

fn wire_skills(ui: &AppWindow, ctx: &Ctx) {
    let ps = ui.global::<ParentStore>();
    let w = ui.as_weak();
    ps.on_skill_new(move || {
        let Some(ui) = w.upgrade() else { return };
        let ps = ui.global::<ParentStore>();
        set_draft(&ps, &p::SkillDraft { enabled: true, ..Default::default() });
        ps.set_editing(0);
    });
    let w = ui.as_weak();
    ps.on_skill_example(move |name| {
        let Some(ui) = w.upgrade() else { return };
        let Some(e) = st(|s| s.skills.examples.iter().find(|e| e.name == name.as_str()).cloned()) else { return };
        let ps = ui.global::<ParentStore>();
        set_draft(&ps, &e);
        ps.set_editing(0);
    });
    let w = ui.as_weak();
    ps.on_skill_edit(move |id| {
        let Some(ui) = w.upgrade() else { return };
        let Some(k) = st(|s| s.skills.skills.iter().find(|k| k.id == id as i64).cloned()) else { return };
        let ps = ui.global::<ParentStore>();
        set_draft(&ps, &p::SkillDraft { name: k.name, description: k.description, command: k.command, body: k.body, enabled: k.enabled != 0.0 });
        ps.set_editing(id);
    });
    let w = ui.as_weak();
    ps.on_skill_cancel(move || {
        if let Some(ui) = w.upgrade() {
            ui.global::<ParentStore>().set_editing(-1);
        }
    });
    let w = ui.as_weak();
    ps.on_command_typed(move |t| {
        if let Some(ui) = w.upgrade() {
            let clean = p::clean_command(&t);
            if clean != t.as_str() {
                ui.global::<ParentStore>().set_d_command(ss(clean));
            }
        }
    });
    let c = ctx.clone();
    ps.on_skill_save(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let ps = ui.global::<ParentStore>();
        let id = ps.get_editing();
        let d = p::SkillDraft {
            name: ps.get_d_name().to_string(),
            description: ps.get_d_description().to_string(),
            command: Some(ps.get_d_command().to_string()),
            body: ps.get_d_body().to_string(),
            enabled: ps.get_d_enabled(),
        };
        ps.set_d_error("".into());
        c.api(move |cl| p::save_skill(cl, if id > 0 { Some(id as i64) } else { None }, &d), |ui, ctx, r| match r {
            Ok(_) => {
                ui.global::<ParentStore>().set_editing(-1);
                load_skills(ctx);
            }
            Err(e) => ui.global::<ParentStore>().set_d_error(ss(e.message)),
        });
    });
    let c = ctx.clone();
    ps.on_skill_toggle(move |id, on| {
        let Some(k) = st(|s| s.skills.skills.iter().find(|k| k.id == id as i64).cloned()) else { return };
        let d = p::SkillDraft { name: k.name, description: k.description, command: k.command, body: k.body, enabled: on };
        c.api(move |cl| p::save_skill(cl, Some(id as i64), &d), |ui, ctx, r| {
            if let Err(e) = r {
                crate::features::shell::show_error(ui, &e);
            }
            load_skills(ctx);
        });
    });
    let c = ctx.clone();
    ps.on_skill_delete(move |id, name| {
        let Some(ui) = c.ui.upgrade() else { return };
        confirm(&ui, &format!("Delete “{name}”?"), move |_, ctx| {
            ctx.api(move |cl| p::delete_skill(cl, id as i64), |ui, ctx, r| {
                if let Err(e) = r {
                    crate::features::shell::show_error(ui, &e);
                }
                load_skills(ctx);
            });
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clock_words_match_the_web() {
        use chrono::TimeZone;
        let t = |h, m| chrono::Local.with_ymd_and_hms(2026, 11, 3, h, m, 0).single().unwrap().timestamp_millis() as f64;
        assert_eq!(clock(t(15, 0)), "3pm");
        assert_eq!(clock(t(0, 5)), "12:05am");
        assert_eq!(clock(t(12, 30)), "12:30pm");
        assert_eq!(day_label(chrono::Local::now().timestamp_millis() as f64), "Today");
        assert!(when(chrono::Local::now().timestamp_millis() as f64).starts_with("at "));
        assert_eq!(when(t(15, 0)), "3 Nov");
    }

    #[test]
    fn leaving_only_asks_from_a_form_tab() {
        assert!(form_tab("parent-settings") && form_tab("parent-connectors"));
        assert!(!form_tab("parent") && !form_tab("parent-skills"));
    }
}
