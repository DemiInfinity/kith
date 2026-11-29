//! The OC workshop's worlds (client/src/screens/oc/Worlds.tsx, Sort.tsx, World.tsx and OC.tsx's
//! WorldView): the home's world cards with Unsorted and New world, the "N characters aren't in a
//! world yet" banner and the sorting panel (several at once: move, or also add, with a new world
//! made on the spot), the world form, one world (its cover, characters, bringing someone in,
//! archive, delete with the characters choice, "Write a story here"), who knows who (lib/world.ts's
//! relationship tree, drawn as World.tsx draws it), the timeline and groups with the entry
//! editor, and a character's worlds on their Story tab (also in, move, copy, home).

use super::{failed, model, now_ms, remarks, thumb_of, with, words, Ask};
use crate::runtime::Ctx;
use crate::{AppWindow, OcCard, OcChoice, OcEvent, OcGalleryItem, OcGroup, OcMember, OcSortItem, OcStore, OcSw, OcTreeLabel, OcTreeNode, OcWorldCard, ShellStore};
use kith_core::api::oc::{self as api, Character, EntryDraft, World, WorldData};
use kith_core::remarks::RemarkEvent;
use slint::{ComponentHandle, Image, SharedString};
use std::cell::RefCell;
use std::collections::HashMap;

/// WORLD_COLOURS and WORLD_ICONS in Worlds.tsx.
pub const WORLD_COLOURS: &[&str] = &["#7FB3D5", "#D9A3E0", "#F59646", "#7FD8A4", "#E8C547", "#E2557A", "#9C8FE0", "#8A6A4F"];
pub const WORLD_ICONS: &[&str] = &["🌍", "🏰", "🌙", "🌊", "🌲", "🚀", "🐉", "🏫", "🏙️", "❄️", "🌋", "✨"];

#[derive(Clone, Copy, Default, PartialEq)]
enum Where {
    #[default]
    Home,
    Unsorted,
    World(i64),
}

#[derive(Default)]
struct W {
    at: Where,
    data: Option<WorldData>,
    covers: HashMap<i64, (f64, Option<Image>)>,
    sorting: bool,
    picked: Vec<i64>,
    sort_busy: bool,
    sort_msg: String,
    /// None: closed; Some(None): a new world; Some(Some(id)): changing one.
    form: Option<Option<i64>>,
    colour: String,
    del_open: bool,
    del_how: String,
    adding: bool,
    root: Option<i64>,
    draft: Option<EntryDraft>,
}

thread_local! {
    static WS: RefCell<W> = RefCell::new(W::default());
}

fn ws<R>(f: impl FnOnce(&mut W) -> R) -> R {
    WS.with(|w| f(&mut w.borrow_mut()))
}

fn colour(hex: &str) -> slint::Color {
    crate::features::art::colour_of(hex)
}

fn card(c: &Character) -> OcCard {
    let t = thumb_of(c);
    OcCard { id: c.id as i32, name: c.sheet.name.as_str().into(), kind: api::kind_line(&c.sheet).into(), icon: c.sheet.icon.as_str().into(), has_thumb: t.is_some(), thumb: t.unwrap_or_default() }
}

fn cover(id: i64, updated: f64) -> Option<Image> {
    ws(|w| w.covers.get(&id).filter(|c| c.0 == updated).and_then(|c| c.1.clone()))
}

/// Fetches the covers not drawn yet (each once per change of the world).
fn fetch_covers(ctx: &Ctx, worlds: &[World]) {
    for w in worlds {
        let (id, up) = (w.id, w.updated);
        let have = ws(|s| s.covers.get(&id).is_some_and(|c| c.0 == up));
        if have {
            continue;
        }
        ws(|s| s.covers.insert(id, (up, None)));
        ctx.api(
            move |c| api::cover_svg(c, id, up),
            move |ui, _ctx, r| {
                let img = r.ok().and_then(|svg| Image::load_from_svg_data(svg.as_bytes()).ok());
                ws(|s| s.covers.insert(id, (up, img)));
                render(ui);
            },
        );
    }
}

/// Every world's cover (after the workshop's lists load).
pub fn covers(ctx: &Ctx) {
    let worlds = with(|s| s.view.worlds.clone());
    fetch_covers(ctx, &worlds);
}

fn world_card(w: &World) -> OcWorldCard {
    let c = cover(w.id, w.updated);
    OcWorldCard {
        id: w.id as i32,
        name: w.name.as_str().into(),
        icon: w.icon.as_str().into(),
        colour: colour(&w.colour),
        premise: w.premise.as_str().into(),
        counts: api::counts_line(w).into(),
        when: api::ago(w.updated, now_ms()).into(),
        has_cover: c.is_some(),
        cover: c.unwrap_or_default(),
        archived: w.archived,
    }
}

// ── What's open ───────────────────────────────────────────────────────────────────────────

/// The world a new character is made in (the one open).
pub fn current_world() -> Option<i64> {
    match ws(|w| w.at) {
        Where::World(id) => Some(id),
        _ => None,
    }
}

