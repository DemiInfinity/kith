//! Pip itself: its profile panel (Desk, Today, Scheduled, Who Pip is), Edit Pip (Personality),
//! What Pip remembers, and the first-run Meet wizard (when the profile isn't set up yet).
//!
//! Screens: ui/screens/profile-panel.slint, personality.slint, memory.slint, meet.slint. Routes:
//! kith-core api/profile.rs. Edit Pip saves half a second after the last change, like the web.

use crate::features::settings::{clock, when_long};
use crate::features::shell;
use crate::runtime::Ctx;
use crate::{
    AppWindow, ChangeItem, ComingRow, ActivityRow, MeetStore, MemItem, MemoryStore, PersonalityStore, Pick, ProfileStore, ShellStore,
};
use kith_core::api::profile::{self as api, Mine, PipChange, PipSchedule};
use kith_core::types::{Me, Profile};
use serde_json::json;
use slint::{ComponentHandle, ModelRc, SharedString, Timer, VecModel};
use std::cell::RefCell;
use std::time::Duration;

/// The traits she can pick (Personality.tsx TRAITS).
pub const TRAITS: &[&str] = &["Curious", "Funny", "Calm", "Encouraging", "Nerdy", "Creative", "Sporty", "Gentle"];

/// How Pip sounds with these traits (Personality.tsx sampleLine).
pub fn sample_line(p: &Profile) -> &'static str {
    let has = |t: &str| p.traits.iter().any(|x| x == t);
    if has("Funny") {
        "Fractions again? Easy. We’ll have them sorted faster than you can say “lowest common denominator”. Probably. 😄"
    } else if has("Calm") {
        "Let’s take the fractions one at a time. No rush. What’s the first one?"
    } else if has("Nerdy") {
        "Fractions are just sharing things fairly. Want to see why the bottoms have to match first?"
    } else if has("Sporty") {
        "Right, fractions: warm-up question first, then we go for the win. Ready?"
    } else if has("Creative") {
        "Imagine the fraction is a pizza. Want to draw it out together?"
    } else if has("Gentle") {
        "Fractions can feel tricky. We’ll go slowly. Which one shall we start with?"
    } else {
        "Ooh, fractions! Want to try the first one and I’ll cheer you on?"
    }
}

/// Picks or unpicks a trait, keeping the newest three.
pub fn toggle_trait(traits: &mut Vec<String>, t: &str) {
    if let Some(i) = traits.iter().position(|x| x == t) {
        traits.remove(i);
    } else {
        traits.push(t.to_string());
        while traits.len() > 3 {
            traits.remove(0);
        }
    }
}

/// "Childline or 999", "Childline, Shout or 999" (Meet.tsx helplineWords).
pub fn helpline_words(names: &[String]) -> String {
    let n: Vec<&str> = names.iter().map(String::as_str).filter(|s| !s.is_empty()).collect();
    match n.len() {
        0 => "999".into(),
        1 => n[0].into(),
        k => format!("{} or {}", n[..k - 1].join(", "), n[k - 1]),
    }
}

/// The traits as chips (one row at a computer's width; a second row for any that wrap).
fn trait_rows(traits: &[String]) -> (ModelRc<Pick>, ModelRc<Pick>) {
    let pick = |t: &&str| Pick { name: (*t).into(), on: traits.iter().any(|x| x == t) };
    let a: Vec<Pick> = TRAITS[..8].iter().map(pick).collect();
    let b: Vec<Pick> = TRAITS[8..].iter().map(pick).collect();
    (ModelRc::new(VecModel::from(a)), ModelRc::new(VecModel::from(b)))
}

fn picks(all: &[String], on: &str) -> ModelRc<Pick> {
    ModelRc::new(VecModel::from(all.iter().map(|v| Pick { name: v.as_str().into(), on: v == on }).collect::<Vec<_>>()))
}

thread_local! {
    /// Edit Pip's copy of the profile.
    static EDIT: RefCell<Profile> = RefCell::new(Profile::default());
    static SAVE: RefCell<Option<Timer>> = const { RefCell::new(None) };
    /// The first-run wizard's profile.
    static MEET: RefCell<Profile> = RefCell::new(Profile::default());
    static CHANGES: RefCell<Vec<PipChange>> = const { RefCell::new(Vec::new()) };
    static FILES: RefCell<api::PipFiles> = RefCell::new(api::PipFiles::default());
}

