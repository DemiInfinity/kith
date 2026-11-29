//! The title bar, embedded in the app on macOS (as the web app's desktop layout looks: no grey
//! title strip, the plum sidebar and Kith's own top bar run to the top of the window).
//!
//! - The window has a full-size content view, a transparent title bar and no title (set when the
//!   window is made: `window_attributes`).
//! - The traffic lights sit over the sidebar, centred on the same line as Kith's 58px top bar; the
//!   sidebar leaves `TRAFFIC_LIGHTS_WIDTH` for them. macOS puts them back after a resize or a trip
//!   to full screen, so they're placed again on every resize.
//! - In full screen macOS hides them (they come with the menu bar), so the space collapses
//!   (ShellStore.fullscreen).
//! - Kith's top bar and the sidebar's top strip are the drag area: pressing there starts a native
//!   window drag; a double-click does what System Settings › Desktop & Dock › "Double-click a
//!   window's title bar to" says (zoom by default, minimise, or nothing). Buttons in the bar still
//!   work as buttons.

use crate::runtime::Ctx;
use crate::{AppWindow, ShellStore};
use slint::ComponentHandle;
use std::cell::Cell;
use std::time::{Duration, Instant};

/// The height of Kith's top bar, which the traffic lights are centred on.
pub const BAR_HEIGHT: f64 = 58.0;
/// Kith Parent's header (screens/parent.slint) is taller than the child's top bar.
pub const PARENT_BAR_HEIGHT: f64 = 85.0;
/// From the window's left edge to the close button (the same as the space above and below it).
pub const LIGHTS_LEFT: f64 = 20.0;
/// What the sidebar leaves free for the three buttons (shown in ShellStore.titlebar-inset).
pub const TRAFFIC_LIGHTS_WIDTH: f64 = 84.0;

/// What a double-click on the title bar does (macOS's AppleActionOnDoubleClick).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DoubleClick {
    Zoom,
    Minimise,
    Nothing,
}

/// Reads the setting: "Maximize" (the default), "Minimize" or "None". Older Macs used
/// AppleMiniaturizeOnDoubleClick instead.
pub fn parse_double_click(action: Option<&str>, miniaturize_legacy: Option<&str>) -> DoubleClick {
    match action.map(str::trim) {
        Some("Minimize") => DoubleClick::Minimise,
        Some("None") => DoubleClick::Nothing,
        Some(_) => DoubleClick::Zoom,
        None if miniaturize_legacy.map(str::trim) == Some("1") => DoubleClick::Minimise,
        None => DoubleClick::Zoom,
    }
}

fn read_default(key: &str) -> Option<String> {
    let out = std::process::Command::new("/usr/bin/defaults").args(["read", "-g", key]).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

pub fn double_click_action() -> DoubleClick {
    parse_double_click(read_default("AppleActionOnDoubleClick").as_deref(), read_default("AppleMiniaturizeOnDoubleClick").as_deref())
}

/// Whether a press is the second of a double-click (same place, quickly enough).
pub fn is_double(last: Option<(Instant, f32, f32)>, now: Instant, x: f32, y: f32, interval: Duration) -> bool {
    match last {
        Some((t, lx, ly)) => now.duration_since(t) <= interval && (lx - x).abs() <= 4.0 && (ly - y).abs() <= 4.0,
        None => false,
    }
}

/// The window attributes for an embedded title bar (used by main.rs's backend hook).
#[cfg(target_os = "macos")]
pub fn window_attributes(a: slint::winit_030::winit::window::WindowAttributes) -> slint::winit_030::winit::window::WindowAttributes {
    use slint::winit_030::winit::platform::macos::WindowAttributesExtMacOS;
    a.with_titlebar_transparent(true).with_fullsize_content_view(true).with_title_hidden(true)
}

thread_local! {
    static LAST_PRESS: Cell<Option<(Instant, f32, f32)>> = const { Cell::new(None) };
    static ACTION: Cell<Option<DoubleClick>> = const { Cell::new(None) };
}

pub fn wire(ui: &AppWindow, _ctx: &Ctx) {
    let s = ui.global::<ShellStore>();
    s.set_titlebar_inset(if cfg!(target_os = "macos") { TRAFFIC_LIGHTS_WIDTH as f32 } else { 0.0 });
    let w = ui.as_weak();
    s.on_titlebar_pressed(move |x, y| {
        if let Some(ui) = w.upgrade() {
            pressed(&ui, x, y);
        }
    });
    #[cfg(target_os = "macos")]
    {
        use slint::winit_030::winit::event::WindowEvent;
        let w = ui.as_weak();
        crate::window_events::add(move |_win, ev| {
            if matches!(ev, WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } | WindowEvent::Focused(_))
                && let Some(ui) = w.upgrade()
            {
                follow(&ui);
            }
        });
        // The window exists once the event loop runs.
        let w = ui.as_weak();
        slint::Timer::single_shot(Duration::from_millis(30), move || {
            if let Some(ui) = w.upgrade() {
                follow(&ui);
            }
        });
    }
}

/// Places the traffic lights again (after sign-in: Kith Parent's header is taller).
pub fn refresh(ui: &AppWindow) {
    #[cfg(target_os = "macos")]
    follow(ui);
    #[cfg(not(target_os = "macos"))]
    let _ = ui;
}

