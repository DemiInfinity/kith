//! Showing Pip a document or a photo (Chat.tsx's share menu, lib/upload.ts): the "+" menu, the
//! Mac's open panel, a file dropped on the window, and the chip above the composer.
//!
//! A document Kith can read on this Mac (PDF, Word, RTF, OpenDocument, web page, text, Markdown,
//! CSV) is read here, as the Mac app did, and only its words go with her next message. Anything
//! else goes to POST /api/uploads, which decides from the bytes: a document it can read comes back
//! as words; a photo only gets through when the home server has a child-safety photo check (the
//! "A photo" option is only live when me.uploads.images says so), and a photo the check flags is
//! refused and told to the grown-up, which shows here as the worry sheet.

use super::error;
use crate::runtime::Ctx;
use crate::services::files::{self, DOC_KINDS};
use crate::{AppWindow, ChatStore};
use kith_core::api;
use kith_core::api::chat::Uploaded;
use kith_core::chat::parts;
use kith_core::types::Me;
use slint::ComponentHandle;
use std::cell::RefCell;
use std::path::{Path, PathBuf};

/// Something shared with the next message.
#[derive(Clone, Debug, PartialEq)]
pub enum Attachment {
    Document { name: String, text: String, truncated: bool },
    Image { id: String, name: String },
}

impl Attachment {
    pub fn is_image(&self) -> bool {
        matches!(self, Attachment::Image { .. })
    }
    pub fn name(&self) -> &str {
        match self {
            Attachment::Document { name, .. } | Attachment::Image { name, .. } => name,
        }
    }
}

thread_local! {
    static FILE: RefCell<Option<Attachment>> = const { RefCell::new(None) };
    /// The file on its way (its name), and which try it is (Stop makes the answer ignored).
    static UPLOADING: RefCell<Option<String>> = const { RefCell::new(None) };
    static TRY: RefCell<u64> = const { RefCell::new(0) };
    static IMAGES: RefCell<(bool, String)> = const { RefCell::new((false, String::new())) };
}

pub fn attachment() -> Option<Attachment> {
    FILE.with(|f| f.borrow().clone())
}

pub fn uploading() -> bool {
    UPLOADING.with(|u| u.borrow().is_some())
}

pub fn set(ui: &AppWindow, a: Option<Attachment>) {
    FILE.with(|f| *f.borrow_mut() = a);
    super::render(ui);
}

pub fn clear(ui: &AppWindow) {
    TRY.with(|t| *t.borrow_mut() += 1);
    UPLOADING.with(|u| *u.borrow_mut() = None);
    FILE.with(|f| *f.borrow_mut() = None);
    ui.global::<ChatStore>().set_attach_open(false);
}

pub fn render(ui: &AppWindow) {
    let cs = ui.global::<ChatStore>();
    let f = attachment();
    cs.set_file_name(f.as_ref().map(|a| a.name().to_string()).unwrap_or_default().into());
    cs.set_file_image(f.as_ref().is_some_and(Attachment::is_image));
    cs.set_file_truncated(matches!(f, Some(Attachment::Document { truncated: true, .. })));
    cs.set_uploading(UPLOADING.with(|u| u.borrow().clone()).unwrap_or_default().into());
}

pub fn signed_in(ui: &AppWindow, me: &Me) {
    let on = me.uploads.as_ref().is_some_and(|u| u.images);
    let reason = me.uploads.as_ref().map(|u| u.images_reason.clone()).filter(|r| !r.is_empty()).unwrap_or_else(|| "Photos aren’t switched on yet.".into());
    IMAGES.with(|i| *i.borrow_mut() = (on, reason.clone()));
    let cs = ui.global::<ChatStore>();
    cs.set_images_on(on);
    cs.set_images_reason(reason.into());
    clear(ui);
}

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let cs = ui.global::<ChatStore>();
    let c = ctx.clone();
    cs.on_pick_document(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        ui.global::<ChatStore>().set_attach_open(false);
        if let Some(p) = c.services.files.pick_document() {
            add_file(&ui, &c, &p);
        }
    });
    let c = ctx.clone();
    cs.on_pick_photo(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        ui.global::<ChatStore>().set_attach_open(false);
        let (on, reason) = IMAGES.with(|i| i.borrow().clone());
        if !on {
            error(&ui, &reason);
            return;
        }
        if let Some(p) = c.services.files.pick_photo() {
            add_file(&ui, &c, &p);
        }
    });
    let w = ui.as_weak();
    cs.on_remove_file(move || {
        if let Some(ui) = w.upgrade() {
            set(&ui, None);
        }
    });
    let w = ui.as_weak();
    cs.on_stop_upload(move || {
        TRY.with(|t| *t.borrow_mut() += 1);
        UPLOADING.with(|u| *u.borrow_mut() = None);
        if let Some(ui) = w.upgrade() {
            render(&ui);
            super::render(&ui);
        }
    });
    wire_drop(ui, ctx);
}