fn me(ctx: &Ctx) -> Me {
    ctx.session.me().unwrap_or_default()
}

fn pip(ctx: &Ctx) -> String {
    let n = me(ctx).profile.name;
    if n.is_empty() { "Pip".into() } else { n }
}

/// A saved profile: everyone who shows Pip's name or look hears about it.
fn saved(ui: &AppWindow, ctx: &Ctx, p: Profile) {
    if let Some(mut m) = ctx.session.me() {
        m.profile = p.clone();
        ctx.session.set_me(Some(m));
    }
    let s = ui.global::<ShellStore>();
    if !p.name.is_empty() {
        s.set_pip_name(p.name.as_str().into());
    }
    if !p.look.is_empty() {
        s.set_look(p.look.as_str().into());
    }
    ui.global::<ProfileStore>().set_traits(traits_words(&p).into());
}

fn traits_words(p: &Profile) -> String {
    if p.traits.is_empty() { "warm".into() } else { p.traits.join(" · ") }
}

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    wire_panel(ui, ctx);
    wire_personality(ui, ctx);
    wire_memory(ui, ctx);
    wire_meet(ui, ctx);
}

pub fn signed_in(ui: &AppWindow, _ctx: &Ctx, me: &Me) {
    let ps = ui.global::<ProfileStore>();
    ps.set_traits(traits_words(&me.profile).into());
    let made = if me.name.is_empty() { String::new() } else { format!("({})", me.name) };
    ps.set_made_by(format!("Lives on your family’s home server · made by you {made} · {} is in the loop", if me.parent_label.is_empty() { "your grown-up" } else { &me.parent_label }).into());
    ps.set_files_loaded(false);
    ps.set_today_loaded(false);
    ui.global::<ShellStore>().set_profile_tab("desk".into());
}

/// A section came into view.
pub fn shown(ui: &AppWindow, ctx: &Ctx, id: &str) {
    match id {
        "personality" => load_personality(ui, ctx),
        "memory" => load_memories(ui, ctx),
        _ => {}
    }
}

// ── The profile panel ──────────────────────────────────────────────────────────────────────

pub fn open_panel(ui: &AppWindow, ctx: &Ctx, tab: &str) {
    let s = ui.global::<ShellStore>();
    let tab = match tab {
        "scheduled" | "today" | "who" => tab,
        "soul" | "personality" | "memory" => "who",
        _ => "desk",
    };
    s.set_profile_tab(tab.into());
    s.set_profile_open(true);
    load_tab(ui, ctx, tab);
}

fn load_tab(_ui: &AppWindow, ctx: &Ctx, tab: &str) {
    match tab {
        "today" => ctx.api(api::desk_today, |ui, _ctx, r| {
            let ps = ui.global::<ProfileStore>();
            ps.set_today_loaded(true);
            if let Ok(t) = r {
                let rows: Vec<ActivityRow> = t.activity.iter().map(|a| ActivityRow { time: hm(a.ts).into(), text: a.text.as_str().into(), icon: a.icon.as_str().into() }).collect();
                ps.set_today(ModelRc::new(VecModel::from(rows)));
            }
        }),
        "scheduled" => load_scheduled(ctx),
        "who" => load_files(ctx),
        _ => {}
    }
}

fn hm(ts: f64) -> String {
    crate::features::chat::time_of(ts)
}

const LATER: f64 = 9.0e15;

fn beat_words(outcome: &str) -> String {
    match outcome {
        "quiet" => "all quiet".into(),
        "checked in" => "sent you a check-in".into(),
        "journal" => "wrote in its journal".into(),
        "asleep" => "asleep (quiet hours)".into(),
        "resting" => "resting".into(),
        "error" => "couldn’t think just then".into(),
        o => o.into(),
    }
}

