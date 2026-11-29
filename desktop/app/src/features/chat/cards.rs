//! The cards under Pip's replies: what Pip asked to change about itself or changed (ChangeCard:
//! accept, decline, undo), Google changes waiting for her yes (ConfirmCard), characters it made
//! (CharacterCard), where its facts came from, and things it's making on the desk.

use super::{go, pip_name, render, CHARACTER, DESK_LINK, STATE};
use crate::runtime::Ctx;
use crate::{AppWindow, CharCard, ChatCard, ChatStore, DiffRow, JobCard, SourceChip};
use kith_core::api;
use kith_core::api::chat::{CharacterRow, DiffLine, GooglePending, PipChange};
use kith_core::chat::parts::{self, Meta};
use kith_core::types::Message;
use slint::{ComponentHandle, ModelRc, VecModel};
use std::cell::RefCell;
use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq)]
enum Confirm {
    Ask,
    Busy,
    Done(String),
    No,
}

thread_local! {
    static CHANGES: RefCell<HashMap<i64, PipChange>> = RefCell::new(HashMap::new());
    static BUSY: RefCell<HashMap<i64, bool>> = RefCell::new(HashMap::new());
    static ERRORS: RefCell<HashMap<i64, String>> = RefCell::new(HashMap::new());
    static CONFIRMS: RefCell<HashMap<i64, Confirm>> = RefCell::new(HashMap::new());
    /// Her characters (None until loaded).
    static CHARACTERS: RefCell<Option<HashMap<i64, CharacterRow>>> = const { RefCell::new(None) };
}

pub fn signed_in(ctx: &Ctx) {
    CHANGES.with(|c| c.borrow_mut().clear());
    CONFIRMS.with(|c| c.borrow_mut().clear());
    CHARACTERS.with(|c| *c.borrow_mut() = None);
    load_changes(ctx);
    load_characters(ctx);
}

pub fn load_changes(ctx: &Ctx) {
    ctx.api(api::chat::pip_changes, |ui, _ctx, r| {
        if let Ok(list) = r {
            CHANGES.with(|c| *c.borrow_mut() = list.into_iter().map(|x| (x.id, x)).collect());
            render(ui);
        }
    });
}

pub fn load_characters(ctx: &Ctx) {
    ctx.api(api::chat::characters, |ui, _ctx, r| {
        let map = r.map(|l| l.into_iter().map(|c| (c.id, c)).collect()).unwrap_or_default();
        CHARACTERS.with(|c| *c.borrow_mut() = Some(map));
        render(ui);
    });
}

fn diff(lines: &[DiffLine]) -> ModelRc<DiffRow> {
    ModelRc::new(VecModel::from(lines.iter().map(|l| DiffRow { op: l.op.as_str().into(), text: l.text.as_str().into() }).collect::<Vec<_>>()))
}

fn change_card(c: &PipChange) -> ChatCard {
    let tweak = c.kind == "personality" || c.kind == "checkins";
    let busy = BUSY.with(|b| b.borrow().get(&c.id).copied().unwrap_or(false));
    ChatCard {
        kind: if tweak { "tweak" } else { "change" }.into(),
        id: c.id as i32,
        glyph: match c.kind.as_str() {
            "checkins" => "🔔",
            "soul" => "⭐",
            "memory" => "🧠",
            _ => "🎭",
        }
        .into(),
        title: c.title.as_str().into(),
        lines: diff(&c.lines),
        why: c.why.as_str().into(),
        summary: c.lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>().join(" · ").into(),
        asking: !tweak && c.status == "pending",
        busy,
        yes: if c.kind == "soul" { "Yes, change it" } else { "Yes, remember it" }.into(),
        no: if c.kind == "soul" { "Not now" } else { "No thanks" }.into(),
        can_undo: c.can_undo,
        said: parts::change_outcome(&c.kind, &c.status, &c.result, &pip_name()).into(),
        error: ERRORS.with(|e| e.borrow().get(&c.id).cloned()).unwrap_or_default().into(),
    }
}

fn confirm_card(p: &GooglePending) -> ChatCard {
    let state = CONFIRMS.with(|c| c.borrow().get(&p.id).cloned()).unwrap_or_else(|| {
        if p.status == "pending" {
            Confirm::Ask
        } else {
            Confirm::Done(if p.status == "applied" { p.result.clone() } else { String::new() })
        }
    });
    ChatCard {
        kind: "confirm".into(),
        id: p.id as i32,
        glyph: match p.kind.as_str() {
            "calendar" => "📅",
            "tasks" => "✓",
            _ => "📝",
        }
        .into(),
        title: p.title.as_str().into(),
        lines: diff(&p.lines),
        asking: state == Confirm::Ask,
        busy: state == Confirm::Busy,
        yes: "Yes, do it".into(),
        no: "No thanks".into(),
        said: match &state {
            Confirm::Done(m) => m.clone(),
            Confirm::No => "Okay, nothing changed.".into(),
            _ => String::new(),
        }
        .into(),
        ..Default::default()
    }
}

