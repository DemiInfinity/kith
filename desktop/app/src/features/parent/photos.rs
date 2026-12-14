//! Kith Parent › Overview › Photos in chat (client/src/screens/ParentPhotos.tsx), and the
//! read-only "Little comments while she creates" line in Settings › Quiet hours (Parent.tsx
//! RemarkStatusLine). Screen: ui/screens/parent-photos.slint.
//!
//! The photos waiting for the grown-up's OK come from the server's memory as `data:image/jpeg`
//! addresses; they're decoded here (JPEG only) and never fetched from anywhere else. Decoded
//! pictures are kept by id so the 30-second poll doesn't decode them again.

use super::{child, clock, model, pip, ss, st};
use crate::runtime::Ctx;
use crate::{AppWindow, PCheckItem, PPhotoItem, ParentStore};
use kith_core::api::parent as p;
use slint::{ComponentHandle, Image, Rgb8Pixel, SharedPixelBuffer};
use std::cell::RefCell;
use std::collections::HashMap;

#[derive(Default)]
struct Photos {
    view: Option<p::PhotosView>,
    pics: HashMap<String, Option<(Image, f32)>>,
}

thread_local! {
    static PH: RefCell<Photos> = RefCell::new(Photos::default());
}

fn now_ms() -> f64 {
    chrono::Local::now().timestamp_millis() as f64
}

fn decode(data_url: &str) -> Option<(Image, f32)> {
    let jpeg = p::photo_jpeg(data_url)?;
    let (w, h, px) = kith_core::desk_stream::decode_jpeg(&jpeg)?;
    let buf = SharedPixelBuffer::<Rgb8Pixel>::clone_from_slice(&px, w, h);
    Some((Image::from_rgb8(buf), w as f32 / h as f32))
}

/// Fresh state on sign-in.
pub fn reset(ui: &AppWindow) {
    PH.with(|x| *x.borrow_mut() = Photos::default());
    let ps = ui.global::<ParentStore>();
    ps.set_photos_loaded(false);
    ps.set_photo_cap("".into());
    ps.set_photo_test_msg("".into());
    ps.set_photo_testing(false);
    ps.set_photo_error("".into());
    ps.set_remark(slint::StyledText::from_plain_text(""));
    ps.set_remark_plain("".into());
}

pub fn load(ctx: &Ctx) {
    ctx.api(p::photos, |ui, _, r| {
        if let Ok(v) = r {
            let ps = ui.global::<ParentStore>();
            if ps.get_photo_cap().is_empty() {
                ps.set_photo_cap(ss(v.status.daily_cap.to_string()));
            }
            PH.with(|x| {
                let mut x = x.borrow_mut();
                x.pics.retain(|id, _| v.waiting.iter().any(|w| &w.id == id));
                for w in &v.waiting {
                    x.pics.entry(w.id.clone()).or_insert_with(|| decode(&w.image));
                }
                x.view = Some(v);
            });
            render(ui);
        }
    });
}

pub fn render(ui: &AppWindow) {
    let ps = ui.global::<ParentStore>();
    let (who, companion) = st(|s| (child(s), pip(s)));
    PH.with(|x| {
        let x = x.borrow();
        let Some(v) = &x.view else { return };
        let s = &v.status;
        ps.set_photos_today(ss(format!("{} of {} today", s.today, s.daily_cap)));
        ps.set_photo_lines(model(p::photo_lines(s, &companion).into_iter().map(|(ok, l, d)| PCheckItem { ok, label: ss(l), detail: ss(d) }).collect()));
        let now = now_ms();
        ps.set_photos_waiting(model(
            v.waiting
                .iter()
                .map(|w| {
                    let pic = x.pics.get(&w.id).cloned().flatten();
                    PPhotoItem {
                        id: ss(&w.id),
                        name: ss(&w.name),
                        line: ss(format!(
                            "Sent at {}. It passed the photo checker and Claude’s check. It’s only in the server’s memory, and is deleted {} if you don’t decide.",
                            clock(w.at),
                            p::until_words(w.expires_at, now)
                        )),
                        has_image: pic.is_some(),
                        ratio: pic.as_ref().map(|p| p.1).unwrap_or(1.0),
                        image: pic.map(|p| p.0).unwrap_or_default(),
                        alt: ss(format!("The photo {who} shared: {}", w.name)),
                    }
                })
                .collect(),
        ));
        ps.set_photo_configured(s.checker.configured);
        ps.set_photo_approval(s.approval);
        ps.set_photo_cap_ok(p::cap_ok(&ps.get_photo_cap(), s.daily_cap));
        ps.set_photos_loaded(true);
    });
}

fn act(ctx: &Ctx, job: impl FnOnce(&kith_core::Client) -> kith_core::http::Result<serde_json::Value> + Send + 'static) {
    if let Some(ui) = ctx.ui.upgrade() {
        ui.global::<ParentStore>().set_photo_error("".into());
    }
    ctx.api(job, |ui, ctx, r| {
        if let Err(e) = r {
            ui.global::<ParentStore>().set_photo_error(ss(e.message));
        }
        load(ctx);
    });
}

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let ps = ui.global::<ParentStore>();
    let c = ctx.clone();
    ps.on_photo_decide(move |id, approve| {
        let id = id.to_string();
        act(&c, move |cl| p::photo_decide(cl, &id, approve));
    });
    let c = ctx.clone();
    ps.on_photo_approval_set(move |on| act(&c, move |cl| p::save_photos(cl, Some(on), None)));
    let c = ctx.clone();
    ps.on_photo_cap_edited(move |_| {
        if let Some(ui) = c.ui.upgrade() {
            render(&ui);
        }
    });
    let c = ctx.clone();
    ps.on_photo_cap_save(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let Ok(n) = ui.global::<ParentStore>().get_photo_cap().parse::<i64>() else { return };
        act(&c, move |cl| p::save_photos(cl, None, Some(n)));
    });
    let c = ctx.clone();
    ps.on_photo_test(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let ps = ui.global::<ParentStore>();
        ps.set_photo_testing(true);
        ps.set_photo_test_msg("Checking a harmless sample picture…".into());
        c.api(p::photo_test, |ui, _, r| {
            let t = r.unwrap_or_else(|e| p::PhotoTest { ok: false, outcome: "error".into(), reason: Some(e.message), ..Default::default() });
            let ps = ui.global::<ParentStore>();
            ps.set_photo_testing(false);
            ps.set_photo_test_msg(ss(p::photo_test_words(&t)));
        });
    });
}

/// Markdown's special characters, escaped so a name can't style the line.
fn esc(s: &str) -> String {
    s.chars().fold(String::new(), |mut o, ch| {
        if "\\`*_[]<>#!~".contains(ch) {
            o.push('\\');
        }
        o.push(ch);
        o
    })
}

/// The little-comments line (loaded once each time Settings opens, as the web's).
pub fn load_remarks(ctx: &Ctx) {
    ctx.api(p::remark_status, |ui, _, r| {
        let Ok(r) = r else { return };
        let (who, companion) = st(|s| (child(s), pip(s)));
        let (bold, rest) = p::remark_line(&r, &who, &companion);
        let plain = format!("{bold} {rest}");
        let ps = ui.global::<ParentStore>();
        ps.set_remark(crate::md::styled(&format!("**{}** {}", esc(&bold), esc(&rest)), &plain));
        ps.set_remark_plain(ss(rest));
    });
}
