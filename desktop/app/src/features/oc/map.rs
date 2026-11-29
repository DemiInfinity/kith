//! A world's maps (client/src/screens/oc/MapEditor.tsx), one to one: the map's tabs, the drawing
//! (kith-core's `ocmap::map_svg`, the SVG the web draws, shown with Slint's SVG renderer), move and
//! pan, paint terrain on the capped grid, regions, paths, places with their pins, labels, zoom
//! (buttons and the wheel), undo and redo (⌘Z, ⇧⌘Z, ⌘Y), snap, several maps, PNG and SVG
//! downloads (a save panel), and the save state: saved a moment after each change, straight away
//! with Save, and on every way out (another map, another tab or screen, closing the window,
//! quitting the app), so nothing she drew is left behind.

use super::{failed, model, remarks, with, Ask};
use crate::runtime::Ctx;
use crate::{AppWindow, OcChoice, OcCheck, OcEvent, OcMapTab, OcPinOpt, OcStore, OcStyleOpt, OcSw, OcTerr, ShellStore};
use kith_core::api::oc::{self as api, EntryDraft, WorldData};
use kith_core::ocmap::{self as m, Hit, Label, MapDoc, MapPath, MapPlace, Marks, Point, Region, View, FULL, MAP_W};
use kith_core::remarks::RemarkEvent;
use kith_core::Client;
use slint::{ComponentHandle, Image, SharedString};
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

#[derive(Clone)]
#[allow(clippy::large_enum_variant)] // few steps, kept as plain values like the web's
enum Step {
    Doc { before: MapDoc, after: MapDoc },
    Pin { id: i64, before: Point, after: Point },
}

enum Gesture {
    Pan { start: (f64, f64), view: View, moved: bool, target: Option<Hit> },
    Paint { before: MapDoc, last: Point },
    Pin { id: i64, from: Point, start: (f64, f64), moved: bool },
    Tap { start: (f64, f64) },
}

struct M {
    world: Option<i64>,
    map_id: Option<i64>,
    /// The map whose drawing is in `doc` (loaded from the world's data once per map).
    loaded: Option<i64>,
    doc: MapDoc,
    saved: String,
    name: String,
    past: Vec<Step>,
    future: Vec<Step>,
    tool: String,
    letter: char,
    brush: f64,
    view: View,
    draft: Vec<Point>,
    selected: Option<String>,
    panel: String,
    status: String,
    err: String,
    moved: HashMap<i64, Point>,
    gesture: Option<Gesture>,
    stage: (f64, f64),
    naming: bool,
    counter: u32,
    saving: bool,
}

impl Default for M {
    fn default() -> Self {
        M {
            world: None,
            map_id: None,
            loaded: None,
            doc: MapDoc::default(),
            saved: String::new(),
            name: String::new(),
            past: vec![],
            future: vec![],
            tool: "move".into(),
            letter: 'l',
            brush: 2.0,
            view: FULL,
            draft: vec![],
            selected: None,
            panel: String::new(),
            status: String::new(),
            err: String::new(),
            moved: HashMap::new(),
            gesture: None,
            stage: (1.0, 0.7),
            naming: false,
            counter: 0,
            saving: false,
        }
    }
}

thread_local! {
    static MS: RefCell<M> = RefCell::new(M::default());
    static SAVE_TIMER: slint::Timer = slint::Timer::default();
    static DRAW_TIMER: slint::Timer = slint::Timer::default();
    static WATCH: slint::Timer = slint::Timer::default();
}

/// What isn't saved yet, for the window closing or the app quitting (sent there and then).
static UNSAVED: Mutex<Option<(Client, i64, String)>> = Mutex::new(None);

fn ms<R>(f: impl FnOnce(&mut M) -> R) -> R {
    MS.with(|s| f(&mut s.borrow_mut()))
}

fn json(d: &MapDoc) -> String {
    serde_json::to_string(d).unwrap_or_default()
}

fn colour(hex: &str) -> slint::Color {
    crate::features::art::colour_of(hex)
}

fn sws(list: &[&str], value: &str) -> Vec<OcSw> {
    list.iter().map(|c| OcSw { hex: (*c).into(), colour: colour(c), on: c.eq_ignore_ascii_case(value) }).collect()
}

/// The world's places on the map open now: those pinned to it, and (on the first map) those not
/// pinned to any map that still exists; moved pins where she left them.
fn shown(d: &WorldData, map: Option<i64>, moved: &HashMap<i64, Point>) -> Vec<MapPlace> {
    let first = d.maps.first().map(|m| m.id);
    d.entries
        .iter()
        .filter(|p| p.kind == "place")
        .filter(|p| p.map_id.filter(|id| d.maps.iter().any(|m| m.id == *id)).or(first) == map)
        .map(|p| {
            let at = moved.get(&p.id).copied().unwrap_or([p.x.unwrap_or(50.0), p.y.unwrap_or(50.0)]);
            MapPlace { id: p.id, name: p.name.clone(), x: at[0], y: at[1], pin: p.pin.clone().unwrap_or_default() }
        })
        .collect()
}

fn dirty() -> bool {
    ms(|s| s.loaded.is_some() && json(&s.doc) != s.saved)
}

// ── Loading ───────────────────────────────────────────────────────────────────────────────

/// The world's data came (again): the map shown follows it.
pub fn data_changed(ui: &AppWindow, ctx: &Ctx) {
    let Some(d) = super::worlds::data() else { return };
    let wid = d.world.id;
    if ms(|s| s.world) != Some(wid) {
        flush(ctx);
        MS.with(|s| *s.borrow_mut() = M { world: Some(wid), ..M::default() });
    }
    let want = ms(|s| s.map_id).filter(|id| d.maps.iter().any(|m| m.id == *id)).or_else(|| d.maps.first().map(|m| m.id));
    ms(|s| s.map_id = want);
    if ms(|s| s.loaded) != want {
        load_map(&d, want);
    }
    update_unsaved(ctx);
    render(ui);
}

