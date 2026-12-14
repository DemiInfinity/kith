//! Pip's desk, live (client/src/screens/DeskComputer.tsx, client/src/desktop/*): the child's profile
//! panel › Desk and Kith Parent's "Pip's desk" (read-only) both show it. Screens:
//! ui/screens/desk-computer.slint, desk-apps.slint, desk-make.slint, desk.slint; store: DeskStore.
//!
//! - The stream (kith-core desk_stream::Link) runs only while the desk is on screen: pictures,
//!   pointer, tabs, titles, presence, jobs and notifications come in; watching, taking over and
//!   input go out. Pictures are decoded on the link's thread; the newest wins, each is acknowledged
//!   once drawn (or skipped).
//! - Windows follow kith-core desk_wm (the web's wm.ts); the layout is saved per person.
//! - Items are drawn natively: Markdown through md::rows, SVG through desk_svg::clean, structured
//!   items (quizzes, games…) through desk_items (the rules) and desk-item.slint (the blocks),
//!   other JSON as text. HTML items from before never run in this app, not even in a web view
//!   (docs/desk-items.md): a card with the readable text, "Open on the web" and "Remake for this app".
//! - The desk is always 16:9 (desk_stream::desk_size); full screen is the biggest 16:9 that fits.

use crate::runtime::Ctx;
use crate::{AppWindow, DeskAct, DeskChar, DeskDay, DeskFile, DeskIcon, DeskJob, DeskKind, DeskNote, DeskStore, DeskTab, DeskVisit, DeskWin, ShellStore};
use kith_core::api::desk::{self as api, Folder, Opened, Visit};
use kith_core::desk_items::{self as items, Play, Rng};
use kith_core::desk_live::{self, Effect, KeyIn, Live};
use kith_core::desk_stream::{self as ds, ClientMsg, InputEvent, Link, LinkEvent, LinkStatus, Watch};
use kith_core::desk_wm::{Bounds, Win, WinState, Wm};
use kith_core::http::ApiError;
use kith_core::types::Me;
use slint::{ComponentHandle, Image, Model, ModelRc, Rgb8Pixel, SharedPixelBuffer, SharedString, VecModel};
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const QUALITY: [&str; 3] = ["auto", "high", "saver"];

/// A saved quality: high or saver, anything else is auto (as BrowserApp reads it).
fn quality_index(q: Option<&str>) -> usize {
    QUALITY.iter().position(|x| Some(*x) == q).unwrap_or(0)
}

/// What an item window shows.
#[derive(Default)]
struct ItemWin {
    opened: Option<Opened>,
    v: Option<i64>,
    msg: String,
    md: Option<ModelRc<crate::MdRow>>,
    svg: Option<Image>,
    loading: bool,
    /// A structured item being played, with its random numbers and its checked drawings.
    play: Option<Play>,
    rng: Option<Rng>,
    pics: RefCell<HashMap<String, Image>>,
    md_cache: RefCell<HashMap<String, ModelRc<crate::MdRow>>>,
    /// An HTML item from before: its readable text.
    legacy_text: String,
}

impl ItemWin {
    /// A tap, key or the clock in a structured item.
    fn act(&mut self, a: &str) {
        let (Some(p), Some(r)) = (self.play.as_mut(), self.rng.as_mut()) else { return };
        let mut rand = || r.next_f64();
        p.act(a, now_ms(), &mut rand);
    }
    fn blocks(&self) -> Vec<crate::DeskBlock> {
        let Some(p) = &self.play else { return vec![] };
        let (mut pics, mut mds) = (self.pics.borrow_mut(), self.md_cache.borrow_mut());
        p.view(now_ms()).into_iter().map(|b| block_row(b, &mut pics, &mut mds)).collect()
    }
}

/// One desk_items block as the .slint struct, drawings checked by desk_svg and cached.
fn block_row(b: items::Block, pics: &mut HashMap<String, Image>, mds: &mut HashMap<String, ModelRc<crate::MdRow>>) -> crate::DeskBlock {
    let text = b.text.clone().unwrap_or_default();
    let mut row = crate::DeskBlock {
        t: b.t.into(),
        text: text.as_str().into(),
        sub: b.sub.unwrap_or_default().into(),
        body: b.body.unwrap_or_default().into(),
        value: b.value.unwrap_or(0.0) as f32,
        layout: b.layout.unwrap_or("").into(),
        cols: b.cols.unwrap_or(0) as i32,
        items: model(b.items.unwrap_or_default().into_iter().map(|x| crate::DeskBtn { id: x.id.into(), label: x.label.into(), state: x.state.into(), style: x.style.into() }).collect()),
        ..Default::default()
    };
    if b.t == "md" {
        row.md = mds.entry(text.clone()).or_insert_with(|| crate::md::rows(&text)).clone();
    }
    if let Some(svg) = &b.svg {
        row.text = b.label.unwrap_or_default().into();
        row.svg = pics.entry(svg.clone()).or_insert_with(|| kith_core::desk_svg::clean(&items::with_svg_ns(svg)).and_then(|s| Image::load_from_svg_data(s.as_bytes()).ok()).unwrap_or_default()).clone();
    }
    if let Some(hex) = &b.hex {
        row.color = hex_color(hex);
    }
    row
}

fn hex_color(hex: &str) -> slint::Color {
    let h = hex.trim_start_matches('#');
    let v = u32::from_str_radix(h, 16).unwrap_or(0);
    if h.len() == 6 {
        slint::Color::from_rgb_u8((v >> 16) as u8, (v >> 8) as u8, v as u8)
    } else {
        slint::Color::from_rgb_u8(0, 0, 0)
    }
}

struct State {
    shown: bool,
    can_edit: bool,
    name: String,
    parent_label: String,
    kinds: Vec<String>,
    live: Live,
    link_gen: u64,
    wm: Wm,
    bounds: Bounds,
    layout_loaded: bool,
    saved_layout: serde_json::Value,
    layout_changed: Option<Instant>,
    view: Option<api::Desk>,
    desk_loaded_at: Option<Instant>,
    items: HashMap<String, ItemWin>,
    has_picture: bool,
    mine: Option<(f64, f64)>,
    clicks: ds::Clicks,
    quality: usize,
    watch_sent: Option<Watch>,
    awake: bool,
    last_poke: Instant,
    was_busy: bool,
    toast_until: Vec<(String, Instant)>,
    error_until: Option<Instant>,
    folder: Folder,
    files_msg: String,
    activity: Vec<api::Activity>,
    activity_at: Option<Instant>,
    binning: Option<String>,
    making: bool,
    kind: usize,
    chapters: i64,
    chars: Vec<(i64, String, bool)>,
    visits_open: bool,
    visits: Option<Vec<Visit>>,
    room_w: f64,
    win: (f64, f64),
    full: bool,
    /// Asked for from elsewhere (the OC workshop) before the desk was on screen.
    pending: Option<Pending>,
    /// Item windows opened from the OC gallery: they carry the web ItemViewer's Google row.
    google_wins: std::collections::HashSet<String>,
}

#[derive(Clone)]
enum Pending {
    Item(String),
    Make(Vec<i64>),
}

impl Default for State {
    fn default() -> Self {
        State {
            shown: false,
            can_edit: true,
            name: "Pip".into(),
            parent_label: "your grown-up".into(),
            kinds: vec![],
            live: Live::default(),
            link_gen: 0,
            wm: Wm::default(),
            bounds: Bounds { w: 1100.0, h: 640.0 },
            layout_loaded: false,
            saved_layout: serde_json::Value::Null,
            layout_changed: None,
            view: None,
            desk_loaded_at: None,
            items: HashMap::new(),
            has_picture: false,
            mine: None,
            clicks: ds::Clicks::default(),
            quality: 0,
            watch_sent: None,
            awake: true,
            last_poke: Instant::now(),
            was_busy: false,
            toast_until: vec![],
            error_until: None,
            folder: Folder::All,
            files_msg: String::new(),
            activity: vec![],
            activity_at: None,
            binning: None,
            making: false,
            kind: 0,
            chapters: 1,
            chars: vec![],
            visits_open: false,
            visits: None,
            room_w: 444.0,
            win: (1440.0, 900.0),
            full: false,
            pending: None,
            google_wins: Default::default(),
        }
    }
}

