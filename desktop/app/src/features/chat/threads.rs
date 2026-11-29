//! Side chats (SideChats.tsx, docked beside the chat as on the web's computer layout, closeable and
//! remembered), the side chat's bar with its language (App.tsx's threadbar), and older chats.
//!
//! A side chat in a language she's learning is language practice all the way through: its
//! context chip says the language, and its ✕ switches it back to English. One her grown-up
//! removed is an ordinary side chat again.

use super::{error, pick, pip_name, render, STATE};
use crate::runtime::Ctx;
use crate::{AppWindow, ChatStore, HistoryItem, LangItem, ThreadItem};
use kith_core::api;
use kith_core::chat::{ChatContext, MAIN_THREAD};
use kith_core::types::ThreadLanguage;
use serde::{Deserialize, Serialize};
use slint::{ComponentHandle, ModelRc, VecModel};
use std::cell::RefCell;
use std::collections::HashMap;

thread_local! {
    static LANGS: RefCell<Vec<ThreadLanguage>> = const { RefCell::new(Vec::new()) };
    /// Each side chat's title and language.
    static INFO: RefCell<HashMap<i64, (String, Option<String>)>> = RefCell::new(HashMap::new());
}

/// Remembered on this Mac (the web keeps them in localStorage): the dock open, English hints.
#[derive(Serialize, Deserialize)]
#[serde(default)]
struct Prefs {
    dock: bool,
    hints: bool,
}

impl Default for Prefs {
    fn default() -> Self {
        Prefs { dock: true, hints: true }
    }
}

fn prefs_path(ctx: &Ctx) -> std::path::PathBuf {
    crate::config::dir(crate::bundle_id(ctx.app)).join("chat.json")
}

pub fn save_prefs(ui: &AppWindow, ctx: &Ctx) {
    let cs = ui.global::<ChatStore>();
    let p = Prefs { dock: cs.get_show_threads(), hints: cs.get_hints() };
    if let Ok(s) = serde_json::to_string(&p) {
        let path = prefs_path(ctx);
        if let Some(d) = path.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        let _ = std::fs::write(path, s);
    }
}

fn current() -> i64 {
    STATE.with(|s| s.borrow().thread)
}

/// The current side chat's language, if it's one she's learning now.
fn thread_lang() -> Option<ThreadLanguage> {
    let t = current();
    if t == MAIN_THREAD {
        return None;
    }
    let code = INFO.with(|i| i.borrow().get(&t).and_then(|x| x.1.clone()))?;
    LANGS.with(|l| l.borrow().iter().find(|x| x.code == code).cloned())
}

pub fn language_context() -> Option<ChatContext> {
    thread_lang().map(|l| ChatContext { mode: "language".into(), lang: Some(l.code.clone()), label: l.native.clone(), ..Default::default() })
}

/// The side chat's ✕ in a language: back to English. False when it isn't one.
pub fn clear_language(ui: &AppWindow, ctx: &Ctx) -> bool {
    if current() == MAIN_THREAD || thread_lang().is_none() {
        return false;
    }
    set_lang(ui, ctx, None);
    true
}

fn set_lang(_ui: &AppWindow, ctx: &Ctx, lang: Option<String>) {
    let t = current();
    let what = if lang.is_none() { "switch back to English" } else { "change the language" };
    let l2 = lang.clone();
    ctx.api(move |c| api::chat::set_thread_lang(c, t, l2.as_deref()), move |ui, ctx, r| match r {
        Ok(_) => {
            INFO.with(|i| {
                if let Some(x) = i.borrow_mut().get_mut(&t) {
                    x.1 = lang;
                }
            });
            render(ui);
            refresh(ctx);
        }
        Err(e) => crate::features::shell::toast(ui, &format!("Couldn’t {what}. {}", e.message), true),
    });
}

pub fn render_bar(ui: &AppWindow) {
    let cs = ui.global::<ChatStore>();
    let t = current();
    let (title, lang) = INFO.with(|i| i.borrow().get(&t).cloned()).unwrap_or_default();
    cs.set_thread_title(if t == MAIN_THREAD { "Chat".into() } else if title.is_empty() { "Side chat".into() } else { title.into() });
    let known = lang.as_ref().and_then(|code| LANGS.with(|l| l.borrow().iter().find(|x| &x.code == code).cloned()));
    cs.set_thread_lang(known.as_ref().map(|l| l.code.clone()).unwrap_or_default().into());
    cs.set_thread_lang_native(known.map(|l| l.native).unwrap_or_default().into());
}

pub fn signed_in(ui: &AppWindow, ctx: &Ctx) {
    let p: Prefs = std::fs::read_to_string(prefs_path(ctx)).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    let cs = ui.global::<ChatStore>();
    cs.set_show_threads(p.dock);
    cs.set_hints(p.hints);
    cs.set_renaming(0);
    cs.set_reading_title("".into());
    INFO.with(|i| i.borrow_mut().clear());
    refresh(ctx);
}