/// Another map picked (or this one first shown): start from what's saved.
fn load_map(d: &WorldData, id: Option<i64>) {
    let map = id.and_then(|id| d.maps.iter().find(|m| m.id == id));
    let doc = m::full_doc(&map.map(|m| m.doc.clone()).unwrap_or_default());
    ms(|s| {
        s.saved = json(&doc);
        s.doc = doc;
        s.name = map.map(|m| m.name.clone()).unwrap_or_default();
        s.loaded = id;
        s.past.clear();
        s.future.clear();
        s.draft.clear();
        s.selected = None;
        s.view = FULL;
        s.status.clear();
        s.err.clear();
        s.gesture = None;
    });
}

// ── Saving ────────────────────────────────────────────────────────────────────────────────

fn update_unsaved(ctx: &Ctx) {
    let pending = ms(|s| match s.loaded {
        Some(id) if json(&s.doc) != s.saved && m::doc_bytes(&s.doc) <= m::limits::BYTES => Some((id, serde_json::json!({ "doc": s.doc }).to_string())),
        _ => None,
    });
    let mut u = UNSAVED.lock().unwrap_or_else(|e| e.into_inner());
    *u = pending.and_then(|(id, body)| ctx.session.client().map(|c| (c, id, body)));
}

/// After a change: "Not saved yet", and a save a moment after the last change.
fn touched(ui: &AppWindow, ctx: &Ctx) {
    if !dirty() {
        update_unsaved(ctx);
        render(ui);
        return;
    }
    if m::doc_bytes(&ms(|s| s.doc.clone())) > m::limits::BYTES {
        ms(|s| s.err = "This map is too full to save: take something away (Undo helps).".into());
        render(ui);
        return;
    }
    ms(|s| s.status = "Not saved yet".into());
    update_unsaved(ctx);
    let c = ctx.clone();
    SAVE_TIMER.with(|t| t.start(slint::TimerMode::SingleShot, Duration::from_millis(600), move || save_now(&c)));
    render(ui);
}

/// Saves the whole map now (the server checks every word).
fn save_now(ctx: &Ctx) {
    let Some(ui) = ctx.ui.upgrade() else { return };
    let (id, doc, was, wid, busy) = ms(|s| (s.loaded, s.doc.clone(), s.saved.clone(), s.world, s.saving));
    let Some(id) = id else { return };
    let now = json(&doc);
    if now == was {
        return;
    }
    if busy {
        // One at a time: the next one goes when this one's back.
        let c = ctx.clone();
        SAVE_TIMER.with(|t| t.start(slint::TimerMode::SingleShot, Duration::from_millis(400), move || save_now(&c)));
        return;
    }
    if m::doc_bytes(&doc) > m::limits::BYTES {
        ms(|s| s.err = "This map is too full to save: take something away (Undo helps).".into());
        render(&ui);
        return;
    }
    ms(|s| {
        s.status = "Saving…".into();
        s.saving = true;
    });
    render(&ui);
    let sent = doc.clone();
    ctx.api(
        move |c| api::save_map(c, id, None, Some(&sent)),
        move |ui, ctx, r| {
            ms(|s| s.saving = false);
            match r {
                Ok(_) => {
                    // New regions or paths since the last save: for the little comments (counts only).
                    let before: MapDoc = serde_json::from_str(&was).unwrap_or_default();
                    if let Some(w) = wid {
                        if doc.regions.len() > before.regions.len() {
                            remarks::report("map", RemarkEvent::new("map.region").world(w).map(Some(id)));
                        }
                        if doc.paths.len() > before.paths.len() {
                            remarks::report("map", RemarkEvent::new("map.path").world(w).map(Some(id)));
                        }
                    }
                    ms(|s| {
                        if s.loaded == Some(id) {
                            s.saved = now;
                        }
                        s.status = "Saved".into();
                        s.err.clear();
                    });
                    if dirty() {
                        touched(ui, ctx);
                    }
                }
                Err(e) => {
                    let w = super::words(ui, &e);
                    ms(|s| {
                        s.status.clear();
                        s.err = format!("Not saved: {w}");
                    });
                }
            }
            update_unsaved(ctx);
            render(ui);
        },
    );
}

/// Leaving the map (another map, tab, world or screen): what isn't saved goes now.
fn flush(ctx: &Ctx) {
    let (id, doc, was) = ms(|s| (s.loaded, s.doc.clone(), s.saved.clone()));
    let Some(id) = id else { return };
    let now = json(&doc);
    if now == was || m::doc_bytes(&doc) > m::limits::BYTES {
        return;
    }
    SAVE_TIMER.with(|t| t.stop());
    ms(|s| s.saved = now);
    ctx.api(move |c| api::save_map(c, id, None, Some(&doc)), |ui, _ctx, r| {
        if let Err(e) = r {
            failed(ui, "save the map", &e);
        }
    });
    update_unsaved(ctx);
}

/// The map's tab, world or screen is going away.
pub fn leave(ctx: &Ctx) {
    flush(ctx);
}

/// The window is closing or the app quitting: send what isn't saved, and wait for it.
fn save_before_quit() {
    let pending = UNSAVED.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some((c, id, body)) = pending {
        let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
        let _ = c.put::<serde_json::Value>(&format!("/api/oc/maps/{id}"), v);
    }
}

extern "C" fn at_exit() {
    save_before_quit();
}

unsafe extern "C" {
    fn atexit(cb: extern "C" fn()) -> i32;
}

// ── Changes ───────────────────────────────────────────────────────────────────────────────

/// A change she can undo.
fn commit(next: MapDoc, before: MapDoc) {
    ms(|s| {
        if next != before {
            s.past.push(Step::Doc { before, after: next.clone() });
            if s.past.len() > 61 {
                s.past.remove(0);
            }
            s.future.clear();
        }
        s.doc = next;
    });
}

fn change(ui: &AppWindow, ctx: &Ctx, f: impl FnOnce(&mut MapDoc)) {
    let before = ms(|s| s.doc.clone());
    let mut next = before.clone();
    f(&mut next);
    commit(next, before);
    touched(ui, ctx);
}