/// Everything coming up, soonest first (Profile.tsx's Scheduled list).
pub fn coming_up(name: &str, mine: &[Mine], sched: &PipSchedule) -> Vec<(f64, ComingRow)> {
    let repeat = |r: &str| match r {
        "daily" => "every day".to_string(),
        "weekdays" => "school days".into(),
        "weekly" => "every week".into(),
        o => o.into(),
    };
    let mut items: Vec<(f64, ComingRow)> = Vec::new();
    for m in mine {
        let active = m.active != 0;
        let mut when = if active { when_long(m.at) } else { "paused".into() };
        if m.repeat != "none" && !m.repeat.is_empty() {
            when += &format!(" · {}", repeat(&m.repeat));
        }
        items.push((
            if active { m.at } else { LATER },
            ComingRow { icon: (if m.kind == "reminder" { "alarm" } else { "sparkle" }).into(), title: m.title.as_str().into(), when: when.into(), dim: !active, mine: m.id as i32, active },
        ));
    }
    for j in sched.jobs.iter().filter(|j| j.status != "done" && j.status != "failed") {
        let working = j.status == "working";
        let when = if working { format!("{name} is making it · {}%", j.progress.round()) } else { format!("{name} will make it · {}", clock(j.ts)) };
        items.push((j.ts, ComingRow { icon: (if working { "hourglass" } else { "clock" }).into(), title: j.title.as_str().into(), when: when.into(), dim: false, mine: 0, active: true }));
    }
    for u in &sched.checkins.upcoming {
        let t = chrono::NaiveDate::parse_from_str(&u.date, "%Y-%m-%d").ok().and_then(|d| d.and_hms_opt(0, 0, 0)).map(|d| d.and_utc().timestamp_millis() as f64).unwrap_or(LATER - 1.0);
        items.push((t, ComingRow { icon: "chat".into(), title: format!("Ask how {} went", u.text).into(), when: format!("{} · after school", u.date).into(), dim: false, mine: 0, active: true }));
    }
    let t = &sched.checkins.toggles;
    if t.morning_hello {
        items.push((LATER, ComingRow { icon: "bell".into(), title: "A morning hello".into(), when: "school days".into(), dim: false, mine: 0, active: true }));
    }
    if t.water_while_revising {
        items.push((LATER, ComingRow { icon: "bell".into(), title: "Water reminders".into(), when: "while you revise".into(), dim: false, mine: 0, active: true }));
    }
    for r in &sched.routines {
        items.push((LATER, ComingRow { icon: "sparkle".into(), title: r.what.as_str().into(), when: r.when.as_str().into(), dim: false, mine: 0, active: true }));
    }
    items.sort_by(|a, b| a.0.total_cmp(&b.0));
    items
}

thread_local! {
    static MINE: RefCell<Vec<Mine>> = const { RefCell::new(Vec::new()) };
    static SCHED: RefCell<PipSchedule> = RefCell::new(PipSchedule::default());
}

fn draw_coming(ui: &AppWindow, ctx: &Ctx) {
    let name = pip(ctx);
    let rows = MINE.with(|m| SCHED.with(|s| coming_up(&name, &m.borrow(), &s.borrow())));
    let ps = ui.global::<ProfileStore>();
    ps.set_coming(ModelRc::new(VecModel::from(rows.into_iter().map(|(_, r)| r).collect::<Vec<_>>())));
    let line = SCHED.with(|s| {
        let c = &s.borrow().checkins;
        if c.quiet_hours.start.is_empty() {
            String::new()
        } else {
            format!(
                "Check-ins: at most {} a day, never {}–{}, never guilt-tripping, and {name} never calls you. To add or change anything here, just ask {name} in chat.",
                c.max_per_day.min(2),
                c.quiet_hours.start,
                c.quiet_hours.end
            )
        }
    });
    ps.set_checkins_line(line.into());
}

fn load_mine(ctx: &Ctx) {
    ctx.api(api::schedules, |ui, ctx, r| {
        if let Ok(m) = r {
            MINE.with(|x| *x.borrow_mut() = m);
            draw_coming(ui, ctx);
        }
    });
}