/// The maker's back button: the world's name, Unsorted, or My worlds.
pub fn back_label() -> String {
    match ws(|w| w.at) {
        Where::World(id) => with(|s| s.view.worlds.iter().find(|w| w.id == id).map(|w| w.name.clone())).unwrap_or_else(|| "My worlds".into()),
        Where::Unsorted => "Unsorted".into(),
        Where::Home => "My worlds".into(),
    }
}

/// The workshop shows afresh (as the web's screen mounts): its home.
pub fn shown(ui: &AppWindow, ctx: &Ctx) {
    super::map::leave(ctx);
    ws(|w| {
        w.at = Where::Home;
        w.data = None;
        w.sorting = false;
        w.form = None;
        w.del_open = false;
        w.draft = None;
    });
    ui.global::<OcStore>().set_where("home".into());
}

pub fn reset(ui: &AppWindow) {
    WS.with(|w| *w.borrow_mut() = W::default());
    let st = ui.global::<OcStore>();
    st.set_where("home".into());
    st.set_world_icons(model(WORLD_ICONS.iter().map(|i| SharedString::from(*i)).collect()));
}

fn go(ui: &AppWindow, ctx: &Ctx, to: Where) {
    super::map::leave(ctx);
    let unsorted: Vec<i64> = with(|s| s.view.characters.iter().filter(|c| c.world_ids.is_empty()).map(|c| c.id).collect());
    ws(|w| {
        w.at = to;
        w.form = None;
        w.del_open = false;
        w.adding = false;
        w.draft = None;
        w.root = None;
        w.sort_msg.clear();
        if to != Where::World(w.data.as_ref().map(|d| d.world.id).unwrap_or(-1)) {
            w.data = None;
        }
        // Unsorted shows the sorting panel with everyone there ticked.
        w.sorting = to == Where::Unsorted && !unsorted.is_empty();
        if to == Where::Unsorted {
            w.picked = unsorted.clone();
        }
    });
    let st = ui.global::<OcStore>();
    st.set_where(match to {
        Where::Home => "home",
        Where::Unsorted => "unsorted",
        Where::World(_) => "world",
    }
    .into());
    if matches!(to, Where::World(_)) {
        st.set_world_tab("web".into());
        st.set_w_loaded(false);
    }
    render(ui);
    refresh(ctx);
}

/// Loads the open world again (after a change in it, or to show it).
pub fn refresh(ctx: &Ctx) {
    let Where::World(id) = ws(|w| w.at) else { return };
    ctx.api(
        move |c| api::world(c, id),
        move |ui, ctx, r| {
            if ws(|w| w.at) != Where::World(id) {
                return;
            }
            match r {
                Ok(d) => {
                    fetch_covers(ctx, std::slice::from_ref(&d.world));
                    ws(|w| w.data = Some(d));
                    ui.global::<OcStore>().set_w_loaded(true);
                    render(ui);
                    super::map::data_changed(ui, ctx);
                }
                // Gone (deleted elsewhere): back to the worlds.
                Err(_) => go(ui, ctx, Where::Home),
            }
        },
    );
}

/// Both the workshop's lists and the open world, again.
fn changed(ctx: &Ctx) {
    super::load(ctx);
    refresh(ctx);
}

// ── Drawing ───────────────────────────────────────────────────────────────────────────────

pub fn render(ui: &AppWindow) {
    let st = ui.global::<OcStore>();
    let (chars, worlds, gallery, loaded, pip) = with(|s| (s.view.characters.clone(), s.view.worlds.clone(), s.gallery.clone(), s.loaded, s.pip.clone()));
    let at = ws(|w| w.at);
    let unsorted: Vec<&Character> = chars.iter().filter(|c| c.world_ids.is_empty()).collect();
    let n = unsorted.len();
    st.set_chars_loaded(loaded);
    st.set_loaded(loaded);
    st.set_unsorted_count(n as i32);
    st.set_unsorted_words(api::plural(n as i64, "character").into());
    st.set_banner(format!("{} in a world yet", if n == 1 { "1 character isn’t".to_string() } else { format!("{n} characters aren’t") }).into());
    st.set_banner_names(format!("{}{}", unsorted.iter().take(4).map(|c| c.sheet.name.as_str()).collect::<Vec<_>>().join(", "), if n > 4 { "…" } else { "" }).into());
    st.set_worlds(model(worlds.iter().filter(|w| !w.archived).map(world_card).collect()));
    st.set_old_worlds(model(worlds.iter().filter(|w| w.archived).map(world_card).collect()));
    st.set_can_move_between(!chars.is_empty() && !worlds.is_empty());
    st.set_home_empty(loaded && chars.is_empty() && worlds.is_empty());

    let data = ws(|w| w.data.clone());
    let gal = |keep: &dyn Fn(&kith_core::api::oc::GalleryItem) -> bool| -> Vec<OcGalleryItem> {
        gallery.iter().filter(|g| keep(g)).map(|g| OcGalleryItem { id: g.id.as_str().into(), icon: g.icon.as_str().into(), title: g.title.as_str().into(), summary: g.summary.as_str().into() }).collect()
    };
    match at {
        Where::World(_) => {
            let d = data.clone().unwrap_or_default();
            let ids: Vec<i64> = d.characters.iter().map(|c| c.id).collect();
            st.set_gallery(model(gal(&|g| g.character_ids.iter().any(|c| ids.contains(c)))));
            st.set_characters(model(d.characters.iter().map(card).collect()));
            st.set_new_hint(format!("{pip} helps you make them").into());
        }
        Where::Unsorted => {
            st.set_gallery(model(gal(&|_| true)));
            st.set_characters(model(unsorted.iter().map(|c| card(c)).collect()));
            st.set_new_hint("in no world yet".into());
        }
        Where::Home => {
            st.set_gallery(model(gal(&|_| true)));
        }
    }
    render_sort(ui, &chars, &worlds);
    render_form(ui, &worlds);
    if let (Where::World(_), Some(d)) = (at, data) {
        render_world(ui, &d, &chars, &worlds);
    }
    render_editor(ui);
}