fn move_pin(ctx: &Ctx, id: i64, to: Point) {
    ctx.api(move |c| api::save_world(c, Some(id), serde_json::json!({ "x": to[0], "y": to[1] })), |ui, ctx, r| match r {
        Ok(_) => super::worlds::refresh(ctx),
        Err(e) => {
            let w = super::words(ui, &e);
            ms(|s| s.err = w);
            render(ui);
        }
    });
}

fn apply(ui: &AppWindow, ctx: &Ctx, s: Step, undo: bool) {
    match s {
        Step::Doc { before, after } => ms(|m| m.doc = if undo { before } else { after }),
        Step::Pin { id, before, after } => {
            let at = if undo { before } else { after };
            ms(|m| m.moved.insert(id, at));
            move_pin(ctx, id, at);
        }
    }
    touched(ui, ctx);
}

fn undo(ui: &AppWindow, ctx: &Ctx) {
    let Some(s) = ms(|m| m.past.pop()) else { return };
    ms(|m| m.future.insert(0, s.clone()));
    apply(ui, ctx, s, true);
}

fn redo(ui: &AppWindow, ctx: &Ctx) {
    let Some(s) = ms(|m| if m.future.is_empty() { None } else { Some(m.future.remove(0)) }) else { return };
    ms(|m| m.past.push(s.clone()));
    apply(ui, ctx, s, false);
}

fn next_id() -> String {
    let n = ms(|s| {
        s.counter = (s.counter + 1) % 1296;
        s.counter
    });
    m::new_id(super::now_ms() as u64, n)
}

/// A region or path she was drawing is kept (finished) when she picks another tool.
fn finish_draft(ui: &AppWindow, ctx: &Ctx, tool: &str) {
    let (draft, doc, cur) = ms(|s| (s.draft.clone(), s.doc.clone(), s.tool.clone()));
    let places = places();
    if tool == "region" && draft.len() >= 3 {
        if doc.regions.len() >= m::limits::REGIONS {
            ms(|s| s.err = format!("A map can have up to {} regions.", m::limits::REGIONS));
            render(ui);
            return;
        }
        let id = next_id();
        let colour = m::AREA_COLOURS[doc.regions.len() % m::AREA_COLOURS.len()].to_string();
        let sel = id.clone();
        change(ui, ctx, |d| d.regions.push(Region { id, name: String::new(), color: colour, points: draft.clone() }));
        ms(|s| {
            s.selected = Some(sel);
            if tool == cur {
                s.tool = "move".into();
            }
        });
    }
    if tool == "path" && draft.len() >= 2 {
        if doc.paths.len() >= m::limits::PATHS {
            ms(|s| s.err = format!("A map can have up to {} paths.", m::limits::PATHS));
            render(ui);
            return;
        }
        let id = next_id();
        let at = |p: Point| places.iter().find(|x| x.x == p[0] && x.y == p[1]).map(|x| x.id);
        let (from, to) = (at(draft[0]), at(draft[draft.len() - 1]));
        let sel = id.clone();
        change(ui, ctx, |d| d.paths.push(MapPath { id, points: draft.clone(), from, to, ..MapPath::default() }));
        ms(|s| {
            s.selected = Some(sel);
            if tool == cur {
                s.tool = "move".into();
            }
        });
    }
    ms(|s| s.draft.clear());
    render(ui);
}

fn places() -> Vec<MapPlace> {
    let d = super::worlds::data().unwrap_or_default();
    ms(|s| shown(&d, s.map_id, &s.moved))
}

fn pick_tool(ui: &AppWindow, ctx: &Ctx, k: &str) {
    let (was, has_draft) = ms(|s| (s.tool.clone(), !s.draft.is_empty()));
    if was != k && has_draft {
        finish_draft(ui, ctx, &was);
    }
    ms(|s| {
        s.tool = k.into();
        s.panel = if k == "paint" { "tools".into() } else if s.panel == "tools" { String::new() } else { s.panel.clone() };
    });
    render(ui);
}

// ── Pointers ──────────────────────────────────────────────────────────────────────────────

fn to_map(x: f64, y: f64) -> Point {
    ms(|s| s.view.to_map(x / s.stage.0.max(1.0), y / s.stage.1.max(1.0)))
}

fn do_paint(from: Point, to: Point) {
    ms(|s| {
        let t = s.doc.terrain.clone().unwrap_or_else(|| m::blank_terrain(m::DEFAULT_TERRAIN.0, m::DEFAULT_TERRAIN.1));
        if let Some(n) = m::paint_stroke(&t, from, to, s.brush, s.letter) {
            s.doc.terrain = Some(n);
        } else if s.doc.terrain.is_none() && s.letter != '.' {
            s.doc.terrain = Some(t);
        }
    });
}

fn down(ui: &AppWindow, x: f64, y: f64, w: f64, h: f64) {
    ms(|s| s.stage = (w, h));
    let at = to_map(x, y);
    let (tool, doc, view) = ms(|s| (s.tool.clone(), s.doc.clone(), s.view));
    let g = match tool.as_str() {
        "move" => {
            let places = places();
            match m::hit(&doc, &places, at, view.w / w.max(1.0)) {
                Some(Hit::Pin(id)) => {
                    let p = places.iter().find(|p| p.id == id);
                    Gesture::Pin { id, from: [p.map(|p| p.x).unwrap_or(50.0), p.map(|p| p.y).unwrap_or(50.0)], start: (x, y), moved: false }
                }
                target => Gesture::Pan { start: (x, y), view, moved: false, target },
            }
        }
        "paint" => {
            do_paint(at, at);
            schedule_draw(ui);
            Gesture::Paint { before: doc, last: at }
        }
        _ => Gesture::Tap { start: (x, y) },
    };
    ms(|s| s.gesture = Some(g));
}

