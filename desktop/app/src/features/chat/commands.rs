//! "/" commands (Chat.tsx's BUILTIN, slash menu and command cards): the menu while "/…" is typed
//! (arrows move, Tab or a click puts the command in the box, Return runs a built-in, Esc clears),
//! and what each built-in does. Info ones show a card over the chat ("Only you see this"); the rest
//! just do the thing.

use super::{error, go, parent_label, pick, pip_name};
use crate::runtime::Ctx;
use crate::{AppWindow, ChatStore, CmdRow, SlashItem};
use kith_core::api;
use kith_core::api::chat::Skill;
use kith_core::chat::slash::{self, Command};
use kith_core::types::Energy;
use slint::{ComponentHandle, ModelRc, VecModel};
use std::cell::RefCell;

thread_local! {
    static SKILLS: RefCell<Vec<Skill>> = const { RefCell::new(Vec::new()) };
    static MATCHES: RefCell<Vec<Command>> = const { RefCell::new(Vec::new()) };
    /// Where the card's button goes.
    static CARD_GO: RefCell<String> = const { RefCell::new(String::new()) };
}

fn all() -> Vec<Command> {
    SKILLS.with(|s| {
        let skills: Vec<(String, String, String)> = s.borrow().iter().filter_map(|k| k.command.clone().map(|c| (k.name.clone(), k.description.clone(), c))).collect();
        slash::all(&skills)
    })
}

/// The slash menu for what's in the box now.
pub fn update_slash(ui: &AppWindow, text: &str) {
    let m = slash::matches(text, &all());
    let parent = parent_label();
    let items: Vec<SlashItem> = m
        .iter()
        .enumerate()
        .map(|(i, k)| SlashItem {
            cmd: k.cmd.as_str().into(),
            name: k.name.as_str().into(),
            desc: k.desc.as_str().into(),
            glyph: k.glyph.as_str().into(),
            skill: k.skill,
            head: if i == 0 || m[i - 1].skill != k.skill { if k.skill { format!("SKILLS FROM {}", parent.to_uppercase()) } else { "KITH".into() } } else { String::new() }.into(),
        })
        .collect();
    let cs = ui.global::<ChatStore>();
    cs.set_slash(ModelRc::new(VecModel::from(items)));
    cs.set_slash_pick(0);
    MATCHES.with(|x| *x.borrow_mut() = m);
}

pub fn signed_in(ctx: &Ctx) {
    load_skills(ctx, |_, _, _| {});
}

fn load_skills(ctx: &Ctx, then: impl FnOnce(&AppWindow, &Ctx, Result<Vec<Skill>, kith_core::ApiError>) + Send + 'static) {
    ctx.api(api::chat::skills, move |ui, ctx, r| {
        if let Ok(s) = &r {
            SKILLS.with(|x| *x.borrow_mut() = s.clone());
        }
        then(ui, ctx, r);
    });
}

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let cs = ui.global::<ChatStore>();
    let w = ui.as_weak();
    cs.on_edited(move |t| {
        if let Some(ui) = w.upgrade() {
            update_slash(&ui, &t);
        }
    });
    let c = ctx.clone();
    cs.on_slash_choose(move |i, run| {
        let Some(ui) = c.ui.upgrade() else { return };
        let Some(k) = MATCHES.with(|m| m.borrow().get(i as usize).cloned()) else { return };
        if !k.skill && run {
            run_builtin(&ui, &c, &format!("/{}", k.cmd));
        } else {
            let t = format!("/{} ", k.cmd);
            ui.global::<ChatStore>().set_draft(t.as_str().into());
            update_slash(&ui, &t);
        }
    });
    let w = ui.as_weak();
    cs.on_close_card(move || {
        if let Some(ui) = w.upgrade() {
            ui.global::<ChatStore>().set_card_cmd("".into());
        }
    });
    let c = ctx.clone();
    cs.on_card_button_clicked(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        ui.global::<ChatStore>().set_card_cmd("".into());
        let to = CARD_GO.with(|g| g.borrow().clone());
        go(&ui, &c, &to);
    });
}

