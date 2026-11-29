//! Stories with a friend (client/src/screens/Stories.tsx): her stories; in one, every passage
//! credited (her, her co-writer, or Pip's suggestion, which only goes in if she says "Use it"),
//! Pip's ideas, next bits and light edits (very light or a bit smoother), the story bible, the cast
//! from her OCs, and saving to Google Docs (opened in the browser).
//! Screen: ui/screens/stories.slint. Routes: kith-core api::stories.
//!
//! Pip never contacts the co-writer and keeps nothing about them but the label she gives.
//! "From a Google Doc…": the web opens Google's Picker, which is a web page. Here it lists the
//! Google Docs Kith can already read through drive.file (ones it made, ones she picked on the web)
//! and adds the chosen Doc's text as the co-writer's part, as the web does (parity.json).

use crate::runtime::Ctx;
use crate::{AppWindow, PassageItem, StoriesStore, StoryCastItem, StoryDocItem, StoryItem};
use kith_core::api::stories::{self as api, GoogleStatus, StoryDetail};
use kith_core::http::ApiError;
use slint::{ComponentHandle, ModelRc, VecModel};
use std::cell::RefCell;

#[derive(Default)]
struct State {
    /// Her name, for crediting her parts.
    me: String,
    pip: String,
    open: Option<i64>,
    detail: Option<StoryDetail>,
    google: Option<GoogleStatus>,
    /// Opened from somewhere else (a story seed in the OC workshop) before the screen showed.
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

fn words(ui: &AppWindow, e: &ApiError) -> String {
    if let Some(t) = &e.told {
        crate::features::help::open_told(ui, t);
        return String::new();
    }
    e.message.clone()
}

fn set_msg(ui: &AppWindow, m: &str) {
    ui.global::<StoriesStore>().set_msg(m.into());
}

/// Who wrote a passage, as the card's eyebrow says it.
pub fn credit(author: &str, status: &str, kind: &str, me: &str, friend: &str, pip: &str) -> String {
    if status == "suggested" {
        return format!("{pip} suggests{}", if kind == "edit" { " an edit" } else { "" });
    }
    match author {
        "child" if me.is_empty() => "Me".into(),
        "child" => me.into(),
        "friend" => friend.into(),
        _ => pip.into(),
    }
}

fn render_story(ui: &AppWindow) {
    let st = ui.global::<StoriesStore>();
    with(|s| {
        let Some(d) = &s.detail else {
            st.set_story_loaded(false);
            return;
        };
        st.set_story_loaded(true);
        st.set_title(d.story.title.as_str().into());
        st.set_friend(d.story.friend_label.as_str().into());
        st.set_voice(if d.story.voice.is_empty() { "light".into() } else { d.story.voice.as_str().into() });
        st.set_bible(d.story.bible.as_str().into());
        let items = d
            .passages
            .iter()
            .filter(|p| p.status != "rejected")
            .map(|p| PassageItem {
                id: p.id as i32,
                who: credit(&p.author, &p.status, &p.kind, &s.me, &d.story.friend_label, &s.pip).into(),
                text: p.text.as_str().into(),
                suggested: p.status == "suggested",
                accepted: p.status == "accepted",
            })
            .collect();
        st.set_passages(model(items));
        st.set_can_export(s.google.as_ref().is_some_and(|g| g.connected && g.enabled));
        st.set_can_import(s.google.as_ref().is_some_and(|g| g.picker && g.connected));
    });
}

fn load_story(ctx: &Ctx) {
    let Some(id) = with(|s| s.open) else { return };
    ctx.api(move |c| api::get(c, id), move |ui, ctx, r| {
        if with(|s| s.open) != Some(id) {
            return;
        }
        match r {
            Ok(d) => {
                let cast = d.story.character_ids.clone();
                with(|s| s.detail = Some(d));
                render_story(ui);
                if !cast.is_empty() {
                    ctx.api(api::cast, move |ui, _ctx, r| {
                        let Ok(all) = r else { return };
                        let items = cast.iter().filter_map(|id| all.iter().find(|c| c.id == *id)).map(|c| StoryCastItem { icon: c.icon.as_str().into(), name: c.name.as_str().into() }).collect();
                        ui.global::<StoriesStore>().set_cast(model(items));
                    });
                }
            }
            Err(e) => set_msg(ui, &e.message),
        }
    });
}

fn open(ui: &AppWindow, ctx: &Ctx, id: i64) {
    let st = ui.global::<StoriesStore>();
    with(|s| {
        s.open = Some(id);
        s.detail = None;
    });
    st.set_open_id(id as i32);
    st.set_text("".into());
    st.set_author("child".into());
    st.set_busy("".into());
    st.set_msg("".into());
    st.set_cast(model(vec![]));
    st.set_import_open(false);
    render_story(ui);
    load_story(ctx);
    ctx.api(api::google_status, |ui, _ctx, r| {
        if let Ok(g) = r {
            with(|s| s.google = Some(g));
            render_story(ui);
        }
    });
}

fn load_list(ctx: &Ctx) {
    ctx.api(api::list, |ui, _ctx, r| {
        if let Ok(list) = r {
            let items = list.iter().map(|s| StoryItem { id: s.id as i32, title: s.title.as_str().into(), friend: s.friend_label.as_str().into() }).collect();
            let st = ui.global::<StoriesStore>();
            st.set_stories(model(items));
            st.set_loaded(true);
        }
    });
}

fn back(ui: &AppWindow, ctx: &Ctx) {
    with(|s| {
        s.open = None;
        s.detail = None;
    });
    ui.global::<StoriesStore>().set_open_id(0);
    load_list(ctx);
}

/// "Write this story" from a story seed in the OC workshop: Stories opens on that story.
#[allow(dead_code)] // for the OC workshop (features/oc.rs)
pub fn open_story(ui: &AppWindow, ctx: &Ctx, id: i64) {
    with(|s| s.pending = Some(id));
    crate::features::shell::navigate(ui, ctx, "stories");
}

/// Connects this area's store callbacks (once, at start-up).
pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let st = ui.global::<StoriesStore>();
    st.on_tlen(|s| s.trim().chars().count() as i32);
    let c = ctx.clone();
    st.on_shown(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        match with(|s| s.pending.take()) {
            Some(id) => open(&ui, &c, id),
            None => back(&ui, &c),
        }
    });
    let c = ctx.clone();
    st.on_open(move |id| {
        if let Some(ui) = c.ui.upgrade() {
            open(&ui, &c, id as i64);
        }
    });
    let c = ctx.clone();
    st.on_back(move || {
        if let Some(ui) = c.ui.upgrade() {
            back(&ui, &c);
        }
    });
    let c = ctx.clone();
    st.on_start(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let st = ui.global::<StoriesStore>();
        let (title, friend) = (st.get_new_title().to_string(), st.get_new_friend().to_string());
        c.api(move |cl| api::create(cl, &title, &friend), |ui, ctx, r| match r {
            Ok(s) => {
                let st = ui.global::<StoriesStore>();
                st.set_new_title("".into());
                st.set_new_friend("".into());
                open(ui, ctx, s.id);
            }
            Err(e) => crate::features::shell::toast(ui, &format!("Couldn’t start the story. {}", e.message), true),
        });
    });
    let c = ctx.clone();
    st.on_set_voice(move |v| {
        let Some(id) = with(|s| s.open) else { return };
        let v = v.to_string();
        c.api(move |cl| api::set_voice(cl, id, &v), |ui, _ctx, r| match r {
            Ok(story) => {
                with(|s| {
                    if let Some(d) = &mut s.detail {
                        d.story = story;
                    }
                });
                render_story(ui);
            }
            Err(e) => crate::features::shell::toast(ui, &format!("Couldn’t change that. {}", e.message), true),
        });
    });
    let c = ctx.clone();
    st.on_add(move || {
        let (Some(ui), Some(id)) = (c.ui.upgrade(), with(|s| s.open)) else { return };
        let st = ui.global::<StoriesStore>();
        let (author, text) = (st.get_author().to_string(), st.get_text().to_string());
        let hers = author == "child";
        c.api(move |cl| api::add_passage(cl, id, &author, &text), move |ui, ctx, r| match r {
            Ok(_) => {
                if hers {
                    crate::features::remarks::report("stories", kith_core::remarks::RemarkEvent { kind: "story.chapter".into(), story_id: Some(id), ..Default::default() });
                }
                ui.global::<StoriesStore>().set_text("".into());
                set_msg(ui, "");
                load_story(ctx);
            }
            Err(e) => {
                let w = words(ui, &e);
                set_msg(ui, &w);
            }
        });
    });
    let c = ctx.clone();
    st.on_suggest(move |kind, pid| {
        let (Some(ui), Some(id)) = (c.ui.upgrade(), with(|s| s.open)) else { return };
        ui.global::<StoriesStore>().set_busy(kind.clone());
        let kind = kind.to_string();
        let passage = (pid > 0).then_some(pid as i64);
        c.api(move |cl| api::suggest(cl, id, &kind, passage), |ui, ctx, r| {
            match r {
                Ok(_) => load_story(ctx),
                Err(e) => {
                    let w = words(ui, &e);
                    set_msg(ui, &w);
                }
            }
            ui.global::<StoriesStore>().set_busy("".into());
        });
    });
    let c = ctx.clone();
    st.on_decide(move |pid, accept| {
        let Some(id) = with(|s| s.open) else { return };
        c.api(move |cl| api::decide(cl, id, pid as i64, accept), |ui, ctx, r| match r {
            Ok(_) => load_story(ctx),
            Err(e) => crate::features::shell::toast(ui, &format!("Couldn’t save that. {}", e.message), true),
        });
    });
    let c = ctx.clone();
    st.on_update_bible(move || {
        let (Some(ui), Some(id)) = (c.ui.upgrade(), with(|s| s.open)) else { return };
        ui.global::<StoriesStore>().set_busy("bible".into());
        c.api(move |cl| api::bible(cl, id), |ui, _ctx, r| {
            match r {
                Ok(story) => {
                    with(|s| {
                        if let Some(d) = &mut s.detail {
                            d.story = story;
                        }
                    });
                    render_story(ui);
                }
                Err(e) => {
                    let w = words(ui, &e);
                    set_msg(ui, &w);
                }
            }
            ui.global::<StoriesStore>().set_busy("".into());
        });
    });
    wire_import(ui, ctx);
    let c = ctx.clone();
    st.on_export_doc(move || {
        let Some(id) = with(|s| s.open) else { return };
        c.api(move |cl| api::to_google(cl, id), |ui, ctx, r| match r {
            Ok(url) => {
                ctx.services.desktop.open_url(&url);
                set_msg(ui, "Saved to Kith/Stories in your Drive. Share it with your friend from Google Drive if you want to.");
            }
            Err(e) => set_msg(ui, &e.message),
        });
    });
}