fn moved(ui: &AppWindow, x: f64, y: f64) {
    let at = to_map(x, y);
    let snap_on = ms(|s| s.doc.snap);
    let (w, h) = ms(|s| s.stage);
    let mut paint: Option<(Point, Point)> = None;
    ms(|s| match s.gesture.as_mut() {
        Some(Gesture::Pan { start, view, moved, .. }) => {
            let (dx, dy) = (x - start.0, y - start.1);
            if dx.hypot(dy) > 6.0 {
                *moved = true;
            }
            if *moved && view.w < MAP_W {
                s.view = View { x: view.x - dx / w * view.w, y: view.y - dy / h * view.w * 0.7, w: view.w }.clamp();
            }
        }
        Some(Gesture::Paint { last, .. }) => {
            paint = Some((*last, at));
            *last = at;
        }
        Some(Gesture::Pin { id, start, moved, .. }) => {
            if (x - start.0).hypot(y - start.1) > 6.0 {
                *moved = true;
            }
            if *moved {
                let id = *id;
                s.moved.insert(id, [m::snap(at[0], snap_on), m::snap(at[1], snap_on)]);
            }
        }
        _ => {}
    });
    if let Some((a, b)) = paint {
        do_paint(a, b);
    }
    schedule_draw(ui);
}

fn up(ui: &AppWindow, ctx: &Ctx, x: f64, y: f64) {
    let Some(g) = ms(|s| s.gesture.take()) else { return };
    if x < 0.0 {
        // Cancelled: a stroke so far is kept, as one step.
        if let Gesture::Paint { before, .. } = g {
            let now = ms(|s| s.doc.clone());
            commit(now, before);
            touched(ui, ctx);
        }
        return;
    }
    match g {
        Gesture::Paint { before, .. } => {
            let now = ms(|s| s.doc.clone());
            commit(now, before);
            touched(ui, ctx);
        }
        Gesture::Pin { id, from, moved, .. } => {
            if !moved {
                ms(|s| s.selected = Some(format!("pin-{id}")));
            } else if let Some(to) = ms(|s| s.moved.get(&id).copied()) {
                ms(|s| {
                    s.past.push(Step::Pin { id, before: from, after: to });
                    s.future.clear();
                });
                move_pin(ctx, id, to);
            }
            render(ui);
        }
        Gesture::Pan { moved, target, .. } => {
            if !moved {
                ms(|s| {
                    s.selected = match target {
                        Some(Hit::Region(i)) | Some(Hit::Path(i)) | Some(Hit::Label(i)) => Some(i),
                        _ => None,
                    }
                });
            }
            render(ui);
        }
        Gesture::Tap { start } => {
            if (x - start.0).hypot(y - start.1) > 10.0 {
                return;
            }
            let (tool, doc, map_id, first) = ms(|s| (s.tool.clone(), s.doc.clone(), s.map_id, super::worlds::data().and_then(|d| d.maps.first().map(|m| m.id))));
            let at = to_map(x, y);
            let (px, py) = (m::snap(at[0], doc.snap), m::snap(at[1], doc.snap));
            match tool.as_str() {
                "region" | "path" => {
                    // A path tapped onto a place starts or ends exactly at its pin.
                    let near = if tool == "path" { places().into_iter().find(|p| (p.x - px).hypot((p.y - py) * 0.7) < 3.0) } else { None };
                    ms(|s| {
                        if s.draft.len() < m::limits::POINTS {
                            s.draft.push(near.map(|p| [p.x, p.y]).unwrap_or([px, py]));
                        }
                    });
                    render(ui);
                }
                "pin" => {
                    let mut d = EntryDraft::new("place");
                    d.x = Some(px);
                    d.y = Some(py);
                    d.map_id = if map_id == first { None } else { map_id };
                    super::worlds::start_draft(ui, d);
                }
                "label" => {
                    if doc.labels.len() >= m::limits::LABELS {
                        ms(|s| s.err = format!("A map can have up to {} labels.", m::limits::LABELS));
                        render(ui);
                        return;
                    }
                    let id = next_id();
                    let ink = m::style(&doc.style).ink.to_string();
                    let sel = id.clone();
                    change(ui, ctx, |d| d.labels.push(Label { id, text: "New label".into(), x: px, y: py, size: 2.0, color: ink }));
                    ms(|s| s.selected = Some(sel));
                    render(ui);
                }
                _ => {}
            }
        }
    }
}

// ── Drawing ───────────────────────────────────────────────────────────────────────────────

/// Draws the map soon (several changes in a frame draw once).
fn schedule_draw(ui: &AppWindow) {
    let w = ui.as_weak();
    DRAW_TIMER.with(|t| {
        if !t.running() {
            t.start(slint::TimerMode::SingleShot, Duration::from_millis(16), move || {
                if let Some(ui) = w.upgrade() {
                    draw(&ui);
                }
            });
        }
    });
}

fn draw(ui: &AppWindow) {
    let st = ui.global::<OcStore>();
    let places = places();
    let (svg, label) = ms(|s| {
        let tool_region = s.tool == "region";
        let marks = Marks { selected: s.selected.as_deref(), draft: &s.draft, draft_region: tool_region, editing: true };
        let uid = format!("m{}", s.loaded.unwrap_or(0));
        let svg = m::map_svg(&s.doc, &s.name, &places, &uid, s.view, &marks, false);
        let title = if s.doc.decor.title.is_empty() { s.name.clone() } else { s.doc.decor.title.clone() };
        let names = places.iter().map(|p| p.name.as_str()).collect::<Vec<_>>().join(", ");
        (svg, format!("{title}: {}", if names.is_empty() { "no places yet".to_string() } else { names }))
    });
    if let Ok(img) = Image::load_from_svg_data(svg.as_bytes()) {
        st.set_m_image(img);
    }
    st.set_m_label(label.into());
}

