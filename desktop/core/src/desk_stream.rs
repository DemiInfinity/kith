//! The desk's live desktop over one WebSocket (docs/desk.md; the web's client/src/desktop/protocol.ts
//! and link.ts). Version 1.
//!
//! - `GET /api/desk/stream?v=1&app=child|parent`, upgraded to a WebSocket, signed in with the
//!   session's bearer token on the upgrade request. No `Origin` header (only browsers send one).
//! - Text messages are JSON objects with a `t` field, both ways.
//! - Binary messages (server → client only) are pictures: byte 0 is 1, bytes 1–2 the header's
//!   length (big-endian), then the header (JSON), then the JPEG.
//! - Coordinates are the page's own CSS pixels (0…1280, 0…720), whatever size the picture is.
//!
//! `Link` is the connection: a thread of its own that reconnects with backoff (0.5 s doubling to
//! 10 s), says `watch` again after a reconnect, pings every 25 s, and sends input in small batches
//! (pointer moves merged, at most one batch every 16 ms). Everything it hears goes to a callback,
//! on the link's thread; the app moves it to the UI thread.

use crate::types::Job;
use serde::{Deserialize, Serialize};
use std::io::ErrorKind;
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const PROTOCOL_VERSION: i64 = 1;
/// The page's size in CSS pixels.
pub const VIEW_W: f64 = 1280.0;
pub const VIEW_H: f64 = 720.0;

// ── Server → client ────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Size {
    pub w: f64,
    pub h: f64,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(default)]
pub struct Browsing {
    pub enabled: bool,
    /// "blocklist" or "safelist"
    pub mode: String,
}