thread_local! {
    static S: RefCell<State> = RefCell::new(State::default());
    static LINK: RefCell<Option<Link>> = const { RefCell::new(None) };
    static WINS: RefCell<Option<Rc<VecModel<DeskWin>>>> = const { RefCell::new(None) };
    static TICK: RefCell<Option<slint::Timer>> = const { RefCell::new(None) };
}

fn with<R>(f: impl FnOnce(&mut State) -> R) -> R {
    S.with(|s| f(&mut s.borrow_mut()))
}

fn send(m: ClientMsg) {
    LINK.with(|l| {
        if let Some(l) = l.borrow().as_ref() {
            l.send(m);
        }
    });
}

fn model<T: Clone + 'static>(v: Vec<T>) -> ModelRc<T> {
    ModelRc::new(VecModel::from(v))
}

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}

/// "9am", "9:38pm" (bits.tsx's clock).
pub fn clock(ts_ms: f64) -> String {
    use chrono::{Local, TimeZone, Timelike};
    let Some(t) = Local.timestamp_millis_opt(ts_ms as i64).single() else { return String::new() };
    let (h, m) = (t.hour(), t.minute());
    let h12 = if h % 12 == 0 { 12 } else { h % 12 };
    let mins = if m == 0 { String::new() } else { format!(":{m:02}") };
    format!("{h12}{mins}{}", if h < 12 { "am" } else { "pm" })
}

/// "Saturday 28 November" (the journal's days).
pub fn long_day(day: &str) -> String {
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").map(|d| d.format("%A %-d %B").to_string()).unwrap_or_else(|_| day.to_string())
}

fn short_date(ts_ms: f64) -> String {
    use chrono::{Local, TimeZone};
    Local.timestamp_millis_opt(ts_ms as i64).single().map(|t| t.format("%-d %b").to_string()).unwrap_or_default()
}

fn words(ui: &AppWindow, e: &ApiError) -> String {
    if let Some(t) = &e.told {
        crate::features::help::open_told(ui, t);
        return String::new();
    }
    e.message.clone()
}

/// The desk is on screen: the child's profile panel on its Desk tab, or Kith Parent's desk section.
fn on_screen(ui: &AppWindow) -> bool {
    let s = ui.global::<ShellStore>();
    if s.get_phase() != "app" {
        return false;
    }
    if s.get_role() == "parent" {
        s.get_section() == "desk"
    } else {
        s.get_profile_open() && s.get_profile_tab() == "desk" && s.get_section() != "talk"
    }
}

fn app_label(app: &str, name: &str) -> String {
    match app {
        "browser" => format!("{name}’s browser"),
        "files" => "Files".into(),
        "todo" => format!("{name}’s to-do"),
        "journal" => format!("{name}’s journal"),
        "about" => "About".into(),
        _ => String::new(),
    }
}

fn app_icon(app: &str) -> &'static str {
    match app {
        "browser" => "compass",
        "files" => "folder",
        "todo" => "check",
        "journal" => "journal",
        "about" => "question",
        _ => "",
    }
}

fn item_glyph(s: &State, id: &str) -> String {
    s.view.as_ref().and_then(|v| v.items.iter().find(|i| i.id == id)).map(|i| i.icon.clone()).filter(|i| !i.is_empty()).unwrap_or_else(|| "📄".into())
}