fn render_sort(ui: &AppWindow, chars: &[Character], worlds: &[World]) {
    let st = ui.global::<OcStore>();
    let (sorting, picked, busy, msg, at) = ws(|w| (w.sorting, w.picked.clone(), w.sort_busy, w.sort_msg.clone(), w.at));
    st.set_sorting(sorting);
    st.set_sort_closable(at == Where::Home);
    // From the home: the unsorted first, then everyone in a world. From Unsorted: just them.
    let mut list: Vec<&Character> = chars.iter().filter(|c| c.world_ids.is_empty()).collect();
    if at == Where::Home {
        list.extend(chars.iter().filter(|c| !c.world_ids.is_empty()));
    }
    let name_of = |id: i64| worlds.iter().find(|w| w.id == id);
    st.set_sort_items(model(
        list.iter()
            .map(|c| {
                let t = thumb_of(c);
                let where_: Vec<String> = c.world_ids.iter().filter_map(|i| name_of(*i)).map(|w| format!("{} {}", w.icon, w.name)).collect();
                OcSortItem {
                    id: c.id as i32,
                    name: c.sheet.name.as_str().into(),
                    icon: c.sheet.icon.as_str().into(),
                    r#where: if where_.is_empty() { "In no world yet".into() } else { where_.join(" · ").into() },
                    has_thumb: t.is_some(),
                    thumb: t.unwrap_or_default(),
                    on: picked.contains(&c.id),
                }
            })
            .collect(),
    ));
    let on = list.iter().filter(|c| picked.contains(&c.id)).count();
    st.set_sort_picked(on as i32);
    st.set_sort_all(on == list.len() && !list.is_empty());
    let live: Vec<&World> = worlds.iter().filter(|w| !w.archived).collect();
    let mut targets: Vec<SharedString> = vec!["Pick a world…".into()];
    targets.extend(live.iter().map(|w| SharedString::from(format!("{} {}", w.icon, w.name))));
    targets.push("＋ A new world…".into());
    let count = targets.len() as i32;
    st.set_sort_targets(model(targets));
    if st.get_sort_index() >= count {
        st.set_sort_index(0);
    }
    st.set_sort_new(st.get_sort_index() == count - 1);
    st.set_sort_busy(busy);
    st.set_sort_msg(msg.into());
}

fn render_form(ui: &AppWindow, worlds: &[World]) {
    let st = ui.global::<OcStore>();
    let (form, col) = ws(|w| (w.form, w.colour.clone()));
    st.set_form_open(form.is_some());
    let Some(which) = form else { return };
    let w = which.and_then(|id| worlds.iter().find(|w| w.id == id));
    st.set_form_new(w.is_none());
    st.set_form_title(w.map(|w| format!("Change {}", w.name)).unwrap_or_else(|| "A new world".into()).into());
    st.set_fm_colour(col.as_str().into());
    st.set_world_colours(model(WORLD_COLOURS.iter().map(|c| OcSw { hex: (*c).into(), colour: colour(c), on: c.eq_ignore_ascii_case(&col) }).collect()));
}

