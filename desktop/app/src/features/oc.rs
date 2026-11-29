//! The OC workshop (client/src/screens/OC.tsx and screens/oc/): her characters (their saved
//! picture, decoded from the PNG the web's 3D maker made, or their icon), their world (who knows
//! who, the world map, the timeline, with places, events and groups added, changed and removed),
//! the gallery from the desk, and one character: the guided interview with Pip's ideas as ghost
//! text, every Story field with who-wrote-what credits and "you wrote N%", Pip's backstory help
//! with "Put back what I had", palette and relationships, the Sheet (with no real names on it),
//! printed by making a PDF and opening it in Preview (print or keep it from there), three story
//! seeds (kept on the sheet, or "Write this story": Stories with a cast), the moodboard (the
//! server's SVG, cleaned and drawn by Slint), and version history with Restore.
//!
//! Not here yet (desktop/parity.json): the 3D maker itself (Describe, Look's parts, Mood, the live
//! 3D view, Take a picture, the Character card, making a picture for characters made in chat), and
//! "Make something with …" (the desk's Make sheet).
//! Screen: ui/screens/oc.slint, oc-maker.slint, oc-store.slint. Routes: kith-core api::oc.

use crate::runtime::Ctx;
use crate::{AppWindow, OcCard, OcEvent, OcGalleryItem, OcGroup, OcHook, OcPin, OcRel, OcRelEdit, OcRow, OcSeed, OcStore, OcSwatch, OcVersion, OcWebEdge, OcWebLeaf, OcWebNode};
use kith_core::api::oc::{self as api, Character, GalleryItem, Hook, OcView, Question, Relationship, Seed, Sheet, Version};
use kith_core::http::ApiError;
use slint::{ComponentHandle, Image, ModelRc, SharedString, VecModel};
use std::cell::RefCell;
use std::collections::HashMap;

/// What a yes/no question over the screen is about.
#[derive(Clone)]
enum Ask {
    Delete,
    RemoveEntry(i64),
    Restore(i64),
}

/// A place, event or group being added or changed.
#[derive(Clone, Default)]
struct Draft {
    id: Option<i64>,
    kind: String,
    pin: Option<(f64, f64)>,
}

#[derive(Default)]
struct State {
    me: String,
    pip: String,
    view: OcView,
    loaded: bool,
    gallery: Vec<GalleryItem>,
    /// Decoded pictures by character id (and the `updated` they were decoded for).
    thumbs: HashMap<i64, (f64, Option<Image>)>,
    /// The character open in the maker (None with `making` is a new one).
    open: Option<i64>,
    making: bool,
    tab: String,
    sheet: Sheet,
    dirty: bool,
    before: Option<String>,
    rev: i32,
    questions: Option<Vec<Question>>,
    iv: usize,
    ideas: HashMap<String, Vec<String>>,
    ghost: Option<String>,
    seeds: Vec<Seed>,
    versions: Vec<Version>,
    draft: Option<Draft>,
    ask: Option<Ask>,
    /// Opened from somewhere else before the screen showed.
    pending: Option<i64>,
}

thread_local! {
    static S: RefCell<State> = RefCell::new(State::default());
}

fn with<R>(f: impl FnOnce(&mut State) -> R) -> R {
    S.with(|s| f(&mut s.borrow_mut()))
}

fn model<T: Clone + 'static>(v: Vec<T>) -> ModelRc<T> {
    ModelRc::new(VecModel::from(v))
}

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}

/// Her own words for a failure, or the Grown-up? sheet for a "told your grown-up" answer.
fn words(ui: &AppWindow, e: &ApiError) -> String {
    if let Some(t) = &e.told {
        crate::features::help::open_told(ui, t);
        return String::new();
    }
    e.message.clone()
}

fn failed(ui: &AppWindow, what: &str, e: &ApiError) {
    if let Some(t) = &e.told {
        crate::features::help::open_told(ui, t);
        return;
    }
    crate::features::shell::toast(ui, &format!("Couldn’t {what}. {}", e.message), true);
}

/// A character's picture (the saved PNG), decoded once per save.
fn thumb_of(c: &Character) -> Option<Image> {
    let cached = with(|s| s.thumbs.get(&c.id).filter(|t| t.0 == c.updated).map(|t| t.1.clone()));
    if let Some(t) = cached {
        return t;
    }
    let img = api::thumb_png(c.sheet.thumb.as_deref()).and_then(|png| Image::load_from_data(&png, Some("png")).ok());
    with(|s| s.thumbs.insert(c.id, (c.updated, img.clone())));
    img
}

fn colour(hex: &str) -> slint::Color {
    crate::features::art::colour_of(hex)
}

// ── The characters and their world ────────────────────────────────────────────────────────

