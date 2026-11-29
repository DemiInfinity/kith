//! Updates from home (docs/updates.md › 7; kith-core updates.rs and install.rs), without Tauri.
//!
//! On only when the build has `KITH_UPDATE_PUBLIC_KEY`. A minute after starting, then daily
//! (wall-clock, so a Mac that slept checks when it wakes), every few minutes after a failed check,
//! and when asked. A newer build (or a rollback from the home feed) is downloaded and checked
//! (size, SHA-256, the family's minisign signature: mandatory) before "Install / Later" is shown.
//! Install swaps the app in place and starts the new one; Later keeps it, and with "install when
//! quitting" on it goes in as Kith quits.

use crate::runtime::Ctx;
use crate::{config, AppWindow, UpdateStore};
use kith_core::install;
use kith_core::updates::{self, Release};
use slint::ComponentHandle;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime};

const DAILY: Duration = Duration::from_secs(24 * 3600);
const RETRY: Duration = Duration::from_secs(5 * 60);
const FIRST: Duration = Duration::from_secs(60);

static CHECK_NOW: AtomicBool = AtomicBool::new(false);
/// A downloaded, verified update waiting for Install (or for quitting).
static PENDING: Mutex<Option<(Release, Vec<u8>)>> = Mutex::new(None);

/// Whether a check is due (the same rule as the Tauri app's updater.rs).
pub fn due(now: SystemTime, started: SystemTime, last_ok: Option<SystemTime>, last_try: Option<SystemTime>, manual: bool) -> bool {
    let since = |t: SystemTime| now.duration_since(t).unwrap_or_default();
    match (last_ok, last_try) {
        _ if manual => true,
        (None, None) => since(started) >= FIRST,
        (Some(ok), Some(tried)) if tried <= ok => since(ok) >= DAILY,
        (_, Some(tried)) => since(tried) >= RETRY,
        (Some(ok), None) => since(ok) >= DAILY,
    }
}

fn debug(msg: impl std::fmt::Display) {
    if std::env::var_os("KITH_DEBUG").is_some() {
        eprintln!("[kith] update: {msg}");
    }
}

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let u = ui.global::<UpdateStore>();
    let c = ctx.clone();
    u.on_install(move || {
        if let Some(ui) = c.ui.upgrade() {
            install_now(&ui, &c);
        }
    });
    let w = ui.as_weak();
    u.on_later(move || {
        if let Some(ui) = w.upgrade() {
            ui.global::<UpdateStore>().set_offered(false);
        }
    });
    u.on_check_now(|| CHECK_NOW.store(true, Ordering::Relaxed));
    start(ctx);
}

fn server_for(ctx: &Ctx) -> Option<String> {
    ctx.session.server().or_else(|| config::baked_server().map(str::to_string)).or_else(|| config::load_from(&config::dir(crate::bundle_id(ctx.app))).server)
}

fn start(ctx: &Ctx) {
    let Some(key) = config::update_key() else {
        debug("off: this build has no update key");
        return;
    };
    let ctx = ctx.clone();
    std::thread::spawn(move || {
        let started = SystemTime::now();
        let (mut last_ok, mut last_try) = (None, None);
        loop {
            std::thread::sleep(Duration::from_secs(2));
            let manual = CHECK_NOW.swap(false, Ordering::Relaxed);
            if !due(SystemTime::now(), started, last_ok, last_try, manual) || PENDING.lock().map(|p| p.is_some()).unwrap_or(true) {
                continue;
            }
            last_try = Some(SystemTime::now());
            let Some(server) = server_for(&ctx) else { continue };
            match check_once(&server, key, crate::feed_app_id(ctx.app)) {
                Ok(found) => {
                    last_ok = Some(SystemTime::now());
                    if let Some((rel, bytes)) = found {
                        let (v, notes) = (rel.version.clone(), rel.notes.clone());
                        *PENDING.lock().unwrap_or_else(|e| e.into_inner()) = Some((rel, bytes));
                        ctx.on_ui(move |ui, _| {
                            let u = ui.global::<UpdateStore>();
                            u.set_version(v.into());
                            u.set_notes(notes.into());
                            u.set_status("".into());
                            u.set_offered(true);
                        });
                    } else if manual {
                        ctx.on_ui(|ui, _| crate::features::shell::toast(ui, "Kith is up to date.", false));
                    }
                }
                Err(e) => {
                    debug(&e);
                    if manual {
                        let words = e.to_string();
                        ctx.on_ui(move |ui, _| crate::features::shell::toast(ui, &format!("Couldn’t check for updates: {words}."), true));
                    }
                }
            }
        }
    });
}