fn render_world(ui: &AppWindow, d: &WorldData, all: &[Character], worlds: &[World]) {
    let st = ui.global::<OcStore>();
    let w = &d.world;
    let c = cover(w.id, w.updated);
    st.set_w_name(w.name.as_str().into());
    st.set_w_chars_label(format!("CHARACTERS IN {}", w.name.to_uppercase()).into());
    st.set_w_icon(w.icon.as_str().into());
    st.set_w_colour(colour(&w.colour));
    st.set_w_premise(w.premise.as_str().into());
    st.set_w_counts(format!("{} · edited {}", api::counts_line(w), api::ago(w.updated, now_ms())).into());
    st.set_w_archived(w.archived);
    st.set_w_has_cover(c.is_some());
    st.set_w_cover(c.unwrap_or_default());
    st.set_w_maps(d.maps.len() as i32);
    st.set_w_one(worlds.len() <= 1);
    let (adding, del_open, how) = ws(|s| (s.adding, s.del_open, s.del_how.clone()));
    let members: Vec<i64> = d.characters.iter().map(|c| c.id).collect();
    st.set_outside(model(all.iter().filter(|c| !members.contains(&c.id)).map(|c| OcChoice { id: c.id as i32, label: format!("{} {}", c.sheet.icon, c.sheet.name).into(), on: false }).collect()));
    st.set_adding(adding);
    st.set_del_open(del_open);
    if del_open {
        let dw = api::delete_words(w, &d.characters);
        st.set_del_title(format!("Delete {}?", w.name).into());
        st.set_del_intro(dw.intro.into());
        st.set_del_keep(dw.keep.into());
        st.set_del_delete(dw.delete.into());
        st.set_del_how(how.as_str().into());
        st.set_del_button(if how == "delete" { dw.button_delete } else { dw.button_keep }.into());
    }
    render_tree(ui, &d.characters);
    // The timeline and the groups
    let places: Vec<_> = d.entries.iter().filter(|e| e.kind == "place").collect();
    let events: Vec<_> = d.entries.iter().filter(|e| e.kind == "event").cloned().collect();
    st.set_events(model(
        api::timeline_order(&events)
            .iter()
            .map(|e| {
                let at = e.place_id.and_then(|p| places.iter().find(|x| x.id == p)).map(|p| format!(" · {}", p.name)).unwrap_or_default();
                OcEvent { id: e.id as i32, when: format!("{}{at}", if e.when.is_empty() { "When?" } else { &e.when }).into(), name: e.name.as_str().into(), note: e.note.as_str().into() }
            })
            .collect(),
    ));
    st.set_groups(model(d.entries.iter().filter(|e| e.kind == "group").map(|g| OcGroup { id: g.id as i32, name: g.name.as_str().into() }).collect()));
}

/// Who knows who: the tree from one character (RelationshipWeb in World.tsx).
fn render_tree(ui: &AppWindow, chars: &[Character]) {
    let st = ui.global::<OcStore>();
    let tc: Vec<api::TreeChar> = chars.iter().map(|c| api::TreeChar { id: c.id, name: &c.sheet.name, relationships: &c.sheet.relationships }).collect();
    let picked = ws(|w| w.root).filter(|r| chars.iter().any(|c| c.id == *r));
    let root = picked.or_else(|| api::busiest(&tc));
    let Some(root) = root else {
        st.set_tree_empty(true);
        return;
    };
    let tree = api::relationship_tree_default(&tc, root);
    if tree.nodes.is_empty() {
        st.set_tree_empty(true);
        return;
    }
    st.set_tree_empty(false);
    let radius = |d: usize| match d {
        0 => 34.0,
        1 => 26.0,
        _ => 20.0,
    };
    let w = tree.width.max(340.0);
    let h = tree.height + 10.0;
    let dx = (w - tree.width) / 2.0;
    let by_id = |id: i64| chars.iter().find(|c| c.id == id);
    let at = |k: &str| tree.nodes.iter().find(|n| n.key == k);
    let (mut path, mut leaf_path, mut labels) = (String::new(), String::new(), vec![]);
    for n in tree.nodes.iter() {
        let Some(p) = n.parent.as_deref().and_then(at) else { continue };
        let r = radius(n.depth);
        let leaf = n.char_id.is_none();
        let (x1, y1, x2) = (p.x + dx, p.y + radius(p.depth), n.x + dx);
        let y2 = n.y - r - if leaf { -r + 6.0 } else { 0.0 };
        let my = (y1 + y2) / 2.0;
        let d = format!("M {x1} {y1} C {x1} {my} {x2} {my} {x2} {y2} ");
        if leaf {
            leaf_path.push_str(&d);
        } else {
            path.push_str(&d);
        }
        if !n.kind.is_empty() {
            labels.push(OcTreeLabel { x: x2 as f32, y: (if leaf { n.y - 10.0 } else { y2 - 7.0 }) as f32, text: n.kind.chars().take(22).collect::<String>().into() });
        }
    }
    let nodes: Vec<OcTreeNode> = tree
        .nodes
        .iter()
        .map(|n| match n.char_id.and_then(by_id) {
            Some(c) => {
                let t = thumb_of(c);
                OcTreeNode { id: c.id as i32, name: c.sheet.name.chars().take(18).collect::<String>().into(), icon: c.sheet.icon.as_str().into(), has_thumb: t.is_some(), thumb: t.unwrap_or_default(), x: (n.x + dx) as f32, y: n.y as f32, r: radius(n.depth) as f32, leaf: false, top: n.depth == 0 }
            }
            None => OcTreeNode { id: 0, name: n.name.chars().take(16).collect::<String>().into(), x: (n.x + dx) as f32, y: n.y as f32, r: 6.0, leaf: true, ..OcTreeNode::default() },
        })
        .collect();
    let root_name = by_id(root).map(|c| c.sheet.name.clone()).unwrap_or_default();
    let linked = tree.nodes.len() - 1;
    let lines: Vec<String> = tree
        .nodes
        .iter()
        .filter_map(|n| {
            let p = n.parent.as_deref().and_then(at)?;
            Some(format!("{} to {}{}", p.name, n.name, if n.kind.is_empty() { String::new() } else { format!(" ({})", n.kind) }))
        })
        .collect();
    st.set_tree_label(format!("{root_name}'s links: {}", if linked > 0 { lines.join("; ") } else { "none yet".into() }).into());
    st.set_tree_foot(
        if linked > 0 {
            format!("Tap someone to see who {}’s friends know.", root_name.split(' ').next().unwrap_or(""))
        } else {
            format!("{root_name} isn’t linked to anyone yet: add links in Story › Relationships.")
        }
        .into(),
    );
    st.set_tree_root(root_name.into());
    st.set_tree_w(w as f32);
    st.set_tree_h(h as f32);
    st.set_tree_path(path.into());
    st.set_tree_leaf_path(leaf_path.into());
    st.set_tree_labels(model(labels));
    st.set_tree_nodes(model(nodes));
    st.set_tree_pick(model(chars.iter().map(|c| OcChoice { id: c.id as i32, label: format!("{} {}", c.sheet.icon, c.sheet.name).into(), on: c.id == root }).collect()));
    ws(|w| w.root = Some(root));
}

