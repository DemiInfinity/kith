//! The desk's window manager, as the web does it (client/src/desktop/wm.ts): windows open, move,
//! resize, minimise, maximise and stack; the layout is saved per person (PUT /api/desk/desktop)
//! and comes back next time. Pure, so it's tested here.

use serde::Serialize;
use serde_json::Value;

pub const APPS: &[&str] = &["browser", "files", "todo", "journal", "item", "about"];
pub const MIN_W: f64 = 280.0;
pub const MIN_H: f64 = 180.0;
/// Below this width the desktop works like a phone: every window fills the screen.
pub const NARROW: f64 = 640.0;
/// The title bar must stay reachable.
const TITLE: f64 = 36.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum WinState {
    Normal,
    Min,
    Max,
}

impl WinState {
    pub fn as_str(self) -> &'static str {
        match self {
            WinState::Normal => "normal",
            WinState::Min => "min",
            WinState::Max => "max",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Win {
    pub id: String,
    pub app: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub z: i64,
    pub state: WinState,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub w: f64,
    pub h: f64,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Wm {
    pub windows: Vec<Win>,
    pub focused: Option<String>,
}

fn size_of(app: &str) -> (f64, f64) {
    match app {
        "browser" => (900.0, 580.0),
        "files" => (560.0, 420.0),
        "todo" => (380.0, 480.0),
        "journal" => (440.0, 460.0),
        "item" => (680.0, 500.0),
        _ => (420.0, 320.0),
    }
}

pub fn win_id(app: &str, item: Option<&str>) -> String {
    if app == "item" {
        format!("item:{}", item.unwrap_or(""))
    } else {
        app.to_string()
    }
}

fn round(v: f64) -> f64 {
    // JavaScript's Math.round: halves go up.
    (v + 0.5).floor()
}

/// Keeps a window on the desktop with its title bar reachable, and at least the minimum size.
pub fn clamp_win(w: &Win, b: Bounds) -> Win {
    let width = MIN_W.max(w.w.min(MIN_W.max(b.w)));
    let height = MIN_H.max(w.h.min(MIN_H.max(b.h)));
    let x = (-(width - 80.0)).max(w.x.min(b.w - 80.0));
    let y = 0f64.max(w.y.min(b.h - TITLE));
    Win { w: round(width), h: round(height), x: round(x), y: round(y), ..w.clone() }
}

impl Wm {
    fn top_z(&self) -> i64 {
        self.windows.iter().map(|w| w.z).max().unwrap_or(0)
    }
    pub fn get(&self, id: &str) -> Option<&Win> {
        self.windows.iter().find(|w| w.id == id)
    }
    fn update(&mut self, id: &str, f: impl FnOnce(&Win) -> Win) {
        if let Some(i) = self.windows.iter().position(|w| w.id == id) {
            self.windows[i] = f(&self.windows[i]);
        }
    }
    fn top_visible(ws: &[Win]) -> Option<String> {
        ws.iter().filter(|w| w.state != WinState::Min).max_by_key(|w| w.z).map(|w| w.id.clone())
    }
    /// Keeps z small (1…n) so it never grows without end.
    fn renumber(&mut self) {
        let mut order: Vec<(i64, usize)> = self.windows.iter().enumerate().map(|(i, w)| (w.z, i)).collect();
        order.sort();
        for (rank, (_, i)) in order.into_iter().enumerate() {
            self.windows[i].z = rank as i64 + 1;
        }
    }

    pub fn focus(&mut self, id: &str) {
        let Some(w) = self.get(id) else { return };
        let top = self.top_z();
        let z = if w.z == top && self.focused.as_deref() == Some(id) { w.z } else { top + 1 };
        for x in self.windows.iter_mut().filter(|x| x.id == id) {
            x.z = z;
            if x.state == WinState::Min {
                x.state = WinState::Normal;
            }
        }
        self.focused = Some(id.to_string());
        self.renumber();
    }

    /// Opens an app (or brings it back if it's open already).
    pub fn open(&mut self, app: &str, item: Option<&str>, title: Option<&str>, b: Bounds) {
        let id = win_id(app, item);
        if self.get(&id).is_some() {
            self.update(&id, |w| Win { state: if w.state == WinState::Min { WinState::Normal } else { w.state }, title: title.map(str::to_string).or_else(|| w.title.clone()), ..w.clone() });
            self.focus(&id);
            return;
        }
        let (sw, sh) = size_of(app);
        let n = self.windows.iter().filter(|w| w.state != WinState::Min).count();
        let w = sw.min(round(b.w * 0.92));
        let h = sh.min(round(b.h * 0.9));
        let step = (n % 7) as f64 * 28.0;
        let x = 8f64.max(round((b.w - w) / 2.0) - 84.0 + step);
        let y = 8f64.max(round((b.h - h) / 3.0) + step);
        let state = if b.w < NARROW { WinState::Max } else { WinState::Normal };
        let win = clamp_win(&Win { id: id.clone(), app: app.into(), item: item.map(str::to_string), title: title.map(str::to_string), x, y, w, h, z: self.top_z() + 1, state }, b);
        self.windows.push(win);
        self.focused = Some(id);
    }

    pub fn close(&mut self, id: &str) {
        self.windows.retain(|w| w.id != id);
        if self.focused.as_deref() == Some(id) {
            self.focused = Self::top_visible(&self.windows);
        }
    }

    pub fn move_to(&mut self, id: &str, x: f64, y: f64, b: Bounds) {
        self.update(id, |w| if w.state == WinState::Max { w.clone() } else { clamp_win(&Win { x, y, ..w.clone() }, b) });
    }

    pub fn resize(&mut self, id: &str, nw: f64, nh: f64, b: Bounds) {
        self.update(id, |w| if w.state == WinState::Max { w.clone() } else { clamp_win(&Win { w: nw, h: nh, ..w.clone() }, b) });
    }

    pub fn minimise(&mut self, id: &str) {
        self.update(id, |w| Win { state: WinState::Min, ..w.clone() });
        if self.focused.as_deref() == Some(id) {
            self.focused = Self::top_visible(&self.windows);
        }
    }

    pub fn toggle_max(&mut self, id: &str) {
        self.update(id, |w| Win { state: if w.state == WinState::Max { WinState::Normal } else { WinState::Max }, ..w.clone() });
        self.focus(id);
    }

    pub fn restore(&mut self, id: &str) {
        self.update(id, |w| Win { state: if w.state == WinState::Min { WinState::Normal } else { w.state }, ..w.clone() });
        self.focus(id);
    }

    pub fn set_title(&mut self, id: &str, title: &str) {
        let t: String = title.chars().take(120).collect();
        self.update(id, |w| Win { title: Some(t), ..w.clone() });
    }

    /// The desktop changed size: every window still fits.
    pub fn fit(&mut self, b: Bounds) {
        for w in self.windows.iter_mut() {
            *w = clamp_win(w, b);
        }
    }

    /// A saved layout (checked by `parse_layout`).
    pub fn load(&mut self, raw: &Value, b: Bounds) -> bool {
        let Some(l) = parse_layout(raw) else { return false };
        let windows: Vec<Win> = l.windows.iter().map(|w| clamp_win(w, b)).collect();
        let focused = match l.focused {
            Some(f) if windows.iter().any(|w| w.id == f && w.state != WinState::Min) => Some(f),
            _ => Self::top_visible(&windows),
        };
        self.windows = windows;
        self.focused = focused;
        true
    }

    /// Only the windows `keep` says yes to (things moved to the bin close).
    pub fn keep(&mut self, keep: impl Fn(&str) -> bool) -> bool {
        let before = self.windows.len();
        self.windows.retain(|w| keep(&w.id));
        if self.windows.len() == before {
            return false;
        }
        if !self.windows.iter().any(|w| Some(&w.id) == self.focused.as_ref()) {
            self.focused = Self::top_visible(&self.windows);
        }
        true
    }

    /// Windows in stacking order, bottom first.
    pub fn stacked(&self) -> Vec<Win> {
        let mut v = self.windows.clone();
        v.sort_by_key(|w| w.z);
        v
    }

    /// What's saved on the server.
    pub fn to_layout(&self) -> Value {
        let windows: Vec<Win> = self.windows.iter().map(|w| Win { w: w.w.max(120.0), h: w.h.max(80.0), ..w.clone() }).collect();
        serde_json::json!({ "v": 1, "windows": windows, "focused": self.focused })
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Layout {
    pub windows: Vec<Win>,
    pub focused: Option<String>,
}

/// A saved layout, checked: anything odd is dropped rather than trusted.
pub fn parse_layout(raw: &Value) -> Option<Layout> {
    let r = raw.as_object()?;
    if r.get("v").and_then(Value::as_f64) != Some(1.0) {
        return None;
    }
    let list = r.get("windows")?.as_array()?;
    let mut windows: Vec<Win> = vec![];
    for x in list.iter().take(24) {
        let Some(x) = x.as_object() else { continue };
        let num = |k: &str| x.get(k).and_then(Value::as_f64).filter(|v| v.is_finite());
        let (Some(id), Some(app)) = (x.get("id").and_then(Value::as_str), x.get("app").and_then(Value::as_str)) else { continue };
        if !APPS.contains(&app) {
            continue;
        }
        let (Some(wx), Some(wy), Some(ww), Some(wh), Some(wz)) = (num("x"), num("y"), num("w"), num("h"), num("z")) else { continue };
        let item = x.get("item").and_then(Value::as_str).map(str::to_string);
        if app == "item" && item.is_none() {
            continue;
        }
        if windows.iter().any(|o| o.id == id) {
            continue;
        }
        let state = match x.get("state").and_then(Value::as_str) {
            Some("min") => WinState::Min,
            Some("max") => WinState::Max,
            _ => WinState::Normal,
        };
        let title = x.get("title").and_then(Value::as_str).map(|t| t.chars().take(120).collect());
        windows.push(Win { id: id.into(), app: app.into(), item, title, x: wx, y: wy, w: ww, h: wh, z: round(wz).max(0.0) as i64, state });
    }
    Some(Layout { windows, focused: r.get("focused").and_then(Value::as_str).map(str::to_string) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const B: Bounds = Bounds { w: 1100.0, h: 640.0 };

    #[test]
    fn opening_places_and_focuses_like_the_web() {
        let mut s = Wm::default();
        s.open("browser", None, None, B);
        let w = s.get("browser").unwrap();
        // w = min(900, 1012) = 900, h = min(580, 576) = 576; x = 100 - 84 = 16; y = round(64/3) = 21
        assert_eq!((w.x, w.y, w.w, w.h, w.z, w.state), (16.0, 21.0, 900.0, 576.0, 1, WinState::Normal));
        s.open("files", None, None, B);
        let f = s.get("files").unwrap();
        assert_eq!((f.x, f.y), (270.0 - 84.0 + 28.0, 73.0 + 28.0));
        assert_eq!(s.focused.as_deref(), Some("files"));
        // Opening again brings it to the front rather than opening a second one.
        s.open("browser", None, None, B);
        assert_eq!(s.windows.len(), 2);
        assert_eq!(s.focused.as_deref(), Some("browser"));
        assert_eq!(s.stacked().last().unwrap().id, "browser");
        assert_eq!(s.stacked().iter().map(|w| w.z).collect::<Vec<_>>(), [1, 2]);
    }

    #[test]
    fn narrow_desktops_maximise() {
        let mut s = Wm::default();
        s.open("item", Some("q1"), Some("Quiz"), Bounds { w: 444.0, h: 204.0 });
        let w = s.get("item:q1").unwrap();
        assert_eq!(w.state, WinState::Max);
        assert_eq!(w.title.as_deref(), Some("Quiz"));
    }

    #[test]
    fn moving_and_resizing_stay_on_the_desktop() {
        let mut s = Wm::default();
        s.open("todo", None, None, B);
        s.move_to("todo", -5000.0, -40.0, B);
        let w = s.get("todo").unwrap();
        assert_eq!((w.x, w.y), (-(380.0 - 80.0), 0.0));
        s.move_to("todo", 5000.0, 5000.0, B);
        let w = s.get("todo").unwrap();
        assert_eq!((w.x, w.y), (1020.0, 604.0));
        s.resize("todo", 10.0, 10.0, B);
        let w = s.get("todo").unwrap();
        assert_eq!((w.w, w.h), (MIN_W, MIN_H));
        s.resize("todo", 9000.0, 9000.0, B);
        assert_eq!(s.get("todo").unwrap().w, 1100.0);
        s.toggle_max("todo");
        s.move_to("todo", 3.0, 3.0, B);
        assert_eq!(s.get("todo").unwrap().state, WinState::Max);
        assert_ne!(s.get("todo").unwrap().x, 3.0, "a maximised window doesn't move");
    }

    #[test]
    fn minimise_restore_close() {
        let mut s = Wm::default();
        s.open("browser", None, None, B);
        s.open("files", None, None, B);
        s.minimise("files");
        assert_eq!(s.focused.as_deref(), Some("browser"));
        s.restore("files");
        assert_eq!(s.get("files").unwrap().state, WinState::Normal);
        assert_eq!(s.focused.as_deref(), Some("files"));
        s.close("files");
        assert_eq!(s.focused.as_deref(), Some("browser"));
        s.minimise("browser");
        assert_eq!(s.focused, None);
        // Focusing a minimised window brings it back.
        s.focus("browser");
        assert_eq!(s.get("browser").unwrap().state, WinState::Normal);
    }

    #[test]
    fn layouts_round_trip_and_odd_ones_are_dropped() {
        let mut s = Wm::default();
        s.open("browser", None, None, B);
        s.open("item", Some("q1"), Some("Quiz"), B);
        s.minimise("browser");
        let l = s.to_layout();
        let mut t = Wm::default();
        assert!(t.load(&l, B));
        assert_eq!(t, s);
        let raw = json!({"v": 1, "focused": "gone", "windows": [
            {"id": "browser", "app": "browser", "x": 10, "y": 10, "w": 500, "h": 300, "z": 2, "state": "max"},
            {"id": "browser", "app": "browser", "x": 10, "y": 10, "w": 500, "h": 300, "z": 3},
            {"id": "x", "app": "terminal", "x": 0, "y": 0, "w": 1, "h": 1, "z": 1},
            {"id": "item:", "app": "item", "x": 0, "y": 0, "w": 1, "h": 1, "z": 1},
            {"id": "todo", "app": "todo", "x": "1", "y": 0, "w": 1, "h": 1, "z": 1},
            {"id": "files", "app": "files", "x": 20, "y": 20, "w": 9999, "h": 10, "z": 1, "state": "weird", "title": "t".repeat(300)}
        ]});
        let mut t = Wm::default();
        assert!(t.load(&raw, B));
        assert_eq!(t.windows.len(), 2);
        assert_eq!(t.focused.as_deref(), Some("browser"));
        let f = t.get("files").unwrap();
        assert_eq!((f.w, f.h, f.state), (1100.0, MIN_H, WinState::Normal));
        assert_eq!(f.title.as_ref().unwrap().chars().count(), 120);
        assert!(!t.load(&json!({"v": 2, "windows": []}), B));
        assert!(!t.load(&Value::Null, B));
    }

    #[test]
    fn keep_and_fit() {
        let mut s = Wm::default();
        s.open("browser", None, None, B);
        s.open("item", Some("gone"), None, B);
        assert!(s.keep(|id| !id.starts_with("item:")));
        assert!(!s.keep(|_| true));
        assert_eq!(s.focused.as_deref(), Some("browser"));
        s.fit(Bounds { w: 400.0, h: 300.0 });
        let w = s.get("browser").unwrap();
        assert_eq!((w.w, w.h), (400.0, 300.0));
        s.set_title("browser", &"é".repeat(200));
        assert_eq!(s.get("browser").unwrap().title.as_ref().unwrap().chars().count(), 120);
    }
}
