// Updates from home (docs/updates.md, docs/macos.md › Updates).
//
// When the build has an `updatePublicKey` (mac/kith.config.json), the app updates from the Kith
// server it's set up for: the feed is derived from the server address,
//   <server>/api/public/updates/<child|parent>/{{target}}/{{arch}}/latest.json?current={{current_version}}
// so no other address is needed. (`updateUrl` still overrides it, with `{app}` for child/parent.)
// The feed must be https, or plain http to this Mac or a private address on the home network
// (the same rule as the server address itself). Plain http is safe enough only because the
// signature check can't be turned off: every update is checked against `updatePublicKey` before
// it's installed, and one that isn't signed with the family's key is refused.
//
// When: a minute after starting, then once a day; after a failed check (no network, home asleep)
// again every few minutes, so it catches up soon after the network is back; and from the menu
// (Check for Updates…). A newer version is installed only after "Install" in the prompt, unless
// "Install Updates When Quitting" is on: then it's downloaded quietly and installed when Kith quits.
// The home server can also hand out an older version (the grown-up rolled back); that's accepted
// from the home feed only, and still only when it's signed with the family's key.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Url};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

/// How often to check when all is well, and how soon to try again after a failed check.
const DAILY: Duration = Duration::from_secs(24 * 3600);
const RETRY: Duration = Duration::from_secs(5 * 60);

static CHECK_NOW: AtomicBool = AtomicBool::new(false);
static INSTALL_ON_QUIT: AtomicBool = AtomicBool::new(false);
/// An update downloaded (and verified) to install when Kith quits.
static PENDING: Mutex<Option<(Update, Vec<u8>)>> = Mutex::new(None);

#[derive(Clone, Debug, PartialEq)]
pub struct Feed {
    pub url: Url,
    pub key: String,
    /// The home server's own feed (rollbacks are accepted from it).
    pub home: bool,
}

/// Whether an address may carry updates: https, or http to this Mac or the home network.
fn allowed(url: &Url) -> bool {
    match url.scheme() {
        "https" => true,
        "http" => crate::normalise_server(&url.origin().ascii_serialization()).is_some_and(|o| o.starts_with("http://")),
        _ => false,
    }
}

/// The feed, if the build has a public key: `updateUrl` if given, otherwise the server's own.
pub fn configured(update_url: Option<&str>, server: Option<&str>, key: Option<&str>, app: &str) -> Option<Feed> {
    let key = key?.trim();
    if key.is_empty() {
        return None;
    }
    let (url, home) = match update_url.map(str::trim).filter(|u| !u.is_empty()) {
        Some(u) => (Url::parse(&u.replace("{app}", app)).ok()?, false),
        None => {
            let server = crate::normalise_server(server?)?;
            (Url::parse(&format!("{server}/api/public/updates/{app}/{{{{target}}}}/{{{{arch}}}}/latest.json?current={{{{current_version}}}}")).ok()?, true)
        }
    };
    allowed(&url).then(|| Feed { url, key: key.to_string(), home })
}

/// Kith › Check for Updates…
pub fn check_now() {
    CHECK_NOW.store(true, Ordering::Relaxed);
}

pub fn set_install_on_quit(on: bool) {
    INSTALL_ON_QUIT.store(on, Ordering::Relaxed);
}

/// Called as Kith quits: installs an update that was downloaded for then. The new version starts
/// next time Kith is opened.
pub fn install_pending() {
    let pending = PENDING.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some((update, bytes)) = pending {
        if let Err(e) = update.install(bytes) {
            eprintln!("[kith] couldn't install the update on quit: {e}");
        }
    }
}

fn debug(msg: impl std::fmt::Display) {
    if std::env::var_os("KITH_DEBUG").is_some() {
        eprintln!("[kith] update: {msg}");
    }
}

pub fn start(app: AppHandle, feed: Option<Feed>, install_on_quit: bool) {
    set_install_on_quit(install_on_quit);
    let Some(feed) = feed else { return };
    std::thread::spawn(move || {
        let started = SystemTime::now();
        let mut last_ok: Option<SystemTime> = None;
        let mut last_try: Option<SystemTime> = None;
        loop {
            std::thread::sleep(Duration::from_secs(2));
            let manual = CHECK_NOW.swap(false, Ordering::Relaxed);
            let now = SystemTime::now();
            let since = |t: SystemTime| now.duration_since(t).unwrap_or_default();
            // Wall-clock times, so a Mac that slept through the day still checks when it wakes.
            let due = match (last_ok, last_try) {
                _ if manual => true,
                (None, None) => since(started) >= Duration::from_secs(60),
                (Some(ok), Some(tried)) if tried <= ok => since(ok) >= DAILY,
                (_, Some(tried)) => since(tried) >= RETRY, // the last one failed: try again soon
                (Some(ok), None) => since(ok) >= DAILY,
            };
            if !due {
                continue;
            }
            last_try = Some(now);
            match tauri::async_runtime::block_on(check(&app, &feed, manual)) {
                Ok(()) => last_ok = Some(SystemTime::now()),
                Err(e) => {
                    debug(&e);
                    if manual {
                        tell(&app, "Couldn't check for updates", &format!("Your Kith server didn't answer ({e}). Kith will try again soon."));
                    }
                }
            }
            // A clock set back would otherwise wait a long time.
            if last_ok.is_some_and(|t| t > SystemTime::now()) {
                last_ok = Some(SystemTime::now());
            }
        }
    });
}

