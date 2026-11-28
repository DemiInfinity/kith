//! "Grown-up?" (screens/help.slint, the web's HelpSheet): message your grown-up, and the helplines
//! from /api/me, always one tap away, opening by itself when a turn asks for it. The worry sheet
//! (the web's WorrySheet): the server told the grown-up about something typed outside chat, so
//! Pip's kind words and the helplines show, with a way back to chat; when it needs a grown-up now,
//! the Grown-up? sheet opens on top.

use crate::runtime::Ctx;
use crate::{AppWindow, HelpStore, HelplineItem};
use kith_core::api;
use kith_core::types::Me;
use kith_core::worry::ToldGrownUp;
use slint::{ComponentHandle, ModelRc, VecModel};

/// Used until /api/me has answered (and if a server sends none): the UK's own numbers.
pub fn fallback_helplines() -> Vec<HelplineItem> {
    vec![
        HelplineItem { name: "Childline".into(), number: "0800 1111".into(), sub: "Free, any time, about anything".into(), emergency: false },
        HelplineItem { name: "Emergency".into(), number: "999".into(), sub: "If you or someone else is in danger".into(), emergency: true },
    ]
}

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let h = ui.global::<HelpStore>();
    h.set_helplines(ModelRc::new(VecModel::from(fallback_helplines())));
    let c = ctx.clone();
    h.on_copy_number(move |n| {
        c.services.desktop.copy_text(&n);
        if let Some(ui) = c.ui.upgrade() {
            crate::features::shell::toast(&ui, &format!("Copied {n}"), false);
        }
    });
    let c = ctx.clone();
    h.on_send_message(move |text| {
        let Some(ui) = c.ui.upgrade() else { return };
        let h = ui.global::<HelpStore>();
        if h.get_sending() {
            return;
        }
        h.set_sending(true);
        let text = text.to_string();
        c.api(move |cl| api::help::message_parent(cl, &text), |ui, _ctx, r| {
            let h = ui.global::<HelpStore>();
            h.set_sending(false);
            h.set_stage(if matches!(r, Ok(true)) { "sent" } else { "failed" }.into());
        });
    });
    let c = ctx.clone();
    h.on_go_to_chat(move || {
        if let Some(ui) = c.ui.upgrade() {
            // Its words are already in the main chat.
            crate::features::chat::open_thread(&ui, &c, kith_core::chat::MAIN_THREAD);
        }
    });
}

pub fn signed_in(ui: &AppWindow, _ctx: &Ctx, me: &Me) {
    let h = ui.global::<HelpStore>();
    if !me.helplines.is_empty() {
        let items: Vec<HelplineItem> = me
            .helplines
            .iter()
            .map(|l| HelplineItem { name: l.name.as_str().into(), number: l.number.as_str().into(), sub: l.sub.as_str().into(), emergency: l.kind == "emergency" })
            .collect();
        h.set_helplines(ModelRc::new(VecModel::from(items)));
    }
    if !me.parent_label.is_empty() {
        h.set_parent_label(me.parent_label.as_str().into());
    }
    h.set_pip_name(if me.profile.name.is_empty() { "Pip".into() } else { me.profile.name.as_str().into() });
    h.set_open(false);
    h.set_worry_open(false);
}

/// Opens Grown-up? (fresh: back at "Message your grown-up"). `notice`: words to show with it, if any.
pub fn open(ui: &AppWindow, notice: &str) {
    let h = ui.global::<HelpStore>();
    h.set_notice(notice.into());
    h.set_stage("pick".into());
    h.set_message("".into());
    h.set_sending(false);
    h.set_open(true);
}

/// The server told the grown-up about something typed outside chat: the worry sheet, with its
/// words and helplines (and Grown-up? on top when it needs someone now).
pub fn open_told(ui: &AppWindow, t: &ToldGrownUp) {
    let h = ui.global::<HelpStore>();
    let lines: Vec<HelplineItem> = t.helplines.iter().map(|(n, num)| HelplineItem { name: n.as_str().into(), number: num.as_str().into(), sub: "".into(), emergency: false }).collect();
    h.set_worry_helplines(ModelRc::new(VecModel::from(lines)));
    h.set_worry_message(t.message.as_str().into());
    h.set_worry_notice(if t.child_notice != t.message { t.child_notice.as_str().into() } else { "".into() });
    h.set_worry_chat(t.open_chat);
    h.set_worry_open(true);
    if t.level == "now" {
        open(ui, "");
    }
}