/// The side chats and older chats, again.
pub fn refresh(ctx: &Ctx) {
    ctx.api(api::chat::threads, |ui, ctx, r| {
        let Ok(t) = r else { return };
        LANGS.with(|l| *l.borrow_mut() = t.languages.clone());
        INFO.with(|i| {
            let mut i = i.borrow_mut();
            for th in &t.threads {
                i.insert(th.id, (th.title.clone(), th.lang.clone()));
            }
        });
        let lang = |code: &Option<String>| code.as_ref().and_then(|c| t.languages.iter().find(|x| &x.code == c));
        let items: Vec<ThreadItem> = t
            .threads
            .iter()
            .map(|th| {
                let last = th.last.clone().map(|l| l.split_whitespace().collect::<Vec<_>>().join(" ")).or_else(|| th.from_text.as_ref().map(|f| format!("from: {f}"))).unwrap_or_else(|| "nothing yet".into());
                ThreadItem {
                    id: th.id as i32,
                    title: th.title.as_str().into(),
                    last: last.as_str().into(),
                    badge: lang(&th.lang).map(|l| l.badge.clone()).unwrap_or_default().into(),
                    lang_name: lang(&th.lang).map(|l| l.name.clone()).unwrap_or_default().into(),
                }
            })
            .collect();
        let cs = ui.global::<ChatStore>();
        cs.set_threads(ModelRc::new(VecModel::from(items)));
        cs.set_langs(ModelRc::new(VecModel::from(
            t.languages.iter().map(|l| LangItem { code: l.code.as_str().into(), name: l.name.as_str().into(), native: l.native.as_str().into(), badge: l.badge.as_str().into() }).collect::<Vec<_>>(),
        )));
        // A side chat that's gone (put away elsewhere): back to the main chat.
        let cur = current();
        if cur != MAIN_THREAD && !t.threads.iter().any(|x| x.id == cur) {
            pick(ui, ctx, MAIN_THREAD);
            return;
        }
        render(ui);
    });
    ctx.api(api::chat::history, |ui, _ctx, r| {
        let Ok(files) = r else { return };
        let items: Vec<HistoryItem> = files.iter().take(30).map(|h| HistoryItem { file: h.file.as_str().into(), title: h.title.as_str().into() }).collect();
        ui.global::<ChatStore>().set_history(ModelRc::new(VecModel::from(items)));
    });
}

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let cs = ui.global::<ChatStore>();
    let c = ctx.clone();
    cs.on_pick_thread(move |id| {
        if let Some(ui) = c.ui.upgrade() {
            pick(&ui, &c, id as i64);
        }
    });
    let c = ctx.clone();
    cs.on_refresh_threads(move || refresh(&c));
    let c = ctx.clone();
    cs.on_dock_changed(move |_open| {
        if let Some(ui) = c.ui.upgrade() {
            save_prefs(&ui, &c);
        }
        refresh(&c);
    });
    let c = ctx.clone();
    cs.on_new_chat(move |code| {
        let lang = LANGS.with(|l| l.borrow().iter().find(|x| x.code == code.as_str()).cloned());
        c.api(
            move |cl| match &lang {
                Some(l) => api::chat::new_thread(cl, None, Some(&l.code), Some(&l.native)),
                None => api::chat::new_thread(cl, None, None, None),
            },
            |ui, ctx, r| match r {
                Ok(t) => pick(ui, ctx, t.id),
                Err(e) => error(ui, &e.message),
            },
        );
    });
    let c = ctx.clone();
    cs.on_rename_thread(move |id, title| {
        let title = title.trim().to_string();
        c.api(move |cl| api::chat::rename_thread(cl, id as i64, &title), |ui, ctx, r| {
            ui.global::<ChatStore>().set_renaming(0);
            if let Err(e) = r {
                crate::features::shell::show_error(ui, &e);
            }
            refresh(ctx);
        });
    });
    let c = ctx.clone();
    cs.on_archive_thread(move |id| {
        let id = id as i64;
        c.api(move |cl| api::chat::archive_thread(cl, id), move |ui, ctx, r| {
            if let Err(e) = r {
                crate::features::shell::show_error(ui, &e);
            }
            if current() == id {
                pick(ui, ctx, MAIN_THREAD);
            } else {
                refresh(ctx);
            }
        });
    });
    let c = ctx.clone();
    cs.on_read_history(move |file| {
        let file = file.to_string();
        let title = c.ui.upgrade().and_then(|ui| {
            use slint::Model;
            ui.global::<ChatStore>().get_history().iter().find(|h| h.file == file.as_str()).map(|h| h.title.to_string())
        });
        c.api(move |cl| api::chat::history_file(cl, &file), move |ui, _ctx, r| match r {
            Ok(md) => {
                // The file's first line is its title.
                let body: String = md.lines().skip(1).collect::<Vec<_>>().join("\n");
                let cs = ui.global::<ChatStore>();
                cs.set_reading_rows(crate::md::rows(&body));
                cs.set_reading_title(title.unwrap_or_else(|| "Older chat".into()).into());
            }
            Err(e) => crate::features::shell::show_error(ui, &e),
        });
    });
    let w = ui.as_weak();
    cs.on_close_reading(move || {
        if let Some(ui) = w.upgrade() {
            ui.global::<ChatStore>().set_reading_title("".into());
        }
    });
    let c = ctx.clone();
    cs.on_set_thread_lang(move |code| {
        if let Some(ui) = c.ui.upgrade() {
            set_lang(&ui, &c, if code.is_empty() { None } else { Some(code.to_string()) });
        }
    });
    let _ = pip_name;
}