// ── Wiring ─────────────────────────────────────────────────────────────────────────────────

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let d = ui.global::<DeskStore>();
    let wins = Rc::new(VecModel::<DeskWin>::default());
    d.set_windows(ModelRc::from(wins.clone()));
    WINS.with(|w| *w.borrow_mut() = Some(wins));

    let c = ctx.clone();
    d.on_area(move |w, h| {
        let Some(ui) = c.ui.upgrade() else { return };
        let b = Bounds { w: w as f64, h: h as f64 };
        if b.w < 1.0 || b.h < 1.0 {
            return;
        }
        with(|s| {
            s.bounds = b;
            s.wm.fit(b);
        });
        render_windows(&ui);
        update_watch(&ui);
    });
    let c = ctx.clone();
    d.on_room(move |w| {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| s.room_w = w as f64);
        size_desk(&ui);
    });

    // Windows
    let c = ctx.clone();
    d.on_open_app(move |app| {
        let Some(ui) = c.ui.upgrade() else { return };
        open(&ui, &c, &app, None, None);
    });
    let c = ctx.clone();
    d.on_open_item(move |id| {
        let Some(ui) = c.ui.upgrade() else { return };
        let title = with(|s| s.view.as_ref().and_then(|v| v.items.iter().find(|i| i.id == id.as_str())).map(|i| i.title.clone()));
        open(&ui, &c, "item", Some(&id), title.as_deref());
    });
    let c = ctx.clone();
    d.on_focus(move |id| wm_do(&c, |wm, _| wm.focus(&id)));
    let c = ctx.clone();
    d.on_move(move |id, x, y| wm_do(&c, |wm, b| wm.move_to(&id, x as f64, y as f64, b)));
    let c = ctx.clone();
    d.on_resize(move |id, w, h| wm_do(&c, |wm, b| wm.resize(&id, w as f64, h as f64, b)));
    let c = ctx.clone();
    d.on_minimise(move |id| wm_do(&c, |wm, _| wm.minimise(&id)));
    let c = ctx.clone();
    d.on_toggle_max(move |id| wm_do(&c, |wm, _| wm.toggle_max(&id)));
    let c = ctx.clone();
    d.on_close_win(move |id| {
        with(|s| {
            s.items.remove(id.as_str());
        });
        wm_do(&c, |wm, _| wm.close(&id));
    });
    let c = ctx.clone();
    d.on_task(move |id| {
        wm_do(&c, |wm, _| {
            let top = wm.focused.as_deref() == Some(id.as_str()) && wm.get(&id).is_some_and(|w| w.state != WinState::Min);
            if top { wm.minimise(&id) } else { wm.restore(&id) }
        })
    });
    let c = ctx.clone();
    d.on_poke(move || {
        if let Some(ui) = c.ui.upgrade() {
            poke(&ui);
        }
    });

    // The screen, menus, notifications
    let c = ctx.clone();
    d.on_set_full(move |on| {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| s.full = on);
        ui.global::<DeskStore>().set_full(on);
        size_desk(&ui);
    });
    let c = ctx.clone();
    d.on_sleep(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        ui.global::<DeskStore>().set_start_open(false);
        go_to_sleep(&ui);
    });
    let c = ctx.clone();
    d.on_wake(move || {
        if let Some(ui) = c.ui.upgrade() {
            poke(&ui);
        }
    });
    let c = ctx.clone();
    d.on_make(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        ui.global::<DeskStore>().set_start_open(false);
        if with(|s| s.view.as_ref().is_some_and(|v| v.energy.can_work)) {
            open_make(&ui, &c, vec![]);
        }
    });
    let c = ctx.clone();
    d.on_toast_open(move |id| {
        let Some(ui) = c.ui.upgrade() else { return };
        let t = with(|s| {
            let t = s.live.toasts.iter().find(|t| t.id == id.as_str()).cloned();
            s.live.drop_toast(&id);
            t
        });
        if let Some(t) = t {
            match &t.file_id {
                Some(f) => open(&ui, &c, "item", Some(f), Some(&desk_live::ready_title(&t.title))),
                None => open(&ui, &c, "todo", None, None),
            }
        }
        render_live(&ui);
    });
    let c = ctx.clone();
    d.on_inbox_open(move |id| {
        let Some(ui) = c.ui.upgrade() else { return };
        let n = with(|s| s.live.inbox.iter().find(|t| t.id == id.as_str()).cloned());
        if let Some(n) = n {
            match &n.file_id {
                Some(f) => open(&ui, &c, "item", Some(f), None),
                None => open(&ui, &c, "todo", None, None),
            }
        }
        ui.global::<DeskStore>().set_bell_open(false);
    });
    let c = ctx.clone();
    d.on_clear_inbox(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| s.live.inbox.clear());
        render_live(&ui);
    });

    // The browser
    let c = ctx.clone();
    d.on_dismiss_block(move || {
        with(|s| s.live.dismiss_block());
        if let Some(ui) = c.ui.upgrade() {
            render_browser(&ui);
        }
    });
    let c = ctx.clone();
    d.on_ask_to_visit(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let d = ui.global::<DeskStore>();
        if !with(|s| s.live.may_ask()) || d.get_ask_busy() || d.get_ask_sent() {
            return;
        }
        let reason = d.get_ask_reason().trim().to_string();
        if reason.encode_utf16().count() > 200 || (reason.is_empty() && d.get_reason_required()) {
            d.set_ask_message("Please give a reason in 200 characters or fewer.".into());
            return;
        }
        d.set_ask_busy(true);
        d.set_ask_message("Sending…".into());
        let url = d.get_blocked_url().to_string();
        let target = url.clone();
        c.api(move |client| api::ask_to_visit(client, &target, &reason), move |ui, _, result| {
            let d = ui.global::<DeskStore>();
            if d.get_blocked_url() != url.as_str() { return; }
            d.set_ask_busy(false);
            match result {
                Ok(reply) => {
                    d.set_ask_sent(true);
                    d.set_ask_message(reply.message.into());
                    d.set_ask_reason("".into());
                }
                Err(err) => d.set_ask_message(err.message.into()),
            }
        });
    });
    d.on_nav(|a| send(ClientMsg::nav(&a)));
    d.on_tab_switch(|i| send(ClientMsg::tab("switch", i as i64)));
    d.on_tab_close(|i| send(ClientMsg::tab("close", i as i64)));
    let c = ctx.clone();
    d.on_go(move |typed| {
        let u = typed.trim();
        if !u.is_empty() {
            with(|s| s.live.dismiss_block());
            if let Some(ui) = c.ui.upgrade() { render_browser(&ui); }
            send(ClientMsg::go(&ds::address_for(u)));
        }
    });
    d.on_drive(|| {
        let driving = with(|s| s.live.driving());
        send(if driving { ClientMsg::Release } else { ClientMsg::Takeover });
    });
    // The quality choice is remembered between runs, as the web keeps it in localStorage.
    // (Read back in `signed_in`.)
    let dir = crate::config::dir(crate::bundle_id(ctx.app));
    let c = ctx.clone();
    d.on_set_quality(move |i| {
        let Some(ui) = c.ui.upgrade() else { return };
        let q = (i.max(0) as usize).min(2);
        with(|s| s.quality = q);
        ui.global::<DeskStore>().set_quality(q as i32);
        update_watch(&ui);
        let mut saved = crate::config::load_from(&dir);
        saved.desk_quality = Some(QUALITY[q].to_string());
        let _ = crate::config::save_to(&dir, &saved);
    });
    let c = ctx.clone();
    d.on_pointer(move |kind, fx, fy, b| {
        let Some(ui) = c.ui.upgrade() else { return };
        pointer(&ui, &kind, fx as f64, fy as f64, b);
    });
    d.on_wheel(|fx, fy, dx, dy| {
        if !with(|s| s.live.driving()) {
            return;
        }
        let (x, y) = page_at(fx as f64, fy as f64);
        input(InputEvent::Wheel { x, y, dx: -(dx as f64), dy: -(dy as f64) });
    });
    d.on_key(|text, shift, shortcut| {
        if !with(|s| s.live.driving()) {
            return false;
        }
        if shortcut {
            // Paste is the one shortcut: it arrives as typed text (BrowserApp's onPaste).
            if text.as_str() == "v" {
                let t = paste_text();
                if !t.is_empty() {
                    input(InputEvent::Text { text: t });
                }
                return true;
            }
            return false;
        }
        match desk_live::key_in(&text, shift) {
            Some(KeyIn::Key(k)) => {
                input(InputEvent::Key { key: k.into(), shift });
                true
            }
            Some(KeyIn::Text(t)) => {
                input(InputEvent::Text { text: t });
                true
            }
            None => false,
        }
    });

    // Files
    let c = ctx.clone();
    d.on_pick_folder(move |i| {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| s.folder = api::FOLDERS.get(i.max(0) as usize).map(|f| f.0).unwrap_or(Folder::All));
        render_files(&ui);
    });
    let c = ctx.clone();
    d.on_rename(move |id, text| {
        let Some(ui) = c.ui.upgrade() else { return };
        ui.global::<DeskStore>().set_renaming("".into());
        let t = text.trim().to_string();
        let same = with(|s| s.view.as_ref().and_then(|v| v.items.iter().find(|i| i.id == id.as_str())).is_some_and(|i| i.title == t));
        if t.is_empty() || same {
            return;
        }
        let id = id.to_string();
        c.api(move |cl| api::rename(cl, &id, &t), |ui, ctx, r| {
            let msg = match r {
                Ok(_) => String::new(),
                Err(e) => words(ui, &e),
            };
            with(|s| s.files_msg = msg);
            render_files(ui);
            load_desk(ctx);
        });
    });
    let c = ctx.clone();
    d.on_fav(move |id| {
        let on = with(|s| s.view.as_ref().and_then(|v| v.items.iter().find(|i| i.id == id.as_str())).map(|i| !i.favourite)).unwrap_or(true);
        let id = id.to_string();
        c.api(move |cl| api::favourite(cl, &id, on), |ui, ctx, r| {
            if let Err(e) = r {
                let m = words(ui, &e);
                with(|s| s.files_msg = m);
                render_files(ui);
            }
            load_desk(ctx);
        });
    });
    let c = ctx.clone();
    d.on_bin(move |id| {
        let Some(ui) = c.ui.upgrade() else { return };
        let title = with(|s| s.view.as_ref().and_then(|v| v.items.iter().find(|i| i.id == id.as_str())).map(|i| i.title.clone())).unwrap_or_default();
        with(|s| s.binning = Some(id.to_string()));
        let d = ui.global::<DeskStore>();
        d.set_confirm_text(format!("Move “{title}” to the desk’s bin?").into());
        d.set_confirm_open(true);
    });
    let c = ctx.clone();
    d.on_confirm_no(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| s.binning = None);
        ui.global::<DeskStore>().set_confirm_open(false);
    });
    let c = ctx.clone();
    d.on_confirm_yes(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        ui.global::<DeskStore>().set_confirm_open(false);
        let Some(id) = with(|s| s.binning.take()) else { return };
        c.api(move |cl| api::remove(cl, &id), |ui, ctx, r| {
            match r {
                Ok(_) => ui.global::<DeskStore>().set_sel("".into()),
                Err(e) => {
                    let m = words(ui, &e);
                    with(|s| s.files_msg = m);
                    render_files(ui);
                }
            }
            load_desk(ctx);
        });
    });

    // An item
    let c = ctx.clone();
    d.on_item_version(move |wid, i| {
        let v = with(|s| s.items.get(wid.as_str()).and_then(|it| it.opened.as_ref()).and_then(|o| o.versions.get(i.max(0) as usize).copied()));
        with(|s| {
            if let Some(it) = s.items.get_mut(wid.as_str()) {
                it.v = v;
            }
        });
        load_item(&c, &wid);
    });
    let c = ctx.clone();
    d.on_item_newest(move |wid| {
        with(|s| {
            if let Some(it) = s.items.get_mut(wid.as_str()) {
                it.v = None;
            }
        });
        load_item(&c, &wid);
    });
    let c = ctx.clone();
    d.on_item_ask(move |wid, text| {
        let change = text.trim().to_string();
        if change.is_empty() {
            return;
        }
        let Some(id) = wid.strip_prefix("item:").map(str::to_string) else { return };
        let wid = wid.to_string();
        c.api(move |cl| api::change(cl, &id, &change), move |ui, ctx, r| {
            let msg = match r {
                Ok(_) => "On it! The new version will appear here when it’s ready.".to_string(),
                Err(e) => words(ui, &e),
            };
            with(|s| {
                if let Some(it) = s.items.get_mut(&wid) {
                    it.msg = msg;
                }
            });
            render_windows(ui);
            load_desk(ctx);
        });
    });
    // ItemViewer's Save to Google: saved, said so, and opened in the browser.
    let c = ctx.clone();
    d.on_item_google(move |wid| {
        let Some(id) = wid.strip_prefix("item:").map(str::to_string) else { return };
        let wid = wid.to_string();
        c.api(move |cl| api::google(cl, &id), move |ui, ctx, r| {
            let msg = match r {
                Ok(saved) => {
                    ctx.services.desktop.open_url(&saved.url);
                    "Saved to your Google Drive.".to_string()
                }
                Err(e) => words(ui, &e),
            };
            with(|s| {
                if let Some(it) = s.items.get_mut(&wid) {
                    it.msg = msg;
                }
            });
            render_windows(ui);
            load_desk(ctx);
        });
    });
    let c = ctx.clone();
    d.on_open_link(move |url| {
        c.services.desktop.open_url(&url);
    });
    let c = ctx.clone();
    d.on_open_web(move || {
        if let Some(ui) = c.ui.upgrade() {
            ui.global::<ShellStore>().invoke_open_web("desk".into());
        }
    });
    // A structured item: a tap (or ← →) runs its rules here, then it's drawn again.
    let c = ctx.clone();
    d.on_item_act(move |wid, a| {
        with(|s| {
            if let Some(it) = s.items.get_mut(wid.as_str()) {
                it.act(&a);
            }
        });
        if let Some(ui) = c.ui.upgrade() {
            render_windows(&ui);
        }
    });
    // An HTML item from before: in the default browser, on Kith's own desk (/desk?item=…).
    let c = ctx.clone();
    d.on_item_web(move |wid| {
        let Some(id) = wid.strip_prefix("item:") else { return };
        if let Some(server) = c.session.server() {
            let q: String = url::form_urlencoded::byte_serialize(id.as_bytes()).collect();
            c.services.desktop.open_url(&format!("{server}/desk?item={q}"));
        }
    });
    // "Remake for this app": only from her tap; it uses the desk's energy like anything Pip makes.
    let c = ctx.clone();
    d.on_item_remake(move |wid| {
        let Some(id) = wid.strip_prefix("item:").map(str::to_string) else { return };
        let wid = wid.to_string();
        c.api(move |cl| api::remake(cl, &id), move |ui, ctx, r| {
            let msg = match r {
                Ok(_) => "On it! The new one will appear on the desk when it’s ready, and this one stays.".to_string(),
                Err(e) => words(ui, &e),
            };
            with(|s| {
                if let Some(it) = s.items.get_mut(&wid) {
                    it.msg = msg;
                }
            });
            render_windows(ui);
            load_desk(ctx);
        });
    });

    // Make something
    let c = ctx.clone();
    d.on_pick_kind(move |i| {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| s.kind = i.max(0) as usize);
        render_make(&ui);
    });
    let c = ctx.clone();
    d.on_pick_chapters(move |n| {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| s.chapters = n.clamp(1, 3) as i64);
        render_make(&ui);
    });
    let c = ctx.clone();
    d.on_toggle_char(move |id| {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| {
            for ch in s.chars.iter_mut().filter(|ch| ch.0 == id as i64) {
                ch.2 = !ch.2;
            }
        });
        render_make(&ui);
    });
    let c = ctx.clone();
    d.on_make_close(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| s.making = false);
        ui.global::<DeskStore>().set_making(false);
    });
    let c = ctx.clone();
    d.on_make_go(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let d = ui.global::<DeskStore>();
        let brief = d.get_make_brief().to_string();
        if brief.trim().is_empty() {
            return;
        }
        let m = with(|s| {
            let kind = s.kinds.get(s.kind).cloned().unwrap_or_else(|| "quiz".into());
            let title = d.get_make_title().trim().to_string();
            let title = if title.is_empty() { api::kind_label(&kind).unwrap_or(&kind).to_string() } else { title };
            api::Make { chapters: (kind == "story").then_some(s.chapters), kind, title, brief, character_ids: s.chars.iter().filter(|c| c.2).map(|c| c.0).collect() }
        });
        c.api(move |cl| api::make(cl, &m), |ui, ctx, r| match r {
            Ok(_) => {
                with(|s| s.making = false);
                ui.global::<DeskStore>().set_making(false);
                load_desk(ctx);
                open(ui, ctx, "todo", None, None);
            }
            Err(e) => {
                let w = words(ui, &e);
                ui.global::<DeskStore>().set_make_error(w.into());
            }
        });
    });

    // Every page today
    let c = ctx.clone();
    d.on_toggle_visits(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let (open_now, need) = with(|s| {
            s.visits_open = !s.visits_open;
            (s.visits_open, s.visits_open && s.visits.is_none())
        });
        ui.global::<DeskStore>().set_visits_open(open_now);
        if need {
            c.api(api::browser, |ui, _ctx, r| {
                with(|s| s.visits = Some(r.map(|b| b.visits).unwrap_or_default()));
                render_visits(ui);
            });
        }
    });
}