/// The place, event or group being added or changed.
fn render_editor(ui: &AppWindow) {
    let st = ui.global::<OcStore>();
    let (draft, data) = ws(|w| (w.draft.clone(), w.data.clone()));
    let Some(d) = draft else {
        st.set_editing(false);
        return;
    };
    let data = data.unwrap_or_default();
    st.set_editing(true);
    st.set_ed_id(d.id.unwrap_or(0) as i32);
    st.set_ed_kind(d.kind.as_str().into());
    let places: Vec<_> = data.entries.iter().filter(|e| e.kind == "place").collect();
    let mut opts: Vec<SharedString> = vec!["Nowhere in particular".into()];
    opts.extend(places.iter().map(|p| SharedString::from(p.name.as_str())));
    st.set_ed_places(model(opts));
    st.set_ed_place(d.place_id.and_then(|p| places.iter().position(|x| x.id == p)).map(|i| i as i32 + 1).unwrap_or(0));
    st.set_ed_who(model(data.characters.iter().map(|c| OcChoice { id: c.id as i32, label: format!("{} {}", c.sheet.icon, c.sheet.name).into(), on: d.character_ids.contains(&c.id) }).collect()));
}

/// Opens the editor on a draft (from the timeline, or the map).
pub fn start_draft(ui: &AppWindow, d: EntryDraft) {
    let st = ui.global::<OcStore>();
    st.set_ed_name(d.name.as_str().into());
    st.set_ed_note(d.note.as_str().into());
    st.set_ed_when(d.when.as_str().into());
    st.set_ed_err("".into());
    ws(|w| w.draft = Some(d));
    render_editor(ui);
}

pub fn close_draft(ui: &AppWindow) {
    ws(|w| w.draft = None);
    render_editor(ui);
}

/// The world open now (for the map).
pub fn data() -> Option<WorldData> {
    ws(|w| w.data.clone())
}

pub fn remove_entry(ctx: &Ctx, id: i64) {
    ctx.api(move |cl| api::delete_world(cl, id), |ui, ctx, r| match r {
        Ok(_) => {
            close_draft(ui);
            changed(ctx);
        }
        Err(e) => failed(ui, "remove that", &e),
    });
}

// ── A character's worlds (CharacterWorlds) ────────────────────────────────────────────────

pub fn render_members(ui: &AppWindow) {
    let st = ui.global::<OcStore>();
    let (c, worlds) = with(|s| (super::current(s), s.view.worlds.clone()));
    let Some(c) = c else {
        st.set_members(model(vec![]));
        st.set_print_map_label("".into());
        return;
    };
    // The sheet's "Print their world’s map (…) too" (OC.tsx's printExtra).
    st.set_print_map_label(match c.home_world_id {
        Some(h) => format!("their world’s map ({})", worlds.iter().find(|w| w.id == h).map(|w| w.name.as_str()).unwrap_or("home")).into(),
        None => "".into(),
    });
    st.set_members(model(worlds.iter().filter(|w| c.world_ids.contains(&w.id)).map(|w| OcMember { id: w.id as i32, name: w.name.as_str().into(), icon: w.icon.as_str().into(), home: c.home_world_id == Some(w.id) }).collect()));
    let others: Vec<SharedString> = worlds.iter().filter(|w| !c.world_ids.contains(&w.id) && !w.archived).map(|w| SharedString::from(format!("{} {}", w.icon, w.name))).collect();
    let with_first = |first: &str| {
        let mut v = vec![SharedString::from(first)];
        v.extend(others.iter().cloned());
        model(v)
    };
    st.set_member_others(with_first("Also in…"));
    st.set_member_others_move(with_first("Move to…"));
    st.set_member_others_copy(with_first("Copy into…"));
    st.set_member_pick_add(0);
    st.set_member_pick_move(0);
    st.set_member_pick_copy(0);
}

