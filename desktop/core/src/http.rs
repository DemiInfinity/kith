//! The one way the desktop app talks to its Kith server (packages/core/src/http.ts, in Rust).
//!
//! - The server address the person set up, no cookies, and `Authorization: Bearer <session>` from
//!   the Keychain once signed in.
//! - `X-Kith-App: child|parent` on every request, so the server only accepts this app's own person.
//! - `X-Kith: 1` on every change (the server requires it on anything but GET).
//! - Redirects are never followed: an answer that points elsewhere is an answer, not something to
//!   chase with her token attached.
//! - Anything that waits on Claude, the voice servers, Google or an upload gets about a minute;
//!   everything else 15 seconds, so a hung request never leaves a spinner going for ever.
//! - A GET that couldn't reach home is tried twice more (a blip); changes are never repeated, so a
//!   message is never sent twice.
//! - The same friendly words as the web app when home can't be reached, and "told your grown-up"
//!   is its own kind of answer (worry.rs), never a red error.
//!
//! Blocking by design: the app calls it from worker threads (app/src/runtime.rs) and hands the
//! result back to the UI thread.

use crate::types::AppHint;
use crate::worry::{parse_told_grown_up, ToldGrownUp};
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;
use std::sync::{Arc, RwLock};
use std::time::Duration;

/// What a child sees when home can't be reached (the network, the server, or a timeout).
pub const OFFLINE_WORDS: &str = "Can’t reach home right now. Try again in a moment.";

#[derive(Clone, Debug, PartialEq, thiserror::Error)]
#[error("{message}")]
pub struct ApiError {
    pub message: String,
    /// 0 when the server wasn't reached.
    pub status: u16,
    pub code: Option<String>,
    /// Set for a 422 "told-grown-up": show Pip's kind words and the helplines.
    pub told: Option<Box<ToldGrownUp>>,
}

impl ApiError {
    pub fn new(message: impl Into<String>, status: u16, code: Option<&str>) -> Self {
        ApiError { message: message.into(), status, code: code.map(str::to_string), told: None }
    }
    pub fn offline(code: &str) -> Self {
        ApiError::new(OFFLINE_WORDS, 0, Some(code))
    }
    pub fn is_offline(&self) -> bool {
        self.code.as_deref().is_some_and(|c| c == "offline" || c == "timeout")
    }
    pub fn signed_out(&self) -> bool {
        self.status == 401
    }
}

pub type Result<T> = std::result::Result<T, ApiError>;

/// Requests that wait on Claude, the voice servers, Google or an upload (http.ts's SLOW).
fn slow(path: &str) -> bool {
    let p = path.split('?').next().unwrap_or("");
    const PREFIXES: &[&str] = &[
        "/api/chat", "/api/voice/", "/api/uploads", "/api/parent/test-chat", "/api/parent/test-report", "/api/parent/apikey",
        "/api/desk/make", "/api/pip/describe", "/api/oc/backstory", "/api/languages/ask", "/api/study/cards/generate",
        "/api/study/practice", "/api/google/read-picked", "/api/google/picked", "/api/google/actions/",
    ];
    if PREFIXES.iter().any(|x| p.starts_with(x)) {
        return true;
    }
    let parts: Vec<&str> = p.split('/').collect();
    // /api/languages/<code>/starter, /api/languages/<code>/cards/generate
    let lang = parts.len() >= 5 && parts[2] == "languages" && (parts[4] == "starter" || (parts[4] == "cards" && parts.get(5) == Some(&"generate")));
    // /api/stories/<id>/suggest|passages|import-google
    let story = parts.len() >= 5 && parts[2] == "stories" && matches!(parts[4], "suggest" | "passages" | "import-google");
    lang || story
}

pub fn timeout_for(path: &str, method: &str) -> Duration {
    let p = path.split('?').next().unwrap_or("");
    // An app build for the parent's App updates can be hundreds of MB.
    if method == "POST" && p == "/api/parent/updates/upload" {
        return Duration::from_secs(600);
    }
    // A photo or document she shares (the web's two minutes).
    if method == "POST" && p == "/api/uploads" {
        return Duration::from_secs(120);
    }
    // The parent's connectors and voice check wait on other servers (MCP servers, the registry, Wyoming).
    let slow_get = method == "GET" && matches!(p, "/api/parent/connections/status" | "/api/parent/connections/registry" | "/api/parent/voice");
    let slow_parent = method != "GET" && (p == "/api/parent/connections/inspect" || p == "/api/parent/connections/approve");
    if (method != "GET" && slow(path)) || slow_get || slow_parent { Duration::from_secs(60) } else { Duration::from_secs(15) }
}