/// Someone signed in: who's looking, and the timer that watches whether the desk is on screen.
pub fn signed_in(ui: &AppWindow, ctx: &Ctx, me: &Me) {
    let child = ctx.app.as_str() == "child";
    with(|s| {
        *s = State { can_edit: child, name: if me.profile.name.is_empty() { "Pip".into() } else { me.profile.name.clone() }, parent_label: if me.parent_label.is_empty() { "your grown-up".into() } else { me.parent_label.clone() }, kinds: me.kinds.clone(), ..State::default() };
    });
    stop_link();
    let d = ui.global::<DeskStore>();
    let q = quality_index(crate::config::load_from(&crate::config::dir(crate::bundle_id(ctx.app))).desk_quality.as_deref());
    with(|s| s.quality = q);
    d.set_quality(q as i32);
    d.set_can_edit(child);
    d.set_name(with(|s| s.name.clone()).into());
    d.set_parent_label(with(|s| s.parent_label.clone()).into());
    d.set_full(false);
    d.set_making(false);
    d.set_confirm_open(false);
    if let Some(w) = WINS.with(|w| w.borrow().clone()) {
        w.set_vec(vec![]);
    }
    let c = ctx.clone();
    let t = slint::Timer::default();
    t.start(slint::TimerMode::Repeated, Duration::from_millis(150), move || {
        if let Some(ui) = c.ui.upgrade() {
            tick(&ui, &c);
        }
    });
    TICK.with(|x| *x.borrow_mut() = Some(t));
}

/// Opens one of Pip's things on the desk (the OC workshop's gallery): the desk comes up, then its window.
pub fn open_item(ui: &AppWindow, ctx: &Ctx, id: &str) {
    ask_desk(ui, ctx, Pending::Item(id.to_string()));
}

/// The Make sheet with these characters starring (the OC workshop's "Make something with …").
pub fn make_with(ui: &AppWindow, ctx: &Ctx, characters: Vec<i64>) {
    ask_desk(ui, ctx, Pending::Make(characters));
}

fn ask_desk(ui: &AppWindow, ctx: &Ctx, p: Pending) {
    with(|s| s.pending = Some(p));
    crate::features::shell::navigate(ui, ctx, "desk");
    if with(|s| s.shown && s.layout_loaded) {
        run_pending(ui, ctx);
    }
}

fn run_pending(ui: &AppWindow, ctx: &Ctx) {
    match with(|s| s.pending.take()) {
        Some(Pending::Item(id)) => {
            let title = with(|s| {
                s.google_wins.insert(kith_core::desk_wm::win_id("item", Some(&id)));
                s.view.as_ref().and_then(|v| v.items.iter().find(|i| i.id == id)).map(|i| i.title.clone())
            });
            open(ui, ctx, "item", Some(&id), title.as_deref());
        }
        Some(Pending::Make(chars)) => {
            open_make(ui, ctx, chars);
        }
        None => {}
    }
}

// ── Coming and going ───────────────────────────────────────────────────────────────────────

