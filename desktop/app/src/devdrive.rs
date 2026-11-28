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
            "signin" => phase == "app",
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
            "go" if phase == "app" => {
                ui.global::<ShellStore>().invoke_navigate(v.as_str().into());
                true
            }
            "help" if phase == "app" => {
                ui.global::<HelpStore>().set_open(v == "1");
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