/// One check: Ok(Some) only for a download that passed every check.
fn check_once(server: &str, key: &str, app_id: &str) -> Result<Option<(Release, Vec<u8>)>, updates::UpdateError> {
    let feed = updates::feed_url(server, app_id, config::version())?;
    let Some(rel) = updates::check(&feed)? else { return Ok(None) };
    if !updates::should_offer(config::version(), &rel, true) {
        return Ok(None);
    }
    let bytes = updates::download(&rel, server)?;
    updates::verify(&bytes, &rel, key)?;
    debug(format!("{} downloaded and verified", rel.version));
    Ok(Some((rel, bytes)))
}

fn install_now(ui: &AppWindow, ctx: &Ctx) {
    let u = ui.global::<UpdateStore>();
    let Some(app) = install::running_bundle() else {
        u.set_status("This copy isn’t running from Kith.app, so it can’t update itself.".into());
        return;
    };
    u.set_busy(true);
    let bundle = crate::bundle_id(ctx.app).to_string();
    ctx.background(
        move || {
            let Some((rel, bytes)) = PENDING.lock().unwrap_or_else(|e| e.into_inner()).take() else { return Err("nothing to install".to_string()) };
            let staged = install::stage(&bytes, &app, &bundle, &rel.version).map_err(|e| e.to_string())?;
            install::swap(&staged, &app).map_err(|e| e.to_string())?;
            Ok(app)
        },
        |ui, _ctx, r| {
            let u = ui.global::<UpdateStore>();
            u.set_busy(false);
            match r {
                Ok(app) => {
                    // Start the new copy, then quit this one.
                    let _ = std::process::Command::new("/usr/bin/open").arg("-n").arg(&app).spawn();
                    let _ = slint::quit_event_loop();
                }
                Err(e) => u.set_status(format!("Couldn’t install it: {e}").into()),
            }
        },
    );
}

/// As Kith quits: installs an update that was kept for then (Later with install-on-quit on).
pub fn install_on_quit(ctx: &Ctx) {
    if !config::load_from(&config::dir(crate::bundle_id(ctx.app))).install_on_quit {
        return;
    }
    let (Some((rel, bytes)), Some(app)) = (PENDING.lock().unwrap_or_else(|e| e.into_inner()).take(), install::running_bundle()) else { return };
    match install::stage(&bytes, &app, crate::bundle_id(ctx.app), &rel.version).and_then(|s| install::swap(&s, &app)) {
        Ok(()) => debug(format!("{} installed on quit", rel.version)),
        Err(e) => eprintln!("[kith] couldn't install the update on quit: {e}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_a_minute_in_then_daily_and_soon_after_a_failure() {
        let t0 = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000);
        assert!(!due(t0 + Duration::from_secs(30), t0, None, None, false));
        assert!(due(t0 + FIRST, t0, None, None, false));
        assert!(due(t0, t0, None, None, true));
        let ok = t0 + FIRST;
        assert!(!due(ok + Duration::from_secs(3600), t0, Some(ok), Some(ok), false));
        assert!(due(ok + DAILY, t0, Some(ok), Some(ok), false));
        let failed = ok + Duration::from_secs(10);
        assert!(!due(failed + Duration::from_secs(60), t0, Some(ok), Some(failed), false));
        assert!(due(failed + RETRY, t0, Some(ok), Some(failed), false));
    }
}