fn tell(app: &AppHandle, title: &str, text: &str) {
    let _ = app.dialog().message(text).title(title).kind(MessageDialogKind::Info).blocking_show();
}

async fn check(app: &AppHandle, feed: &Feed, manual: bool) -> Result<(), String> {
    let name = crate::who::name_for(app, crate::who::Role::SignedOut);
    let mut builder = app.updater_builder().endpoints(vec![feed.url.clone()]).map_err(|e| e.to_string())?.pubkey(feed.key.clone()).timeout(Duration::from_secs(60 * 10));
    if feed.home {
        // The home server answers only when there's something to change to (204 otherwise), so a
        // different version is the one to have, older included (a rollback).
        builder = builder.version_comparator(|current, release| release.version != current);
    }
    let updater = builder.build().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        if manual {
            let text = format!("{name} {} is the newest version.", app.package_info().version);
            let a = app.clone();
            let _ = tauri::async_runtime::spawn_blocking(move || tell(&a, "You're up to date", &text)).await;
        }
        return Ok(());
    };
    let older = update.raw_json.get("rollback").and_then(|v| v.as_bool()).unwrap_or(false);

    // Already downloaded for quitting: nothing more to do unless asked from the menu.
    let pending_same = PENDING.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|(u, _)| u.version == update.version);
    if INSTALL_ON_QUIT.load(Ordering::Relaxed) && !manual {
        if !pending_same {
            let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
            // Checked now too, so a bad download is found today rather than at quitting time.
            update.verify(&bytes).map_err(|e| e.to_string())?;
            *PENDING.lock().unwrap_or_else(|e| e.into_inner()) = Some((update, bytes));
        }
        return Ok(());
    }

    let a = app.clone();
    let text = if older {
        format!("Your Kith server has gone back to {name} {} (you have {}). Install it now? {name} will restart.", update.version, update.current_version)
    } else {
        format!("{name} {} is ready (you have {}). Install it now? {name} will restart.", update.version, update.current_version)
    };
    let yes = tauri::async_runtime::spawn_blocking(move || {
        a.dialog()
            .message(text)
            .title("Update")
            .kind(MessageDialogKind::Info)
            .buttons(MessageDialogButtons::OkCancelCustom("Install".into(), "Later".into()))
            .blocking_show()
    })
    .await
    .map_err(|e| e.to_string())?;
    if !yes {
        return Ok(());
    }
    let pending = PENDING.lock().unwrap_or_else(|e| e.into_inner()).take();
    match pending {
        Some((u, bytes)) if u.version == update.version => u.install(bytes).map_err(|e| e.to_string())?,
        _ => update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?,
    }
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::configured;

    const KEY: Option<&str> = Some("key");

    #[test]
    fn off_without_a_public_key() {
        assert!(configured(None, Some("https://ai.example.com"), None, "child").is_none());
        assert!(configured(None, Some("https://ai.example.com"), Some("  "), "child").is_none());
    }

    #[test]
    fn the_home_server_feed_comes_from_the_server_address() {
        let f = configured(None, Some("https://ai.example.com/"), KEY, "parent").unwrap();
        assert!(f.home);
        let u = f.url.to_string();
        assert!(u.starts_with("https://ai.example.com/api/public/updates/parent/"), "{u}");
        // Tauri fills these in (encoded in the path, as is in the query).
        assert!(u.contains("%7B%7Btarget%7D%7D/%7B%7Barch%7D%7D/latest.json"), "{u}");
        assert!(u.ends_with("?current={{current_version}}"), "{u}");
    }

    #[test]
    fn plain_http_only_on_the_home_network() {
        assert!(configured(None, Some("http://192.168.1.20:8787"), KEY, "child").is_some());
        assert!(configured(None, Some("http://kith.local"), KEY, "child").is_some());
        assert!(configured(None, Some("http://example.com"), KEY, "child").is_none());
        assert!(configured(Some("http://example.com/{app}.json"), Some("https://ai.example.com"), KEY, "child").is_none());
        assert!(configured(Some("http://10.0.0.5/{app}.json"), None, KEY, "child").is_some());
    }

    #[test]
    fn update_url_still_overrides_and_isnt_the_home_feed() {
        let f = configured(Some("https://example.com/kith/{app}/latest.json"), Some("https://ai.example.com"), KEY, "child").unwrap();
        assert_eq!(f.url.as_str(), "https://example.com/kith/child/latest.json");
        assert!(!f.home);
    }
}