/// What to send.
pub enum Body<'a> {
    None,
    Json(Value),
    /// Audio, a file: sent as it is with this Content-Type.
    Raw(&'a [u8], &'a str),
    /// A file she shares (POST /api/uploads): its bytes, and its name in X-Kith-Filename.
    File(&'a [u8], &'a str),
    /// The same, with progress: `seen(sent, total)` is called as the bytes go; false stops it.
    Upload(&'a [u8], &'a str, &'a dyn Fn(u64, u64) -> bool),
    /// The same, with extra headers (an app update's X-Kith-Signature).
    RawWith(&'a [u8], &'a str, &'a [(&'a str, String)]),
}

/// A plain answer: the status, its Content-Type and the bytes.
pub struct Reply {
    pub status: u16,
    pub content_type: String,
    pub bytes: Vec<u8>,
}

/// The session token, shared with the rest of the app so signing in or out is seen at once.
#[derive(Clone, Default)]
pub struct Token(Arc<RwLock<Option<String>>>);

impl Token {
    pub fn get(&self) -> Option<String> {
        self.0.read().unwrap_or_else(|e| e.into_inner()).clone()
    }
    pub fn set(&self, t: Option<String>) {
        *self.0.write().unwrap_or_else(|e| e.into_inner()) = t;
    }
}

const MAX_BODY: u64 = 64 * 1024 * 1024;

/// Builds the agent every request uses: no redirects, statuses read rather than turned into
/// errors, the Mac's own trusted certificates (so a home server with a local CA works).
pub fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .max_redirects(0)
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(60)))
        .tls_config(ureq::tls::TlsConfig::builder().root_certs(ureq::tls::RootCerts::PlatformVerifier).build())
        .user_agent(concat!("Kith-desktop/", env!("CARGO_PKG_VERSION")))
        .build()
        .into()
}

#[derive(Clone)]
pub struct Client {
    server: String,
    app: AppHint,
    token: Token,
    agent: ureq::Agent,
    retry_pause: Duration,
}

impl Client {
    /// `server` is an origin from server::normalize_server (no trailing slash).
    pub fn new(server: &str, app: AppHint, token: Token) -> Self {
        Client { server: server.trim_end_matches('/').to_string(), app, token, agent: agent(), retry_pause: Duration::from_millis(400) }
    }

    pub fn server(&self) -> &str {
        &self.server
    }
    pub fn app(&self) -> AppHint {
        self.app
    }
    pub fn token(&self) -> &Token {
        &self.token
    }

    pub fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T> {
        self.json("GET", path, Body::None)
    }
    pub fn post<T: DeserializeOwned>(&self, path: &str, body: impl Serialize) -> Result<T> {
        self.json("POST", path, Body::Json(to_value(body)?))
    }
    pub fn patch<T: DeserializeOwned>(&self, path: &str, body: impl Serialize) -> Result<T> {
        self.json("PATCH", path, Body::Json(to_value(body)?))
    }
    pub fn put<T: DeserializeOwned>(&self, path: &str, body: impl Serialize) -> Result<T> {
        self.json("PUT", path, Body::Json(to_value(body)?))
    }
    pub fn delete<T: DeserializeOwned>(&self, path: &str) -> Result<T> {
        self.json("DELETE", path, Body::None)
    }
    /// Audio or a file, sent as it is.
    pub fn post_raw<T: DeserializeOwned>(&self, path: &str, bytes: &[u8], content_type: &str) -> Result<T> {
        self.json("POST", path, Body::Raw(bytes, content_type))
    }

    /// A request whose answer is JSON.
    pub fn json<T: DeserializeOwned>(&self, method: &str, path: &str, body: Body) -> Result<T> {
        let r = self.send(method, path, body)?;
        serde_json::from_slice(&r.bytes).map_err(|_| ApiError::new("Home sent something this app doesn't understand. It may need updating.", r.status, Some("bad-json")))
    }