struct Card {
    rows: Vec<CmdRow>,
    text: String,
    button: (String, String),
    energy: Option<Energy>,
}

impl Card {
    fn text(t: impl Into<String>) -> Card {
        Card { rows: vec![], text: t.into(), button: Default::default(), energy: None }
    }
    fn rows(rows: Vec<CmdRow>) -> Card {
        Card { rows, text: String::new(), button: Default::default(), energy: None }
    }
    fn button(mut self, words: &str, to: &str) -> Card {
        self.button = (words.into(), to.into());
        self
    }
}

fn row(tag: &str, title: &str, text: &str) -> CmdRow {
    CmdRow { tag: tag.into(), title: title.into(), text: text.into(), pill: "".into(), pill_act: false }
}

fn show(ui: &AppWindow, cmd: &str, card: Card) {
    let cs = ui.global::<ChatStore>();
    let (glyph, name) = slash::title(cmd);
    cs.set_card_glyph(glyph.into());
    cs.set_card_title(name.into());
    cs.set_card_rows(ModelRc::new(VecModel::from(card.rows)));
    cs.set_card_text(card.text.into());
    cs.set_card_button(card.button.0.into());
    CARD_GO.with(|g| *g.borrow_mut() = card.button.1);
    cs.set_card_energy(card.energy.is_some());
    if let Some(e) = card.energy {
        let (title, pct, sub) = energy_words(&e);
        cs.set_card_energy_title(title.into());
        cs.set_card_energy_pct(pct.into());
        cs.set_card_energy_sub(sub.into());
        cs.set_card_energy_percent(e.percent as f32);
        cs.set_card_energy_mode(e.mode.as_str().into());
    }
    cs.set_attach_open(false);
    cs.set_card_cmd(cmd.into());
}

/// Energy as the child sees it (bits.tsx's energyWords): title, the corner words, the line under.
pub fn energy_words(e: &Energy) -> (String, String, String) {
    use chrono::{Datelike, Local, TimeZone};
    const DAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    let day = |ts: f64| Local.timestamp_millis_opt(ts as i64).single().map(|d| DAYS[d.weekday().num_days_from_sunday() as usize]).unwrap_or("");
    let when = |ts: f64| {
        let Some(d) = Local.timestamp_millis_opt(ts as i64).single() else { return String::new() };
        let now = Local::now();
        if d.date_naive() == now.date_naive() {
            let h = d.format("%-I").to_string();
            let m = d.format("%M").to_string();
            let ampm = if d.format("%p").to_string() == "AM" { "am" } else { "pm" };
            return format!("at {h}{}{ampm}", if m == "00" { String::new() } else { format!(":{m}") });
        }
        let ahead = ts - now.timestamp_millis() as f64;
        if ahead > 0.0 && ahead < 7.0 * 86_400_000.0 {
            return day(ts).to_string();
        }
        d.format("%-d %b").to_string()
    };
    let resets = day(e.week_resets_at);
    let pct = e.percent.round();
    match e.mode.as_str() {
        "full" => ("Full power".into(), format!("{pct}% left"), format!("this week’s energy · tops up {resets}")),
        "low" => {
            let back = e.full_back_at.map(|t| format!(" Full power is back {}.", when(t))).unwrap_or_default();
            ("Low power".into(), format!("{pct}% left · resets {resets}"), format!("I can still chat, just a bit simpler.{back} “Grown-up?” always works."))
        }
        _ => {
            let back = if e.limited_by.as_deref() == Some("month") { "Back when topped up".to_string() } else { e.full_back_at.map(|t| format!("Back {}", when(t))).unwrap_or_else(|| "Back soon".into()) };
            ("Resting".into(), back, "I’m out of energy for now. “Grown-up?” always works, even while I rest.".into())
        }
    }
}