/// The header the traffic lights line up with: Kith's top bar, or Kith Parent's taller header.
pub fn bar_height(role: &str) -> f64 {
    if role == "parent" { PARENT_BAR_HEIGHT } else { BAR_HEIGHT }
}

/// Places the traffic lights, and collapses their space in full screen.
#[cfg(target_os = "macos")]
fn follow(ui: &AppWindow) {
    use slint::winit_030::WinitWindowAccessor;
    let full = ui.window().with_winit_window(|w| w.fullscreen().is_some()).unwrap_or(false);
    let s = ui.global::<ShellStore>();
    if s.get_fullscreen() != full {
        s.set_fullscreen(full);
    }
    if !full {
        let bar = bar_height(&s.get_role());
        ui.window().with_winit_window(|w| mac::place_traffic_lights(w, LIGHTS_LEFT, bar));
    }
}

fn pressed(ui: &AppWindow, x: f32, y: f32) {
    let now = Instant::now();
    let interval = double_click_interval();
    let last = LAST_PRESS.with(|l| l.get());
    if is_double(last, now, x, y, interval) {
        LAST_PRESS.with(|l| l.set(None));
        let action = ACTION.with(|a| {
            if a.get().is_none() {
                a.set(Some(double_click_action()));
            }
            a.get().unwrap_or(DoubleClick::Zoom)
        });
        on_double(ui, action);
    } else {
        LAST_PRESS.with(|l| l.set(Some((now, x, y))));
        drag(ui);
    }
}

fn double_click_interval() -> Duration {
    #[cfg(target_os = "macos")]
    {
        Duration::from_secs_f64(objc2_app_kit::NSEvent::doubleClickInterval().clamp(0.1, 2.0))
    }
    #[cfg(not(target_os = "macos"))]
    Duration::from_millis(500)
}

fn drag(ui: &AppWindow) {
    use slint::winit_030::WinitWindowAccessor;
    ui.window().with_winit_window(|w| {
        let _ = w.drag_window();
    });
}

fn on_double(ui: &AppWindow, action: DoubleClick) {
    use slint::winit_030::WinitWindowAccessor;
    ui.window().with_winit_window(|w| match action {
        DoubleClick::Zoom => w.set_maximized(!w.is_maximized()),
        DoubleClick::Minimise => w.set_minimized(true),
        DoubleClick::Nothing => {}
    });
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2_app_kit::{NSView, NSWindowButton};
    use objc2_foundation::NSPoint;
    use slint::winit_030::winit::raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use slint::winit_030::winit::window::Window;

    /// Moves the close, minimise and zoom buttons so they're centred on a bar `bar` points tall,
    /// `left` points in. (Tauri's "traffic light position" does the same: winit has no API for it.)
    pub fn place_traffic_lights(w: &Window, left: f64, bar: f64) {
        let Ok(h) = w.window_handle() else { return };
        let RawWindowHandle::AppKit(h) = h.as_raw() else { return };
        // SAFETY: winit's AppKit handle is a valid NSView for as long as the window lives, and we
        // are on the main thread (winit's event loop).
        let view: &NSView = unsafe { h.ns_view.cast::<NSView>().as_ref() };
        let Some(window) = view.window() else { return };
        let buttons: Vec<_> = [NSWindowButton::CloseButton, NSWindowButton::MiniaturizeButton, NSWindowButton::ZoomButton]
            .into_iter()
            .filter_map(|b| window.standardWindowButton(b))
            .collect();
        let [close, mini, _] = buttons.as_slice() else { return };
        // The buttons' own container (the title bar view) is made as tall as Kith's top bar.
        // SAFETY: plain view-hierarchy reads on the main thread.
        let Some(container) = (unsafe { close.superview() }).and_then(|v| unsafe { v.superview() }) else { return };
        let mut frame = container.frame();
        frame.size.height = bar;
        frame.origin.y = window.frame().size.height - bar;
        container.setFrame(frame);
        let step = mini.frame().origin.x - close.frame().origin.x;
        for (i, b) in buttons.iter().enumerate() {
            let f = b.frame();
            b.setFrameOrigin(NSPoint::new(left + step * i as f64, (bar - f.size.height) / 2.0));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn double_click_follows_the_macos_setting() {
        assert_eq!(parse_double_click(None, None), DoubleClick::Zoom);
        assert_eq!(parse_double_click(Some("Maximize"), None), DoubleClick::Zoom);
        assert_eq!(parse_double_click(Some("Minimize"), None), DoubleClick::Minimise);
        assert_eq!(parse_double_click(Some("None"), None), DoubleClick::Nothing);
        assert_eq!(parse_double_click(None, Some("1")), DoubleClick::Minimise);
    }

    #[test]
    fn a_double_click_is_quick_and_in_the_same_place() {
        let t = Instant::now();
        let i = Duration::from_millis(500);
        assert!(!is_double(None, t, 1.0, 1.0, i));
        assert!(is_double(Some((t, 10.0, 10.0)), t + Duration::from_millis(200), 12.0, 9.0, i));
        assert!(!is_double(Some((t, 10.0, 10.0)), t + Duration::from_millis(700), 10.0, 10.0, i));
        assert!(!is_double(Some((t, 10.0, 10.0)), t + Duration::from_millis(100), 40.0, 10.0, i));
    }
}
