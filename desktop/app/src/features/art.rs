//! Art (client/src/screens/Art.tsx): today's challenge, "Show Pip your work" (described in chat:
//! photos of artwork stay off until the home server has an image safety check, and the server says
//! why), the sketchbook (removing waits six seconds with Undo), the mood board (tap to unpin), and
//! "Talk art with Pip" (the main chat in art mode, coursework rules when she says so).
//! Screen: ui/screens/art.slint. Routes: kith-core api::art.

use crate::runtime::Ctx;
use crate::{AppWindow, ArtStore, MoodPin, SketchItem};
use kith_core::api::art::{self as api, ArtView, NewSketch};
use slint::{ComponentHandle, ModelRc, VecModel};
use std::cell::RefCell;
use std::time::Duration;

#[derive(Default)]
struct State {
    view: Option<ArtView>,
    /// A sketchbook entry waiting to be removed (id, title) and its timer.
    removing: Option<(i64, String)>,
    timer: Option<slint::Timer>,
    /// The mood-board pin she asked to unpin.
    unpin: Option<i64>,
}

thread_local! {
    static S: RefCell<State> = RefCell::new(State::default());
}

fn with<R>(f: impl FnOnce(&mut State) -> R) -> R {
    S.with(|s| f(&mut s.borrow_mut()))
}

/// "#D9A3E0" as a colour (transparent if it isn't one yet).
pub fn colour_of(s: &str) -> slint::Color {
    api::hex_colour(s)
        .and_then(|h| u32::from_str_radix(&h[1..], 16).ok())
        .map(|n| slint::Color::from_rgb_u8((n >> 16) as u8, (n >> 8) as u8, n as u8))
        .unwrap_or(slint::Color::from_argb_u8(0, 0, 0, 0))
}

/// 1 November 2026 as the web's en-GB toLocaleDateString writes it: 01/11/2026.
fn date_of(ms: f64) -> String {
    use chrono::TimeZone;
    chrono::Local.timestamp_millis_opt(ms as i64).single().map(|d| d.format("%d/%m/%Y").to_string()).unwrap_or_default()
}

fn render(ui: &AppWindow) {
    let st = ui.global::<ArtStore>();
    with(|s| {
        let Some(v) = &s.view else { return };
        st.set_challenge(v.challenge.as_str().into());
        st.set_upload_reason(v.uploads.reason.as_str().into());
        let hidden = s.removing.as_ref().map(|r| r.0);
        let items: Vec<SketchItem> = v
            .sketchbook
            .iter()
            .filter(|x| Some(x.id) != hidden)
            .map(|x| SketchItem { id: x.id as i32, title: x.title.as_str().into(), date: date_of(x.ts).into(), line: api::sketch_line(x).into(), notes: x.notes.as_str().into() })
            .collect();
        st.set_sketches(ModelRc::new(VecModel::from(items)));
        let pins: Vec<MoodPin> = v.mood.iter().map(|m| MoodPin { id: m.id as i32, kind: m.kind.as_str().into(), value: m.value.as_str().into(), colour: colour_of(&m.value) }).collect();
        st.set_pins(ModelRc::new(VecModel::from(pins)));
        st.set_removing(s.removing.as_ref().map(|r| r.1.as_str()).unwrap_or("").into());
        st.set_loaded(true);
    });
}

fn load(ctx: &Ctx) {
    ctx.api(api::view, |ui, _ctx, r| {
        if let Ok(v) = r {
            with(|s| s.view = Some(v));
            render(ui);
        }
    });
}

/// The web's `action(…, "what")`: a failure becomes a toast ("Couldn’t add it. …").
fn failed(ui: &AppWindow, what: &str, e: &kith_core::http::ApiError) {
    if let Some(t) = &e.told {
        crate::features::help::open_told(ui, t);
        return;
    }
    crate::features::shell::toast(ui, &format!("Couldn’t {what}. {}", e.message), true);
}

fn really_remove(ctx: &Ctx, id: i64) {
    with(|s| {
        if s.removing.as_ref().is_some_and(|r| r.0 == id) {
            s.removing = None;
            s.timer = None;
        }
    });
    ctx.api(move |c| api::remove_sketch(c, id), |ui, ctx, r| {
        if let Err(e) = r {
            failed(ui, "remove it", &e);
        }
        render(ui);
        load(ctx);
    });
}

fn open_chat(ui: &AppWindow, ctx: &Ctx, coursework: bool) {
    let label = if coursework { "Art · coursework" } else { "Art" };
    if let Some(c) = kith_core::chat::ChatContext::ask("art", None, coursework, label) {
        crate::features::chat::ask(ui, ctx, c);
    }
}