/// The palette and its sheets, and the map.
pub fn render(ui: &AppWindow) {
    let st = ui.global::<OcStore>();
    let d = super::worlds::data().unwrap_or_default();
    let s = MS.with(|s| {
        let s = s.borrow();
        (s.map_id, s.doc.clone(), s.name.clone(), s.tool.clone(), s.panel.clone(), s.selected.clone(), s.status.clone(), s.err.clone(), s.past.is_empty(), s.future.is_empty(), s.draft.len(), s.view, s.letter, s.brush, s.naming, s.saved.clone())
    });
    let (map_id, doc, name, tool, panel, selected, status, err, no_past, no_future, draft, view, letter, brush, naming, saved) = s;
    let first = d.maps.first().map(|m| m.id);
    st.set_m_tabs(model(d.maps.iter().map(|x| OcMapTab { id: x.id as i32, name: x.name.as_str().into(), on: Some(x.id) == map_id }).collect()));
    st.set_m_can_new(d.maps.len() < m::limits::MAPS);
    st.set_m_naming(naming);
    st.set_m_tool(tool.as_str().into());
    st.set_m_can_undo(!no_past);
    st.set_m_can_redo(!no_future);
    st.set_m_panel(panel.as_str().into());
    st.set_m_snap(doc.snap);
    st.set_m_draft(draft as i32);
    st.set_m_zoomed(view.w < MAP_W);
    let is_dirty = json(&doc) != saved;
    let bad = err.starts_with("Not saved");
    st.set_m_bad(bad);
    st.set_m_dirty(is_dirty && !bad);
    st.set_m_status(if is_dirty { if status.is_empty() { "Not saved yet".to_string() } else { status.clone() } } else if status == "Saved" { "Saved".into() } else { "All saved".into() }.into());
    st.set_m_err(if bad { String::new() } else { err.clone() }.into());
    let look = m::style(&doc.style);
    // Paint
    let mut terr: Vec<OcTerr> = m::TERRAIN_NAMES.iter().map(|(k, n)| OcTerr { key: k.to_string().into(), name: (*n).into(), colour: colour(look.terrain(*k)), on: letter == *k }).collect();
    terr.push(OcTerr { key: ".".into(), name: "Rubber".into(), colour: colour("#FFFFFF"), on: letter == '.' });
    st.set_m_terrains(model(terr));
    st.set_m_brush(brush as f32);
    st.set_m_smooth(doc.smooth);
    st.set_m_painted(m::painted(doc.terrain.as_ref()));
    st.set_m_styles(model(m::STYLE_KEYS.iter().map(|k| OcStyleOpt { key: (*k).into(), name: m::style(k).name.into(), bg: colour(m::style(k).bg), land: colour(m::style(k).terrain('l')), on: doc.style == *k }).collect()));
    // Layers and extras
    st.set_m_layers(model(["terrain", "regions", "paths", "pins", "labels"].iter().map(|k| OcCheck { key: (*k).into(), label: format!("{}{}", k[..1].to_uppercase(), &k[1..]).into(), on: doc.layers.get(k) }).collect()));
    st.set_m_decor(model(vec![
        OcCheck { key: "compass".into(), label: "Compass rose".into(), on: doc.decor.compass },
        OcCheck { key: "scale".into(), label: "Scale".into(), on: doc.decor.scale },
        OcCheck { key: "cartouche".into(), label: "Title".into(), on: doc.decor.cartouche },
    ]));
    if st.get_m_title() != doc.decor.title.as_str() {
        st.set_m_title(doc.decor.title.as_str().into());
    }
    st.set_m_title_ph(name.as_str().into());
    st.set_m_scale(doc.decor.scale);
    if st.get_m_scale_text() != doc.decor.scale_text.as_str() {
        st.set_m_scale_text(doc.decor.scale_text.as_str().into());
    }
    // This map
    let saved_name = d.maps.iter().find(|x| Some(x.id) == map_id).map(|x| x.name.clone()).unwrap_or_default();
    if st.get_m_name() != name.as_str() {
        st.set_m_name(name.as_str().into());
    }
    st.set_m_can_rename(!name.trim().is_empty() && name != saved_name);
    st.set_m_can_delete(d.maps.len() > 1);
    // What's selected
    let sel = selected.clone().unwrap_or_default();
    let region = doc.regions.iter().find(|r| r.id == sel);
    let path = doc.paths.iter().find(|p| p.id == sel);
    let lbl = doc.labels.iter().find(|l| l.id == sel);
    let pin = sel.strip_prefix("pin-").and_then(|i| i.parse::<i64>().ok()).and_then(|id| d.entries.iter().find(|e| e.id == id && e.kind == "place"));
    let kind = if region.is_some() {
        "region"
    } else if path.is_some() {
        "path"
    } else if lbl.is_some() {
        "label"
    } else if pin.is_some() {
        "pin"
    } else {
        ""
    };
    st.set_m_sel(kind.into());
    let set_name = |n: &str| {
        if st.get_m_sel_name() != n {
            st.set_m_sel_name(n.into());
        }
    };
    if let Some(r) = region {
        set_name(&r.name);
        st.set_m_swatches(model(sws(m::AREA_COLOURS, &r.color)));
    }
    if let Some(p) = path {
        set_name(&p.name);
        st.set_m_swatches(model(sws(m::PATH_COLOURS, &p.color)));
        st.set_m_path_kind(p.kind.as_str().into());
        st.set_m_path_style(p.style.as_str().into());
        st.set_m_width(p.width as f32);
    }
    if let Some(l) = lbl {
        set_name(&l.text);
        st.set_m_swatches(model(sws(&[look.ink, "#E2557A", "#4F8FE0", "#3FAE8C", "#9C6ADE", "#FFFFFF"], &l.color)));
        st.set_m_label_size(l.size as f32);
    }
    if let Some(p) = pin {
        let pl = p.pin.clone().unwrap_or_default();
        st.set_m_place_name(p.name.as_str().into());
        st.set_m_place_note(p.note.as_str().into());
        st.set_m_place_events(model(d.entries.iter().filter(|e| e.kind == "event" && e.place_id == Some(p.id)).map(|e| OcEvent { id: e.id as i32, when: if e.when.is_empty() { "When?".into() } else { e.when.as_str().into() }, name: e.name.as_str().into(), note: SharedString::new() }).collect()));
        st.set_m_place_chars(model(p.character_ids.iter().filter_map(|id| d.characters.iter().find(|c| c.id == *id)).map(|c| OcChoice { id: c.id as i32, label: format!("{} {}", c.sheet.icon, c.sheet.name).into(), on: false }).collect()));
        st.set_m_pin_icons(model(m::PIN_ICONS.iter().enumerate().map(|(i, k)| OcPinOpt { key: (*k).into(), name: m::PIN_NAMES[i].into(), glyph: m::PIN_GLYPHS[i].into(), on: pl.icon == *k }).collect()));
        st.set_m_pin_colours(model(sws(m::PIN_COLOURS, &pl.color)));
        st.set_m_pin_size(pl.size as i32);
        st.set_m_map_options(model(d.maps.iter().map(|x| SharedString::from(x.name.as_str())).collect()));
        let on = p.map_id.filter(|id| d.maps.iter().any(|x| x.id == *id)).or(first);
        st.set_m_map_index(d.maps.iter().position(|x| Some(x.id) == on).unwrap_or(0) as i32);
    }
    draw(ui);
}

