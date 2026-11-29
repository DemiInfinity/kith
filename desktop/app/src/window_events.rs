//! One place for winit's window events. Slint keeps a single winit event callback per window, so
//! every feature that wants them (dropping a file on the chat, the title bar following resizes and
//! full screen) adds a handler here instead of replacing someone else's.

use crate::AppWindow;
use slint::winit_030::winit::event::WindowEvent;
use slint::winit_030::{EventResult, WinitWindowAccessor};
use std::cell::RefCell;

type Handler = Box<dyn FnMut(&slint::Window, &WindowEvent)>;

thread_local! {
    static HANDLERS: RefCell<Vec<Handler>> = RefCell::new(Vec::new());
}

/// Registers the window's one winit callback. Call once, before the window is shown.
pub fn install(ui: &AppWindow) {
    use slint::ComponentHandle;
    ui.window().on_winit_window_event(|w, ev| {
        // Take the list out while running it, so a handler may add another without a panic.
        let mut hs = HANDLERS.with(|h| std::mem::take(&mut *h.borrow_mut()));
        for h in hs.iter_mut() {
            h(w, ev);
        }
        HANDLERS.with(|h| {
            let mut cur = h.borrow_mut();
            let added = std::mem::take(&mut *cur);
            *cur = hs;
            cur.extend(added);
        });
        EventResult::Propagate
    });
}

/// Adds a handler (runs on the UI thread, for every window event, after the ones before it).
pub fn add(f: impl FnMut(&slint::Window, &WindowEvent) + 'static) {
    HANDLERS.with(|h| h.borrow_mut().push(Box::new(f)));
}