fn member_change(ui: &AppWindow, ctx: &Ctx, action: &'static str, world: i64) {
    let (c, worlds) = with(|s| (super::current(s), s.view.worlds.clone()));
    let (Some(c), Some(w)) = (c, worlds.iter().find(|w| w.id == world).cloned()) else { return };
    let name = c.sheet.name.clone();
    let said = match action {
        "add" => format!("{name} is in {} too.", w.name),
        "move" => format!("{name} moved to {}.", w.name),
        "duplicate" => format!("A separate copy of {name} is in {}.", w.name),
        "home" => format!("{name} is from {} now.", w.name),
        _ => format!("{name} left {}.", w.name),
    };
    let id = c.id;
    let _ = ui;
    ctx.api(move |cl| api::membership(cl, id, action, world), move |ui, ctx, r| match r {
        Ok(ch) => {
            if action != "duplicate" {
                super::take_saved(&ch);
            }
            ui.global::<OcStore>().set_member_msg(said.into());
            if action != "remove" {
                remarks::report("oc", RemarkEvent::new("oc.world").character(id).world(world));
            }
            render_members(ui);
            super::load(ctx);
        }
        Err(e) => failed(ui, "change that", &e),
    });
}

// ── Sorting ───────────────────────────────────────────────────────────────────────────────

fn sort_go(ui: &AppWindow, ctx: &Ctx, action: String) {
    let st = ui.global::<OcStore>();
    let picked = ws(|w| w.picked.clone());
    let msg = |m: &str| {
        ws(|w| w.sort_msg = m.into());
        render(ui);
    };
    if picked.is_empty() {
        return msg("Tick at least one character first.");
    }
    let worlds: Vec<World> = with(|s| s.view.worlds.iter().filter(|w| !w.archived).cloned().collect());
    let idx = st.get_sort_index() as usize;
    let new = idx == worlds.len() + 1;
    let name = st.get_sort_new_name().trim().to_string();
    if new && name.is_empty() {
        return msg("Give the new world a name.");
    }
    let target = if new { None } else { worlds.get(idx.wrapping_sub(1)).map(|w| (w.id, w.name.clone())) };
    if !new && target.is_none() {
        return msg("Pick a world to move them to.");
    }
    let names: Vec<(i64, String)> = with(|s| picked.iter().map(|id| (*id, s.view.characters.iter().find(|c| c.id == *id).map(|c| c.sheet.name.clone()).unwrap_or_else(|| format!("#{id}")))).collect());
    ws(|w| {
        w.sort_busy = true;
        w.sort_msg.clear();
    });
    render(ui);
    let moving = action == "move";
    ctx.api(
        move |cl| -> kith_core::http::Result<(i64, String, Vec<i64>, Vec<String>)> {
            let (wid, label) = match target {
                Some(t) => t,
                None => {
                    let w = api::put_world(cl, None, serde_json::json!({ "name": name }))?;
                    (w.id, w.name)
                }
            };
            let (mut done, mut failed) = (vec![], vec![]);
            for (id, n) in &names {
                match api::membership(cl, *id, &action, wid) {
                    Ok(_) => done.push(*id),
                    Err(_) => failed.push(n.clone()),
                }
            }
            Ok((wid, label, done, failed))
        },
        move |ui, ctx, r| {
            ws(|w| w.sort_busy = false);
            match r {
                Ok((wid, label, done, failed)) => {
                    for id in &done {
                        remarks::report("oc", RemarkEvent::new("oc.world").character(*id).world(wid));
                    }
                    ws(|w| {
                        w.sort_msg = api::sorted_words(done.len(), &failed, moving, &label);
                        w.picked.clear();
                    });
                    ui.global::<OcStore>().set_sort_new_name("".into());
                    super::load(ctx);
                }
                Err(e) => {
                    let m = words(ui, &e);
                    ws(|w| w.sort_msg = if m.is_empty() { "That didn’t work. Try again?".into() } else { m });
                }
            }
            render(ui);
        },
    );
}