fn load_scheduled(ctx: &Ctx) {
    load_mine(ctx);
    ctx.api(api::pip_schedule, |ui, ctx, r| {
        if let Ok(s) = r {
            SCHED.with(|x| *x.borrow_mut() = s);
            draw_coming(ui, ctx);
        }
    });
    ctx.api(api::heartbeat, |ui, _ctx, r| {
        let Ok(b) = r else { return };
        let ps = ui.global::<ProfileStore>();
        let every = if b.every_minutes > 0.0 { b.every_minutes } else { 30.0 };
        ps.set_beat_every(format!("Every {every} minutes · always on").into());
        let last = match &b.last {
            Some(l) => {
                let note = if !l.note.is_empty() && l.outcome != "asleep" && l.note != "all quiet" { format!(" · {}", l.note) } else { String::new() };
                format!("Last beat {}: {}{note} · next about {}", clock(l.ts), beat_words(&l.outcome), clock(b.next))
            }
            None => "The first beat happens within half an hour.".into(),
        };
        ps.set_beat_last(last.into());
    });
}

fn draw_files(ui: &AppWindow, ctx: &Ctx) {
    let name = pip(ctx);
    let ps = ui.global::<ProfileStore>();
    FILES.with(|f| {
        let f = f.borrow();
        ps.set_soul_rows(crate::md::rows(&f.soul));
        ps.set_soul(f.soul.as_str().into());
        ps.set_soul_hint(
            (if f.soul_is_default { format!("This is a starting point. Rewrite it however you like: who {name} is, what it cares about, how it sees the world.") } else { "Written by you.".into() }).into(),
        );
        ps.set_identity_rows(crate::md::rows(&f.identity));
        ps.set_notes_rows(if f.identity_notes.trim().is_empty() { ModelRc::default() } else { crate::md::rows(&f.identity_notes) });
        ps.set_notes(f.identity_notes.as_str().into());
        let mems: Vec<MemItem> = f
            .memories
            .iter()
            .map(|m| MemItem { id: m.id as i32, icon: m.icon.as_str().into(), text: m.text.as_str().into(), note: m.date.clone().unwrap_or_default().into() })
            .collect();
        ps.set_memories(ModelRc::new(VecModel::from(mems)));
        ps.set_summary(f.summary.as_str().into());
        ps.set_files_loaded(true);
    });
}

fn load_files(ctx: &Ctx) {
    ctx.api(api::files, |ui, ctx, r| match r {
        Ok(f) => {
            FILES.with(|x| *x.borrow_mut() = f);
            draw_files(ui, ctx);
        }
        Err(e) => shell::show_error(ui, &e),
    });
}

fn wire_panel(ui: &AppWindow, ctx: &Ctx) {
    let ps = ui.global::<ProfileStore>();
    let c = ctx.clone();
    ps.on_tab(move |t| {
        if let Some(ui) = c.ui.upgrade() {
            ui.global::<ShellStore>().set_profile_tab(t.clone());
            load_tab(&ui, &c, &t);
        }
    });
    let c = ctx.clone();
    ps.on_pause(move |id, active| {
        c.api(move |cl| api::set_schedule_active(cl, id as i64, active), |ui, ctx, r| match r {
            Ok(_) => load_mine(ctx),
            Err(e) => shell::show_error(ui, &e),
        });
    });
    let c = ctx.clone();
    ps.on_delete_schedule(move |id| {
        c.api(move |cl| api::delete_schedule(cl, id as i64), |ui, ctx, r| match r {
            Ok(_) => load_mine(ctx),
            Err(e) => shell::show_error(ui, &e),
        });
    });
    let c = ctx.clone();
    ps.on_save_soul(move |text| {
        let t = text.to_string();
        c.api(move |cl| api::put_soul(cl, &t), |ui, ctx, r| {
            let ps = ui.global::<ProfileStore>();
            match r {
                Ok(f) => {
                    FILES.with(|x| *x.borrow_mut() = f);
                    ps.set_editing_soul(false);
                    ps.set_soul_error("".into());
                    draw_files(ui, ctx);
                }
                Err(e) => ps.set_soul_error(e.message.into()),
            }
        });
    });
    let c = ctx.clone();
    ps.on_save_notes(move |text| {
        let t = text.to_string();
        c.api(move |cl| api::put_identity(cl, &t), |ui, ctx, r| {
            let ps = ui.global::<ProfileStore>();
            match r {
                Ok(f) => {
                    FILES.with(|x| *x.borrow_mut() = f);
                    ps.set_editing_notes(false);
                    ps.set_notes_error("".into());
                    draw_files(ui, ctx);
                }
                Err(e) => ps.set_notes_error(e.message.into()),
            }
        });
    });
    let c = ctx.clone();
    ps.on_cancel_edit(move || {
        if let Some(ui) = c.ui.upgrade() {
            let ps = ui.global::<ProfileStore>();
            ps.set_editing_soul(false);
            ps.set_editing_notes(false);
            ps.set_soul_error("".into());
            ps.set_notes_error("".into());
            draw_files(&ui, &c);
        }
    });
    let c = ctx.clone();
    ps.on_forget(move |id| {
        c.api(move |cl| api::forget(cl, id as i64), |ui, ctx, r| match r {
            Ok(_) => load_files(ctx),
            Err(e) => shell::show_error(ui, &e),
        });
    });
    let c = ctx.clone();
    ps.on_add_memory(move |text| {
        let t = text.trim().to_string();
        if t.is_empty() {
            return;
        }
        let t: String = t.chars().take(140).collect();
        c.api(move |cl| api::add_memory(cl, &t), |ui, ctx, r| match r {
            Ok(_) => {
                ui.global::<ProfileStore>().set_new_memory(SharedString::default());
                load_files(ctx);
            }
            Err(e) => shell::show_error(ui, &e),
        });
    });
    let c = ctx.clone();
    ps.on_open_link(move |url| {
        c.services.desktop.open_url(&url);
    });
}