impl Default for Browsing {
    fn default() -> Self {
        Browsing { enabled: true, mode: "blocklist".into() }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Limits {
    pub events_per_sec: f64,
    pub burst: f64,
    pub text_max: f64,
    pub window: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Hello {
    pub v: i64,
    /// How this person is named (compare with `State::driver`).
    pub you: String,
    pub role: String,
    /// The companion's name.
    pub name: String,
    pub view: Size,
    pub limits: Limits,
    pub can_edit: bool,
    pub browsing: Browsing,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Tab {
    pub title: String,
    pub url: String,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockedPage {
    pub url: String,
    pub host: String,
    pub label: String,
    pub why: String,
    pub locked: bool,
    pub can_ask: bool,
    pub reason_required: bool,
    pub ask: Option<SiteAsk>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct SiteAsk {
    pub status: String,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct State {
    /// false: the browser is asleep.
    pub running: bool,
    pub streaming: bool,
    /// Pip is reading a page (for `why`).
    pub busy: bool,
    pub url: String,
    pub title: String,
    pub why: String,
    pub job_id: Option<i64>,
    pub tabs: Vec<Tab>,
    pub active: i64,
    /// Who has taken over (None: Pip).
    pub driver: Option<String>,
    pub robot_check: bool,
    pub sign_in: bool,
    pub withheld: bool,
    pub blocked: Option<Box<BlockedPage>>,
    pub browsing: Browsing,
}

impl Default for State {
    fn default() -> Self {
        State { running: false, streaming: true, busy: false, url: String::new(), title: String::new(), why: String::new(), job_id: None, tabs: vec![], active: 0, driver: None, robot_check: false, sign_in: false, withheld: false, blocked: None, browsing: Browsing::default() }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Cursor {
    pub x: f64,
    pub y: f64,
    /// "companion" or "person"
    pub by: String,
    pub who: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Notify {
    pub id: String,
    pub kind: String,
    pub icon: String,
    pub title: String,
    pub body: String,
    pub ts: f64,
    pub job_id: Option<i64>,
    pub file_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum ServerMsg {
    Hello(Hello),
    State(State),
    Cursor(Cursor),
    Presence {
        #[serde(default)]
        watching: Vec<String>,
    },
    Jobs {
        #[serde(default)]
        jobs: Vec<Job>,
    },
    Notify(Notify),
    /// The desk's files changed: reload GET /api/desk.
    Files,
    /// Your take-over worked.
    Driving {
        #[serde(default)]
        you: bool,
    },
    Error {
        blocked: Option<Box<BlockedPage>>,
        #[serde(default)]
        code: String,
        #[serde(default)]
        message: String,
    },
    Pong {
        #[serde(default)]
        ts: Option<f64>,
    },
    /// Anything a newer server adds.
    #[serde(other)]
    Unknown,
}

/// A text message from the server, or None if it isn't one we can read.
pub fn parse_message(text: &str) -> Option<ServerMsg> {
    serde_json::from_str(text).ok()
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct FrameHeader {
    pub seq: i64,
    pub ts: f64,
    pub fmt: String,
    pub vw: f64,
    pub vh: f64,
    pub tab: i64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Frame {
    pub header: FrameHeader,
    pub image: Vec<u8>,
}

/// Reads a binary picture message. None for anything else (or a broken one).
pub fn decode_frame(b: &[u8]) -> Option<Frame> {
    if b.len() < 3 || b[0] != 1 {
        return None;
    }
    let hl = ((b[1] as usize) << 8) | b[2] as usize;
    if b.len() < 3 + hl {
        return None;
    }
    let v: serde_json::Value = serde_json::from_slice(&b[3..3 + hl]).ok()?;
    if !v.get("seq").is_some_and(|s| s.is_number()) {
        return None;
    }
    let header: FrameHeader = serde_json::from_value(v).ok()?;
    Some(Frame { header, image: b[3 + hl..].to_vec() })
}

/// A JPEG picture as RGB bytes (width, height, pixels). None if it isn't one.
pub fn decode_jpeg(bytes: &[u8]) -> Option<(u32, u32, Vec<u8>)> {
    use zune_jpeg::zune_core::bytestream::ZCursor;
    use zune_jpeg::zune_core::colorspace::ColorSpace;
    use zune_jpeg::zune_core::options::DecoderOptions;
    let opts = DecoderOptions::default().jpeg_set_out_colorspace(ColorSpace::RGB).set_max_width(4096).set_max_height(4096);
    let mut d = zune_jpeg::JpegDecoder::new_with_options(ZCursor::new(bytes), opts);
    let px = d.decode().ok()?;
    let info = d.info()?;
    let (w, h) = (info.width as u32, info.height as u32);
    if w == 0 || h == 0 || px.len() != (w * h * 3) as usize {
        return None;
    }
    Some((w, h, px))
}

// ── Client → server ────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "k", rename_all = "lowercase")]
pub enum InputEvent {
    Move { x: f64, y: f64 },
    Down { x: f64, y: f64, b: u8, n: u8 },
    Up { x: f64, y: f64, b: u8, n: u8 },
    Wheel { x: f64, y: f64, dx: f64, dy: f64 },
    Key { key: String, shift: bool },
    Text { text: String },
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Watch {
    pub on: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_w: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_h: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quality: Option<String>,
}

impl Watch {
    pub fn off() -> Watch {
        Watch { on: false, max_w: None, max_h: None, quality: None }
    }
    /// Pictures at the drawn width (device pixels), 16:9, capped at the page's own size.
    pub fn sized(device_w: f64, quality: &str) -> Watch {
        let w = device_w.round().clamp(320.0, VIEW_W);
        let h = (w * 9.0 / 16.0).round().clamp(180.0, VIEW_H);
        Watch { on: true, max_w: Some(w as u32), max_h: Some(h as u32), quality: Some(quality.to_string()) }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum ClientMsg {
    Watch(Watch),
    Ack {
        seq: i64,
    },
    In {
        e: Vec<InputEvent>,
    },
    Takeover,
    Release,
    Sleep,
    /// `a`: go (with url), back, forward, reload, home, newtab, switch / close (with index).
    Nav {
        a: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        url: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        index: Option<i64>,
    },
    Ping {
        ts: f64,
    },
}

impl ClientMsg {
    pub fn nav(a: &str) -> ClientMsg {
        ClientMsg::Nav { a: a.into(), url: None, index: None }
    }
    pub fn go(url: &str) -> ClientMsg {
        ClientMsg::Nav { a: "go".into(), url: Some(url.into()), index: None }
    }
    pub fn tab(a: &str, index: i64) -> ClientMsg {
        ClientMsg::Nav { a: a.into(), url: None, index: Some(index) }
    }
    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }
}

/// The keys the page takes as keys (everything printable goes as text instead).
pub const SPECIAL_KEYS: &[&str] = &["Enter", "Backspace", "Delete", "Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"];

/// Input waiting to go: pointer moves merge into the latest, wheel runs add up, text runs join
/// (up to 500 characters), and everything goes in order (protocol.ts's queueInput).
pub fn queue_input(q: &mut Vec<InputEvent>, e: InputEvent) {
    match (q.last_mut(), e) {
        (Some(InputEvent::Move { .. }), e @ InputEvent::Move { .. }) => {
            *q.last_mut().unwrap() = e;
        }
        (Some(InputEvent::Wheel { dx: ldx, dy: ldy, .. }), InputEvent::Wheel { x, y, dx, dy }) => {
            let (ndx, ndy) = (*ldx + dx, *ldy + dy);
            *q.last_mut().unwrap() = InputEvent::Wheel { x, y, dx: ndx, dy: ndy };
        }
        (Some(InputEvent::Text { text: last }), InputEvent::Text { text }) if last.chars().count() + text.chars().count() <= 500 => {
            last.push_str(&text);
        }
        (_, e) => q.push(e),
    }
}

/// Where a point on the picture lands on the page. `(left, top, width, height)` is where the
/// picture is drawn.
pub fn to_page(px: f64, py: f64, rect: (f64, f64, f64, f64)) -> (f64, f64) {
    let (l, t, w, h) = rect;
    let x = ((px - l) / w.max(1.0)) * VIEW_W;
    let y = ((py - t) / h.max(1.0)) * VIEW_H;
    (x.round().clamp(0.0, VIEW_W - 1.0), y.round().clamp(0.0, VIEW_H - 1.0))
}

/// The largest box of `aspect` (width / height) that fits in `w × h`, centred: (left, top, width, height).
pub fn fit_rect(w: f64, h: f64, aspect: f64) -> (f64, f64, f64, f64) {
    let (bw, bh) = if w / h.max(1e-9) > aspect { (h * aspect, h) } else { (w, w / aspect) };
    ((w - bw) / 2.0, (h - bh) / 2.0, bw, bh)
}

/// The desk's size wherever it's shown (desktop.css's `.kd`): 16:9, as wide as `avail_w` allows
/// but never taller than 78% of the window (and 860 px), then narrower and centred.
pub fn desk_size(avail_w: f64, window_h: f64) -> (f64, f64) {
    let max_h = (window_h * 0.78).min(860.0);
    let w = avail_w.min(max_h * 16.0 / 9.0).max(0.0);
    (w, w * 9.0 / 16.0)
}

/// Turns a typed address into one the browser can open: a URL, a bare domain, or a safe search.
pub fn address_for(typed: &str) -> String {
    let u = typed.trim();
    let lower = u.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return u.to_string();
    }
    // [\w-]+(\.[\w-]+)+(/.*)?
    let (host, _path) = match u.find('/') {
        Some(i) => (&u[..i], &u[i..]),
        None => (u, ""),
    };
    let word = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '-');
    let parts: Vec<&str> = host.split('.').collect();
    if parts.len() >= 2 && parts.iter().all(|p| word(p)) {
        return format!("https://{u}");
    }
    format!("https://www.bing.com/search?adlt=strict&setlang=en-GB&q={}", crate::api::enc(u).replace('+', "%20"))
}

/// The stream's address for a server origin (http → ws, https → wss).
pub fn stream_url(server: &str, app: &str) -> String {
    let s = server.trim_end_matches('/');
    let ws = if let Some(rest) = s.strip_prefix("https://") {
        format!("wss://{rest}")
    } else if let Some(rest) = s.strip_prefix("http://") {
        format!("ws://{rest}")
    } else {
        s.to_string()
    };
    let app = if app.is_empty() { String::new() } else { format!("&app={app}") };
    format!("{ws}/api/desk/stream?v={PROTOCOL_VERSION}{app}")
}

/// Reconnect waits: 0.5 s, doubling to 10 s; back to 0.5 s once connected.
#[derive(Clone, Debug)]
pub struct Backoff {
    wait: Duration,
}

impl Default for Backoff {
    fn default() -> Self {
        Backoff { wait: Duration::from_millis(500) }
    }
}

impl Backoff {
    pub fn next_wait(&mut self) -> Duration {
        let w = self.wait;
        self.wait = (self.wait * 2).min(Duration::from_secs(10));
        w
    }
    pub fn reset(&mut self) {
        self.wait = Duration::from_millis(500);
    }
}

/// Click counting for `down`/`up`'s `n` (a double-click is n: 2 on the second press).
#[derive(Clone, Debug, Default)]
pub struct Clicks {
    last: Option<(Instant, f64, f64, u8)>,
}

impl Clicks {
    pub fn press(&mut self, at: Instant, x: f64, y: f64) -> u8 {
        let n = match self.last {
            Some((t, lx, ly, n)) if at.duration_since(t) < Duration::from_millis(500) && (lx - x).abs() <= 4.0 && (ly - y).abs() <= 4.0 => (n + 1).min(3),
            _ => 1,
        };
        self.last = Some((at, x, y, n));
        n
    }
    /// The count for the matching release.
    pub fn current(&self) -> u8 {
        self.last.map(|l| l.3).unwrap_or(1)
    }
}

// ── The connection ─────────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LinkStatus {
    Connecting,
    Open,
    Closed,
}

#[derive(Clone, Debug, PartialEq)]
pub enum LinkEvent {
    Status(LinkStatus),
    Message(ServerMsg),
    Frame(Frame),
    /// The server said no before the upgrade (401: signed out, 403: not from here / wrong app).
    Refused(u16),
    /// The server speaks a version this app doesn't know: the link stops.
    Unsupported(i64),
}

enum Cmd {
    Send(ClientMsg),
    Watch(Watch),
    Input(InputEvent),
    Close,
}

/// One connection to the desk's live desktop. Dropping it (or `close`) stops it.
pub struct Link {
    tx: Sender<Cmd>,
    stopped: Arc<AtomicBool>,
}

impl Drop for Link {
    fn drop(&mut self) {
        self.close();
    }
}

impl Link {
    /// Connects to `url` (from `stream_url`) with the bearer `token`, and keeps at it.
    pub fn start(url: String, token: Option<String>, mut on: impl FnMut(LinkEvent) + Send + 'static) -> Link {
        let (tx, rx) = mpsc::channel();
        let stopped = Arc::new(AtomicBool::new(false));
        let st = stopped.clone();
        std::thread::Builder::new()
            .name("kith-desk-link".into())
            .spawn(move || run(url, token, rx, st, &mut on))
            .ok();
        Link { tx, stopped }
    }
    pub fn send(&self, m: ClientMsg) {
        let _ = self.tx.send(Cmd::Send(m));
    }
    /// Start, adjust or stop pictures. Remembered, so a reconnect carries on.
    pub fn watch(&self, w: Watch) {
        let _ = self.tx.send(Cmd::Watch(w));
    }
    pub fn ack(&self, seq: i64) {
        self.send(ClientMsg::Ack { seq });
    }
    /// Queues input: presses and keys go at once, moves, wheel and text at most every 16 ms.
    pub fn input(&self, e: InputEvent) {
        let _ = self.tx.send(Cmd::Input(e));
    }
    pub fn close(&self) {
        if !self.stopped.swap(true, Ordering::SeqCst) {
            let _ = self.tx.send(Cmd::Close);
        }
    }
    pub fn is_closed(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }
}

type Ws = tungstenite::WebSocket<tungstenite::stream::MaybeTlsStream<TcpStream>>;

enum Ended {
    /// Try again after the backoff.
    Again,
    /// Stop for good.
    Stop,
}

fn run(url: String, token: Option<String>, rx: Receiver<Cmd>, stopped: Arc<AtomicBool>, on: &mut dyn FnMut(LinkEvent)) {
    let mut backoff = Backoff::default();
    let mut watch: Option<Watch> = None;
    loop {
        if stopped.load(Ordering::SeqCst) {
            break;
        }
        on(LinkEvent::Status(LinkStatus::Connecting));
        match connect(&url, token.as_deref()) {
            Ok(ws) => {
                backoff.reset();
                on(LinkEvent::Status(LinkStatus::Open));
                match session(ws, &rx, &stopped, &mut watch, on) {
                    Ended::Stop => break,
                    Ended::Again => {}
                }
            }
            Err(Some(code)) => on(LinkEvent::Refused(code)),
            Err(None) => {}
        }
        if stopped.load(Ordering::SeqCst) {
            break;
        }
        on(LinkEvent::Status(LinkStatus::Connecting));
        // Wait out the backoff, still taking commands (a watch to remember, or close).
        let until = Instant::now() + backoff.next_wait();
        loop {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            match rx.recv_timeout(left) {
                Ok(Cmd::Close) | Err(RecvTimeoutError::Disconnected) => {
                    stopped.store(true, Ordering::SeqCst);
                    break;
                }
                Ok(Cmd::Watch(w)) => watch = Some(w),
                Ok(_) => {} // nothing to send it on
                Err(RecvTimeoutError::Timeout) => break,
            }
        }
    }
    on(LinkEvent::Status(LinkStatus::Closed));
}

fn tls_config() -> Option<Arc<rustls::ClientConfig>> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let verifier = rustls_platform_verifier::Verifier::new(provider.clone()).ok()?;
    let cfg = rustls::ClientConfig::builder_with_provider(provider).with_safe_default_protocol_versions().ok()?.dangerous().with_custom_certificate_verifier(Arc::new(verifier)).with_no_client_auth();
    Some(Arc::new(cfg))
}

/// Opens the WebSocket. Err(Some(status)) when the server answered without upgrading.
fn connect(url: &str, token: Option<&str>) -> Result<Ws, Option<u16>> {
    use tungstenite::client::IntoClientRequest;
    let mut req = url.into_client_request().map_err(|_| None)?;
    if let Some(t) = token {
        req.headers_mut().insert("Authorization", format!("Bearer {t}").parse().map_err(|_| None)?);
    }
    req.headers_mut().insert("User-Agent", concat!("Kith-desktop/", env!("CARGO_PKG_VERSION")).parse().map_err(|_| None)?);
    let uri = req.uri().clone();
    let host = uri.host().ok_or(None)?;
    let tls = uri.scheme_str() == Some("wss");
    let port = uri.port_u16().unwrap_or(if tls { 443 } else { 80 });
    let addr = (host, port).to_socket_addrs().map_err(|_| None)?.next().ok_or(None)?;
    let tcp = TcpStream::connect_timeout(&addr, Duration::from_secs(10)).map_err(|_| None)?;
    tcp.set_read_timeout(Some(Duration::from_secs(15))).ok();
    tcp.set_nodelay(true).ok();
    let raw = tcp.try_clone().map_err(|_| None)?;
    let connector = if tls { Some(tungstenite::Connector::Rustls(tls_config().ok_or(None)?)) } else { Some(tungstenite::Connector::Plain) };
    let cfg = tungstenite::protocol::WebSocketConfig::default().max_message_size(Some(16 << 20));
    match tungstenite::client_tls_with_config(req, tcp, Some(cfg), connector) {
        Ok((ws, _)) => {
            // From here on, short reads so the link can send between messages.
            raw.set_read_timeout(Some(Duration::from_millis(15))).ok();
            Ok(ws)
        }
        Err(tungstenite::HandshakeError::Failure(tungstenite::Error::Http(r))) => Err(Some(r.status().as_u16())),
        Err(_) => Err(None),
    }
}

fn send(ws: &mut Ws, m: &ClientMsg) -> bool {
    ws.send(tungstenite::Message::text(m.to_json())).is_ok()
}

fn session(mut ws: Ws, rx: &Receiver<Cmd>, stopped: &AtomicBool, watch: &mut Option<Watch>, on: &mut dyn FnMut(LinkEvent)) -> Ended {
    if let Some(w) = watch.clone()
        && !send(&mut ws, &ClientMsg::Watch(w))
    {
        return Ended::Again;
    }
    let mut pending: Vec<InputEvent> = vec![];
    let mut queued_at: Option<Instant> = None;
    let mut last_ping = Instant::now();
    loop {
        // What the app wants to send.
        loop {
            match rx.try_recv() {
                Ok(Cmd::Close) | Err(mpsc::TryRecvError::Disconnected) => {
                    stopped.store(true, Ordering::SeqCst);
                    let _ = ws.close(None);
                    let _ = ws.flush();
                    return Ended::Stop;
                }
                Ok(Cmd::Send(m)) => {
                    if !send(&mut ws, &m) {
                        return Ended::Again;
                    }
                }
                Ok(Cmd::Watch(w)) => {
                    *watch = Some(w.clone());
                    if !send(&mut ws, &ClientMsg::Watch(w)) {
                        return Ended::Again;
                    }
                }
                Ok(Cmd::Input(e)) => {
                    let now_go = !matches!(e, InputEvent::Move { .. } | InputEvent::Wheel { .. } | InputEvent::Text { .. });
                    queue_input(&mut pending, e);
                    if now_go {
                        queued_at = Some(Instant::now() - Duration::from_secs(1));
                    } else if queued_at.is_none() {
                        queued_at = Some(Instant::now());
                    }
                }
                Err(mpsc::TryRecvError::Empty) => break,
            }
        }
        if queued_at.is_some_and(|t| t.elapsed() >= Duration::from_millis(16)) && !pending.is_empty() {
            for chunk in pending.chunks(64) {
                if !send(&mut ws, &ClientMsg::In { e: chunk.to_vec() }) {
                    return Ended::Again;
                }
            }
            pending.clear();
            queued_at = None;
        }
        if last_ping.elapsed() >= Duration::from_secs(25) {
            last_ping = Instant::now();
            let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0);
            if !send(&mut ws, &ClientMsg::Ping { ts }) {
                return Ended::Again;
            }
        }
        // What the server says.
        match ws.read() {
            Ok(tungstenite::Message::Text(t)) => {
                let Some(m) = parse_message(t.as_str()) else { continue };
                if let ServerMsg::Hello(h) = &m
                    && h.v != PROTOCOL_VERSION
                {
                    on(LinkEvent::Unsupported(h.v));
                    stopped.store(true, Ordering::SeqCst);
                    let _ = ws.close(None);
                    let _ = ws.flush();
                    return Ended::Stop;
                }
                on(LinkEvent::Message(m));
            }
            Ok(tungstenite::Message::Binary(b)) => {
                if let Some(f) = decode_frame(&b) {
                    on(LinkEvent::Frame(f));
                }
            }
            Ok(tungstenite::Message::Close(_)) => {
                let _ = ws.flush();
                return Ended::Again;
            }
            Ok(_) => {}
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                // Nothing yet; flush anything queued for writing (pongs, our messages).
                let _ = ws.flush();
            }
            Err(_) => return Ended::Again,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::Mutex;

    fn frame_bytes(seq: i64, img: &[u8]) -> Vec<u8> {
        let h = format!(r#"{{"seq":{seq},"ts":1795890187417,"fmt":"jpeg","vw":1280,"vh":720,"tab":0}}"#);
        let mut b = vec![1u8, (h.len() >> 8) as u8, (h.len() & 0xff) as u8];
        b.extend_from_slice(h.as_bytes());
        b.extend_from_slice(img);
        b
    }

    /// A tiny real JPEG (8 × 8, made with sips), to check decoding.
    const JPEG: &[u8] = include_bytes!("../fixtures/tiny.jpg");

    #[test]
    fn pictures_decode() {
        let f = decode_frame(&frame_bytes(412, b"JPEGDATA")).unwrap();
        assert_eq!(f.header.seq, 412);
        assert_eq!(f.header.vw, 1280.0);
        assert_eq!(f.image, b"JPEGDATA");
        assert!(decode_frame(&[2, 0, 0]).is_none());
        assert!(decode_frame(&[1, 0, 50, b'{']).is_none());
        assert!(decode_frame(&[1, 0, 2, b'{', b'}']).is_none(), "no seq");
        let (w, h, px) = decode_jpeg(JPEG).unwrap();
        assert_eq!((w, h), (8, 8));
        assert_eq!(px.len(), 8 * 8 * 3);
        assert!(decode_jpeg(b"not a jpeg").is_none());
    }

    #[test]
    fn server_messages_parse() {
        let m = parse_message(r#"{"t":"hello","v":1,"you":"Mia","role":"child","name":"Pip","view":{"w":1280,"h":720},"limits":{"eventsPerSec":120,"burst":240,"textMax":500,"window":1000},"canEdit":true,"browsing":{"enabled":true,"mode":"safelist"}}"#).unwrap();
        let ServerMsg::Hello(h) = m else { panic!() };
        assert_eq!((h.you.as_str(), h.can_edit, h.browsing.mode.as_str(), h.view.w), ("Mia", true, "safelist", 1280.0));
        let m = parse_message(r#"{"t":"state","running":true,"streaming":true,"busy":false,"url":"https://a.org/","title":"A","why":"","jobId":null,"tabs":[{"title":"A","url":"https://a.org/"}],"active":0,"driver":"Mia","robotCheck":false,"signIn":true,"browsing":{"enabled":true,"mode":"blocklist"}}"#).unwrap();
        let ServerMsg::State(s) = m else { panic!() };
        assert_eq!(s.driver.as_deref(), Some("Mia"));
        assert!(s.sign_in && s.running && s.tabs.len() == 1);
        assert!(matches!(parse_message(r#"{"t":"files"}"#), Some(ServerMsg::Files)));
        assert!(matches!(parse_message(r#"{"t":"presence","watching":["Mia","Mum"]}"#), Some(ServerMsg::Presence { watching }) if watching.len() == 2));
        assert!(matches!(parse_message(r#"{"t":"jobs","jobs":[{"id":3,"ts":1,"kind":"quiz","title":"Q","status":"working","progress":40,"file_id":null,"error":null}]}"#), Some(ServerMsg::Jobs { jobs }) if jobs[0].progress == 40.0));
        let Some(ServerMsg::Notify(n)) = parse_message(r#"{"t":"notify","id":"job-3-done","kind":"job","icon":"✅","title":"Q is ready","body":"","ts":5,"jobId":3,"fileId":"q1"}"#) else { panic!() };
        assert_eq!(n.file_id.as_deref(), Some("q1"));
        assert!(matches!(parse_message(r#"{"t":"error","code":"rate","message":"Slow down"}"#), Some(ServerMsg::Error { code, .. }) if code == "rate"));
        assert!(matches!(parse_message(r#"{"t":"cursor","x":4,"y":5,"by":"companion","who":"Pip"}"#), Some(ServerMsg::Cursor(c)) if c.by == "companion"));
        assert_eq!(parse_message(r#"{"t":"something-new","x":1}"#), Some(ServerMsg::Unknown));
        assert!(parse_message("not json").is_none());
    }

    #[test]
    fn client_messages_are_what_the_server_reads() {
        assert_eq!(ClientMsg::Watch(Watch::sized(2000.0, "auto")).to_json(), r#"{"t":"watch","on":true,"maxW":1280,"maxH":720,"quality":"auto"}"#);
        assert_eq!(ClientMsg::Watch(Watch::sized(100.0, "saver")).to_json(), r#"{"t":"watch","on":true,"maxW":320,"maxH":180,"quality":"saver"}"#);
        assert_eq!(ClientMsg::Watch(Watch::off()).to_json(), r#"{"t":"watch","on":false}"#);
        assert_eq!(ClientMsg::Ack { seq: 9 }.to_json(), r#"{"t":"ack","seq":9}"#);
        assert_eq!(ClientMsg::Takeover.to_json(), r#"{"t":"takeover"}"#);
        assert_eq!(ClientMsg::go("https://a.org").to_json(), r#"{"t":"nav","a":"go","url":"https://a.org"}"#);
        assert_eq!(ClientMsg::tab("switch", 2).to_json(), r#"{"t":"nav","a":"switch","index":2}"#);
        assert_eq!(ClientMsg::nav("back").to_json(), r#"{"t":"nav","a":"back"}"#);
        let e = ClientMsg::In { e: vec![InputEvent::Down { x: 1.0, y: 2.0, b: 0, n: 2 }, InputEvent::Key { key: "Tab".into(), shift: true }, InputEvent::Text { text: "hi".into() }] };
        assert_eq!(e.to_json(), r#"{"t":"in","e":[{"k":"down","x":1.0,"y":2.0,"b":0,"n":2},{"k":"key","key":"Tab","shift":true},{"k":"text","text":"hi"}]}"#);
    }

    #[test]
    fn input_merges_like_the_web() {
        let mut q = vec![];
        queue_input(&mut q, InputEvent::Move { x: 1.0, y: 1.0 });
        queue_input(&mut q, InputEvent::Move { x: 2.0, y: 3.0 });
        queue_input(&mut q, InputEvent::Wheel { x: 2.0, y: 3.0, dx: 0.0, dy: 16.0 });
        queue_input(&mut q, InputEvent::Wheel { x: 2.0, y: 3.0, dx: 1.0, dy: 16.0 });
        queue_input(&mut q, InputEvent::Text { text: "a".into() });
        queue_input(&mut q, InputEvent::Text { text: "b".into() });
        queue_input(&mut q, InputEvent::Key { key: "Enter".into(), shift: false });
        assert_eq!(q, vec![InputEvent::Move { x: 2.0, y: 3.0 }, InputEvent::Wheel { x: 2.0, y: 3.0, dx: 1.0, dy: 32.0 }, InputEvent::Text { text: "ab".into() }, InputEvent::Key { key: "Enter".into(), shift: false }]);
        let mut q = vec![InputEvent::Text { text: "x".repeat(499) }];
        queue_input(&mut q, InputEvent::Text { text: "yz".into() });
        assert_eq!(q.len(), 2, "no more than 500 a message");
    }

    #[test]
    fn geometry() {
        assert_eq!(to_page(50.0, 25.0, (0.0, 0.0, 100.0, 50.0)), (640.0, 360.0));
        assert_eq!(to_page(-5.0, 999.0, (0.0, 0.0, 100.0, 50.0)), (0.0, 719.0));
        assert_eq!(fit_rect(200.0, 200.0, 16.0 / 9.0), (0.0, 43.75, 200.0, 112.5));
        assert_eq!(fit_rect(1600.0, 450.0, 16.0 / 9.0), (400.0, 0.0, 800.0, 450.0));
        // Wide space, short window: limited by 78% of the window's height.
        let (w, h) = desk_size(2000.0, 900.0);
        assert!((h - 702.0).abs() < 0.01 && (w - 1248.0).abs() < 0.01);
        // Narrow space: as wide as it can be.
        assert_eq!(desk_size(444.0, 900.0), (444.0, 249.75));
        // Very tall window: never taller than 860.
        assert!((desk_size(4000.0, 2000.0).1 - 860.0).abs() < 0.01);
    }

    #[test]
    fn addresses() {
        assert_eq!(address_for(" https://a.org/x "), "https://a.org/x");
        assert_eq!(address_for("bbc.co.uk/news"), "https://bbc.co.uk/news");
        assert_eq!(address_for("owls"), "https://www.bing.com/search?adlt=strict&setlang=en-GB&q=owls");
        assert_eq!(address_for("barn owls & me"), "https://www.bing.com/search?adlt=strict&setlang=en-GB&q=barn%20owls%20%26%20me");
        assert_eq!(stream_url("https://ai.example.com/", "child"), "wss://ai.example.com/api/desk/stream?v=1&app=child");
        assert_eq!(stream_url("http://127.0.0.1:8914", ""), "ws://127.0.0.1:8914/api/desk/stream?v=1");
    }

    #[test]
    fn backoff_and_clicks() {
        let mut b = Backoff::default();
        let w: Vec<u64> = (0..7).map(|_| b.next_wait().as_millis() as u64).collect();
        assert_eq!(w, [500, 1000, 2000, 4000, 8000, 10000, 10000]);
        b.reset();
        assert_eq!(b.next_wait().as_millis(), 500);
        let mut c = Clicks::default();
        let t = Instant::now();
        assert_eq!(c.press(t, 10.0, 10.0), 1);
        assert_eq!(c.press(t + Duration::from_millis(200), 11.0, 10.0), 2);
        assert_eq!(c.current(), 2);
        assert_eq!(c.press(t + Duration::from_millis(300), 11.0, 10.0), 3);
        assert_eq!(c.press(t + Duration::from_millis(400), 11.0, 10.0), 3);
        assert_eq!(c.press(t + Duration::from_secs(2), 11.0, 10.0), 1);
        assert_eq!(c.press(t + Duration::from_millis(2100), 90.0, 10.0), 1);
    }

    /// A small fake desk stream: checks the upgrade, then plays a script per connection.
    struct Fake {
        port: u16,
        seen: Arc<Mutex<Vec<String>>>,
    }

    #[allow(clippy::type_complexity, clippy::result_large_err)]
    fn fake(conns: usize, script: fn(usize, &mut tungstenite::WebSocket<TcpStream>, &Arc<Mutex<Vec<String>>>)) -> Fake {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let seen = Arc::new(Mutex::new(vec![]));
        let s2 = seen.clone();
        std::thread::spawn(move || {
            for (i, stream) in l.incoming().take(conns).enumerate() {
                let stream = stream.unwrap();
                let s3 = s2.clone();
                let cb = move |req: &tungstenite::handshake::server::Request, resp| {
                    let auth = req.headers().get("authorization").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
                    let origin = req.headers().get("origin").is_some();
                    s3.lock().unwrap().push(format!("UPGRADE {} auth={auth} origin={origin}", req.uri()));
                    if auth != "Bearer tok" {
                        let mut r = tungstenite::handshake::server::ErrorResponse::new(Some("no".into()));
                        *r.status_mut() = tungstenite::http::StatusCode::UNAUTHORIZED;
                        return Err(r);
                    }
                    Ok(resp)
                };
                let Ok(mut ws) = tungstenite::accept_hdr(stream, cb) else { continue };
                script(i, &mut ws, &s2);
            }
        });
        Fake { port, seen }
    }

    fn read_texts(ws: &mut tungstenite::WebSocket<TcpStream>, seen: &Arc<Mutex<Vec<String>>>, n: usize) {
        for _ in 0..n {
            match ws.read() {
                Ok(tungstenite::Message::Text(t)) => seen.lock().unwrap().push(t.to_string()),
                Ok(_) => {}
                Err(_) => return,
            }
        }
    }

    fn wait_for(events: &Arc<Mutex<Vec<LinkEvent>>>, f: impl Fn(&[LinkEvent]) -> bool) -> bool {
        let until = Instant::now() + Duration::from_secs(8);
        while Instant::now() < until {
            if f(&events.lock().unwrap()) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        false
    }

    #[test]
    fn the_link_talks_to_a_desk_and_reconnects() {
        let f = fake(2, |i, ws, seen| {
            ws.send(tungstenite::Message::text(r#"{"t":"hello","v":1,"you":"Mia","role":"child","name":"Pip","view":{"w":1280,"h":720},"canEdit":true,"browsing":{"enabled":true,"mode":"blocklist"}}"#)).unwrap();
            ws.send(tungstenite::Message::text(r#"{"t":"state","running":false,"streaming":false,"busy":false,"url":"","title":"","why":"","jobId":null,"tabs":[],"active":0,"driver":null,"robotCheck":false,"signIn":false}"#)).unwrap();
            ws.send(tungstenite::Message::binary(frame_bytes(7, JPEG))).unwrap();
            if i == 0 {
                // watch, ack, then an input batch; then the connection drops.
                read_texts(ws, seen, 3);
                let _ = ws.close(None);
                let _ = ws.flush();
            } else {
                // After reconnecting the client says watch again by itself.
                read_texts(ws, seen, 1);
                std::thread::sleep(Duration::from_millis(300));
            }
        });
        let events = Arc::new(Mutex::new(vec![]));
        let e2 = events.clone();
        let link = Link::start(format!("ws://127.0.0.1:{}/api/desk/stream?v=1&app=child", f.port), Some("tok".into()), move |e| e2.lock().unwrap().push(e));
        link.watch(Watch::sized(800.0, "auto"));
        assert!(wait_for(&events, |e| e.iter().any(|x| matches!(x, LinkEvent::Frame(f) if f.header.seq == 7))));
        link.ack(7);
        link.input(InputEvent::Move { x: 1.0, y: 1.0 });
        link.input(InputEvent::Move { x: 5.0, y: 6.0 });
        link.input(InputEvent::Down { x: 5.0, y: 6.0, b: 0, n: 1 });
        // The second connection.
        assert!(wait_for(&events, |e| e.iter().filter(|x| matches!(x, LinkEvent::Status(LinkStatus::Open))).count() >= 2));
        assert!(wait_for(&events, |_| f.seen.lock().unwrap().len() >= 6));
        let seen = f.seen.lock().unwrap().clone();
        assert!(seen[0].starts_with("UPGRADE /api/desk/stream?v=1&app=child auth=Bearer tok origin=false"), "{seen:?}");
        assert_eq!(seen[1], r#"{"t":"watch","on":true,"maxW":800,"maxH":450,"quality":"auto"}"#);
        assert_eq!(seen[2], r#"{"t":"ack","seq":7}"#);
        assert_eq!(seen[3], r#"{"t":"in","e":[{"k":"move","x":5.0,"y":6.0},{"k":"down","x":5.0,"y":6.0,"b":0,"n":1}]}"#);
        assert!(seen[4].starts_with("UPGRADE"));
        assert_eq!(seen[5], seen[1], "watch again after the reconnect");
        let ev = events.lock().unwrap().clone();
        assert!(ev.iter().any(|x| matches!(x, LinkEvent::Message(ServerMsg::Hello(h)) if h.you == "Mia")));
        assert!(ev.iter().any(|x| matches!(x, LinkEvent::Message(ServerMsg::State(s)) if !s.running && !s.streaming)));
        link.close();
        assert!(wait_for(&events, |e| matches!(e.last(), Some(LinkEvent::Status(LinkStatus::Closed)))));
    }

    #[test]
    fn a_refused_upgrade_is_reported_and_tried_again() {
        let f = fake(2, |_, _, _| {});
        let events = Arc::new(Mutex::new(vec![]));
        let e2 = events.clone();
        let link = Link::start(format!("ws://127.0.0.1:{}/api/desk/stream?v=1", f.port), Some("wrong".into()), move |e| e2.lock().unwrap().push(e));
        assert!(wait_for(&events, |e| e.iter().filter(|x| matches!(x, LinkEvent::Refused(401))).count() >= 2));
        drop(link);
    }

    #[test]
    fn a_newer_protocol_stops_the_link() {
        let f = fake(1, |_, ws, _| {
            ws.send(tungstenite::Message::text(r#"{"t":"hello","v":2}"#)).unwrap();
            let _ = ws.read();
        });
        let events = Arc::new(Mutex::new(vec![]));
        let e2 = events.clone();
        let link = Link::start(format!("ws://127.0.0.1:{}/api/desk/stream?v=1", f.port), Some("tok".into()), move |e| e2.lock().unwrap().push(e));
        assert!(wait_for(&events, |e| e.iter().any(|x| matches!(x, LinkEvent::Unsupported(2)))));
        assert!(wait_for(&events, |e| matches!(e.last(), Some(LinkEvent::Status(LinkStatus::Closed)))));
        assert!(link.is_closed());
    }
}
