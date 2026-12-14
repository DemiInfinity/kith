//! Debug builds only: drives the app through its own callbacks so it can be checked against a
//! local server without anyone clicking (docs/desktop.md › Run). Never compiled into a release.
//!
//!   KITH_DEV_DRIVE="server=http://127.0.0.1:8898;signin=dev;say=Hello Pip;reply=1;shot=chat;go=study"
//!
//! `shot=<name>` prints "[kith] SHOT <name>" for desktop/tools/drive.sh to take a screenshot.
//!
//! Each step waits until the app is ready for it (the phase it needs), so it follows the same path
//! a person would: the address form, dev sign-in (only if the server offers it), then chat.

use crate::{AppWindow, ChatStore, HelpStore, SetupStore, ShellStore, SignInStore};
use slint::{ComponentHandle, Model, Timer, TimerMode};
use std::cell::RefCell;
use std::rc::Rc;
use std::time::Duration;

pub fn start(ui: &AppWindow) {
    let Ok(spec) = std::env::var("KITH_DEV_DRIVE") else { return };
    let mut steps: Vec<(String, String)> = spec
        .split(';')
        .filter_map(|s| s.split_once('=').map(|(k, v)| (k.trim().to_string(), v.trim().to_string())))
        .collect();
    steps.reverse();
    let steps = Rc::new(RefCell::new(steps));
    let t = Timer::default();
    let w = ui.as_weak();
    let tick = Rc::new(RefCell::new(0u32));
    t.start(TimerMode::Repeated, Duration::from_millis(500), move || {
        let Some(ui) = w.upgrade() else { return };
        *tick.borrow_mut() += 1;
        let Some((k, v)) = steps.borrow().last().cloned() else { return };
        let phase = ui.global::<ShellStore>().get_phase();
        let done = match k.as_str() {
            "server" if phase == "setup" => {
                ui.global::<SetupStore>().set_address(v.as_str().into());
                ui.global::<SetupStore>().invoke_submit(v.as_str().into());
                true
            }
            "server" => phase != "loading", // already set up
            "signin" if phase == "signin" && ui.global::<SignInStore>().get_dev() && !ui.global::<SignInStore>().get_busy() => {
                ui.global::<SignInStore>().invoke_dev_sign_in("".into());
                true
            }
            "signin" => phase == "app" || phase == "meet",
            "say" if phase == "app" && ui.global::<ChatStore>().get_loaded() && !ui.global::<ChatStore>().get_busy() => {
                ui.global::<ChatStore>().set_draft(v.as_str().into());
                ui.global::<ChatStore>().invoke_send(v.as_str().into());
                true
            }
            // Pip's reply is in.
            "reply" => phase == "app" && !ui.global::<ChatStore>().get_busy() && ui.global::<ChatStore>().get_messages().row_count() >= 2,
            // Asks the driving script for a screenshot, then gives it two seconds.
            "shot" => {
                if *tick.borrow() == 1 {
                    eprintln!("[kith] SHOT {v}");
                }
                *tick.borrow() >= 5
            }
            "quit" => {
                eprintln!("[kith] dev drive: quit");
                let _ = slint::quit_event_loop();
                true
            }
            "wait" => {
                // wait=<seconds>
                let n: u32 = v.parse().unwrap_or(1);
                if *tick.borrow() >= n * 2 {
                    *tick.borrow_mut() = 0;
                    true
                } else {
                    false
                }
            }
            // talk=words|ended|nomic: shows a call in that state, without a microphone or voices.
            "talk" if phase == "app" => {
                crate::features::talk::dev_show(&ui, &v);
                true
            }
            "go" if phase == "app" => {
                ui.global::<ShellStore>().invoke_navigate(v.as_str().into());
                true
            }
            // review=site|week or review=photo|no exercises a waiting request in Parent settings.
            "review" if phase == "app" => {
                let ps = ui.global::<crate::ParentStore>();
                if let Some(choice) = v.strip_prefix("photo|") {
                    if let Some(photo) = ps.get_photos_waiting().iter().find(|r| r.has_image) {
                        ps.invoke_photo_decide(photo.id, choice == "yes");
                        steps.borrow_mut().pop();
                        *tick.borrow_mut() = 0;
                    }
                    return;
                }
                let request = v.split_once('|').and_then(|(kind, choice)| {
                    ps.get_review_items().iter().find(|r| r.kind == kind).map(|r| (r, choice))
                });
                if let Some((row, choice)) = request.filter(|_| !ps.get_review_busy()) {
                    ps.invoke_review_decide(row.kind, row.id, choice.into());
                    true
                } else {
                    false
                }
            }
            // desk=<what> works the live desk: an app id opens it (files, todo, journal, about,
            // browser), start / bell open the menus, full toggles full screen, sleep, make, visits.
            "desk" if phase == "app" => {
                let d = ui.global::<crate::DeskStore>();
                match v.as_str() {
                    "start" => d.set_start_open(!d.get_start_open()),
                    "bell" => d.set_bell_open(!d.get_bell_open()),
                    "full" => d.invoke_set_full(!d.get_full()),
                    "sleep" => d.invoke_sleep(),
                    "make" => d.invoke_make(),
                    // The sheet itself, even when the desk can't work today (to look at it).
                    "make!" => d.set_making(true),
                    "visits" => d.invoke_toggle_visits(),
                    "list" => d.set_list_view(!d.get_list_view()),
                    app => d.invoke_open_app(app.into()),
                }
                true
            }
            // item=<id> opens one of Pip's things in its own window, maximised; act=<id>|<action>
            // taps something in a structured one (desk_items actions: pick:1, next, flip:3, …);
            // close=<id> closes its window.
            "item" if phase == "app" => {
                let d = ui.global::<crate::DeskStore>();
                d.invoke_open_item(v.as_str().into());
                let wid = format!("item:{v}");
                if !d.get_windows().iter().any(|w| w.id == wid.as_str() && w.state == "max") {
                    d.invoke_toggle_max(wid.into());
                }
                true
            }
            "act" if phase == "app" => {
                if let Some((id, a)) = v.split_once('|') {
                    ui.global::<crate::DeskStore>().invoke_item_act(format!("item:{id}").into(), a.into());
                }
                true
            }
            "close" if phase == "app" => {
                ui.global::<crate::DeskStore>().invoke_close_win(format!("item:{v}").into());
                true
            }
            // profile=<tab> opens Pip's profile panel (desk, today, scheduled, who); profile=0 closes it.
            "profile" if phase == "app" => {
                if v == "0" {
                    ui.global::<ShellStore>().set_profile_open(false);
                } else {
                    ui.global::<ShellStore>().invoke_open_profile(v.as_str().into());
                }
                true
            }
            // Pip's first run: next=<n> presses Next n times.
            "next" if phase == "meet" => {
                for _ in 0..v.parse::<u32>().unwrap_or(1) {
                    ui.global::<crate::MeetStore>().invoke_next();
                }
                true
            }
            "help" if phase == "app" => {
                ui.global::<HelpStore>().set_open(v == "1");
                true
            }
            // Kith Parent: pnotify=1 flips "Just so you know" (an unsaved change); psave=1 saves;
            // pconn=<n> opens connector n's settings; pchat=<words> sends a test chat;
            // pskill=new opens a new skill; pconfirm=1|0 answers the confirm sheet.
            "pnotify" if phase == "app" => {
                let ps = ui.global::<crate::ParentStore>();
                let mut f = ps.get_form();
                f.notify_fyi = !f.notify_fyi;
                ps.set_form(f);
                ps.invoke_touched();
                true
            }
            "psave" if phase == "app" => {
                ui.global::<crate::ParentStore>().invoke_save();
                true
            }
            "pconn" if phase == "app" => {
                ui.global::<crate::ParentStore>().invoke_conn_bool(v.parse().unwrap_or(0), "open".into(), true);
                true
            }
            "pchat" if phase == "app" => {
                ui.global::<crate::ParentStore>().invoke_test_send(v.as_str().into());
                true
            }
            // pjump=set-photos|set-quiet scrolls the overview or settings to that card;
            // pphoto=test runs the photo checker test.
            "pjump" if phase == "app" => {
                let ps = ui.global::<crate::ParentStore>();
                ps.set_jump(v.as_str().into());
                ps.set_jump_tick(ps.get_jump_tick() + 1);
                true
            }
            "pphoto" if phase == "app" => {
                ui.global::<crate::ParentStore>().invoke_photo_test();
                true
            }
            "pskill" if phase == "app" => {
                ui.global::<crate::ParentStore>().invoke_skill_new();
                true
            }
            "pconfirm" if phase == "app" => {
                let ps = ui.global::<crate::ParentStore>();
                if v == "1" { ps.invoke_confirm_yes() } else { ps.invoke_confirm_no() }
                true
            }
            "threads" if phase == "app" => {
                ui.global::<ChatStore>().set_show_threads(v == "1");
                ui.global::<ChatStore>().invoke_refresh_threads();
                true
            }
            // study=<tab>; lang=cards:es | kana:hiragana | settings:es | add; story=<id>; flip=study|lang
            "study" if phase == "app" => {
                ui.global::<crate::StudyStore>().invoke_pick_tab(v.as_str().into());
                true
            }
            "lang" if phase == "app" && ui.global::<crate::LanguagesStore>().get_loaded() => {
                let l = ui.global::<crate::LanguagesStore>();
                match v.split_once(':').unwrap_or((v.as_str(), "")) {
                    ("cards", x) => l.invoke_open_cards(x.into()),
                    ("kana", x) => l.invoke_open_kana(x.into()),
                    ("settings", x) => l.invoke_open_settings(x.into()),
                    ("step", x) => l.invoke_set_step(x.into()),
                    _ => l.invoke_open_add(),
                }
                true
            }
            // art=<tab>; oc=<character id>|new|list; ocTab=<maker tab>; world=web|map|timeline
            "art" if phase == "app" => {
                ui.global::<crate::ArtStore>().set_tab(v.as_str().into());
                true
            }
            "oc" if phase == "app" && ui.global::<crate::OcStore>().get_loaded() => {
                let o = ui.global::<crate::OcStore>();
                match v.as_str() {
                    "new" => o.invoke_open_new(),
                    "list" => o.invoke_back(),
                    id => o.invoke_open(id.parse().unwrap_or(0)),
                }
                true
            }
            "ocTab" if phase == "app" => {
                ui.global::<crate::OcStore>().invoke_pick_tab(v.as_str().into());
                true
            }
            // ocEdit=<field>:<value>; ocSave=1
            "ocEdit" if phase == "app" => {
                let (f, val) = v.split_once(':').unwrap_or((v.as_str(), ""));
                ui.global::<crate::OcStore>().invoke_edited(f.into(), val.into());
                true
            }
            // ocState=1 prints what the sheet tab has loaded, for checking from a script.
            "ocState" if phase == "app" => {
                let o = ui.global::<crate::OcStore>();
                eprintln!("[kith] oc: moodboard={} versions={} status={:?}", o.get_has_moodboard(), o.get_versions().row_count(), o.get_status());
                true
            }
            "ocSave" if phase == "app" => {
                ui.global::<crate::OcStore>().invoke_save();
                true
            }
            "world" if phase == "app" => {
                ui.global::<crate::OcStore>().set_world_tab(v.as_str().into());
                true
            }
            // The OC worlds: ocWorld=<id>, ocUnsorted=1, ocSort=1, ocTree=<character id>;
            // the map: mapTool=<tool>, mapPanel=<panel>, mapTap=<x>,<y> (0–1 across the map).
            "ocWorld" if phase == "app" && ui.global::<crate::OcStore>().get_loaded() => {
                ui.global::<crate::OcStore>().invoke_open_world(v.parse().unwrap_or(0));
                true
            }
            "ocScroll" if phase == "app" => {
                ui.global::<crate::OcStore>().set_scroll_y(-v.parse::<f32>().unwrap_or(0.0));
                true
            }
            "ocUnsorted" if phase == "app" => {
                ui.global::<crate::OcStore>().invoke_open_unsorted();
                true
            }
            "ocSort" if phase == "app" => {
                ui.global::<crate::OcStore>().invoke_sort_open();
                true
            }
            "ocTree" if phase == "app" => {
                ui.global::<crate::OcStore>().invoke_tree_pick_root(v.parse().unwrap_or(0));
                true
            }
            "mapTool" if phase == "app" => {
                ui.global::<crate::OcStore>().invoke_m_pick_tool(v.as_str().into());
                true
            }
            "mapPanel" if phase == "app" => {
                ui.global::<crate::OcStore>().invoke_m_toggle_panel(v.as_str().into());
                true
            }
            "mapTap" if phase == "app" => {
                let (x, y) = v.split_once(',').unwrap_or(("0.5", "0.5"));
                let (x, y): (f32, f32) = (x.parse().unwrap_or(0.5), y.parse().unwrap_or(0.5));
                let o = ui.global::<crate::OcStore>();
                o.invoke_m_down(x * 700.0, y * 490.0, 700.0, 490.0);
                o.invoke_m_up(x * 700.0, y * 490.0);
                true
            }
            "story" if phase == "app" => {
                ui.global::<crate::StoriesStore>().invoke_open(v.parse().unwrap_or(0));
                true
            }
            "flip" if phase == "app" => {
                if v == "lang" {
                    ui.global::<crate::LanguagesStore>().invoke_flip();
                } else {
                    ui.global::<crate::StudyStore>().invoke_flip();
                }
                true
            }
            // Chat: type into the box without sending (slash=/he shows the menu), run a built-in
            // (cmd=help), open the share menu (attach=1), open a side chat (thread=<id>), "Ask Pip"
            // with a context (ask=study), Grown-up?'s message form (helpmsg=1).
            "slash" if phase == "app" && ui.global::<ChatStore>().get_loaded() => {
                ui.global::<ChatStore>().set_draft(v.as_str().into());
                ui.global::<ChatStore>().invoke_edited(v.as_str().into());
                true
            }
            "cmd" if phase == "app" && ui.global::<ChatStore>().get_loaded() => {
                ui.global::<ChatStore>().invoke_send(format!("/{v}").into());
                true
            }
            "attach" if phase == "app" => {
                ui.global::<ChatStore>().set_attach_open(v == "1");
                true
            }
            "thread" if phase == "app" => {
                ui.global::<ChatStore>().invoke_pick_thread(v.parse().unwrap_or(1));
                true
            }
            "ask" if phase == "app" => {
                crate::features::chat::dev_ask(&ui, &v);
                true
            }
            "share" if phase == "app" => {
                crate::features::chat::dev_share(&ui, &v);
                true
            }
            // remark=<words> shows a little comment as if the server said it; remark=tap answers it.
            "remark" if phase == "app" => {
                if v == "tap" {
                    ui.global::<crate::RemarkStore>().invoke_answer();
                } else {
                    crate::features::remarks::dev_show(&ui, &v);
                }
                true
            }
            "helpmsg" if phase == "app" => {
                ui.global::<HelpStore>().set_open(true);
                ui.global::<HelpStore>().set_stage("write".into());
                true
            }
            _ => false,
        };
        if done {
            eprintln!("[kith] dev drive: {k} done");
            steps.borrow_mut().pop();
            *tick.borrow_mut() = 0;
        }
    });
    // Keep the timer for the life of the app.
    std::mem::forget(t);
}