// ── Edit Pip ───────────────────────────────────────────────────────────────────────────────

fn draw_personality(ui: &AppWindow, ctx: &Ctx) {
    let m = me(ctx);
    let ps = ui.global::<PersonalityStore>();
    EDIT.with(|p| {
        let p = p.borrow();
        ps.set_name(p.name.as_str().into());
        ps.set_look(p.look.as_str().into());
        ps.set_looks(picks(&m.looks, &p.look));
        let (a, b) = trait_rows(&p.traits);
        ps.set_traits(a);
        ps.set_traits2(b);
        ps.set_chatty(p.chatty as f32);
        ps.set_silly(p.silly as f32);
        ps.set_detail(p.detail as f32);
        ps.set_voices(picks(&m.voices, &p.voice));
        ps.set_sample(sample_line(&p).into());
        ps.set_homework(p.help_with.homework);
        ps.set_stories(p.help_with.stories);
        ps.set_music(p.help_with.music);
    });
}

fn draw_changes(ui: &AppWindow, ctx: &Ctx) {
    let name = pip(ctx);
    let items: Vec<ChangeItem> = CHANGES.with(|c| {
        c.borrow()
            .iter()
            .map(|c| ChangeItem {
                id: c.id as i32,
                icon: (if c.kind == "checkins" { "bell" } else { "mask" }).into(),
                title: c.title.as_str().into(),
                text: c.lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>().join(" · ").into(),
                can_undo: c.can_undo,
                said: (if c.status == "undone" { "Undone: it’s back how it was." } else { "" }).into(),
            })
            .collect()
    });
    let _ = name;
    ui.global::<PersonalityStore>().set_changes(ModelRc::new(VecModel::from(items)));
}

fn load_personality(ui: &AppWindow, ctx: &Ctx) {
    let m = me(ctx);
    EDIT.with(|p| *p.borrow_mut() = m.profile.clone());
    let ps = ui.global::<PersonalityStore>();
    ps.set_saving("".into());
    ps.set_pose("around".into());
    ps.set_has_3d(shell::last_state().and_then(|s| s.pip_picture).or(m.pip_picture).is_some());
    draw_personality(ui, ctx);
    ctx.api(|c| api::changes(c, "personality"), |ui, ctx, r| {
        if let Ok(mut l) = r {
            l.truncate(5);
            CHANGES.with(|c| *c.borrow_mut() = l);
            draw_changes(ui, ctx);
        }
    });
    // Pip may have tweaked itself since: start from what's saved.
    ctx.api(kith_core::api::home::state, |ui, ctx, r| {
        if let Ok(st) = r
            && st.profile != EDIT.with(|p| p.borrow().clone())
            && !st.profile.name.is_empty()
        {
            EDIT.with(|p| *p.borrow_mut() = st.profile.clone());
            saved(ui, ctx, st.profile);
            draw_personality(ui, ctx);
        }
    });
}

