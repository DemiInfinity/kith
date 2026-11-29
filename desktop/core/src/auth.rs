//! Signing in from the desktop app (packages/core/src/nativeAuth.ts, in Rust). The server side is
//! server/src/auth-native.ts; docs/desktop.md › Signing in has the whole picture:
//!
//!   1. The app makes a random verifier and sends only its SHA-256 (the challenge):
//!      POST /auth/native/start {app, device: "mac", challenge} → {id, code, loginPath, callbackScheme}.
//!   2. It opens <server><loginPath> in the system browser. She signs in with the provider
//!      (passkeys work there), then sees "Finish signing in?" with the same 4-digit code the app
//!      shows big, and presses Yes. The browser is sent on to kith://signin?result=… (which brings
//!      Kith back to the front; nothing secret is in it).
//!   3. Meanwhile the app collects its session with the verifier: POST /auth/native/token
//!      {id, verifier} → {pending} | {token, role, expiresAt}. The token goes in the Keychain and on
//!      every request as `Authorization: Bearer <token>`.
//!
//! The verifier never leaves the app until step 3, and only in the app's own request body, so a
//! handoff id seen in a log or a URL is no use to anyone else.

use crate::http::{agent, ApiError, OFFLINE_WORDS};
use crate::types::{AppHint, Role};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug)]
pub struct NativeSignIn {
    pub id: String,
    /// The 4-digit code to show, the same as on the "Finish signing in?" page.
    pub code: String,
    /// Kept in memory only, until the session is collected. Never logged.
    pub verifier: String,
    /// The page to open in the browser.
    pub login_url: String,
    /// kith, or kith-parent.
    pub callback_scheme: String,
    /// Milliseconds since 1970.
    pub expires_at: u64,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeSession {
    pub token: String,
    pub role: Role,
    pub expires_at: f64,
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// PKCE S256: base64url(SHA-256(verifier)).
pub fn challenge_for(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/// 32 random bytes from the system, base64url: 43 characters, as the server expects.
pub fn new_verifier() -> Result<String, ApiError> {
    let mut b = [0u8; 32];
    getrandom::fill(&mut b).map_err(|_| ApiError::new("Not enough randomness for signing in.", 0, None))?;
    Ok(URL_SAFE_NO_PAD.encode(b))
}

/// The words for a sign-in that didn't work, by the server's code.
pub fn sign_in_words(code: Option<&str>) -> &'static str {
    match code {
        Some("use-parent-app") => "This is the kids’ Kith. Grown-ups use Kith Parent.",
        Some("use-child-app") => "This is the grown-ups’ app. Kids use Kith.",
        Some("not-allowed") => "That account isn’t one of the people this Kith is for.",
        Some("cancelled") => "Signing in was cancelled.",
        Some("expired") => "That took too long. Start again.",
        Some("offline") => OFFLINE_WORDS,
        _ => "Signing in didn’t work. Try again.",
    }
}

fn post(url: &str, body: Value, bearer: Option<&str>) -> Result<(u16, Value), ApiError> {
    let mut rb = agent().post(url).header("X-Kith", "1").header("Content-Type", "application/json");
    if let Some(t) = bearer {
        rb = rb.header("Authorization", &format!("Bearer {t}"));
    }
    let mut r = rb
        .config()
        .timeout_global(Some(Duration::from_secs(15)))
        .build()
        .send(body.to_string())
        .map_err(|_| ApiError::offline("offline"))?;
    let status = r.status().as_u16();
    let text = r.body_mut().with_config().limit(256 * 1024).read_to_string().unwrap_or_default();
    Ok((status, serde_json::from_str(&text).unwrap_or(Value::Null)))
}

fn err_code(j: &Value) -> Option<&str> {
    j.get("error").and_then(Value::as_str)
}

pub fn start_native_sign_in(server: &str, app: AppHint) -> Result<NativeSignIn, ApiError> {
    let verifier = new_verifier()?;
    let (status, j) = post(&format!("{server}/auth/native/start"), json!({"app": app.as_str(), "device": "mac", "challenge": challenge_for(&verifier)}), None)?;
    let s = |k: &str| j.get(k).and_then(Value::as_str).map(str::to_string);
    match (status, s("id"), s("code"), s("loginPath"), s("callbackScheme")) {
        (200, Some(id), Some(code), Some(path), Some(scheme)) if path.starts_with('/') => Ok(NativeSignIn {
            id,
            code,
            verifier,
            login_url: format!("{server}{path}"),
            callback_scheme: scheme,
            expires_at: now_ms() + j.get("expiresIn").and_then(Value::as_u64).unwrap_or(900) * 1000,
        }),
        (404, ..) => Err(ApiError::new("This Kith server needs updating before the app can sign in.", 404, None)),
        (503, ..) => Err(ApiError::new(err_code(&j).unwrap_or("Sign-in isn’t set up on this server yet."), 503, j.get("code").and_then(Value::as_str))),
        _ => Err(ApiError::new(sign_in_words(err_code(&j)), status, err_code(&j))),
    }
}

/// One look: still waiting (None), or the session. Errs with friendly words when it ended.
pub fn collect_native_session(server: &str, s: &NativeSignIn) -> Result<Option<NativeSession>, ApiError> {
    let (status, j) = post(&format!("{server}/auth/native/token"), json!({"id": s.id, "verifier": s.verifier}), None)?;
    if status == 200 && j.get("pending").and_then(Value::as_bool) == Some(true) {
        return Ok(None);
    }
    if status == 200
        && let Ok(sess) = serde_json::from_value::<NativeSession>(j.clone())
    {
        return Ok(Some(sess));
    }
    let code = if status == 410 { Some("expired") } else { err_code(&j) };
    Err(ApiError::new(sign_in_words(code), status, code))
}

/// How long to wait before the next look: a second and a half, longer after network trouble
/// (up to 20 seconds), as the Tauri app does.
pub fn next_wait(failures: u32) -> Duration {
    if failures == 0 { Duration::from_millis(1500) } else { Duration::from_millis((1500u64 << failures.min(4)).min(20_000)) }
}

/// Looks every so often until the sign-in finishes, ends, runs out of time, or `cancelled` says stop.
pub fn wait_for_native_session(server: &str, s: &NativeSignIn, cancelled: &dyn Fn() -> bool) -> Result<NativeSession, ApiError> {
    let mut failures = 0;
    loop {
        if cancelled() {
            return Err(ApiError::new(sign_in_words(Some("cancelled")), 0, Some("cancelled")));
        }
        if now_ms() > s.expires_at {
            return Err(ApiError::new(sign_in_words(Some("expired")), 410, Some("expired")));
        }
        match collect_native_session(server, s) {
            Ok(Some(sess)) => return Ok(sess),
            Ok(None) => failures = 0,
            // A blip in the network, or home busy for a moment, isn't the end of a sign-in.
            Err(e) if e.is_offline() || e.status >= 500 || e.status == 429 => failures += 1,
            Err(e) => return Err(e),
        }
        let wait = next_wait(failures);
        let step = Duration::from_millis(100);
        let mut waited = Duration::ZERO;
        while waited < wait && !cancelled() {
            std::thread::sleep(step);
            waited += step;
        }
    }
}

/// A local test server with KITH_DEV_LOGIN=true: sign in as the child or the parent, no provider.
pub fn dev_native_sign_in(server: &str, role: Role) -> Result<NativeSession, ApiError> {
    let (status, j) = post(&format!("{server}/auth/native/dev"), json!({"role": role.as_str()}), None)?;
    if status == 404 {
        return Err(ApiError::new("This server doesn’t have dev sign-in switched on.", 404, None));
    }
    if status != 200 {
        return Err(ApiError::new(sign_in_words(err_code(&j)), status, err_code(&j)));
    }
    serde_json::from_value(j).map_err(|_| ApiError::new(sign_in_words(None), status, None))
}

/// Ends the session on the server. Returns the provider's sign-out page to open, if it has one.
/// Offline is fine: the app forgets the token anyway.
pub fn native_sign_out(server: &str, token: &str) -> Option<String> {
    let (_, j) = post(&format!("{server}/auth/logout"), json!({}), Some(token)).ok()?;
    j.get("redirect").and_then(Value::as_str).filter(|u| u.starts_with("https://") || u.starts_with("http://")).map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{Canned, TestServer};

    #[test]
    fn challenge_is_pkce_s256() {
        // RFC 7636 appendix B.
        assert_eq!(challenge_for("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        let v = new_verifier().unwrap();
        assert_eq!(v.len(), 43);
        assert_ne!(v, new_verifier().unwrap());
    }

    #[test]
    fn start_sends_only_the_challenge_and_collect_sends_the_verifier() {
        let s = TestServer::start(vec![
            Canned::json(200, r#"{"id":"abc","code":"4821","loginPath":"/auth/login?handoff=abc","callbackScheme":"kith","expiresIn":900}"#),
            Canned::json(200, r#"{"pending":true}"#),
            Canned::json(200, r#"{"token":"T","role":"child","expiresAt":123}"#),
        ]);
        let si = start_native_sign_in(&s.url(), AppHint::Child).unwrap();
        assert_eq!(si.code, "4821");
        assert_eq!(si.login_url, format!("{}/auth/login?handoff=abc", s.url()));
        assert!(collect_native_session(&s.url(), &si).unwrap().is_none());
        let sess = collect_native_session(&s.url(), &si).unwrap().unwrap();
        assert_eq!(sess.token, "T");
        let reqs = s.requests();
        assert!(!reqs[0].contains(&si.verifier));
        assert!(reqs[0].contains(&challenge_for(&si.verifier)));
        assert!(reqs[0].to_ascii_lowercase().contains("x-kith: 1"));
        assert!(reqs[1].contains(&si.verifier));
    }

    #[test]
    fn ended_sign_ins_have_kind_words() {
        let s = TestServer::start(vec![Canned::json(410, r#"{"error":"expired"}"#), Canned::json(403, r#"{"error":"use-parent-app"}"#)]);
        let si = NativeSignIn { id: "x".into(), code: "1".into(), verifier: "v".into(), login_url: String::new(), callback_scheme: "kith".into(), expires_at: now_ms() + 10_000 };
        assert_eq!(collect_native_session(&s.url(), &si).unwrap_err().message, "That took too long. Start again.");
        assert!(collect_native_session(&s.url(), &si).unwrap_err().message.contains("Grown-ups use Kith Parent"));
    }

    #[test]
    fn waits_get_longer_after_trouble() {
        assert_eq!(next_wait(0), Duration::from_millis(1500));
        assert!(next_wait(2) > next_wait(1));
        assert_eq!(next_wait(10), Duration::from_secs(20));
    }
}