/// A file held over the window and dropped (winit's file drop events): on the chat, it's shared.
fn wire_drop(ui: &AppWindow, ctx: &Ctx) {
    use slint::winit_030::winit::event::WindowEvent;
    use slint::winit_030::{EventResult, WinitWindowAccessor};
    let c = ctx.clone();
    ui.window().on_winit_window_event(move |_w, ev| {
        let Some(ui) = c.ui.upgrade() else { return EventResult::Propagate };
        let on_chat = ui.global::<crate::ShellStore>().get_section() == "chat" && ui.global::<crate::ShellStore>().get_phase() == "app";
        match ev {
            WindowEvent::HoveredFile(_) if on_chat => ui.global::<ChatStore>().set_dragging(true),
            WindowEvent::HoveredFileCancelled => ui.global::<ChatStore>().set_dragging(false),
            WindowEvent::DroppedFile(p) => {
                ui.global::<ChatStore>().set_dragging(false);
                if on_chat {
                    let p = p.clone();
                    let c2 = c.clone();
                    // After winit is done with the event.
                    slint::Timer::single_shot(std::time::Duration::from_millis(0), move || {
                        if let Some(ui) = c2.ui.upgrade() {
                            add_file(&ui, &c2, &p);
                        }
                    });
                }
            }
            _ => {}
        }
        EventResult::Propagate
    });
}

/// A picked or dropped file: checked, then read here or sent to the server.
pub fn add_file(ui: &AppWindow, ctx: &Ctx, path: &Path) {
    let cs = ui.global::<ChatStore>();
    cs.set_attach_open(false);
    let name = files::file_name(path);
    let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let (on, reason) = IMAGES.with(|i| i.borrow().clone());
    if let Some(why) = parts::preflight(&name, size, on, &reason) {
        error(ui, &why);
        return;
    }
    let my_try = TRY.with(|t| {
        *t.borrow_mut() += 1;
        *t.borrow()
    });
    UPLOADING.with(|u| *u.borrow_mut() = Some(name.clone()));
    super::STATE.with(|s| s.borrow_mut().error = None);
    super::render(ui);
    let path: PathBuf = path.to_path_buf();
    let done = move |ui: &AppWindow, r: Result<Attachment, kith_core::ApiError>| {
        if TRY.with(|t| *t.borrow()) != my_try {
            return; // stopped, or another file since
        }
        UPLOADING.with(|u| *u.borrow_mut() = None);
        match r {
            Ok(a) => set(ui, Some(a)),
            Err(e) => {
                if let Some(told) = &e.told {
                    crate::features::help::open_told(ui, told);
                    super::render(ui);
                } else {
                    error(ui, &e.message);
                }
            }
        }
    };
    if DOC_KINDS.contains(&files::ext(&path).as_str()) {
        ctx.background(move || files::read_document(&path), move |ui, _ctx, r| {
            done(ui, r.map(|d| Attachment::Document { name: d.name, text: d.text, truncated: d.truncated }).map_err(|e| kith_core::ApiError::new(e, 0, None)))
        });
    } else {
        ctx.api(
            move |c| {
                let bytes = std::fs::read(&path).map_err(|_| kith_core::ApiError::new("Couldn't open that file.", 0, None))?;
                api::chat::upload(c, &bytes, &name)
            },
            move |ui, _ctx, r| {
                done(
                    ui,
                    r.map(|u| match u {
                        Uploaded::Document { name, text, truncated } => Attachment::Document { name, text, truncated },
                        Uploaded::Image { id, name } => Attachment::Image { id, name },
                    }),
                )
            },
        );
    }
}