fn download(ui: &AppWindow, kind: &str) {
    let places = places();
    let (doc, name, id) = ms(|s| (s.doc.clone(), s.name.clone(), s.loaded.unwrap_or(0)));
    let title = if doc.decor.title.is_empty() { name.clone() } else { doc.decor.title.clone() };
    let svg = m::map_svg(&doc, &name, &places, &format!("m{id}"), FULL, &Marks::default(), true);
    let file = m::file_name(&title, kind);
    let Some(path) = rfd::FileDialog::new().set_file_name(&file).save_file() else { return };
    let bytes: Result<Vec<u8>, String> = if kind == "svg" { Ok(svg.into_bytes()) } else { png(&svg) };
    match bytes.and_then(|b| std::fs::write(&path, b).map_err(|e| e.to_string())) {
        Ok(()) => crate::features::shell::toast(ui, &format!("Saved {}.", path.file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or(file)), false),
        Err(_) => {
            ms(|s| s.err = "Couldn’t make the picture here.".into());
            render(ui);
        }
    }
}

/// A world's first map as the sheet prints it (the web's PrintMap: MapArt of the first map with
/// its places, the whole map, no editor marks), as RGB at twice its size. None if it has no map.
pub fn print_picture(d: &WorldData) -> Option<(u32, u32, Vec<u8>)> {
    let first = d.maps.first()?;
    let places = shown(d, Some(first.id), &HashMap::new());
    let doc = m::full_doc(&first.doc);
    let svg = m::map_svg(&doc, &first.name, &places, &format!("print{}", first.id), FULL, &Marks::default(), false);
    let pix = pixmap(&svg).ok()?;
    let rgb = pix.pixels().iter().flat_map(|p| {
        let c = p.demultiply();
        let on_white = |v: u8| ((v as u32 * c.alpha() as u32 + 255 * (255 - c.alpha() as u32)) / 255) as u8;
        [on_white(c.red()), on_white(c.green()), on_white(c.blue())]
    });
    Some((pix.width(), pix.height(), rgb.collect()))
}

/// The map at twice its size (2000 × 1400), as the web's download does.
fn png(svg: &str) -> Result<Vec<u8>, String> {
    pixmap(svg)?.encode_png().map_err(|e| e.to_string())
}

fn pixmap(svg: &str) -> Result<resvg::tiny_skia::Pixmap, String> {
    let mut opt = resvg::usvg::Options::default();
    opt.fontdb_mut().load_system_fonts();
    opt.font_family = "Helvetica Neue".into();
    opt.fontdb_mut().set_sans_serif_family("Helvetica Neue");
    opt.fontdb_mut().set_serif_family("Georgia");
    let tree = resvg::usvg::Tree::from_str(svg, &opt).map_err(|e| e.to_string())?;
    let mut pix = resvg::tiny_skia::Pixmap::new(2000, 1400).ok_or("no picture")?;
    resvg::render(&tree, resvg::tiny_skia::Transform::from_scale(2.0, 2.0), &mut pix.as_mut());
    Ok(pix)
}

pub fn delete_map(ctx: &Ctx, id: i64) {
    ctx.api(move |c| api::delete_map(c, id), |ui, ctx, r| match r {
        Ok(_) => {
            ms(|s| {
                s.loaded = None;
                s.map_id = None;
                s.saved = json(&s.doc);
            });
            super::worlds::refresh(ctx);
        }
        Err(e) => failed(ui, "delete the map", &e),
    });
}

fn set_pin(ctx: &Ctx, look: Option<m::PinLook>, map: Option<Option<i64>>) {
    let d = super::worlds::data().unwrap_or_default();
    let Some(id) = ms(|s| s.selected.clone()).and_then(|s| s.strip_prefix("pin-").and_then(|i| i.parse::<i64>().ok())) else { return };
    let _ = d;
    ctx.api(move |c| api::set_pin(c, id, look.as_ref(), map), |ui, ctx, r| match r {
        Ok(_) => super::worlds::refresh(ctx),
        Err(e) => failed(ui, "change that pin", &e),
    });
}

fn selected_pin_look() -> Option<m::PinLook> {
    let d = super::worlds::data()?;
    let id = ms(|s| s.selected.clone())?.strip_prefix("pin-")?.parse::<i64>().ok()?;
    Some(d.entries.iter().find(|e| e.id == id)?.pin.clone().unwrap_or_default())
}