/// Connects this area's store callbacks (once, at start-up).
pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let st = ui.global::<ArtStore>();
    st.on_tlen(|s| s.trim().chars().count() as i32);
    st.on_swatch(|s| colour_of(&s));
    let c = ctx.clone();
    st.on_shown(move || load(&c));
    let c = ctx.clone();
    st.on_describe(move || {
        if let Some(ui) = c.ui.upgrade() {
            open_chat(&ui, &c, false);
        }
    });
    let c = ctx.clone();
    st.on_talk(move || {
        if let Some(ui) = c.ui.upgrade() {
            let cw = ui.global::<ArtStore>().get_coursework();
            open_chat(&ui, &c, cw);
        }
    });
    let c = ctx.clone();
    st.on_go_oc(move || {
        if let Some(ui) = c.ui.upgrade() {
            crate::features::shell::navigate(&ui, &c, "oc");
        }
    });

    let c = ctx.clone();
    st.on_add_sketch(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let st = ui.global::<ArtStore>();
        let s = NewSketch {
            title: st.get_title().to_string(),
            medium: st.get_medium().to_string(),
            minutes: st.get_minutes().trim().parse().unwrap_or(0),
            notes: st.get_notes().to_string(),
            for_coursework: st.get_for_coursework(),
        };
        c.api(move |cl| api::add_sketch(cl, &s), |ui, ctx, r| match r {
            Ok(_) => {
                crate::features::remarks::report("art", kith_core::remarks::RemarkEvent::new("art.piece"));
                let st = ui.global::<ArtStore>();
                st.set_title("".into());
                st.set_medium("".into());
                st.set_minutes("20".into());
                st.set_notes("".into());
                st.set_for_coursework(false);
                load(ctx);
            }
            Err(e) => failed(ui, "add it", &e),
        });
    });
    let c = ctx.clone();
    st.on_remove(move |id| {
        let Some(ui) = c.ui.upgrade() else { return };
        let id = id as i64;
        // One waiting already goes now.
        if let Some((prev, _)) = with(|s| s.removing.clone()) {
            really_remove(&c, prev);
        }
        let title = with(|s| s.view.as_ref().and_then(|v| v.sketchbook.iter().find(|x| x.id == id)).map(|x| x.title.clone())).unwrap_or_default();
        let t = slint::Timer::default();
        let c2 = c.clone();
        t.start(slint::TimerMode::SingleShot, Duration::from_secs(6), move || really_remove(&c2, id));
        with(|s| {
            s.removing = Some((id, title));
            s.timer = Some(t);
        });
        render(&ui);
    });
    let c = ctx.clone();
    st.on_undo(move || {
        with(|s| {
            s.removing = None;
            s.timer = None;
        });
        if let Some(ui) = c.ui.upgrade() {
            render(&ui);
        }
    });

    let c = ctx.clone();
    st.on_pick_kind(move |k| {
        if let Some(ui) = c.ui.upgrade() {
            let st = ui.global::<ArtStore>();
            st.set_value(if k == "colour" { api::DEFAULT_COLOUR.into() } else { "".into() });
            st.set_kind(k);
        }
    });
    let c = ctx.clone();
    st.on_pin(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let st = ui.global::<ArtStore>();
        let kind = st.get_kind().to_string();
        let raw = st.get_value().to_string();
        // Colours go as #RRGGBB, like the web's colour picker gives them; the server explains anything else.
        let value = if kind == "colour" { api::hex_colour(&raw).unwrap_or(raw) } else { raw };
        c.api(move |cl| api::pin(cl, &kind, &value), |ui, ctx, r| match r {
            Ok(_) => load(ctx),
            Err(e) => failed(ui, "pin it", &e),
        });
    });
    let c = ctx.clone();
    st.on_unpin(move |id| {
        with(|s| s.unpin = Some(id as i64));
        if let Some(ui) = c.ui.upgrade() {
            ui.global::<ArtStore>().set_confirm("Unpin this?".into());
        }
    });
    let c = ctx.clone();
    st.on_confirmed(move |yes| {
        let Some(ui) = c.ui.upgrade() else { return };
        ui.global::<ArtStore>().set_confirm("".into());
        let Some(id) = with(|s| s.unpin.take()) else { return };
        if yes {
            c.api(move |cl| api::unpin(cl, id), |ui, ctx, r| match r {
                Ok(_) => load(ctx),
                Err(e) => failed(ui, "unpin it", &e),
            });
        }
    });
}

/// Someone signed in (`me` says who): load what this area shows.
pub fn signed_in(ui: &AppWindow, ctx: &Ctx, me: &kith_core::types::Me) {
    let pip = if me.profile.name.is_empty() { "Pip" } else { me.profile.name.as_str() };
    let st = ui.global::<ArtStore>();
    st.set_pip_name(pip.into());
    st.set_tab("today".into());
    with(|s| *s = State::default());
    load(ctx);
}

#[cfg(test)]
mod tests {
    #[test]
    fn colours_draw_as_swatches() {
        let c = super::colour_of("#D9A3E0");
        assert_eq!((c.red(), c.green(), c.blue(), c.alpha()), (0xD9, 0xA3, 0xE0, 255));
        assert_eq!(super::colour_of("misty").alpha(), 0);
    }
}