fn tick(ui: &AppWindow, ctx: &Ctx) {
    let shown = on_screen(ui);
    let was = with(|s| std::mem::replace(&mut s.shown, shown));
    // The window's size (full screen, and the desk's 16:9 box never taller than 78% of it).
    let size = ui.window().size().to_logical(ui.window().scale_factor());
    let win = (size.width as f64, size.height as f64);
    if with(|s| std::mem::replace(&mut s.win, win)) != win {
        size_desk(ui);
    }
    if shown && !was {
        start(ui, ctx);
    } else if !shown && was {
        stop(ui);
    }
    if !shown {
        return;
    }
    // A running revision timer counts down (and moves on to its next phase) by itself.
    let timing = with(|s| {
        let mut any = false;
        for it in s.items.values_mut().filter(|it| it.play.as_ref().is_some_and(Play::ticking)) {
            it.act("tick");
            any = true;
        }
        any
    });
    if timing {
        render_windows(ui);
    }
    let now = Instant::now();
    let d = ui.global::<DeskStore>();
    let clock_line = {
        use chrono::Local;
        format!("{} {}", Local::now().format("%a"), clock(now_ms()))
    };
    if d.get_clock() != clock_line.as_str() {
        d.set_clock(clock_line.into());
    }
    // Toasts last 7 seconds, errors 5.
    let mut changed = false;
    with(|s| {
        let gone: Vec<String> = s.toast_until.iter().filter(|t| t.1 <= now).map(|t| t.0.clone()).collect();
        for id in &gone {
            s.live.drop_toast(id);
        }
        s.toast_until.retain(|t| t.1 > now);
        changed |= !gone.is_empty();
        if s.error_until.is_some_and(|t| t <= now) {
            s.error_until = None;
            s.live.error.clear();
            changed = true;
        }
    });
    if changed {
        render_live(ui);
    }
    // The screen sleeps after two quiet minutes (not while Pip reads or someone drives).
    let sleepy = with(|s| s.awake && !s.live.driving() && !s.live.busy() && now.duration_since(s.last_poke) > Duration::from_secs(120));
    if sleepy {
        go_to_sleep(ui);
    }
    // The layout is saved 0.8 s after the last change.
    let save = with(|s| {
        if !s.layout_loaded {
            return None;
        }
        let l = s.wm.to_layout();
        if l != s.saved_layout {
            match s.layout_changed {
                None => s.layout_changed = Some(now),
                Some(t) if now.duration_since(t) >= Duration::from_millis(800) => {
                    s.layout_changed = None;
                    s.saved_layout = l.clone();
                    return Some(l);
                }
                _ => {}
            }
        } else {
            s.layout_changed = None;
        }
        None
    });
    if let Some(l) = save {
        ctx.api(move |c| api::save_desktop(c, &l), |_, _, _| {});
    }
    // The desk every 30 seconds; today's activity every 15 while the to-do is open.
    if with(|s| s.desk_loaded_at.is_some_and(|t| now.duration_since(t) > Duration::from_secs(30))) {
        load_desk(ctx);
    }
    let todo_open = with(|s| s.wm.get("todo").is_some() && s.activity_at.is_none_or(|t| now.duration_since(t) > Duration::from_secs(15)));
    if todo_open {
        load_activity(ctx);
    }
}

fn start(ui: &AppWindow, ctx: &Ctx) {
    with(|s| {
        s.live = Live::default();
        s.wm = Wm::default();
        s.items.clear();
        s.layout_loaded = false;
        s.has_picture = false;
        s.awake = true;
        s.last_poke = Instant::now();
        s.watch_sent = None;
        s.visits = None;
        s.visits_open = false;
        s.activity_at = None;
    });
    let d = ui.global::<DeskStore>();
    d.set_visits_open(false);
    d.set_visits_loaded(false);
    d.set_has_picture(false);
    d.set_start_open(false);
    d.set_bell_open(false);
    start_link(ui, ctx);
    load_desk(ctx);
    ctx.api(api::desktop, |ui, ctx, r| {
        with(|s| {
            let b = s.bounds;
            let loaded = match &r {
                Ok(l) if !l.is_null() => s.wm.load(l, b),
                _ => false,
            };
            if !loaded {
                s.wm.open("browser", None, None, b);
            }
            s.saved_layout = s.wm.to_layout();
            s.layout_loaded = true;
        });
        // Things that were open last time open again (their content is fetched afresh).
        let fresh: Vec<String> = with(|s| s.wm.windows.iter().filter(|w| w.app == "item" && !s.items.contains_key(&w.id)).map(|w| w.id.clone()).collect());
        for wid in fresh {
            with(|s| s.items.insert(wid.clone(), ItemWin::default()));
            load_item(ctx, &wid);
        }
        render_windows(ui);
        update_watch(ui);
        run_pending(ui, ctx);
    });
    // A source link from a chat reply opens here, in Pip's browser (under the family's rules).
    if with(|s| s.can_edit)
        && let Some(url) = crate::features::chat::take_desk_link()
    {
        ctx.api(move |c| api::takeover(c, &url), |_, _, _| {});
    }
    render_all(ui);
}

fn stop(ui: &AppWindow) {
    stop_link();
    with(|s| {
        s.full = false;
        s.making = false;
    });
    let d = ui.global::<DeskStore>();
    d.set_full(false);
    d.set_making(false);
    d.set_confirm_open(false);
}

fn stop_link() {
    LINK.with(|l| {
        if let Some(l) = l.borrow_mut().take() {
            l.close();
        }
    });
}

type Slot = Arc<Mutex<Option<(i64, u32, u32, Vec<u8>)>>>;

fn start_link(_ui: &AppWindow, ctx: &Ctx) {
    stop_link();
    let Some(server) = ctx.session.server() else { return };
    let token = ctx.session.token().and_then(|t| t.get());
    let url = ds::stream_url(&server, ctx.app.as_str());
    let link_no = with(|s| {
        s.link_gen += 1;
        s.link_gen
    });
    let slot: Slot = Arc::new(Mutex::new(None));
    let c = ctx.clone();
    let link = Link::start(url, token, move |ev| match ev {
        LinkEvent::Frame(f) => {
            if f.header.fmt != "jpeg" {
                let seq = f.header.seq;
                c.on_ui(move |_, _| send(ClientMsg::Ack { seq }));
                return;
            }
            let seq = f.header.seq;
            let Some((w, h, px)) = ds::decode_jpeg(&f.image) else {
                c.on_ui(move |_, _| send(ClientMsg::Ack { seq }));
                return;
            };
            let prev = slot.lock().unwrap_or_else(|e| e.into_inner()).replace((seq, w, h, px));
            match prev {
                // Still waiting to draw the last: that one's skipped (and acknowledged).
                Some(p) => c.on_ui(move |_, _| send(ClientMsg::Ack { seq: p.0 })),
                None => {
                    let slot = slot.clone();
                    c.on_ui(move |ui, _| {
                        let Some((seq, w, h, px)) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() else { return };
                        if with(|s| s.link_gen) == link_no {
                            let buf = SharedPixelBuffer::<Rgb8Pixel>::clone_from_slice(&px, w, h);
                            let d = ui.global::<DeskStore>();
                            d.set_picture(Image::from_rgb8(buf));
                            if !with(|s| std::mem::replace(&mut s.has_picture, true)) {
                                render_browser(ui);
                            }
                        }
                        send(ClientMsg::Ack { seq });
                    });
                }
            }
        }
        other => c.on_ui(move |ui, ctx| {
            if with(|s| s.link_gen) == link_no {
                link_event(ui, ctx, other);
            }
        }),
    });
    LINK.with(|l| *l.borrow_mut() = Some(link));
}