/// Pip's changes named in the reply's meta, then Google confirms from this session's turn.
pub fn cards_for(m: &Message, meta: &Meta) -> ModelRc<ChatCard> {
    if m.from_child() {
        return ModelRc::default();
    }
    let mut out: Vec<ChatCard> = CHANGES.with(|c| {
        let c = c.borrow();
        meta.change_ids().iter().filter_map(|id| c.get(id)).map(change_card).collect()
    });
    let confirms: Vec<GooglePending> = STATE.with(|s| s.borrow().made.get(&m.id).map(|e| e.confirms.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()).collect())).unwrap_or_default();
    out.extend(confirms.iter().map(confirm_card));
    ModelRc::new(VecModel::from(out))
}

pub fn characters_for(m: &Message, meta: &Meta) -> ModelRc<CharCard> {
    if m.from_child() {
        return ModelRc::default();
    }
    let ids = meta.character_ids();
    if ids.is_empty() {
        return ModelRc::default();
    }
    let cards: Vec<CharCard> = CHARACTERS.with(|c| match &*c.borrow() {
        None => ids.iter().map(|id| CharCard { id: *id as i32, loading: true, ..Default::default() }).collect(),
        // One deleted since isn't shown.
        Some(map) => ids
            .iter()
            .filter_map(|id| map.get(id))
            .map(|c| {
                let sub = [c.sheet.species.as_str(), c.sheet.pronouns.as_str()].iter().filter(|s| !s.is_empty()).copied().collect::<Vec<_>>().join(" · ");
                CharCard { id: c.id as i32, name: c.sheet.name.as_str().into(), sub: sub.into(), glyph: if c.sheet.icon.is_empty() { "⭐".into() } else { c.sheet.icon.as_str().into() }, loading: false }
            })
            .collect(),
    });
    ModelRc::new(VecModel::from(cards))
}

pub fn jobs_for(m: &Message) -> ModelRc<JobCard> {
    let jobs: Vec<JobCard> = STATE.with(|s| s.borrow().made.get(&m.id).map(|e| e.jobs.iter().map(|j| JobCard { id: j.id as i32, title: j.title.as_str().into() }).collect())).unwrap_or_default();
    ModelRc::new(VecModel::from(jobs))
}

pub fn sources_for(meta: &Meta) -> ModelRc<SourceChip> {
    let s: Vec<SourceChip> = meta.sources().into_iter().map(|s| SourceChip { host: parts::host_name(&s.url).into(), url: s.url.into(), title: s.title.into() }).collect();
    ModelRc::new(VecModel::from(s))
}

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let cs = ui.global::<ChatStore>();
    let c = ctx.clone();
    cs.on_card_act(move |id, kind, what| {
        let id = id as i64;
        let what = what.to_string();
        if kind == "confirm" {
            confirm(&c, id, &what);
        } else {
            change(&c, id, what);
        }
    });
    let c = ctx.clone();
    cs.on_open_character(move |id| {
        CHARACTER.with(|x| *x.borrow_mut() = Some(id as i64));
        if let Some(ui) = c.ui.upgrade() {
            go(&ui, &c, "oc");
        }
    });
    let c = ctx.clone();
    cs.on_open_source(move |url| {
        // Sources open in Pip's browser on the desk, under the family's rules (never straight
        // into a browser here).
        if url.starts_with("https://") {
            DESK_LINK.with(|d| *d.borrow_mut() = Some(url.to_string()));
            if let Some(ui) = c.ui.upgrade() {
                go(&ui, &c, "desk");
            }
        }
    });
}

fn change(ctx: &Ctx, id: i64, what: String) {
    BUSY.with(|b| b.borrow_mut().insert(id, true));
    ERRORS.with(|e| e.borrow_mut().remove(&id));
    super::rerender(ctx);
    ctx.api(move |c| api::chat::change_action(c, id, &what), move |ui, ctx, r| {
        BUSY.with(|b| b.borrow_mut().remove(&id));
        match r {
            Ok((change, profile)) => {
                CHANGES.with(|c| c.borrow_mut().insert(change.id, change));
                if profile.is_some() {
                    // Personality and the sidebar pick up the profile from /api/state.
                    crate::features::shell::poll_state(ui, ctx);
                }
            }
            Err(e) => {
                ERRORS.with(|x| x.borrow_mut().insert(id, e.message.clone()));
            }
        }
        render(ui);
    });
}

fn confirm(ctx: &Ctx, id: i64, what: &str) {
    if what == "apply" {
        CONFIRMS.with(|c| c.borrow_mut().insert(id, Confirm::Busy));
        super::rerender(ctx);
        ctx.api(move |c| api::chat::google_apply(c, id), move |ui, _ctx, r| {
            let words = r.unwrap_or_else(|e| e.message);
            CONFIRMS.with(|c| c.borrow_mut().insert(id, Confirm::Done(words)));
            render(ui);
        });
    } else {
        ctx.api(move |c| api::chat::google_decline(c, id), move |ui, _ctx, _r| {
            CONFIRMS.with(|c| c.borrow_mut().insert(id, Confirm::No));
            render(ui);
        });
    }
}