/// Runs a built-in command. Returns false if it isn't one.
pub fn run_builtin(ui: &AppWindow, ctx: &Ctx, raw: &str) -> bool {
    let Some(cmd) = slash::builtin(raw) else { return false };
    let cs = ui.global::<ChatStore>();
    cs.set_draft("".into());
    update_slash(ui, "");
    let name = pip_name();
    let parent = parent_label();
    match cmd {
        "es" | "ja" => {
            let title = if cmd == "es" { "Español" } else { "日本語" };
            ctx.api(move |c| api::chat::new_thread(c, None, Some(cmd), Some(title)), |ui, ctx, r| match r {
                Ok(t) => pick(ui, ctx, t.id),
                Err(e) => error(ui, &e.message),
            });
        }
        // The web opens Pip's profile on its desk tab (and its Scheduled tab): here, the desk.
        "desk" | "schedule" => go(ui, ctx, "desk"),
        "call" => go(ui, ctx, "talk"),
        "settings" => go(ui, ctx, "settings"),
        "grownup" => crate::features::help::open(ui, ""),
        "new" => ctx.api(|c| api::chat::new_thread(c, None, None, None), |ui, ctx, r| match r {
            Ok(t) => pick(ui, ctx, t.id),
            Err(e) => error(ui, &e.message),
        }),
        "help" => show(ui, cmd, Card::rows(all().iter().map(|k| row(&format!("/{}", k.cmd), "", &k.desc)).collect())),
        "usage" => ctx.api(kith_core::api::home::state, move |ui, _ctx, r| match r {
            Ok(st) => {
                let mut card = Card::text(format!("{name}’s desk has {}% of today’s energy left, separate from chat.", st.desk.percent.round()));
                card.energy = Some(st.energy);
                show(ui, "usage", card);
            }
            Err(e) => error(ui, &e.message),
        }),
        "connectors" => ctx.api(api::chat::connectors, move |ui, _ctx, r| match r {
            Ok(list) if list.is_empty() => show(ui, "connectors", Card::text(format!("Nothing’s connected yet. {parent} chooses connectors."))),
            Ok(list) => {
                let rows = list
                    .iter()
                    .map(|c| CmdRow { tag: "".into(), title: c.name.as_str().into(), text: "".into(), pill: if c.level == "act" { "can act" } else { "look only" }.into(), pill_act: c.level == "act" })
                    .collect();
                show(ui, "connectors", Card::rows(rows).button("See what each one does", "connectors"));
            }
            Err(e) => error(ui, &e.message),
        }),
        "reload-skills" => load_skills(ctx, |ui, _ctx, r| match r {
            Ok(list) => {
                let l: Vec<(String, Option<String>)> = list.iter().map(|k| (k.name.clone(), k.command.clone())).collect();
                show(ui, "reload-skills", Card::text(slash::reload_words(&l)));
            }
            Err(e) => error(ui, &e.message),
        }),
        "skills" => ctx.api(api::chat::skills, move |ui, _ctx, r| match r {
            Ok(list) if list.is_empty() => show(ui, "skills", Card::text(format!("No skills yet. {parent} can add some."))),
            Ok(list) => {
                let rows = list.iter().map(|k| row(&k.command.as_ref().map(|c| format!("/{c}")).unwrap_or_else(|| "💡".into()), &k.name, &format!("· {}", k.description))).collect();
                show(ui, "skills", Card::rows(rows));
            }
            Err(e) => error(ui, &e.message),
        }),
        "memory" => ctx.api(api::chat::memories, |ui, _ctx, r| match r {
            Ok(list) => {
                let rows: Vec<CmdRow> = if list.is_empty() { vec![row("", "", "Nothing yet.")] } else { list.iter().take(12).map(|m| row("", "", &format!("{} {}", m.icon, m.text))).collect() };
                show(ui, "memory", Card::rows(rows).button("See and delete memories", "memory"));
            }
            Err(e) => error(ui, &e.message),
        }),
        _ => {}
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn energy_words_like_the_web() {
        let e = Energy { mode: "full".into(), percent: 72.0, week_resets_at: 0.0, ..Default::default() };
        let (t, p, s) = energy_words(&e);
        assert_eq!(t, "Full power");
        assert_eq!(p, "72% left");
        assert!(s.starts_with("this week’s energy · tops up "));
        let r = Energy { mode: "resting".into(), limited_by: Some("month".into()), ..Default::default() };
        assert_eq!(energy_words(&r).1, "Back when topped up");
    }
}