fn render_list(ui: &AppWindow) {
    let st = ui.global::<OcStore>();
    let (chars, world, gallery, loaded) = with(|s| (s.view.characters.clone(), s.view.world.clone(), s.gallery.clone(), s.loaded));
    let cards: Vec<OcCard> = chars
        .iter()
        .map(|c| {
            let t = thumb_of(c);
            OcCard { id: c.id as i32, name: c.sheet.name.as_str().into(), kind: api::kind_line(&c.sheet).into(), icon: c.sheet.icon.as_str().into(), has_thumb: t.is_some(), thumb: t.unwrap_or_default() }
        })
        .collect();
    st.set_characters(model(cards));
    st.set_chars_loaded(loaded);

    // Who knows who
    let ids: Vec<i64> = chars.iter().map(|c| c.id).collect();
    let big = chars.len() > 8;
    let nodes = api::web_layout(&ids, 400.0, if big { 152.0 } else { 128.0 });
    let links: Vec<(i64, Vec<Relationship>)> = chars.iter().map(|c| (c.id, c.sheet.relationships.clone())).collect();
    let (edges, leaves) = api::web_links(&links, &nodes, 400.0);
    let at = |id: i64| nodes.iter().find(|n| n.id == id).copied().unwrap_or(api::WebNode { id, x: 200.0, y: 200.0 });
    let name = |id: i64| chars.iter().find(|c| c.id == id).map(|c| c.sheet.name.clone()).unwrap_or_default();
    st.set_web_r(if big { 22.0 } else { 30.0 });
    st.set_web_nodes(model(
        nodes
            .iter()
            .map(|n| {
                let c = chars.iter().find(|c| c.id == n.id).cloned().unwrap_or_default();
                let t = thumb_of(&c);
                OcWebNode { id: n.id as i32, x: n.x as f32, y: n.y as f32, name: c.sheet.name.chars().take(18).collect::<String>().into(), icon: c.sheet.icon.as_str().into(), has_thumb: t.is_some(), thumb: t.unwrap_or_default() }
            })
            .collect(),
    ));
    let mut path = String::new();
    let edge_items: Vec<OcWebEdge> = edges
        .iter()
        .map(|e| {
            let (a, b) = (at(e.from), at(e.to));
            path.push_str(&format!("M {} {} L {} {} ", a.x, a.y, b.x, b.y));
            OcWebEdge { x1: a.x as f32, y1: a.y as f32, x2: b.x as f32, y2: b.y as f32, label: e.kinds.join(" · ").into() }
        })
        .collect();
    let mut lpath = String::new();
    let leaf_items: Vec<OcWebLeaf> = leaves
        .iter()
        .map(|l| {
            let a = at(l.from);
            lpath.push_str(&format!("M {} {} L {} {} ", a.x, a.y, l.x, l.y));
            OcWebLeaf { x1: a.x as f32, y1: a.y as f32, x: l.x as f32, y: l.y as f32, name: l.name.chars().take(16).collect::<String>().into() }
        })
        .collect();
    st.set_web_path(path.into());
    st.set_leaf_path(lpath.into());
    st.set_web_edges(model(edge_items));
    st.set_web_leaves(model(leaf_items));
    let label = if edges.is_empty() {
        "no links yet".to_string()
    } else {
        edges.iter().map(|e| format!("{} and {}: {}", name(e.from), name(e.to), e.kinds.join(", "))).collect::<Vec<_>>().join("; ")
    };
    st.set_web_label(format!("Relationship web: {label}").into());

    // The world map, the timeline and the groups
    let places: Vec<_> = world.iter().filter(|w| w.kind == "place").collect();
    st.set_pins(model(places.iter().map(|p| OcPin { id: p.id as i32, x: p.x.unwrap_or(50.0) as f32, y: p.y.unwrap_or(50.0) as f32, name: p.name.as_str().into() }).collect()));
    let names = places.iter().map(|p| p.name.clone()).collect::<Vec<_>>().join(", ");
    st.set_map_label(format!("World map: {}", if names.is_empty() { "no places yet".into() } else { names }).into());
    let events: Vec<_> = world.iter().filter(|w| w.kind == "event").cloned().collect();
    st.set_events(model(api::timeline_order(&events).iter().map(|e| OcEvent { id: e.id as i32, when: e.when.as_str().into(), name: e.name.as_str().into(), note: e.note.as_str().into() }).collect()));
    st.set_groups(model(world.iter().filter(|w| w.kind == "group").map(|g| OcGroup { id: g.id as i32, name: g.name.as_str().into() }).collect()));
    st.set_gallery(model(gallery.iter().map(|g| OcGalleryItem { id: g.id.as_str().into(), icon: g.icon.as_str().into(), title: g.title.as_str().into(), summary: g.summary.as_str().into() }).collect()));
    st.set_loaded(true);
}

fn load(ctx: &Ctx) {
    ctx.api(api::view, |ui, _ctx, r| {
        match r {
            Ok(v) => with(|s| {
                s.view = v;
                s.loaded = true;
            }),
            Err(_) => with(|s| s.loaded = true),
        }
        render_list(ui);
        // The maker shows the character as saved now (its "Saved · …" and the others to link to).
        if with(|s| s.making) {
            render_status(ui);
            render_rels(ui);
        }
    });
    ctx.api(api::gallery, |ui, _ctx, r| {
        if let Ok(g) = r {
            with(|s| s.gallery = g);
            render_list(ui);
        }
    });
}

fn render_editor(ui: &AppWindow) {
    let st = ui.global::<OcStore>();
    match with(|s| s.draft.clone()) {
        Some(d) => {
            st.set_editing(true);
            st.set_ed_id(d.id.unwrap_or(0) as i32);
            st.set_ed_kind(d.kind.as_str().into());
        }
        None => st.set_editing(false),
    }
}

fn start_draft(ui: &AppWindow, d: Draft, name: &str, note: &str, when: &str) {
    with(|s| s.draft = Some(d));
    let st = ui.global::<OcStore>();
    st.set_ed_name(name.into());
    st.set_ed_note(note.into());
    st.set_ed_when(when.into());
    st.set_ed_err("".into());
    render_editor(ui);
}

// ── One character ─────────────────────────────────────────────────────────────────────────

fn current(s: &State) -> Option<Character> {
    s.open.and_then(|id| s.view.characters.iter().find(|c| c.id == id).cloned())
}

/// The sheet's written fields into the store (when a sheet is loaded or replaced).
fn push_fields(ui: &AppWindow) {
    let st = ui.global::<OcStore>();
    with(|s| {
        let f = &s.sheet;
        st.set_name(f.name.as_str().into());
        st.set_icon(f.icon.as_str().into());
        st.set_pronouns(f.field("pronouns").into());
        st.set_age(f.field("age").into());
        st.set_species(f.field("species").into());
        st.set_species_guess(api::species_guess(&api::Look::of(f)).into());
        st.set_catchphrase(f.field("catchphrase").into());
        st.set_likes(f.likes.as_str().into());
        st.set_dislikes(f.dislikes.as_str().into());
        st.set_look(f.look.as_str().into());
        st.set_personality(f.personality.as_str().into());
        st.set_powers(f.powers.as_str().into());
        st.set_backstory(f.backstory.as_str().into());
        st.set_theme_song(f.theme_song.as_str().into());
    });
    render_traits(ui);
    render_palette(ui);
    render_rels(ui);
}