// ── Wiring ────────────────────────────────────────────────────────────────────────────────

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let st = ui.global::<OcStore>();
    // Closing the window or quitting the app: what isn't saved goes first.
    crate::window_events::add(|_, ev| {
        if matches!(ev, slint::winit_030::winit::event::WindowEvent::CloseRequested) {
            save_before_quit();
        }
    });
    // SAFETY: registering a plain C function to run at exit; it only sends one request.
    unsafe {
        atexit(at_exit);
    }
    // Leaving the map (another tab, a character, another screen): it's saved then.
    let c = ctx.clone();
    WATCH.with(|t| {
        t.start(slint::TimerMode::Repeated, Duration::from_millis(700), move || {
            let Some(ui) = c.ui.upgrade() else { return };
            let st = ui.global::<OcStore>();
            let on_map = ui.global::<ShellStore>().get_section() == "oc" && st.get_where() == "world" && st.get_world_tab() == "maps" && !st.get_making();
            if !on_map && dirty() {
                flush(&c);
            }
        })
    });

    macro_rules! on {
        ($name:ident, |$ui:ident, $c:ident $(, $a:ident : $t:ty)*| $body:block) => {{
            let c = ctx.clone();
            st.$name(move |$($a: $t),*| {
                let Some($ui) = c.ui.upgrade() else { return };
                let $c = &c;
                $body
            });
        }};
    }
    on!(on_m_pick, |ui, c, id: i32| {
        flush(c);
        let d = super::worlds::data().unwrap_or_default();
        ms(|s| s.map_id = Some(id as i64));
        load_map(&d, Some(id as i64));
        render(&ui);
    });
    on!(on_m_new, |ui, c| {
        let _ = c;
        ms(|s| s.naming = true);
        ui.global::<OcStore>().set_m_new_name("".into());
        render(&ui);
    });
    on!(on_m_new_cancel, |ui, c| {
        let _ = c;
        ms(|s| s.naming = false);
        render(&ui);
    });
    on!(on_m_new_go, |ui, c| {
        let n = ui.global::<OcStore>().get_m_new_name().trim().to_string();
        let (Some(wid), style) = (super::worlds::current_world(), ms(|s| s.doc.style.clone())) else { return };
        if n.is_empty() {
            return;
        }
        flush(c);
        c.api(move |cl| api::new_map(cl, wid, &n, &style), |ui, ctx, r| match r {
            Ok(mp) => {
                ms(|s| {
                    s.naming = false;
                    s.map_id = Some(mp.id);
                });
                super::worlds::refresh(ctx);
                render(ui);
            }
            Err(e) => failed(ui, "make that map", &e),
        });
    });
    on!(on_m_down, |ui, c, x: f32, y: f32, w: f32, h: f32| {
        let _ = c;
        down(&ui, x as f64, y as f64, w as f64, h as f64);
    });
    on!(on_m_move, |ui, c, x: f32, y: f32| {
        let _ = c;
        moved(&ui, x as f64, y as f64);
    });
    on!(on_m_up, |ui, c, x: f32, y: f32| { up(&ui, c, x as f64, y as f64); });
    on!(on_m_wheel, |ui, c, x: f32, y: f32, w: f32, h: f32, dy: f32| {
        let _ = c;
        ms(|s| s.view = s.view.zoom_at(x as f64 / (w as f64).max(1.0), y as f64 / (h as f64).max(1.0), if dy > 0.0 { 1.15 } else { 1.0 / 1.15 }));
        schedule_draw(&ui);
        render(&ui);
    });
    {
        let c = ctx.clone();
        st.on_m_key(move |k, shift| {
            let Some(ui) = c.ui.upgrade() else { return false };
            match k.to_lowercase().as_str() {
                "z" if shift => redo(&ui, &c),
                "z" => undo(&ui, &c),
                "y" => redo(&ui, &c),
                _ => return false,
            }
            true
        });
    }
    on!(on_m_pick_tool, |ui, c, k: SharedString| { pick_tool(&ui, c, &k); });
    on!(on_m_undo, |ui, c| { undo(&ui, c); });
    on!(on_m_redo, |ui, c| { redo(&ui, c); });
    on!(on_m_toggle_panel, |ui, c, p: SharedString| {
        let _ = c;
        ms(|s| s.panel = if s.panel == p.as_str() { String::new() } else { p.to_string() });
        render(&ui);
    });
    on!(on_m_set_snap, |ui, c, v: bool| { change(&ui, c, |d| d.snap = v); });
    on!(on_m_finish, |ui, c| {
        let t = ms(|s| s.tool.clone());
        finish_draft(&ui, c, &t);
    });
    on!(on_m_back_one, |ui, c| {
        let _ = c;
        ms(|s| {
            s.draft.pop();
        });
        render(&ui);
    });
    on!(on_m_deselect, |ui, c| {
        let _ = c;
        ms(|s| s.selected = None);
        render(&ui);
    });
    on!(on_m_zoom, |ui, c, f: f32| {
        let _ = c;
        ms(|s| {
            let v = s.view;
            s.view = if f > 1.0 { View { w: v.w / 1.3, x: v.x + v.w * 0.115, y: v.y + v.w * 0.7 * 0.115 } } else { View { w: v.w * 1.3, x: v.x - v.w * 0.15, y: v.y - v.w * 0.7 * 0.15 } }.clamp();
        });
        render(&ui);
    });
    on!(on_m_zoom_full, |ui, c| {
        let _ = c;
        ms(|s| s.view = FULL);
        render(&ui);
    });
    on!(on_m_save, |ui, c| {
        let _ = ui;
        ms(|s| {
            if s.err.starts_with("Not saved") {
                s.err.clear();
            }
        });
        save_now(c);
    });
    on!(on_m_set_letter, |ui, c, k: SharedString| {
        let _ = c;
        ms(|s| s.letter = k.chars().next().unwrap_or('l'));
        render(&ui);
    });
    on!(on_m_set_brush, |ui, c, v: f32| {
        let _ = c;
        ms(|s| s.brush = v as f64);
        render(&ui);
    });
    on!(on_m_set_smooth, |ui, c, v: bool| { change(&ui, c, |d| d.smooth = v); });
    on!(on_m_clear_terrain, |ui, c| { change(&ui, c, |d| d.terrain = None); });
    on!(on_m_set_style, |ui, c, k: SharedString| { change(&ui, c, |d| d.style = k.to_string()); });
    on!(on_m_set_check, |ui, c, k: SharedString, v: bool| {
        change(&ui, c, |d| match k.as_str() {
            "compass" => d.decor.compass = v,
            "scale" => d.decor.scale = v,
            "cartouche" => d.decor.cartouche = v,
            other => d.layers.set(other, v),
        });
    });
    on!(on_m_title_edited, |ui, c, t: SharedString| {
        ms(|s| s.doc.decor.title = t.to_string());
        touched(&ui, c);
    });
    on!(on_m_title_done, |ui, c| {
        // One step for the whole title (from the map as last saved).
        let (now, saved) = ms(|s| (s.doc.clone(), s.saved.clone()));
        let before: MapDoc = serde_json::from_str(&saved).unwrap_or_default();
        commit(now, before);
        touched(&ui, c);
    });
    on!(on_m_scale_edited, |ui, c, t: SharedString| {
        ms(|s| s.doc.decor.scale_text = t.to_string());
        touched(&ui, c);
    });
    on!(on_m_name_edited, |ui, c, t: SharedString| {
        let _ = c;
        ms(|s| s.name = t.to_string());
        render(&ui);
    });
    on!(on_m_rename, |ui, c| {
        let (Some(id), name, wid) = ms(|s| (s.loaded, s.name.trim().to_string(), s.world)) else { return };
        let old = super::worlds::data().and_then(|d| d.maps.iter().find(|x| x.id == id).map(|x| x.name.clone())).unwrap_or_default();
        let _ = ui;
        let sent = name.clone();
        c.api(move |cl| api::save_map(cl, id, Some(&sent), None), move |ui, ctx, r| match r {
            Ok(_) => {
                ms(|s| s.status = "Saved".into());
                if name != old
                    && let Some(w) = wid {
                        remarks::report("map", RemarkEvent::new("map.renamed").world(w).map(Some(id)));
                    }
                super::worlds::refresh(ctx);
                render(ui);
            }
            Err(e) => failed(ui, "rename the map", &e),
        });
    });
    on!(on_m_delete, |ui, c| {
        let _ = c;
        let (Some(id), name) = ms(|s| (s.loaded, s.name.clone())) else { return };
        with(|s| s.ask = Some(Ask::DeleteMap(id)));
        ui.global::<OcStore>().set_confirm(format!("Delete the map “{name}”? Its places stay in the world (they move to the first map).").into());
    });
    on!(on_m_download, |ui, c, k: SharedString| {
        let _ = c;
        download(&ui, &k);
    });
    on!(on_m_sel_name_edited, |ui, c, t: SharedString| {
        let sel = ms(|s| s.selected.clone()).unwrap_or_default();
        let t = t.to_string();
        change(&ui, c, |d| {
            if let Some(r) = d.regions.iter_mut().find(|r| r.id == sel) {
                r.name = t.clone();
            }
            if let Some(p) = d.paths.iter_mut().find(|p| p.id == sel) {
                p.name = t.clone();
            }
            if let Some(l) = d.labels.iter_mut().find(|l| l.id == sel) {
                l.text = if t.is_empty() { " ".into() } else { t.clone() };
            }
        });
    });
    on!(on_m_pick_colour, |ui, c, hex: SharedString| {
        let sel = ms(|s| s.selected.clone()).unwrap_or_default();
        change(&ui, c, |d| {
            if let Some(r) = d.regions.iter_mut().find(|r| r.id == sel) {
                r.color = hex.to_string();
            }
            if let Some(p) = d.paths.iter_mut().find(|p| p.id == sel) {
                p.color = hex.to_string();
            }
            if let Some(l) = d.labels.iter_mut().find(|l| l.id == sel) {
                l.color = hex.to_string();
            }
        });
    });
    on!(on_m_remove, |ui, c| {
        let sel = ms(|s| s.selected.take()).unwrap_or_default();
        change(&ui, c, |d| {
            d.regions.retain(|r| r.id != sel);
            d.paths.retain(|p| p.id != sel);
            d.labels.retain(|l| l.id != sel);
        });
    });
    on!(on_m_set_path_kind, |ui, c, k: SharedString| {
        let sel = ms(|s| s.selected.clone()).unwrap_or_default();
        change(&ui, c, |d| {
            if let Some(p) = d.paths.iter_mut().find(|p| p.id == sel) {
                p.kind = k.to_string();
                if k == "river" {
                    p.color = "#5FA3D6".into();
                }
                if k == "route" {
                    p.style = "dashed".into();
                }
            }
        });
    });
    on!(on_m_set_path_style, |ui, c, k: SharedString| {
        let sel = ms(|s| s.selected.clone()).unwrap_or_default();
        change(&ui, c, |d| {
            if let Some(p) = d.paths.iter_mut().find(|p| p.id == sel) {
                p.style = k.to_string();
            }
        });
    });
    on!(on_m_set_width, |ui, c, v: f32| {
        let sel = ms(|s| s.selected.clone()).unwrap_or_default();
        change(&ui, c, |d| {
            if let Some(p) = d.paths.iter_mut().find(|p| p.id == sel) {
                p.width = v as f64;
            }
        });
    });
    on!(on_m_set_label_size, |ui, c, v: f32| {
        let sel = ms(|s| s.selected.clone()).unwrap_or_default();
        change(&ui, c, |d| {
            if let Some(l) = d.labels.iter_mut().find(|l| l.id == sel) {
                l.size = v as f64;
            }
        });
    });
    on!(on_m_set_pin_icon, |ui, c, k: SharedString| {
        let _ = ui;
        let Some(mut l) = selected_pin_look() else { return };
        l.icon = k.to_string();
        set_pin(c, Some(l), None);
    });
    on!(on_m_set_pin_colour, |ui, c, k: SharedString| {
        let _ = ui;
        let Some(mut l) = selected_pin_look() else { return };
        l.color = k.to_string();
        set_pin(c, Some(l), None);
    });
    on!(on_m_set_pin_size, |ui, c, n: i32| {
        let _ = ui;
        let Some(mut l) = selected_pin_look() else { return };
        l.size = n.clamp(1, 3) as u8;
        set_pin(c, Some(l), None);
    });
    on!(on_m_set_pin_map, |ui, c, i: i32| {
        let _ = ui;
        let d = super::worlds::data().unwrap_or_default();
        let first = d.maps.first().map(|x| x.id);
        let Some(mp) = d.maps.get(i.max(0) as usize).map(|x| x.id) else { return };
        set_pin(c, None, Some(if Some(mp) == first { None } else { Some(mp) }));
    });
    on!(on_m_edit_place, |ui, c| {
        let _ = c;
        let d = super::worlds::data().unwrap_or_default();
        let Some(id) = ms(|s| s.selected.clone()).and_then(|s| s.strip_prefix("pin-").and_then(|i| i.parse::<i64>().ok())) else { return };
        if let Some(e) = d.entries.iter().find(|e| e.id == id) {
            super::worlds::start_draft(&ui, EntryDraft::of(e));
        }
    });
}