    /// A request whose answer may be anything (a picture, audio): checked for errors the same way.
    pub fn send(&self, method: &str, path: &str, body: Body) -> Result<Reply> {
        let tries = if method == "GET" { 3 } else { 1 };
        let mut last = ApiError::offline("offline");
        for n in 0..tries {
            if n > 0 {
                std::thread::sleep(self.retry_pause * n);
            }
            match self.once(method, path, &body) {
                Ok(r) => return check(r),
                Err(e) => last = e,
            }
        }
        Err(last)
    }

    fn once(&self, method: &str, path: &str, body: &Body) -> Result<Reply> {
        let url = format!("{}{}", self.server, path);
        let timeout = Some(timeout_for(path, method));
        let mut headers: Vec<(&str, String)> = vec![("X-Kith-App", self.app.as_str().to_string()), ("Accept", "application/json".into())];
        if let Some(t) = self.token.get() {
            headers.push(("Authorization", format!("Bearer {t}")));
        }
        if method != "GET" {
            headers.push(("X-Kith", "1".into()));
        }
        let transport = |e: ureq::Error| match e {
            ureq::Error::Timeout(_) => ApiError::offline("timeout"),
            _ => ApiError::offline("offline"),
        };
        let resp = match method {
            "GET" | "DELETE" => {
                let mut rb = if method == "GET" { self.agent.get(&url) } else { self.agent.delete(&url) };
                for (k, v) in &headers {
                    rb = rb.header(*k, v);
                }
                rb.config().timeout_global(timeout).build().call()
            }
            _ => {
                let mut rb = match method {
                    "PATCH" => self.agent.patch(&url),
                    "PUT" => self.agent.put(&url),
                    _ => self.agent.post(&url),
                };
                for (k, v) in &headers {
                    rb = rb.header(*k, v);
                }
                let rb = rb.config().timeout_global(timeout).build();
                match body {
                    Body::None => rb.header("Content-Type", "application/json").send("{}"),
                    Body::Json(v) => rb.header("Content-Type", "application/json").send(v.to_string()),
                    Body::Raw(b, ct) => rb.header("Content-Type", *ct).send(*b),
                    Body::File(b, name) => rb.header("Content-Type", "application/octet-stream").header("X-Kith-Filename", crate::api::enc(name)).send(*b),
                    Body::Upload(b, name, seen) => {
                        let mut r = Watched { bytes: b, pos: 0, seen: *seen };
                        rb.header("Content-Type", "application/octet-stream")
                            .header("X-Kith-Filename", crate::api::enc(name))
                            .header("Content-Length", b.len().to_string())
                            .send(ureq::SendBody::from_reader(&mut r))
                    }
                    Body::RawWith(b, ct, extra) => {
                        let mut rb = rb.header("Content-Type", *ct);
                        for (k, v) in extra.iter() {
                            rb = rb.header(*k, v);
                        }
                        rb.send(*b)
                    }
                }
            }
        };
        let mut resp = resp.map_err(transport)?;
        let status = resp.status().as_u16();
        let content_type = resp.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        let bytes = resp.body_mut().with_config().limit(MAX_BODY).read_to_vec().map_err(transport)?;
        Ok(Reply { status, content_type, bytes })
    }
}

/// The bytes of an upload, read out in pieces so its progress can be shown (and stopped).
struct Watched<'a> {
    bytes: &'a [u8],
    pos: usize,
    seen: &'a dyn Fn(u64, u64) -> bool,
}

impl std::io::Read for Watched<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if !(self.seen)(self.pos as u64, self.bytes.len() as u64) {
            return Err(std::io::Error::other("stopped"));
        }
        let n = buf.len().min(64 * 1024).min(self.bytes.len() - self.pos);
        buf[..n].copy_from_slice(&self.bytes[self.pos..self.pos + n]);
        self.pos += n;
        Ok(n)
    }
}

fn to_value(body: impl Serialize) -> Result<Value> {
    serde_json::to_value(body).map_err(|e| ApiError::new(format!("Couldn't send that ({e})."), 0, Some("bad-request")))
}