fn render_traits(ui: &AppWindow) {
    let on: Vec<bool> = with(|s| api::TRAITS.iter().map(|t| s.sheet.traits().iter().any(|x| x == t)).collect());
    ui.global::<OcStore>().set_traits_on(model(on));
}

fn render_palette(ui: &AppWindow) {
    let p: Vec<OcSwatch> = with(|s| s.sheet.palette.iter().map(|h| OcSwatch { colour: colour(h), hex: h.as_str().into() }).collect());
    ui.global::<OcStore>().set_palette(model(p));
}

fn others(s: &State) -> Vec<Character> {
    s.view.characters.iter().filter(|c| Some(c.id) != s.open).cloned().collect()
}

fn render_rels(ui: &AppWindow) {
    let st = ui.global::<OcStore>();
    with(|s| {
        let others = others(s);
        let mut names: Vec<SharedString> = vec!["of someone else…".into()];
        names.extend(others.iter().map(|o| SharedString::from(format!("of {}", o.sheet.name))));
        st.set_rel_others(model(names));
        let rels = s
            .sheet
            .relationships
            .iter()
            .map(|r| {
                let linked = r.with_id.and_then(|w| others.iter().position(|o| o.id == w));
                OcRelEdit { kind: api::REL.iter().position(|k| *k == r.kind).unwrap_or(0) as i32, other: linked.map(|i| i as i32 + 1).unwrap_or(0), with: r.with.as_str().into(), linked: linked.is_some() }
            })
            .collect();
        st.set_rels(model(rels));
    });
}

/// "Not saved yet", "Saved · 4 h ago", the title, "you wrote N%", the credits.
fn render_status(ui: &AppWindow) {
    let st = ui.global::<OcStore>();
    with(|s| {
        s.rev += 1;
        st.set_rev(s.rev);
        let c = current(s);
        let status = if s.dirty {
            "Not saved yet".to_string()
        } else if let Some(c) = &c {
            format!("Saved · {}", api::ago(c.updated, now_ms()))
        } else {
            String::new()
        };
        st.set_status(status.into());
        st.set_saved(!s.dirty);
        let name = s.sheet.name.trim();
        st.set_title(if name.is_empty() { "New character".into() } else { name.into() });
        st.set_wrote(api::you_wrote(&s.sheet).map(|n| format!("you wrote {n}%")).unwrap_or_default().into());
        st.set_look_words(api::describe_look(&api::Look::of(&s.sheet)).into());
        st.set_hook_count(s.sheet.hooks().len() as i32);
    });
}

fn render_picture(ui: &AppWindow) {
    let st = ui.global::<OcStore>();
    let c = with(|s| current(s));
    match c.as_ref().and_then(thumb_of) {
        Some(t) => {
            st.set_thumb(t);
            st.set_has_thumb(true);
        }
        None => st.set_has_thumb(false),
    }
}

/// The sheet as it reads (SheetView.tsx), with real names taken out.
fn render_sheet(ui: &AppWindow) {
    let st = ui.global::<OcStore>();
    with(|s| {
        let f = &s.sheet;
        let names = api::real_names(&[s.me.as_str()]);
        let clean = |t: &str| api::scrub_names(t, &names);
        let name = if f.name.trim().is_empty() { "New character".to_string() } else { f.name.trim().to_string() };
        st.set_sh_name(clean(&name).into());
        st.set_sh_kind(clean(&api::sheet_kind(f)).into());
        st.set_sh_quote(clean(f.field("catchphrase")).into());
        st.set_sh_traits(model(f.traits().iter().map(|t| SharedString::from(t.as_str())).collect()));
        st.set_sh_palette(model(f.palette.iter().map(|h| OcSwatch { colour: colour(h), hex: h.to_uppercase().into() }).collect()));
        let rows = [("Personality", "personality"), ("Powers or talents", "powers"), ("Likes", "likes"), ("Dislikes", "dislikes"), ("Look notes", "look"), ("Theme song", "themeSong")]
            .iter()
            .filter(|(_, k)| !f.field(k).trim().is_empty())
            .map(|(l, k)| OcRow {
                label: (*l).into(),
                credit: api::credit_words(f, k, &s.pip).into(),
                kind: api::field_credit(f.field(k), f.pip_idea(k)).unwrap_or("").into(),
                value: clean(f.field(k)).into(),
            })
            .collect();
        st.set_sh_rows(model(rows));
        let all = &s.view.characters;
        let rels = f
            .relationships
            .iter()
            .map(|r| {
                let who = r.with_id.and_then(|w| all.iter().find(|c| c.id == w)).map(|c| c.sheet.name.clone()).unwrap_or(r.with.clone());
                let who = clean(&who);
                OcRel { kind: r.kind.as_str().into(), who: if who.is_empty() { "someone".into() } else { who.into() }, note: clean(&r.note).into() }
            })
            .collect();
        st.set_sh_rels(model(rels));
        st.set_sh_hooks(model(f.hooks().iter().map(|h| OcHook { title: clean(&h.title).into(), pitch: clean(&h.pitch).into() }).collect()));
        st.set_sh_backstory(if f.backstory.trim().is_empty() { "".into() } else { clean(&f.backstory).into() });
    });
    render_seeds(ui);
}

fn render_seeds(ui: &AppWindow) {
    let items: Vec<OcSeed> = with(|s| s.seeds.iter().map(|x| OcSeed { title: x.title.as_str().into(), pitch: x.pitch.as_str().into(), kept: s.sheet.hooks().iter().any(|h| h.title == x.title) }).collect());
    ui.global::<OcStore>().set_seeds(model(items));
}