/// Reads what she changed on the screen into the profile, then saves half a second later.
fn edited(ui: &AppWindow, ctx: &Ctx) {
    let ps = ui.global::<PersonalityStore>();
    EDIT.with(|p| {
        let mut p = p.borrow_mut();
        p.name = ps.get_name().chars().take(24).collect();
        p.chatty = ps.get_chatty().round() as f64;
        p.silly = ps.get_silly().round() as f64;
        p.detail = ps.get_detail().round() as f64;
        p.help_with.homework = ps.get_homework();
        p.help_with.stories = ps.get_stories();
        p.help_with.music = ps.get_music();
    });
    ps.set_sample(EDIT.with(|p| sample_line(&p.borrow())).into());
    ps.set_saving("saving".into());
    let c = ctx.clone();
    let t = Timer::default();
    t.start(slint::TimerMode::SingleShot, Duration::from_millis(500), move || {
        let body = EDIT.with(|p| api::profile_body(&p.borrow()));
        c.api(move |cl| api::put_profile(cl, &body), |ui, ctx, r| {
            let ps = ui.global::<PersonalityStore>();
            match r {
                Ok(p) => {
                    ps.set_saving("saved".into());
                    saved(ui, ctx, p);
                }
                Err(_) => ps.set_saving("error".into()),
            }
        });
    });
    SAVE.with(|s| *s.borrow_mut() = Some(t));
}

fn wire_personality(ui: &AppWindow, ctx: &Ctx) {
    let ps = ui.global::<PersonalityStore>();
    let c = ctx.clone();
    ps.on_edited(move || {
        if let Some(ui) = c.ui.upgrade() {
            edited(&ui, &c);
        }
    });
    let c = ctx.clone();
    ps.on_toggle_trait(move |t| {
        EDIT.with(|p| toggle_trait(&mut p.borrow_mut().traits, &t));
        if let Some(ui) = c.ui.upgrade() {
            let (a, b) = EDIT.with(|p| trait_rows(&p.borrow().traits));
            let ps = ui.global::<PersonalityStore>();
            ps.set_traits(a);
            ps.set_traits2(b);
            edited(&ui, &c);
        }
    });
    let c = ctx.clone();
    ps.on_pick_look(move |l| {
        EDIT.with(|p| p.borrow_mut().look = l.to_string());
        if let Some(ui) = c.ui.upgrade() {
            let ps = ui.global::<PersonalityStore>();
            ps.set_look(l.clone());
            ps.set_looks(picks(&me(&c).looks, &l));
            edited(&ui, &c);
        }
    });
    let c = ctx.clone();
    ps.on_pick_voice(move |v| {
        EDIT.with(|p| p.borrow_mut().voice = v.to_string());
        if let Some(ui) = c.ui.upgrade() {
            ui.global::<PersonalityStore>().set_voices(picks(&me(&c).voices, &v));
            edited(&ui, &c);
        }
    });
    let c = ctx.clone();
    ps.on_undo(move |id| {
        c.api(move |cl| api::change_action(cl, id as i64, "undo"), |ui, ctx, r| match r {
            Ok(done) => {
                CHANGES.with(|l| {
                    for x in l.borrow_mut().iter_mut().filter(|x| x.id == done.change.id) {
                        *x = done.change.clone();
                    }
                });
                if let Some(p) = done.profile {
                    EDIT.with(|e| *e.borrow_mut() = p.clone());
                    saved(ui, ctx, p);
                    draw_personality(ui, ctx);
                }
                draw_changes(ui, ctx);
            }
            Err(e) => shell::show_error(ui, &e),
        });
    });
}

// ── What Pip remembers ─────────────────────────────────────────────────────────────────────