/// "From a Google Doc…": the Docs Kith can read, then the chosen one's text as the co-writer's part.
fn wire_import(ui: &AppWindow, ctx: &Ctx) {
    use kith_core::api::google;
    let st = ui.global::<StoriesStore>();
    let c = ctx.clone();
    st.on_import_start(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let st = ui.global::<StoriesStore>();
        st.set_import_docs(model(vec![]));
        st.set_import_loading(true);
        st.set_import_open(true);
        c.api(google::files, |ui, _ctx, r| {
            let st = ui.global::<StoriesStore>();
            st.set_import_loading(false);
            match r {
                Ok(files) => {
                    let items = google::known_docs(&files)
                        .into_iter()
                        .map(|f| StoryDocItem {
                            id: f.id.as_str().into(),
                            name: f.name.as_str().into(),
                            line: if f.source == "picked" { "Doc · you picked it".into() } else { "Doc · Kith made it".into() },
                        })
                        .collect();
                    st.set_import_docs(model(items));
                }
                Err(e) => {
                    st.set_import_open(false);
                    let w = words(ui, &e);
                    set_msg(ui, &w);
                }
            }
        });
    });
    let c = ctx.clone();
    st.on_import_close(move || {
        if let Some(ui) = c.ui.upgrade() {
            ui.global::<StoriesStore>().set_import_open(false);
        }
    });
    let c = ctx.clone();
    st.on_import_pick(move |file_id, name| {
        let Some(id) = with(|s| s.open) else { return };
        if let Some(ui) = c.ui.upgrade() {
            ui.global::<StoriesStore>().set_import_open(false);
        }
        let (file_id, name) = (file_id.to_string(), name.to_string());
        c.api(
            move |cl| {
                let text = google::read_picked(cl, &file_id, &name)?;
                api::add_passage(cl, id, "friend", &text)?;
                Ok(name)
            },
            |ui, ctx, r| match r {
                Ok(name) => {
                    let friend = with(|s| s.detail.as_ref().map(|d| d.story.friend_label.clone()).unwrap_or_default());
                    set_msg(ui, &format!("Added {friend}’s part from “{name}”."));
                    load_story(ctx);
                }
                Err(e) => {
                    let w = words(ui, &e);
                    set_msg(ui, &w);
                }
            },
        );
    });
}