fn render_versions(ui: &AppWindow) {
    let items: Vec<OcVersion> = with(|s| {
        let v = &s.versions;
        v.iter()
            .enumerate()
            .map(|(i, x)| OcVersion {
                id: x.id as i32,
                when: if i == 0 { "Now".into() } else { api::ago(x.ts, now_ms()).into() },
                what: api::changed_words(&api::changed_fields(&x.sheet, v.get(i + 1).map(|b| &b.sheet))).into(),
                restore: i > 0,
            })
            .collect()
    });
    let st = ui.global::<OcStore>();
    st.set_versions(model(items));
    st.set_history_loaded(true);
}

fn load_history(ctx: &Ctx) {
    let Some(id) = with(|s| s.open) else { return };
    ctx.api(move |c| api::versions(c, id), move |ui, _ctx, r| {
        if with(|s| s.open) != Some(id) {
            return;
        }
        with(|s| s.versions = r.unwrap_or_default());
        render_versions(ui);
    });
}

fn load_moodboard(ctx: &Ctx) {
    let Some(c) = with(|s| current(s)) else { return };
    let (id, updated) = (c.id, c.updated);
    ctx.api(move |cl| api::moodboard_svg(cl, id, updated), move |ui, _ctx, r| {
        if with(|s| s.open) != Some(id) {
            return;
        }
        let st = ui.global::<OcStore>();
        match r.ok().and_then(|svg| Image::load_from_svg_data(svg.as_bytes()).ok()) {
            Some(img) => {
                st.set_moodboard(img);
                st.set_has_moodboard(true);
            }
            None => st.set_has_moodboard(false),
        }
    });
}

// The interview

fn render_iv(ui: &AppWindow) {
    let st = ui.global::<OcStore>();
    with(|s| {
        let Some(qs) = &s.questions else {
            st.set_iv_ready(false);
            return;
        };
        st.set_iv_ready(true);
        st.set_iv_count(qs.len() as i32);
        st.set_iv_index(s.iv as i32);
        st.set_iv_done(s.iv >= qs.len());
        let Some(q) = qs.get(s.iv.min(qs.len().saturating_sub(1))) else { return };
        st.set_iv_ask(q.ask.as_str().into());
        st.set_iv_hint(q.hint.as_str().into());
        st.set_iv_max(q.max as i32);
        st.set_iv_long(q.field == "backstory");
        st.set_iv_value(s.sheet.field(&q.field).into());
        st.set_iv_ideas(model(s.ideas.get(&q.field).cloned().unwrap_or_default().into_iter().map(SharedString::from).collect()));
        st.set_ghost(s.ghost.clone().unwrap_or_default().into());
    });
}

fn iv_field(s: &State) -> Option<Question> {
    s.questions.as_ref().and_then(|q| q.get(s.iv)).cloned()
}

/// Start on the first question that hasn't been answered yet.
fn first_unanswered(s: &mut State) {
    if let Some(qs) = &s.questions {
        s.iv = qs.iter().position(|q| s.sheet.field(&q.field).trim().is_empty()).unwrap_or(0);
    }
    s.ghost = None;
}

fn pick_tab(ui: &AppWindow, ctx: &Ctx, tab: &str) {
    with(|s| s.tab = tab.to_string());
    let st = ui.global::<OcStore>();
    st.set_tab(tab.into());
    st.set_err("".into());
    match tab {
        "interview" => {
            st.set_iv_err("".into());
            if with(|s| s.questions.is_none()) {
                render_iv(ui);
                ctx.api(api::questions, |ui, _ctx, r| match r {
                    Ok(q) => {
                        with(|s| {
                            s.questions = Some(q);
                            first_unanswered(s);
                        });
                        render_iv(ui);
                    }
                    Err(e) => ui.global::<OcStore>().set_iv_err(e.message.as_str().into()),
                });
            } else {
                with(first_unanswered);
                render_iv(ui);
            }
        }
        "sheet" => {
            render_sheet(ui);
            render_status(ui);
            load_history(ctx);
            load_moodboard(ctx);
        }
        _ => {}
    }
}

/// Opens the maker on a saved character (`Some`) or a new one.
fn open_maker(ui: &AppWindow, ctx: &Ctx, id: Option<i64>) {
    let c = with(|s| id.and_then(|i| s.view.characters.iter().find(|c| c.id == i).cloned()));
    if id.is_some() && c.is_none() {
        return;
    }
    let name = c.as_ref().map(|c| c.sheet.name.clone());
    with(|s| {
        s.open = id;
        s.making = true;
        s.sheet = c.as_ref().map(|c| c.sheet.clone()).unwrap_or_default();
        s.dirty = c.is_none();
        s.before = None;
        s.ideas.clear();
        s.ghost = None;
        s.seeds.clear();
        s.versions.clear();
    });
    let st = ui.global::<OcStore>();
    st.set_open_id(id.unwrap_or(0) as i32);
    st.set_making(true);
    st.set_say(match &name {
        Some(n) => format!("Hi! I’m {n}."),
        None => "Tell me how they look, and I’ll make them!".into(),
    }
    .into());
    st.set_writing(false);
    st.set_can_put_back(false);
    st.set_busy(false);
    st.set_print_msg("".into());
    st.set_seeds_msg("".into());
    st.set_mood_msg("".into());
    st.set_has_moodboard(false);
    st.set_history_loaded(false);
    push_fields(ui);
    render_picture(ui);
    render_status(ui);
    // A new character starts where she names them (on the web, Describe, which is the 3D maker's).
    pick_tab(ui, ctx, if id.is_some() { "story" } else { "look" });
}

fn back_to_list(ui: &AppWindow, ctx: &Ctx) {
    with(|s| {
        s.open = None;
        s.making = false;
    });
    let st = ui.global::<OcStore>();
    st.set_making(false);
    st.set_open_id(0);
    load(ctx);
}