// ── Wiring ────────────────────────────────────────────────────────────────────────────────

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let st = ui.global::<OcStore>();
    st.set_world_icons(model(WORLD_ICONS.iter().map(|i| SharedString::from(*i)).collect()));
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
    on!(on_open_world, |ui, c, id: i32| { go(&ui, c, Where::World(id as i64)); });
    on!(on_open_unsorted, |ui, c| { go(&ui, c, Where::Unsorted); });
    on!(on_go_home, |ui, c| { go(&ui, c, Where::Home); });

    // Sorting
    on!(on_sort_open, |ui, c| {
        let unsorted: Vec<i64> = with(|s| s.view.characters.iter().filter(|x| x.world_ids.is_empty()).map(|x| x.id).collect());
        let one = with(|s| s.view.worlds.iter().filter(|w| !w.archived).count() == 1);
        ws(|w| {
            w.sorting = true;
            w.picked = unsorted;
            w.sort_msg.clear();
        });
        ui.global::<OcStore>().set_sort_index(if one { 1 } else { 0 });
        let _ = c;
        render(&ui);
    });
    on!(on_sort_close, |ui, c| {
        ws(|w| w.sorting = false);
        let _ = c;
        render(&ui);
    });
    on!(on_sort_toggle, |ui, c, id: i32| {
        let id = id as i64;
        ws(|w| {
            if let Some(i) = w.picked.iter().position(|x| *x == id) {
                w.picked.remove(i);
            } else {
                w.picked.push(id);
            }
        });
        let _ = c;
        render(&ui);
    });
    on!(on_sort_tick_all, |ui, c| {
        let st = ui.global::<OcStore>();
        let all = st.get_sort_all();
        let ids: Vec<i64> = (0..slint::Model::row_count(&st.get_sort_items())).filter_map(|i| slint::Model::row_data(&st.get_sort_items(), i)).map(|x| x.id as i64).collect();
        ws(|w| w.picked = if all { vec![] } else { ids });
        let _ = c;
        render(&ui);
    });
    on!(on_sort_target, |ui, c, i: i32| {
        ui.global::<OcStore>().set_sort_index(i);
        let _ = c;
        render(&ui);
    });
    on!(on_sort_go, |ui, c, action: SharedString| { sort_go(&ui, c, action.to_string()); });

    // The world form
    on!(on_form_new_world, |ui, c| {
        ws(|w| {
            w.form = Some(None);
            w.colour = WORLD_COLOURS[0].into();
        });
        let st = ui.global::<OcStore>();
        st.set_fm_name("".into());
        st.set_fm_premise("".into());
        st.set_fm_icon("🌍".into());
        st.set_fm_err("".into());
        let _ = c;
        render(&ui);
    });
    on!(on_form_edit, |ui, c| {
        let Some(d) = ws(|w| w.data.clone()) else { return };
        let open = ws(|w| w.form.is_some());
        let st = ui.global::<OcStore>();
        if open {
            ws(|w| w.form = None);
        } else {
            ws(|w| {
                w.form = Some(Some(d.world.id));
                w.colour = d.world.colour.clone();
                w.del_open = false;
            });
            st.set_fm_name(d.world.name.as_str().into());
            st.set_fm_premise(d.world.premise.as_str().into());
            st.set_fm_icon(d.world.icon.as_str().into());
            st.set_fm_err("".into());
        }
        let _ = c;
        render(&ui);
    });
    on!(on_form_close, |ui, c| {
        ws(|w| w.form = None);
        let _ = c;
        render(&ui);
    });
    on!(on_form_colour, |ui, c, hex: SharedString| {
        ws(|w| w.colour = hex.to_string());
        let _ = c;
        render(&ui);
    });
    on!(on_form_save, |ui, c| {
        let st = ui.global::<OcStore>();
        st.set_fm_err("".into());
        let id = ws(|w| w.form).flatten();
        let body = api::world_form(&st.get_fm_name(), &st.get_fm_icon(), &ws(|w| w.colour.clone()), &st.get_fm_premise());
        c.api(move |cl| api::put_world(cl, id, body), move |ui, ctx, r| match r {
            Ok(w) => {
                ws(|s| s.form = None);
                super::load(ctx);
                if id.is_none() {
                    go(ui, ctx, Where::World(w.id));
                } else {
                    refresh(ctx);
                    render(ui);
                }
            }
            Err(e) => {
                let m = words(ui, &e);
                ui.global::<OcStore>().set_fm_err(m.into());
            }
        });
    });

    // One world
    on!(on_w_archive, |ui, c| {
        let Some(d) = ws(|w| w.data.clone()) else { return };
        let (id, a) = (d.world.id, d.world.archived);
        let _ = ui;
        c.api(move |cl| api::put_world(cl, Some(id), serde_json::json!({ "archived": !a })), |ui, ctx, r| match r {
            Ok(_) => changed(ctx),
            Err(e) => failed(ui, "change that", &e),
        });
    });
    on!(on_w_story, |ui, c| {
        let Some(id) = current_world() else { return };
        let _ = ui;
        c.api(move |cl| api::world_story(cl, id), |ui, ctx, r| match r {
            Ok(sid) => crate::features::stories::open_story(ui, ctx, sid),
            Err(e) => failed(ui, "start that story", &e),
        });
    });
    // The scene composer is 3D (the web's /scene): it opens there for now.
    on!(on_w_scene, |ui, c| {
        let _ = c;
        ui.global::<ShellStore>().invoke_open_web("scene".into());
    });
    on!(on_bring_start, |ui, c| {
        ws(|w| w.adding = true);
        let _ = c;
        render(&ui);
    });
    on!(on_bring_done, |ui, c| {
        ws(|w| w.adding = false);
        let _ = c;
        render(&ui);
    });
    on!(on_bring, |ui, c, cid: i32| {
        let Some(wid) = current_world() else { return };
        let cid = cid as i64;
        let _ = ui;
        c.api(move |cl| api::membership(cl, cid, "add", wid), move |ui, ctx, r| match r {
            Ok(_) => {
                ws(|w| w.adding = false);
                remarks::report("oc", RemarkEvent::new("oc.world").character(cid).world(wid));
                changed(ctx);
            }
            Err(e) => failed(ui, "add them", &e),
        });
    });
    on!(on_del_start, |ui, c| {
        ws(|w| {
            w.del_open = !w.del_open;
            w.del_how.clear();
            w.form = None;
        });
        let _ = c;
        render(&ui);
    });
    on!(on_del_close, |ui, c| {
        ws(|w| w.del_open = false);
        let _ = c;
        render(&ui);
    });
    on!(on_del_pick, |ui, c, how: SharedString| {
        ws(|w| w.del_how = how.to_string());
        let _ = c;
        render(&ui);
    });
    on!(on_del_go, |ui, c| {
        let (Some(id), how) = (current_world(), ws(|w| w.del_how.clone())) else { return };
        if how.is_empty() {
            return;
        }
        let _ = ui;
        c.api(move |cl| api::delete_whole_world(cl, id, &how), |ui, ctx, r| match r {
            Ok(_) => {
                super::load(ctx);
                go(ui, ctx, Where::Home);
            }
            Err(e) => failed(ui, "delete that world", &e),
        });
    });

    // Who knows who
    on!(on_tree_pick_root, |ui, c, id: i32| {
        ws(|w| w.root = Some(id as i64));
        let _ = c;
        render(&ui);
    });
    on!(on_tree_node, |ui, c, id: i32, top: bool| {
        if top {
            ui.global::<OcStore>().invoke_open(id);
        } else {
            ws(|w| w.root = Some(id as i64));
            let _ = c;
            render(&ui);
        }
    });
    on!(on_tree_open_root, |ui, c| {
        let _ = c;
        if let Some(r) = ws(|w| w.root) {
            ui.global::<OcStore>().invoke_open(r as i32);
        }
    });

    // The timeline and its editor
    on!(on_edit_entry, |ui, c, id: i32| {
        let Some(e) = ws(|w| w.data.as_ref().and_then(|d| d.entries.iter().find(|e| e.id == id as i64).cloned())) else { return };
        let _ = c;
        start_draft(&ui, EntryDraft::of(&e));
    });
    on!(on_new_entry, |ui, c, kind: SharedString| {
        let _ = c;
        start_draft(&ui, EntryDraft::new(&kind));
    });
    on!(on_ed_close, |ui, c| {
        let _ = c;
        close_draft(&ui);
    });
    on!(on_ed_pick_place, |ui, c, i: i32| {
        let places: Vec<i64> = ws(|w| w.data.as_ref().map(|d| d.entries.iter().filter(|e| e.kind == "place").map(|e| e.id).collect()).unwrap_or_default());
        ws(|w| {
            if let Some(d) = w.draft.as_mut() {
                d.place_id = if i <= 0 { None } else { places.get(i as usize - 1).copied() };
            }
        });
        let _ = c;
        render_editor(&ui);
    });
    on!(on_ed_toggle_who, |ui, c, id: i32| {
        let id = id as i64;
        ws(|w| {
            if let Some(d) = w.draft.as_mut() {
                if let Some(i) = d.character_ids.iter().position(|x| *x == id) {
                    d.character_ids.remove(i);
                } else if d.character_ids.len() < 12 {
                    d.character_ids.push(id);
                }
            }
        });
        let _ = c;
        render_editor(&ui);
    });
    on!(on_ed_save, |ui, c| {
        let (Some(mut d), Some(wid)) = (ws(|w| w.draft.clone()), current_world()) else { return };
        let st = ui.global::<OcStore>();
        st.set_ed_err("".into());
        d.name = st.get_ed_name().to_string();
        d.note = st.get_ed_note().to_string();
        d.when = st.get_ed_when().to_string();
        let body = d.body(wid);
        let (id, kind, pinned, map_id) = (d.id, d.kind.clone(), d.x.is_some(), d.map_id);
        c.api(move |cl| api::save_world(cl, id, body), move |ui, ctx, r| match r {
            Ok(_) => {
                // A new pin on a map, or a new moment in the timeline: for the companion's little comments.
                if id.is_none() {
                    if kind == "place" && pinned {
                        let first = data().and_then(|d| d.maps.first().map(|m| m.id));
                        remarks::report("map", RemarkEvent::new("map.pin").world(wid).map(map_id.or(first)));
                    } else if kind == "event" {
                        remarks::report("oc", RemarkEvent::new("oc.timeline").world(wid));
                    }
                }
                close_draft(ui);
                changed(ctx);
            }
            Err(e) => {
                let w = words(ui, &e);
                ui.global::<OcStore>().set_ed_err(w.into());
            }
        });
    });
    on!(on_ed_remove, |ui, c| {
        let _ = c;
        let Some(id) = ws(|w| w.draft.as_ref().and_then(|d| d.id)) else { return };
        with(|s| s.ask = Some(Ask::RemoveEntry(id)));
        let st = ui.global::<OcStore>();
        st.set_confirm(format!("Remove {}?", st.get_ed_name()).into());
    });

    // A character's worlds
    on!(on_member_act, |ui, c, action: SharedString, world: i32| {
        let a: &'static str = if action == "home" { "home" } else { "remove" };
        member_change(&ui, c, a, world as i64);
    });
    on!(on_member_pick, |ui, c, verb: SharedString, k: i32| {
        if k <= 0 {
            return;
        }
        let (cur, worlds) = with(|s| (super::current(s), s.view.worlds.clone()));
        let Some(cur) = cur else { return };
        let others: Vec<&World> = worlds.iter().filter(|w| !cur.world_ids.contains(&w.id) && !w.archived).collect();
        let Some(w) = others.get(k as usize - 1) else { return };
        let a: &'static str = match verb.as_str() {
            "move" => "move",
            "duplicate" => "duplicate",
            _ => "add",
        };
        member_change(&ui, c, a, w.id);
    });
}