/// Someone signed in (`me` says who): load what this area shows.
pub fn signed_in(ui: &AppWindow, ctx: &Ctx, me: &kith_core::types::Me) {
    let pip = if me.profile.name.is_empty() { "Pip".to_string() } else { me.profile.name.clone() };
    ui.global::<StoriesStore>().set_pip_name(pip.as_str().into());
    with(|s| *s = State { me: me.name.clone(), pip, ..Default::default() });
    ui.global::<StoriesStore>().set_open_id(0);
    load_list(ctx);
}

#[cfg(test)]
mod tests {
    #[test]
    fn every_part_is_credited() {
        use super::credit;
        assert_eq!(credit("child", "accepted", "passage", "Ava", "Maya", "Pip"), "Ava");
        assert_eq!(credit("child", "accepted", "passage", "", "Maya", "Pip"), "Me");
        assert_eq!(credit("friend", "accepted", "passage", "Ava", "Maya", "Pip"), "Maya");
        assert_eq!(credit("pip", "suggested", "edit", "Ava", "Maya", "Pip"), "Pip suggests an edit");
        assert_eq!(credit("pip", "suggested", "passage", "Ava", "Maya", "Pip"), "Pip suggests");
        assert_eq!(credit("pip", "accepted", "passage", "Ava", "Maya", "Pip"), "Pip");
    }
}