/// A saved or restored character: the workshop knows the new version.
fn take_saved(c: &Character) {
    with(|s| match s.view.characters.iter_mut().find(|x| x.id == c.id) {
        Some(x) => *x = c.clone(),
        None => s.view.characters.push(c.clone()),
    });
}

fn changed(ui: &AppWindow) {
    with(|s| s.dirty = true);
    render_status(ui);
}

fn save(ui: &AppWindow, ctx: &Ctx) {
    let st = ui.global::<OcStore>();
    let (id, mut sheet) = with(|s| (s.open, s.sheet.clone()));
    if sheet.name.trim().is_empty() {
        st.set_err("Give them a name first (it’s in Look).".into());
        pick_tab(ui, ctx, "look");
        st.set_err("Give them a name first (it’s in Look).".into());
        return;
    }
    st.set_busy(true);
    st.set_err("".into());
    // The 3D look carries their name too (the web's `model.name`).
    let short: String = sheet.name.trim().chars().take(20).collect();
    if let Some(m) = sheet.model.as_mut().and_then(|m| m.as_object_mut()) {
        m.insert("name".into(), serde_json::json!(short));
    }
    ctx.api(move |c| api::save(c, id, &sheet), move |ui, ctx, r| {
        let st = ui.global::<OcStore>();
        st.set_busy(false);
        match r {
            Ok(c) => {
                take_saved(&c);
                if id.is_none() {
                    // A new character becomes a saved one (the web opens it afresh).
                    open_maker(ui, ctx, Some(c.id));
                } else {
                    with(|s| s.dirty = false);
                    st.set_say(format!("Saved {}!", c.sheet.name).into());
                    render_status(ui);
                    if with(|s| s.tab == "sheet") {
                        load_history(ctx);
                        load_moodboard(ctx);
                    }
                }
                load(ctx);
            }
            Err(e) => {
                let w = words(ui, &e);
                st.set_err(w.into());
            }
        }
    });
}

fn restored(ui: &AppWindow, ctx: &Ctx, c: Character) {
    take_saved(&c);
    with(|s| {
        s.sheet = c.sheet.clone();
        s.before = None;
        s.dirty = false;
    });
    let st = ui.global::<OcStore>();
    st.set_say(format!("Put back {} as they were.", c.sheet.name).into());
    st.set_can_put_back(false);
    push_fields(ui);
    render_picture(ui);
    render_status(ui);
    render_sheet(ui);
    load_history(ctx);
    load_moodboard(ctx);
    load(ctx);
}

fn print(ui: &AppWindow, ctx: &Ctx) {
    let (sheet, me, pip, all) = with(|s| (s.sheet.clone(), s.me.clone(), s.pip.clone(), s.view.characters.clone()));
    let pic = with(|s| current(s)).and_then(|c| thumb_of(&c)).and_then(|i| i.to_rgba8()).map(|b| {
        let (w, h) = (b.width(), b.height());
        let rgb: Vec<u8> = b.as_slice().iter().flat_map(|p| [blend(p.r, p.a), blend(p.g, p.a), blend(p.b, p.a)]).collect();
        (w, h, rgb)
    });
    let pdf = api::pdf::character_sheet(&sheet, &all, &me, &pip, pic.as_ref().map(|(w, h, rgb)| (*w, *h, rgb.as_slice())));
    let name = if sheet.name.trim().is_empty() { "character".to_string() } else { sheet.name.trim().to_string() };
    let file: String = format!("{name} character sheet.pdf").chars().map(|c| if c == '/' || c == ':' || c.is_control() { '-' } else { c }).collect();
    ctx.background(
        move || -> std::io::Result<std::path::PathBuf> {
            let dir = std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join("Downloads")).filter(|d| d.is_dir()).unwrap_or_else(std::env::temp_dir);
            let path = dir.join(file);
            std::fs::write(&path, pdf)?;
            // Preview opens it: print from there (File › Print), or keep the PDF.
            std::process::Command::new("/usr/bin/open").arg("-a").arg("Preview").arg(&path).spawn()?;
            Ok(path)
        },
        |ui, _ctx, r| {
            let st = ui.global::<OcStore>();
            match r {
                Ok(p) => st.set_print_msg(format!("Saved as a PDF in {} and opened in Preview, to print or keep.", p.parent().and_then(|d| d.file_name()).map(|d| d.to_string_lossy().to_string()).unwrap_or_default()).into()),
                Err(e) => st.set_print_msg(format!("Couldn’t make the PDF. {e}").into()),
            }
        },
    );
    let _ = ui;
}

/// A colour channel on white (the sheet prints on paper).
fn blend(c: u8, a: u8) -> u8 {
    ((c as u32 * a as u32 + 255 * (255 - a as u32)) / 255) as u8
}

/// "Open in the workshop" from a character card in chat: the workshop opens with them.
#[allow(dead_code)] // for chat's character cards
pub fn open_character(ui: &AppWindow, ctx: &Ctx, id: i64) {
    with(|s| s.pending = Some(id));
    crate::features::shell::navigate(ui, ctx, "oc");
}

