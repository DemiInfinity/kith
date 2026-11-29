//! Kith for the desktop: native Rust and Slint, no web view (docs/desktop.md).
//!
//! - `ui/` the Slint screens (compiled in by build.rs), one file and one store per feature area.
//! - `features/` the Rust side of each area; `features/chat.rs` is the reference.
//! - `services/` the Mac behind traits (Keychain, notifications, the browser, …).
//! - `runtime.rs` how features call the server off the UI thread.
//! - kith-core (../core) everything that isn't drawing: the API, sign-in, Markdown, updates.

slint::include_modules!();

mod config;
#[cfg(debug_assertions)]
mod devdrive;
mod features;
mod md;
mod runtime;
mod services;
mod window_events;

use kith_core::types::AppHint;
use runtime::{Ctx, Session};
use std::sync::Arc;

/// Kith (the child's) or Kith Parent. Kith Parent will be its own build (docs/desktop.md › Kith
/// Parent); until then `KITH_APP=parent` runs this build as it, for trying things out.
fn which_app() -> AppHint {
    let parent_bundle = kith_core::install::running_bundle()
        .and_then(|b| kith_core::install::bundle_info(&b).ok())
        .is_some_and(|(id, _)| id == config::PARENT_BUNDLE_ID);
    if parent_bundle || std::env::var("KITH_APP").is_ok_and(|v| v == "parent") { AppHint::Parent } else { AppHint::Child }
}

pub fn bundle_id(app: AppHint) -> &'static str {
    if app == AppHint::Parent { config::PARENT_BUNDLE_ID } else { config::BUNDLE_ID }
}

pub fn feed_app_id(app: AppHint) -> &'static str {
    if app == AppHint::Parent { kith_core::updates::PARENT_APP_ID } else { kith_core::updates::APP_ID }
}

fn main() -> Result<(), slint::PlatformError> {
    let app = which_app();
    // The title bar is part of the app on macOS (features/titlebar.rs).
    #[cfg(target_os = "macos")]
    slint::BackendSelector::new().backend_name("winit".into()).with_winit_window_attributes_hook(features::titlebar::window_attributes).select()?;
    let ui = AppWindow::new()?;
    window_events::install(&ui);
    let services = Arc::new(services::Services::mac(bundle_id(app)));
    let ctx = Ctx { ui: ui.as_weak(), session: Arc::new(Session::default()), services, app };

    // Reduce motion: read now and every few seconds (System Settings can change it any time).
    ui.global::<Theme>().set_reduce_motion(ctx.services.desktop.reduce_motion());
    let c = ctx.clone();
    let motion = slint::Timer::default();
    motion.start(slint::TimerMode::Repeated, std::time::Duration::from_secs(5), move || {
        if let Some(ui) = c.ui.upgrade() {
            ui.global::<Theme>().set_reduce_motion(c.services.desktop.reduce_motion());
        }
    });

    features::wire(&ui, &ctx);
    features::shell::start(&ui, &ctx);
    #[cfg(debug_assertions)]
    devdrive::start(&ui);
    // Shows the window, then keeps running in the menu bar when it's closed, until Quit.
    features::mac::run(&ui)?;
    features::updates::install_on_quit(&ctx);
    Ok(())
}