fn link_event(ui: &AppWindow, ctx: &Ctx, ev: LinkEvent) {
    match ev {
        LinkEvent::Status(st) => {
            with(|s| s.live.status = st);
            if st == LinkStatus::Open {
                // A reconnect: the link says `watch` again by itself.
            }
            render_live(ui);
        }
        LinkEvent::Message(m) => {
            let effect = with(|s| s.live.apply(m));
            match effect {
                Some(Effect::ReloadDesk) => load_desk(ctx),
                Some(Effect::Toast(id)) => with(|s| {
                    s.toast_until.retain(|t| t.0 != id);
                    s.toast_until.push((id, Instant::now() + Duration::from_secs(7)));
                }),
                Some(Effect::Error) => with(|s| s.error_until = Some(Instant::now() + Duration::from_secs(5))),
                None => {}
            }
            // When Pip starts browsing, its browser comes up for everyone watching.
            let open_browser = with(|s| {
                let busy = s.live.busy();
                let rising = busy && !s.was_busy;
                s.was_busy = busy;
                if busy || s.live.driving() {
                    s.last_poke = Instant::now();
                    s.awake = true;
                }
                rising && s.wm.get("browser").is_none()
            });
            if open_browser {
                wm_open(ui, ctx, "browser", None, None);
            }
            render_live(ui);
            render_windows(ui);
            update_watch(ui);
        }
        LinkEvent::Refused(401) => crate::features::shell::session_ended(ui, ctx),
        LinkEvent::Refused(_) | LinkEvent::Unsupported(_) => {
            with(|s| s.live.status = LinkStatus::Closed);
            render_live(ui);
        }
        LinkEvent::Frame(_) => {}
    }
}

// ── Doing things ───────────────────────────────────────────────────────────────────────────

fn wm_do(ctx: &Ctx, f: impl FnOnce(&mut Wm, Bounds)) {
    let Some(ui) = ctx.ui.upgrade() else { return };
    with(|s| {
        let b = s.bounds;
        f(&mut s.wm, b)
    });
    render_windows(&ui);
    update_watch(&ui);
}

fn wm_open(ui: &AppWindow, ctx: &Ctx, app: &str, item: Option<&str>, title: Option<&str>) {
    with(|s| {
        let b = s.bounds;
        s.wm.open(app, item, title, b);
    });
    if app == "item"
        && let Some(id) = item
    {
        let wid = kith_core::desk_wm::win_id("item", Some(id));
        let fresh = with(|s| !s.items.contains_key(&wid));
        if fresh {
            with(|s| s.items.insert(wid.clone(), ItemWin::default()));
            load_item(ctx, &wid);
        }
    }
    if app == "todo" {
        load_activity(ctx);
    }
    render_windows(ui);
    update_watch(ui);
}

fn open(ui: &AppWindow, ctx: &Ctx, app: &str, item: Option<&str>, title: Option<&str>) {
    ui.global::<DeskStore>().set_start_open(false);
    wm_open(ui, ctx, app, item, title);
    poke(ui);
}

fn poke(ui: &AppWindow) {
    let woke = with(|s| {
        s.last_poke = Instant::now();
        !std::mem::replace(&mut s.awake, true)
    });
    if woke {
        ui.global::<DeskStore>().set_awake(true);
        render_live(ui);
        update_watch(ui);
    }
}

fn go_to_sleep(ui: &AppWindow) {
    with(|s| s.awake = false);
    send(ClientMsg::Sleep);
    ui.global::<DeskStore>().set_awake(false);
    render_live(ui);
    update_watch(ui);
}

fn input(e: InputEvent) {
    LINK.with(|l| {
        if let Some(l) = l.borrow().as_ref() {
            l.input(e);
        }
    });
}

fn page_at(fx: f64, fy: f64) -> (f64, f64) {
    ds::to_page(fx, fy, (0.0, 0.0, 1.0, 1.0))
}

fn pointer(ui: &AppWindow, kind: &str, fx: f64, fy: f64, b: i32) {
    if !with(|s| s.live.driving()) {
        return;
    }
    let (x, y) = page_at(fx, fy);
    let b = b.clamp(0, 2) as u8;
    match kind {
        "down" => {
            let n = with(|s| s.clicks.press(Instant::now(), x, y));
            input(InputEvent::Down { x, y, b, n });
        }
        "up" => {
            let n = with(|s| s.clicks.current());
            input(InputEvent::Up { x, y, b, n });
        }
        "move" => input(InputEvent::Move { x, y }),
        _ => {
            with(|s| s.mine = None);
            ui.global::<DeskStore>().set_mine_show(false);
            return;
        }
    }
    with(|s| s.mine = Some((x, y)));
    let d = ui.global::<DeskStore>();
    d.set_mine_show(true);
    d.set_mine_x((x / ds::VIEW_W) as f32);
    d.set_mine_y((y / ds::VIEW_H) as f32);
}

/// The clipboard's text, for pasting into the page while driving (at most 500 characters).
fn paste_text() -> String {
    let out = std::process::Command::new("/usr/bin/pbpaste").output().ok();
    let t = out.map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default();
    t.chars().filter(|c| !c.is_control() || *c == ' ').take(500).collect()
}

/// Pictures only while the browser window shows; sized to it.
fn update_watch(ui: &AppWindow) {
    let scale = ui.window().scale_factor() as f64;
    let want = with(|s| {
        let visible = s.shown && s.awake && s.wm.get("browser").is_some_and(|w| w.state != WinState::Min);
        if !visible {
            return Watch::off();
        }
        let w = s.wm.get("browser").map(|w| if w.state == WinState::Max { s.bounds.w } else { w.w }).unwrap_or(s.bounds.w);
        Watch::sized((w * scale.min(2.0)).round(), QUALITY[s.quality])
    });
    let changed = with(|s| {
        if s.watch_sent.as_ref() == Some(&want) || (s.watch_sent.is_none() && !want.on) {
            return false;
        }
        s.watch_sent = Some(want.clone());
        true
    });
    if changed {
        LINK.with(|l| {
            if let Some(l) = l.borrow().as_ref() {
                l.watch(want);
            }
        });
    }
}

fn size_desk(ui: &AppWindow) {
    let (room, win) = with(|s| (s.room_w, s.win));
    let (w, h) = ds::desk_size(room, win.1);
    let d = ui.global::<DeskStore>();
    d.set_desk_w(w as f32);
    d.set_desk_h(h as f32);
    d.set_win_w(win.0 as f32);
    d.set_win_h(win.1 as f32);
}

// ── Loading ────────────────────────────────────────────────────────────────────────────────

fn load_desk(ctx: &Ctx) {
    with(|s| s.desk_loaded_at = Some(Instant::now()));
    ctx.api(api::view, |ui, _ctx, r| {
        let Ok(v) = r else {
            ui.global::<DeskStore>().set_loaded(true);
            return;
        };
        with(|s| {
            // Windows for things that have gone (moved to the bin) close.
            if v.reachable {
                let ids: Vec<String> = v.items.iter().map(|i| format!("item:{}", i.id)).collect();
                s.wm.keep(|id| !id.starts_with("item:") || ids.iter().any(|x| x == id));
                s.items.retain(|k, _| ids.contains(k));
            }
            s.view = Some(v);
        });
        render_all(ui);
    });
}

fn load_item(ctx: &Ctx, wid: &str) {
    let Some(id) = wid.strip_prefix("item:").map(str::to_string) else { return };
    let v = with(|s| {
        let it = s.items.entry(wid.to_string()).or_default();
        it.loading = true;
        it.v
    });
    let wid = wid.to_string();
    ctx.api(move |c| api::open(c, &id, v), move |ui, _ctx, r| {
        with(|s| {
            let Some(it) = s.items.get_mut(&wid) else { return };
            it.loading = false;
            match r {
                Ok(o) => {
                    it.md = (o.meta.format == "md").then(|| crate::md::rows(&o.content));
                    it.play = if o.meta.format == "json" { items::parse(&o.content).map(|item| {
                        let mut r = Rng::new(now_ms() as u64);
                        let mut rand = || r.next_f64();
                        let p = Play::start(item, &mut rand);
                        it.rng = Some(r);
                        p
                    }) } else { None };
                    it.legacy_text = if o.meta.format == "html" { items::html_text(&o.content, 4000) } else { String::new() };
                    it.svg = if o.meta.format == "svg" { kith_core::desk_svg::clean(&o.content).and_then(|svg| Image::load_from_svg_data(svg.as_bytes()).ok()) } else { None };
                    let title = o.meta.title.clone();
                    it.opened = Some(o);
                    if s.wm.get(&wid).is_some_and(|w| w.title.as_deref() != Some(title.as_str())) {
                        s.wm.set_title(&wid, &title);
                    }
                }
                Err(e) => it.msg = e.message.clone(),
            }
        });
        render_windows(ui);
    });
}

