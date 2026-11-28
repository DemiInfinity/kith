//! "Grown-up?" (screens/help.slint): the helplines from /api/me, always one tap away, opening by
//! itself when a turn asks for it or when the server says it has told the grown-up.

use crate::runtime::Ctx;
use crate::{AppWindow, HelpStore, HelplineItem};
use kith_core::types::Me;
use kith_core::worry::ToldGrownUp;
use slint::{ComponentHandle, Model, ModelRc, VecModel};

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
}

pub fn open(ui: &AppWindow, notice: &str) {
    let h = ui.global::<HelpStore>();
    h.set_notice(notice.into());
    h.set_open(true);
}

/// The server told the grown-up about something typed outside chat: its words, its helplines.
pub fn open_told(ui: &AppWindow, t: &ToldGrownUp) {
    let h = ui.global::<HelpStore>();
    if !t.helplines.is_empty() {
        let mut items: Vec<HelplineItem> = t.helplines.iter().map(|(n, num)| HelplineItem { name: n.as_str().into(), number: num.as_str().into(), sub: "".into(), emergency: num == "999" }).collect();
        // Keep any emergency line the parent set up.
        for e in h.get_helplines().iter().filter(|x| x.emergency) {
            if !items.iter().any(|i| i.number == e.number) {
                items.push(e);
            }
        }
        h.set_helplines(ModelRc::new(VecModel::from(items)));
    }
    let words = if t.child_notice.is_empty() { t.message.clone() } else { format!("{}\n\n{}", t.message, t.child_notice) };
    open(ui, &words);
}