/// Turns a failed answer into the error a screen shows.
fn check(r: Reply) -> Result<Reply> {
    if (200..300).contains(&r.status) {
        return Ok(r);
    }
    if (300..400).contains(&r.status) {
        // Kith's API never redirects; something in front of it (a captive portal, a login page) did.
        return Err(ApiError::offline("offline"));
    }
    let j: Value = serde_json::from_slice(&r.bytes).unwrap_or(Value::Null);
    if let Some(told) = parse_told_grown_up(r.status, &j) {
        let mut e = ApiError::new(told.message.clone(), r.status, Some("told-grown-up"));
        e.told = Some(Box::new(told));
        return Err(e);
    }
    let error = j.get("error").and_then(Value::as_str);
    let code = j.get("code").and_then(Value::as_str);
    // A gateway in front of Kith answering for it means home itself isn't there.
    if error.is_none() && matches!(r.status, 502..=504) {
        return Err(ApiError::new(OFFLINE_WORDS, r.status, Some("offline")));
    }
    Err(ApiError::new(error.map(str::to_string).unwrap_or_else(|| format!("Something went wrong ({}).", r.status)), r.status, code))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{Canned, TestServer};
    use serde_json::json;

    fn client(s: &TestServer, token: Option<&str>) -> Client {
        let t = Token::default();
        t.set(token.map(str::to_string));
        let mut c = Client::new(&s.url(), AppHint::Child, t);
        c.retry_pause = Duration::from_millis(1);
        c
    }

    #[test]
    fn sends_bearer_app_and_x_kith_on_changes() {
        let s = TestServer::start(vec![Canned::json(200, r#"{"ok":true}"#), Canned::json(200, r#"{"ok":true}"#)]);
        let c = client(&s, Some("tok"));
        let _: Value = c.get("/api/me").unwrap();
        let _: Value = c.post("/api/chat", json!({"text":"hi"})).unwrap();
        let reqs = s.requests();
        let get = reqs[0].to_ascii_lowercase();
        assert!(get.starts_with("get /api/me "));
        assert!(get.contains("authorization: bearer tok"));
        assert!(get.contains("x-kith-app: child"));
        assert!(!get.contains("x-kith: 1"));
        let post = reqs[1].to_ascii_lowercase();
        assert!(post.contains("x-kith: 1"));
        assert!(post.ends_with(r#"{"text":"hi"}"#));
    }

    #[test]
    fn errors_carry_the_servers_words_and_told_grown_up_is_its_own_kind() {
        let s = TestServer::start(vec![
            Canned::json(409, r#"{"error":"That language is waiting for your grown-up to say yes."}"#),
            Canned::json(422, r#"{"code":"told-grown-up","error":"I've told them.","helplines":[]}"#),
            Canned::json(502, "<html>bad gateway</html>"),
            Canned::json(401, r#"{"error":"Please sign in."}"#),
        ]);
        let c = client(&s, None);
        let e = c.post::<Value>("/api/threads", json!({})).unwrap_err();
        assert_eq!(e.status, 409);
        assert!(e.message.starts_with("That language"));
        let e = c.post::<Value>("/api/schedules", json!({})).unwrap_err();
        assert!(e.told.is_some());
        let e = c.post::<Value>("/api/x", json!({})).unwrap_err();
        assert_eq!(e.message, OFFLINE_WORDS);
        let e = c.post::<Value>("/api/x", json!({})).unwrap_err();
        assert!(e.signed_out());
    }

    #[test]
    fn a_get_is_tried_again_but_a_change_never_is() {
        let s = TestServer::start(vec![Canned::Drop, Canned::json(200, r#"{"n":1}"#), Canned::Drop]);
        let c = client(&s, None);
        let v: Value = c.get("/api/state").unwrap();
        assert_eq!(v["n"], 1);
        let e = c.post::<Value>("/api/chat", json!({"text":"x"})).unwrap_err();
        assert!(e.is_offline());
        assert_eq!(s.requests().len(), 3);
    }

    #[test]
    fn redirects_are_not_followed() {
        let s = TestServer::start(vec![Canned::Raw("HTTP/1.1 302 Found\r\nLocation: https://example.com/\r\nContent-Length: 0\r\n\r\n".into())]);
        let e = client(&s, Some("t")).post::<Value>("/api/chat", json!({})).unwrap_err();
        assert!(e.is_offline());
        assert_eq!(s.requests().len(), 1);
    }

    #[test]
    fn slow_routes_get_a_minute() {
        assert_eq!(timeout_for("/api/chat", "POST"), Duration::from_secs(60));
        assert_eq!(timeout_for("/api/chat", "GET"), Duration::from_secs(15));
        assert_eq!(timeout_for("/api/languages/es/starter", "POST"), Duration::from_secs(60));
        assert_eq!(timeout_for("/api/stories/3/suggest", "POST"), Duration::from_secs(60));
        assert_eq!(timeout_for("/api/threads", "POST"), Duration::from_secs(15));
    }
}