fn load_activity(ctx: &Ctx) {
    with(|s| s.activity_at = Some(Instant::now()));
    ctx.api(api::today, |ui, _ctx, r| {
        if let Ok(t) = r {
            with(|s| s.activity = t.activity);
            render_todo(ui);
        }
    });
}

fn open_make(ui: &AppWindow, ctx: &Ctx, starring: Vec<i64>) {
    if !with(|s| s.can_edit) {
        return;
    }
    let d = ui.global::<DeskStore>();
    with(|s| {
        s.making = true;
        s.kind = s.kinds.iter().position(|k| k == "quiz").unwrap_or(0);
        s.chapters = 1;
        for c in s.chars.iter_mut() {
            c.2 = starring.contains(&c.0);
        }
    });
    d.set_make_title("".into());
    d.set_make_brief("".into());
    d.set_make_error("".into());
    d.set_making(true);
    render_make(ui);
    ctx.api(kith_core::api::oc::view, move |ui, _ctx, r| {
        if let Ok(v) = r {
            with(|s| {
                let mut on: Vec<i64> = s.chars.iter().filter(|c| c.2).map(|c| c.0).collect();
                on.extend(starring);
                s.chars = v.characters.iter().map(|c| (c.id, format!("{} {}", c.sheet.icon, c.sheet.name).trim().to_string(), on.contains(&c.id))).collect();
            });
            render_make(ui);
        }
    });
}

// ── Drawing ────────────────────────────────────────────────────────────────────────────────

fn render_all(ui: &AppWindow) {
    render_live(ui);
    render_windows(ui);
    render_files(ui);
    render_todo(ui);
    render_journal(ui);
    render_visits(ui);
}

/// The taskbar, menus, notifications, the screen and the browser.
fn render_live(ui: &AppWindow) {
    let d = ui.global::<DeskStore>();
    with(|s| {
        let activity = s.view.as_ref().map(|v| v.status.activity.clone()).unwrap_or_default();
        let name = s.live.hello.as_ref().map(|h| h.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| s.name.clone());
        d.set_name(name.as_str().into());
        d.set_now_line(s.live.now_line(&name, &activity).into());
        d.set_lively(s.live.lively());
        d.set_working_pct(s.live.working().map(|w| format!("{}%", w.progress.round())).unwrap_or_default().into());
        d.set_presence_line(s.live.others().join(", ").into());
        d.set_awake(s.awake);
        d.set_sleep_line(match s.live.working() {
            Some(w) => format!("{name} is busy making {}. Click to wake it.", w.title),
            None => "Click to wake it.".into(),
        }
        .into());
        d.set_status(
            match s.live.status {
                LinkStatus::Open => "open",
                LinkStatus::Connecting => "connecting",
                LinkStatus::Closed => "closed",
            }
            .into(),
        );
        let note = |n: &ds::Notify| DeskNote { id: n.id.as_str().into(), icon: n.icon.as_str().into(), title: n.title.as_str().into(), body: n.body.as_str().into(), when: clock(n.ts).into() };
        d.set_toasts(model(s.live.toasts.iter().map(note).collect()));
        d.set_inbox(model(s.live.inbox.iter().map(note).collect()));
        let items = s.view.as_ref().map(|v| v.items.clone()).unwrap_or_default();
        let recent: Vec<DeskIcon> = items.iter().take(6).map(|i| DeskIcon { key: i.id.as_str().into(), app: false, icon: "".into(), glyph: if i.icon.is_empty() { "📄".into() } else { i.icon.as_str().into() }, label: i.title.as_str().into() }).collect();
        d.set_recent(model(recent));
        d.set_can_make(s.view.as_ref().is_some_and(|v| v.energy.can_work));
        let mut icons: Vec<DeskIcon> = ["browser", "files", "todo", "journal"].iter().map(|a| DeskIcon { key: (*a).into(), app: true, icon: app_icon(a).into(), glyph: "".into(), label: app_label(a, &name).into() }).collect();
        icons.extend(items.iter().filter(|i| i.favourite).take(8).map(|i| DeskIcon { key: i.id.as_str().into(), app: false, icon: "".into(), glyph: if i.icon.is_empty() { "📄".into() } else { i.icon.as_str().into() }, label: i.title.as_str().into() }));
        d.set_icons(model(icons));
    });
    render_browser(ui);
}

fn render_browser(ui: &AppWindow) {
    let d = ui.global::<DeskStore>();
    with(|s| {
        let l = &s.live;
        let name = l.hello.as_ref().map(|h| h.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| s.name.clone());
        let block = l.blocked_page();
        let url = block.map_or("", |b| b.url.as_str());
        if d.get_blocked_url() != url {
            d.set_blocked_url(url.into());
            d.set_ask_busy(false);
            d.set_ask_sent(false);
            d.set_ask_reason("".into());
            d.set_ask_message("".into());
        }
        if let Some(page) = block {
            d.set_blocked_host(page.host.as_str().into());
            d.set_reason_required(page.reason_required);
            d.set_can_ask(l.may_ask());
            let status = match page.ask.as_ref().map(|a| a.status.as_str()) {
                Some("open") => " Your request is waiting for an answer.",
                Some("declined") => " Your grown-up said no last time. Thanks for asking first.",
                _ if page.locked => " This kind of site is always blocked.",
                _ => "",
            };
            d.set_blocked_why(format!("{} · {}{}", page.label, page.why, status).into());
        }
        d.set_driving(l.driving());
        d.set_asleep(l.asleep());
        d.set_has_picture(s.has_picture);
        let st = l.state.clone().unwrap_or_default();
        let tabs: Vec<DeskTab> = st.tabs.iter().enumerate().map(|(i, t)| DeskTab { label: desk_live::tab_label(&t.title, &t.url).into(), url: t.url.as_str().into(), on: i as i64 == st.active }).collect();
        d.set_tabs(model(tabs));
        d.set_address(if l.driving() { st.url.as_str().into() } else { l.address().into() });
        d.set_mode_words(l.mode_words().into());
        d.set_drive_words(l.drive_words(&name).unwrap_or_default().into());
        match l.note(&name, &s.parent_label, s.has_picture) {
            Some((b, t)) => {
                d.set_note_bold(b.into());
                d.set_note_text(t.into());
            }
            None => {
                d.set_note_bold("".into());
                d.set_note_text("".into());
            }
        }
        match l.flag(&name) {
            Some((i, t)) => {
                d.set_flag_icon(i.into());
                d.set_flag_text(t.into());
            }
            None => d.set_flag_text("".into()),
        }
        d.set_error(l.error.as_str().into());
        let (fb, ft) = l.foot(&name);
        d.set_foot_bold(fb.into());
        d.set_foot_text(ft.into());
        d.set_others_line(l.others().join(", ").into());
        match l.remote_cursor() {
            Some(c) => {
                d.set_cursor_show(true);
                d.set_cursor_x((c.x / ds::VIEW_W) as f32);
                d.set_cursor_y((c.y / ds::VIEW_H) as f32);
                d.set_cursor_pip(c.by == "companion");
            }
            None => d.set_cursor_show(false),
        }
        if !l.driving() {
            d.set_mine_show(false);
        }
    });
}