fn load_memories(ui: &AppWindow, ctx: &Ctx) {
    let m = me(ctx);
    let ms = ui.global::<MemoryStore>();
    ms.set_ask_how(m.profile.checkins.ask_how_things_went);
    ms.set_morning(m.profile.checkins.morning_hello);
    ms.set_water(m.profile.checkins.water_while_revising);
    ms.set_quiet(format!("{}–{}", m.quiet_hours.start, m.quiet_hours.end).into());
    ms.set_error("".into());
    ctx.api(api::memories, |ui, _ctx, r| {
        let ms = ui.global::<MemoryStore>();
        match r {
            Ok(l) => {
                let items: Vec<MemItem> = l.iter().map(|m| MemItem { id: m.id as i32, icon: m.icon.as_str().into(), text: m.text.as_str().into(), note: SharedString::default() }).collect();
                ms.set_memories(ModelRc::new(VecModel::from(items)));
                ms.set_loaded(true);
            }
            Err(e) => ms.set_error(e.message.into()),
        }
    });
}

fn wire_memory(ui: &AppWindow, ctx: &Ctx) {
    let c = ctx.clone();
    ui.global::<MemoryStore>().on_forget(move |id| {
        // Gone from the list straight away, like the web.
        if let Some(ui) = c.ui.upgrade() {
            let ms = ui.global::<MemoryStore>();
            let left: Vec<MemItem> = slint::Model::iter(&ms.get_memories()).filter(|m| m.id != id).collect();
            ms.set_memories(ModelRc::new(VecModel::from(left)));
        }
        c.api(move |cl| api::forget(cl, id as i64), |_, _, _| {});
    });
}

// ── Meet: the first run ────────────────────────────────────────────────────────────────────

const LAST_STEP: i32 = 6;

/// Pip isn't set up yet: the wizard starts from the profile the server has.
pub fn meet(ui: &AppWindow, _ctx: &Ctx, me: &Me) {
    let mut p = me.profile.clone();
    if p.name.is_empty() {
        p.name = "Pip".into();
    }
    if !me.looks.contains(&p.look) {
        p.look = me.looks.first().cloned().unwrap_or_else(|| "buddy".into());
    }
    let ms = ui.global::<MeetStore>();
    ms.set_step(0);
    ms.set_busy(false);
    ms.set_error("".into());
    ms.set_child_name(me.name.as_str().into());
    ms.set_parent_label((if me.parent_label.is_empty() { "your grown-up" } else { &me.parent_label }).into());
    ms.set_quiet(format!("{}–{}", me.quiet_hours.start, me.quiet_hours.end).into());
    ms.set_helplines(helpline_words(&me.helplines.iter().map(|h| h.name.clone()).collect::<Vec<_>>()).into());
    MEET.with(|m| *m.borrow_mut() = p);
    draw_meet(ui, me);
}

fn draw_meet(ui: &AppWindow, me: &Me) {
    let ms = ui.global::<MeetStore>();
    MEET.with(|p| {
        let p = p.borrow();
        ms.set_name(p.name.as_str().into());
        ms.set_look(p.look.as_str().into());
        let (a, b) = trait_rows(&p.traits);
        // On the wizard's narrower column the chips wrap after five.
        let all: Vec<Pick> = slint::Model::iter(&a).chain(slint::Model::iter(&b)).collect();
        ms.set_traits(ModelRc::new(VecModel::from(all[..5].to_vec())));
        ms.set_traits2(ModelRc::new(VecModel::from(all[5..].to_vec())));
        ms.set_sample(sample_line(&p).into());
        ms.set_voices(picks(&me.voices, &p.voice));
        ms.set_homework(p.help_with.homework);
        ms.set_stories(p.help_with.stories);
        ms.set_music(p.help_with.music);
    });
}