/// Connects this area's store callbacks (once, at start-up).
pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let st = ui.global::<OcStore>();
    st.on_tlen(|s| s.trim().chars().count() as i32);
    st.on_swatch(|s| colour(&s));
    st.on_credit(|f, _| with(|s| api::credit_words(&s.sheet, &f, &s.pip)).into());
    st.on_credit_kind(|f, _| with(|s| api::field_credit(s.sheet.field(&f), s.sheet.pip_idea(&f)).unwrap_or("")).into());
    st.set_traits(model(api::TRAITS.iter().map(|t| SharedString::from(*t)).collect()));
    st.set_rel_kinds(model(api::REL.iter().map(|t| SharedString::from(*t)).collect()));

    let c = ctx.clone();
    st.on_shown(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let pending = with(|s| s.pending.take());
        if pending.is_none() && with(|s| s.making) {
            // Coming back to a character she was making: it's as she left it.
            return;
        }
        with(|s| s.making = false);
        let st = ui.global::<OcStore>();
        st.set_making(false);
        st.set_open_id(0);
        render_list(&ui);
        let c2 = c.clone();
        c.api(api::view, move |ui, _ctx, r| {
            if let Ok(v) = r {
                with(|s| {
                    s.view = v;
                    s.loaded = true;
                });
            }
            render_list(ui);
            if let Some(id) = pending {
                open_maker(ui, &c2, Some(id));
            }
        });
        c.api(api::gallery, |ui, _ctx, r| {
            if let Ok(g) = r {
                with(|s| s.gallery = g);
                render_list(ui);
            }
        });
    });
    let c = ctx.clone();
    st.on_open(move |id| {
        if let Some(ui) = c.ui.upgrade() {
            open_maker(&ui, &c, Some(id as i64));
        }
    });
    let c = ctx.clone();
    st.on_open_new(move || {
        if let Some(ui) = c.ui.upgrade() {
            open_maker(&ui, &c, None);
        }
    });
    let c = ctx.clone();
    st.on_back(move || {
        if let Some(ui) = c.ui.upgrade() {
            back_to_list(&ui, &c);
        }
    });
    let c = ctx.clone();
    st.on_open_item(move |id| {
        // The desk's own window shows it.
        if let Some(ui) = c.ui.upgrade() {
            crate::features::desk::open_item(&ui, &c, &id);
        }
    });

    // The world
    let c = ctx.clone();
    st.on_edit_entry(move |id| {
        let Some(ui) = c.ui.upgrade() else { return };
        let Some(e) = with(|s| s.view.world.iter().find(|w| w.id == id as i64).cloned()) else { return };
        let pin = e.x.zip(e.y);
        start_draft(&ui, Draft { id: Some(e.id), kind: e.kind.clone(), pin }, &e.name, &e.note, &e.when);
    });
    let c = ctx.clone();
    st.on_new_entry(move |kind| {
        if let Some(ui) = c.ui.upgrade() {
            start_draft(&ui, Draft { id: None, kind: kind.to_string(), pin: None }, "", "", "");
        }
    });
    let c = ctx.clone();
    st.on_map_tap(move |x, y| {
        let Some(ui) = c.ui.upgrade() else { return };
        let r = |v: f32| ((v as f64 * 10.0).round() / 10.0).clamp(0.0, 100.0);
        start_draft(&ui, Draft { id: None, kind: "place".into(), pin: Some((r(x), r(y))) }, "", "", "");
    });
    let c = ctx.clone();
    st.on_ed_close(move || {
        with(|s| s.draft = None);
        if let Some(ui) = c.ui.upgrade() {
            render_editor(&ui);
        }
    });
    let c = ctx.clone();
    st.on_ed_save(move || {
        let (Some(ui), Some(d)) = (c.ui.upgrade(), with(|s| s.draft.clone())) else { return };
        let st = ui.global::<OcStore>();
        st.set_ed_err("".into());
        let body = api::world_body(&d.kind, &st.get_ed_name(), &st.get_ed_note(), &st.get_ed_when(), d.pin);
        c.api(move |cl| api::save_world(cl, d.id, body), |ui, ctx, r| match r {
            Ok(_) => {
                with(|s| s.draft = None);
                render_editor(ui);
                load(ctx);
            }
            Err(e) => {
                let w = words(ui, &e);
                ui.global::<OcStore>().set_ed_err(w.into());
            }
        });
    });
    let c = ctx.clone();
    st.on_ed_remove(move || {
        let (Some(ui), Some(d)) = (c.ui.upgrade(), with(|s| s.draft.clone())) else { return };
        let Some(id) = d.id else { return };
        with(|s| s.ask = Some(Ask::RemoveEntry(id)));
        let name = ui.global::<OcStore>().get_ed_name();
        ui.global::<OcStore>().set_confirm(format!("Remove {name}?").into());
    });

    // One character
    let c = ctx.clone();
    st.on_pick_tab(move |t| {
        if let Some(ui) = c.ui.upgrade() {
            pick_tab(&ui, &c, &t);
        }
    });
    let c = ctx.clone();
    st.on_edited(move |field, value| {
        let Some(ui) = c.ui.upgrade() else { return };
        let mut value = value.to_string();
        if field == "icon" {
            value = value.chars().take(4).collect();
        }
        let same = with(|s| s.sheet.field(&field) == value);
        if same {
            return;
        }
        with(|s| s.sheet.set_field(&field, &value));
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_toggle_trait(move |i| {
        let Some(ui) = c.ui.upgrade() else { return };
        let Some(t) = api::TRAITS.get(i as usize) else { return };
        with(|s| {
            let mut v = s.sheet.traits().to_vec();
            match v.iter().position(|x| x == t) {
                Some(p) => {
                    v.remove(p);
                }
                None => v.push(t.to_string()),
            }
            s.sheet.traits = Some(v);
        });
        render_traits(&ui);
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_help_write(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let st = ui.global::<OcStore>();
        st.set_writing(true);
        st.set_err("".into());
        let body = with(|s| api::backstory_body(&s.sheet));
        c.api(move |cl| api::backstory(cl, body), |ui, _ctx, r| {
            let st = ui.global::<OcStore>();
            st.set_writing(false);
            match r {
                Ok(text) => {
                    // The draft is the companion's idea: every word she changes after this counts as hers.
                    let text: String = text.chars().take(1200).collect();
                    with(|s| {
                        s.before = Some(s.sheet.backstory.clone());
                        s.sheet.backstory = text.clone();
                        s.sheet.pip_text.get_or_insert_with(Default::default).insert("backstory".into(), text.clone());
                    });
                    st.set_backstory(text.into());
                    st.set_can_put_back(true);
                    changed(ui);
                }
                Err(e) => {
                    let w = words(ui, &e);
                    st.set_err(w.into());
                }
            }
        });
    });
    let c = ctx.clone();
    st.on_put_back(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let Some(was) = with(|s| s.before.take()) else { return };
        with(|s| {
            s.sheet.backstory = was.clone();
            if let Some(p) = s.sheet.pip_text.as_mut() {
                p.remove("backstory");
            }
        });
        let st = ui.global::<OcStore>();
        st.set_backstory(was.into());
        st.set_can_put_back(false);
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_palette_set(move |i, hex| {
        let Some(ui) = c.ui.upgrade() else { return };
        let v = kith_core::api::art::hex_colour(&hex).unwrap_or_else(|| hex.to_string());
        with(|s| {
            if let Some(x) = s.sheet.palette.get_mut(i as usize) {
                *x = v;
            }
        });
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_palette_remove(move |i| {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| {
            if (i as usize) < s.sheet.palette.len() {
                s.sheet.palette.remove(i as usize);
            }
        });
        render_palette(&ui);
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_palette_add(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| s.sheet.palette.push(kith_core::api::art::DEFAULT_COLOUR.into()));
        render_palette(&ui);
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_rel_kind(move |i, k| {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| {
            if let (Some(r), Some(k)) = (s.sheet.relationships.get_mut(i as usize), api::REL.get(k as usize)) {
                r.kind = k.to_string();
            }
        });
        render_rels(&ui);
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_rel_other(move |i, k| {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| {
            let o = if k > 0 { others(s).get(k as usize - 1).cloned() } else { None };
            if let Some(r) = s.sheet.relationships.get_mut(i as usize) {
                match o {
                    Some(o) => {
                        r.with_id = Some(o.id);
                        r.with = o.sheet.name.clone();
                    }
                    None => {
                        r.with_id = None;
                        r.with = String::new();
                    }
                }
            }
        });
        render_rels(&ui);
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_rel_with(move |i, t| {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| {
            if let Some(r) = s.sheet.relationships.get_mut(i as usize) {
                r.with = t.to_string();
                r.with_id = None;
            }
        });
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_rel_remove(move |i| {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| {
            if (i as usize) < s.sheet.relationships.len() {
                s.sheet.relationships.remove(i as usize);
            }
        });
        render_rels(&ui);
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_rel_add(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| s.sheet.relationships.push(Relationship { with: String::new(), with_id: None, kind: "friend".into(), note: String::new() }));
        render_rels(&ui);
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_make_with(move || {
        // The desk's Make sheet does the making, with this character starring.
        if let Some(ui) = c.ui.upgrade() {
            let starring = with(|s| current(s)).map(|ch| vec![ch.id]).unwrap_or_default();
            crate::features::desk::make_with(&ui, &c, starring);
        }
    });
    let c = ctx.clone();
    st.on_delete(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let Some(ch) = with(|s| current(s)) else { return };
        with(|s| s.ask = Some(Ask::Delete));
        ui.global::<OcStore>().set_confirm(format!("Delete {}?", ch.sheet.name).into());
    });
    let c = ctx.clone();
    st.on_save(move || {
        if let Some(ui) = c.ui.upgrade() {
            save(&ui, &c);
        }
    });
    let c = ctx.clone();
    st.on_confirmed(move |yes| {
        let Some(ui) = c.ui.upgrade() else { return };
        ui.global::<OcStore>().set_confirm("".into());
        let Some(ask) = with(|s| s.ask.take()) else { return };
        if !yes {
            return;
        }
        match ask {
            Ask::Delete => {
                let Some(id) = with(|s| s.open) else { return };
                c.api(move |cl| api::delete(cl, id), |ui, ctx, r| match r {
                    Ok(_) => back_to_list(ui, ctx),
                    Err(e) => failed(ui, "delete that character", &e),
                });
            }
            Ask::RemoveEntry(id) => {
                c.api(move |cl| api::delete_world(cl, id), |ui, ctx, r| match r {
                    Ok(_) => {
                        with(|s| s.draft = None);
                        render_editor(ui);
                        load(ctx);
                    }
                    Err(e) => failed(ui, "remove that", &e),
                });
            }
            Ask::Restore(vid) => restore(&c, vid),
        }
    });

    // The interview
    let c = ctx.clone();
    st.on_iv_ask_ideas(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let Some(q) = with(|s| iv_field(s)) else { return };
        let st = ui.global::<OcStore>();
        st.set_iv_busy(true);
        st.set_iv_err("".into());
        let body = with(|s| api::ideas_body(&q.field, &s.sheet, s.sheet.field(&q.field)));
        let field = q.field.clone();
        c.api(move |cl| api::ideas(cl, body), move |ui, _ctx, r| {
            let st = ui.global::<OcStore>();
            st.set_iv_busy(false);
            match r {
                Ok(ideas) => {
                    with(|s| s.ideas.insert(field, ideas));
                    render_iv(ui);
                }
                Err(e) => {
                    let w = words(ui, &e);
                    st.set_iv_err(w.into());
                }
            }
        });
    });
    let c = ctx.clone();
    st.on_iv_pick(move |idea| {
        with(|s| s.ghost = Some(idea.to_string()));
        if let Some(ui) = c.ui.upgrade() {
            ui.global::<OcStore>().set_ghost(idea);
        }
    });
    let c = ctx.clone();
    st.on_iv_no_thanks(move || {
        with(|s| s.ghost = None);
        if let Some(ui) = c.ui.upgrade() {
            ui.global::<OcStore>().set_ghost("".into());
        }
    });
    let c = ctx.clone();
    st.on_iv_own(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let Some(q) = with(|s| iv_field(s)) else { return };
        with(|s| {
            s.ghost = None;
            let v = s.sheet.field(&q.field).to_string();
            if !v.is_empty() && Some(v.as_str()) == s.sheet.pip_idea(&q.field) {
                api::own_answer(&mut s.sheet, &q.field, "");
            }
        });
        render_iv(&ui);
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_iv_type(move |text| {
        let Some(ui) = c.ui.upgrade() else { return };
        let Some(q) = with(|s| iv_field(s)) else { return };
        if with(|s| s.sheet.field(&q.field) == text.as_str()) {
            return;
        }
        let had_ghost = with(|s| s.ghost.take().is_some());
        with(|s| api::type_answer(&mut s.sheet, &q.field, &text));
        if had_ghost {
            ui.global::<OcStore>().set_ghost("".into());
        }
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_iv_take(move |_edit| {
        let Some(ui) = c.ui.upgrade() else { return };
        let Some(q) = with(|s| iv_field(s)) else { return };
        with(|s| {
            if let Some(g) = s.ghost.take() {
                let g: String = g.chars().take(q.max.max(1) as usize).collect();
                api::take_idea(&mut s.sheet, &q.field, &g);
            }
        });
        render_iv(&ui);
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_iv_go(move |i| {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| {
            s.iv = i.max(0) as usize;
            s.ghost = None;
        });
        ui.global::<OcStore>().set_iv_err("".into());
        render_iv(&ui);
    });
    let c = ctx.clone();
    st.on_iv_restart(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| {
            s.iv = 0;
            s.ghost = None;
        });
        render_iv(&ui);
    });

    // The sheet
    let c = ctx.clone();
    st.on_print(move || {
        if let Some(ui) = c.ui.upgrade() {
            print(&ui, &c);
        }
    });
    let c = ctx.clone();
    st.on_ask_seeds(move || {
        let (Some(ui), Some(id)) = (c.ui.upgrade(), with(|s| s.open)) else { return };
        let st = ui.global::<OcStore>();
        st.set_seeds_busy(true);
        st.set_seeds_msg("".into());
        c.api(move |cl| api::seeds(cl, id), |ui, _ctx, r| {
            let st = ui.global::<OcStore>();
            st.set_seeds_busy(false);
            match r {
                Ok(seeds) => {
                    with(|s| s.seeds = seeds);
                    render_seeds(ui);
                }
                Err(e) => {
                    let w = words(ui, &e);
                    st.set_seeds_msg(w.into());
                }
            }
        });
    });
    let c = ctx.clone();
    st.on_write_story(move |i| {
        let Some(ch) = with(|s| current(s)) else { return };
        let Some(seed) = with(|s| s.seeds.get(i as usize).cloned()) else { return };
        let body = api::story_from_seed(&ch, &seed);
        c.api(move |cl| api::start_story(cl, body), |ui, ctx, r| match r {
            Ok(id) => crate::features::stories::open_story(ui, ctx, id),
            Err(e) => {
                let w = words(ui, &e);
                ui.global::<OcStore>().set_seeds_msg(w.into());
            }
        });
    });
    let c = ctx.clone();
    st.on_keep_seed(move |i| {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| {
            if let Some(seed) = s.seeds.get(i as usize).cloned() {
                let mut h = s.sheet.hooks().to_vec();
                h.push(Hook { title: seed.title, pitch: seed.pitch });
                h.truncate(3);
                s.sheet.hooks = Some(h);
            }
        });
        render_sheet(&ui);
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_clear_hooks(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        with(|s| s.sheet.hooks = Some(vec![]));
        render_sheet(&ui);
        changed(&ui);
    });
    let c = ctx.clone();
    st.on_keep_moodboard(move || {
        let (Some(ui), Some(id)) = (c.ui.upgrade(), with(|s| s.open)) else { return };
        let st = ui.global::<OcStore>();
        st.set_mood_busy(true);
        st.set_mood_msg("".into());
        c.api(move |cl| api::keep_moodboard(cl, id), |ui, _ctx, r| {
            let st = ui.global::<OcStore>();
            st.set_mood_busy(false);
            match r {
                Ok(_) => st.set_mood_msg("It’s on the desk, in the gallery with this character.".into()),
                Err(e) => {
                    let w = words(ui, &e);
                    st.set_mood_msg(w.into());
                }
            }
        });
    });
    let c = ctx.clone();
    st.on_restore(move |vid| {
        let Some(ui) = c.ui.upgrade() else { return };
        if with(|s| s.dirty) {
            with(|s| s.ask = Some(Ask::Restore(vid as i64)));
            ui.global::<OcStore>().set_confirm("Put this version back? Your changes that aren’t saved will go.".into());
        } else {
            restore(&c, vid as i64);
        }
    });
}

fn restore(ctx: &Ctx, vid: i64) {
    let Some(id) = with(|s| s.open) else { return };
    ctx.api(move |cl| api::restore(cl, id, vid), |ui, ctx, r| match r {
        Ok(c) => restored(ui, ctx, c),
        Err(e) => failed(ui, "put that version back", &e),
    });
}

/// Someone signed in (`me` says who): load what this area shows.
pub fn signed_in(ui: &AppWindow, ctx: &Ctx, me: &kith_core::types::Me) {
    let pip = if me.profile.name.is_empty() { "Pip".to_string() } else { me.profile.name.clone() };
    with(|s| *s = State { me: me.name.clone(), pip: pip.clone(), ..Default::default() });
    let st = ui.global::<OcStore>();
    st.set_pip_name(pip.into());
    st.set_making(false);
    st.set_open_id(0);
    st.set_world_tab("web".into());
    load(ctx);
}

#[cfg(test)]
mod tests {
    #[test]
    fn pictures_print_on_white() {
        assert_eq!(super::blend(0, 0), 255);
        assert_eq!(super::blend(10, 255), 10);
        assert_eq!(super::blend(0, 128), 127);
    }
}