fn win_row(s: &State, w: &Win) -> DeskWin {
    let name = s.live.hello.as_ref().map(|h| h.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| s.name.clone());
    let title = if w.app == "item" { w.title.clone().filter(|t| !t.is_empty()).unwrap_or_else(|| "…".into()) } else { app_label(&w.app, &name) };
    let mut row = DeskWin {
        id: w.id.as_str().into(),
        app: w.app.as_str().into(),
        title: title.into(),
        icon: app_icon(&w.app).into(),
        glyph: SharedString::default(),
        x: w.x as f32,
        y: w.y as f32,
        w: w.w as f32,
        h: w.h as f32,
        z: w.z as i32,
        state: w.state.as_str().into(),
        focused: s.wm.focused.as_deref() == Some(w.id.as_str()),
        live: w.app == "browser" && (s.live.busy() || s.live.driver().is_some()),
        ..Default::default()
    };
    if w.app == "item" {
        let id = w.item.clone().unwrap_or_default();
        row.item = id.as_str().into();
        row.glyph = item_glyph(s, &id).into();
        if s.can_edit && s.google_wins.contains(&w.id) {
            match s.view.as_ref().and_then(|v| v.link_for(&id)) {
                Some(l) => {
                    row.google = "open".into();
                    row.google_url = l.url.as_str().into();
                    row.sheet_url = l.extra.clone().unwrap_or_default().into();
                }
                None => row.google = "save".into(),
            }
        }
        if let Some(it) = s.items.get(&w.id) {
            row.msg = it.msg.as_str().into();
            if let Some(o) = &it.opened {
                let fmt = o.meta.format.as_str();
                row.format = match fmt {
                    "svg" if it.svg.is_none() => "html".into(),
                    "json" if it.play.is_some() => "items".into(),
                    "md" | "svg" | "json" => fmt.into(),
                    _ => "html".into(),
                };
                if it.play.is_some() {
                    row.blocks = model(it.blocks());
                }
                if row.format == "html" {
                    row.kind_label = api::kind_label(&o.meta.kind).unwrap_or("").into();
                    row.remake = fmt == "html" && items::STRUCTURED.contains(&o.meta.kind.as_str());
                }
                if let Some(md) = &it.md {
                    row.md = md.clone();
                }
                if let Some(img) = &it.svg {
                    row.svg = img.clone();
                }
                row.text = if fmt == "json" {
                    o.content.as_str().into()
                } else if !it.legacy_text.is_empty() {
                    it.legacy_text.as_str().into()
                } else {
                    api::preview(&Opened { content: String::new(), ..o.clone() }).into()
                };
                row.versions = model(o.versions.iter().map(|n| SharedString::from(format!("Version {n}"))).collect());
                let current = it.v.unwrap_or(o.meta.version);
                row.version_index = o.versions.iter().position(|n| *n == current).unwrap_or(0) as i32;
                if !o.meta.icon.is_empty() {
                    row.glyph = o.meta.icon.as_str().into();
                }
            }
        }
    }
    row
}

/// The windows model, updated in place (so each window keeps what's typed in it).
fn render_windows(_ui: &AppWindow) {
    let Some(m) = WINS.with(|w| w.borrow().clone()) else { return };
    let rows: Vec<DeskWin> = with(|s| s.wm.windows.iter().map(|w| win_row(s, w)).collect());
    // Remove the ones that closed (from the end), update the rest, add the new ones.
    let mut i = m.row_count();
    while i > 0 {
        i -= 1;
        let id = m.row_data(i).map(|r| r.id).unwrap_or_default();
        if !rows.iter().any(|r| r.id == id) {
            m.remove(i);
        }
    }
    for r in rows {
        match (0..m.row_count()).find(|&i| m.row_data(i).is_some_and(|x| x.id == r.id)) {
            Some(i) => {
                if m.row_data(i).as_ref() != Some(&r) {
                    m.set_row_data(i, r);
                }
            }
            None => m.push(r),
        }
    }
}

fn render_files(ui: &AppWindow) {
    let d = ui.global::<DeskStore>();
    with(|s| {
        let idx = api::FOLDERS.iter().position(|f| f.0 == s.folder).unwrap_or(0);
        d.set_folder(idx as i32);
        d.set_files_msg(s.files_msg.as_str().into());
        d.set_loaded(s.view.is_some());
        d.set_reachable(s.view.as_ref().is_none_or(|v| v.reachable));
        let items: Vec<&api::Item> = s.view.as_ref().map(|v| v.items.iter().filter(|i| api::in_folder(i, s.folder)).collect()).unwrap_or_default();
        let files: Vec<DeskFile> = items
            .iter()
            .map(|it| {
                let what = if it.summary.is_empty() { it.kind.clone() } else { it.summary.clone() };
                let v = if it.version > 1 { format!(" · v{}", it.version) } else { String::new() };
                DeskFile { id: it.id.as_str().into(), title: it.title.as_str().into(), icon: if it.icon.is_empty() { "📄".into() } else { it.icon.as_str().into() }, fav: it.favourite, meta: format!("{what}{v} · {}", short_date(it.updated_at)).into() }
            })
            .collect();
        let n = files.len();
        d.set_files(model(files));
        d.set_files_status(format!("{n} item{}{}", if n == 1 { "" } else { "s" }, if s.can_edit { "" } else { " · you can look, not change" }).into());
        let sel = d.get_sel();
        if let Some(it) = s.view.as_ref().and_then(|v| v.items.iter().find(|i| i.id == sel.as_str())) {
            d.set_sel_fav(it.favourite);
        } else if !sel.is_empty() {
            d.set_sel("".into());
        }
    });
}

fn render_todo(ui: &AppWindow) {
    let d = ui.global::<DeskStore>();
    with(|s| {
        let status = s.view.as_ref().map(|v| v.status.activity.clone()).unwrap_or_default();
        let jobs = desk_live::todo_jobs(&s.live.jobs, now_ms());
        d.set_todo(model(
            jobs.iter()
                .map(|j| {
                    let sub = if j.status == "working" { status.clone() } else if j.status == "failed" { j.error.clone().unwrap_or_default() } else { String::new() };
                    DeskJob { title: j.title.as_str().into(), sub: sub.into(), icon: desk_live::job_icon(&j.status).into(), status: j.status.as_str().into(), progress: j.progress as f32 }
                })
                .collect(),
        ));
        d.set_activity(model(s.activity.iter().take(40).map(|a| DeskAct { icon: a.icon.as_str().into(), text: a.text.as_str().into(), time: clock(a.ts).into() }).collect()));
    });
}

fn render_journal(ui: &AppWindow) {
    let d = ui.global::<DeskStore>();
    with(|s| {
        let days = s.view.as_ref().map(|v| v.journal.clone()).unwrap_or_default();
        d.set_journal(model(days.iter().map(|j| DeskDay { day: long_day(&j.day).into(), text: j.text.as_str().into() }).collect()));
    });
}

fn render_visits(ui: &AppWindow) {
    let d = ui.global::<DeskStore>();
    with(|s| {
        d.set_visits_loaded(s.visits.is_some());
        let rows: Vec<DeskVisit> = s
            .visits
            .iter()
            .flatten()
            .map(|v| {
                let what = if v.title.is_empty() { v.url.strip_prefix("https://").unwrap_or(&v.url).to_string() } else { v.title.clone() };
                DeskVisit { line: format!("{} · {} · {}", clock(v.ts), v.outcome, what).into(), why: format!(" · for {}", v.why).into() }
            })
            .collect();
        d.set_visits(model(rows));
    });
}

fn render_make(ui: &AppWindow) {
    let d = ui.global::<DeskStore>();
    with(|s| {
        let kinds: Vec<DeskKind> = s
            .kinds
            .iter()
            .map(|k| match api::KINDS.iter().find(|x| x.0 == k) {
                Some((_, icon, label)) => DeskKind { id: k.as_str().into(), label: (*label).into(), icon: (*icon).into() },
                None => DeskKind { id: k.as_str().into(), label: k.as_str().into(), icon: "".into() },
            })
            .collect();
        d.set_kinds(model(kinds));
        d.set_kind_index(s.kind as i32);
        d.set_is_story(s.kinds.get(s.kind).is_some_and(|k| k == "story"));
        d.set_chapters(s.chapters as i32);
        d.set_chars(model(s.chars.iter().map(|c| DeskChar { id: c.0 as i32, label: c.1.as_str().into(), on: c.2 }).collect()));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn days_and_times_read_like_the_web() {
        assert_eq!(long_day("2026-11-28"), "Saturday 28 November");
        assert_eq!(long_day("nope"), "nope");
        use chrono::{Local, TimeZone};
        let t = |h, m| Local.with_ymd_and_hms(2026, 11, 29, h, m, 0).unwrap().timestamp_millis() as f64;
        assert_eq!(clock(t(9, 38)), "9:38am");
        assert_eq!(clock(t(0, 0)), "12am");
        assert_eq!(clock(t(15, 5)), "3:05pm");
    }
}