fn wire_meet(ui: &AppWindow, ctx: &Ctx) {
    let ms = ui.global::<MeetStore>();
    let c = ctx.clone();
    ms.on_toggle_trait(move |t| {
        MEET.with(|p| toggle_trait(&mut p.borrow_mut().traits, &t));
        if let Some(ui) = c.ui.upgrade() {
            keep_name(&ui);
            draw_meet(&ui, &me(&c));
        }
    });
    let c = ctx.clone();
    ms.on_pick_voice(move |v| {
        MEET.with(|p| p.borrow_mut().voice = v.to_string());
        if let Some(ui) = c.ui.upgrade() {
            keep_name(&ui);
            draw_meet(&ui, &me(&c));
        }
    });
    let w = ui.as_weak();
    ms.on_back(move || {
        if let Some(ui) = w.upgrade() {
            let ms = ui.global::<MeetStore>();
            ms.set_step((ms.get_step() - 1).max(0));
        }
    });
    let c = ctx.clone();
    ms.on_next(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let ms = ui.global::<MeetStore>();
        keep_name(&ui);
        let step = ms.get_step();
        if step == 1 && ms.get_name().trim().is_empty() {
            return;
        }
        if step < LAST_STEP {
            ms.set_step(step + 1);
            return;
        }
        finish(&ui, &c);
    });
}

fn keep_name(ui: &AppWindow) {
    let ms = ui.global::<MeetStore>();
    MEET.with(|p| {
        let mut p = p.borrow_mut();
        p.name = ms.get_name().chars().take(24).collect();
        p.help_with.homework = ms.get_homework();
        p.help_with.stories = ms.get_stories();
        p.help_with.music = ms.get_music();
    });
}

fn finish(ui: &AppWindow, ctx: &Ctx) {
    let ms = ui.global::<MeetStore>();
    ms.set_busy(true);
    ms.set_error("".into());
    let mut body = MEET.with(|p| api::profile_body(&p.borrow()));
    body["setupDone"] = json!(true);
    ctx.api(move |cl| api::put_profile(cl, &body), |ui, ctx, r| {
        let ms = ui.global::<MeetStore>();
        match r {
            Ok(p) => {
                saved(ui, ctx, p);
                ms.set_busy(false);
                shell::set_phase(ui, "app");
                crate::features::chat::shown(ui, ctx);
            }
            Err(e) => {
                ms.set_error(e.message.into());
                ms.set_busy(false);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn up_to_three_traits_newest_kept() {
        let mut t = vec!["Curious".to_string(), "Funny".into(), "Calm".into()];
        toggle_trait(&mut t, "Nerdy");
        assert_eq!(t, ["Funny", "Calm", "Nerdy"]);
        toggle_trait(&mut t, "Calm");
        assert_eq!(t, ["Funny", "Nerdy"]);
    }

    #[test]
    fn helplines_read_as_words() {
        assert_eq!(helpline_words(&[]), "999");
        assert_eq!(helpline_words(&["Childline".into(), "999".into()]), "Childline or 999");
        assert_eq!(helpline_words(&["Childline".into(), "Shout".into(), "999".into()]), "Childline, Shout or 999");
    }

    #[test]
    fn sample_lines_follow_the_first_matching_trait() {
        let p = Profile { traits: vec!["Calm".into(), "Funny".into()], ..Default::default() };
        assert!(sample_line(&p).starts_with("Fractions again?"));
        assert!(sample_line(&Profile::default()).starts_with("Ooh"));
    }

    #[test]
    fn coming_up_is_soonest_first_with_her_own_first_when_dated() {
        let mine = vec![Mine { id: 2, title: "Revise".into(), kind: "reminder".into(), at: 5.0, repeat: "daily".into(), active: 1 }, Mine { id: 3, title: "Quiz".into(), kind: "make".into(), at: 1.0, repeat: "none".into(), active: 0 }];
        let mut s = PipSchedule::default();
        s.checkins.toggles.morning_hello = true;
        s.routines.push(api::Routine { icon: "📔".into(), what: "Write in its journal".into(), when: "Evenings".into() });
        let rows = coming_up("Pip", &mine, &s);
        let titles: Vec<String> = rows.iter().map(|r| r.1.title.to_string()).collect();
        assert_eq!(titles[0], "Revise");
        assert!(rows[0].1.when.ends_with("· every day"));
        assert!(titles.contains(&"A morning hello".to_string()));
        let quiz = rows.iter().find(|r| r.1.title == "Quiz").unwrap();
        assert!(quiz.1.dim && quiz.1.when == "paused");
    }
}
