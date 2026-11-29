//! The OC world maps (client/src/lib/ocmap.ts and the picture in screens/oc/MapEditor.tsx), ported
//! one to one: the map document, painting the terrain grid, smooth outlines, snapping, each
//! background style's look, the pin glyphs, and the map drawn as SVG text exactly as the web draws
//! it (on screen, downloaded as SVG, or rasterised for a PNG). Coordinates are 0–100 from the left
//! and from the top; the map is drawn 1000 × 700. See docs/oc-workshop.md › Map.

use serde::{Deserialize, Serialize};
use std::fmt::Write as _;

pub const MAP_W: f64 = 1000.0;
pub const MAP_H: f64 = 700.0;

/// MAP_LIMITS in packages/core/src/types.ts.
pub mod limits {
    pub const COLS: usize = 64;
    pub const ROWS: usize = 44;
    pub const REGIONS: usize = 24;
    pub const PATHS: usize = 48;
    pub const LABELS: usize = 48;
    pub const POINTS: usize = 80;
    pub const MAPS: usize = 8;
    pub const BYTES: usize = 64_000;
}

pub const STYLE_KEYS: &[&str] = &["parchment", "island", "space", "city", "forest", "snow", "desert", "sky", "underground", "grid"];
pub const PIN_ICONS: &[&str] = &["castle", "house", "school", "tower", "cave", "shop", "forest", "mountain", "lighthouse", "ship", "portal", "star", "ruin", "tree", "temple", "cafe"];

pub fn sx(x: f64) -> f64 {
    x / 100.0 * MAP_W
}
pub fn sy(y: f64) -> f64 {
    y / 100.0 * MAP_H
}

/// Math.round (halves go up).
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}
fn r1(n: f64) -> f64 {
    js_round(n * 10.0) / 10.0
}

/// A number written the way JavaScript writes it in a template string.
pub fn num(n: f64) -> String {
    let n = if n == 0.0 { 0.0 } else { n };
    format!("{n}")
}

// ── The document ──────────────────────────────────────────────────────────────────────────

pub type Point = [f64; 2];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Terrain {
    pub cols: usize,
    pub rows: usize,
    pub cells: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Region {
    pub id: String,
    pub name: String,
    pub color: String,
    pub points: Vec<Point>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MapPath {
    pub id: String,
    pub name: String,
    /// road, river or route
    pub kind: String,
    /// solid or dashed
    pub style: String,
    pub color: String,
    pub width: f64,
    pub points: Vec<Point>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to: Option<i64>,
}

impl Default for MapPath {
    fn default() -> Self {
        MapPath { id: String::new(), name: String::new(), kind: "road".into(), style: "solid".into(), color: "#8A6A4F".into(), width: 2.0, points: vec![], from: None, to: None }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Label {
    pub id: String,
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub size: f64,
    pub color: String,
}

impl Default for Label {
    fn default() -> Self {
        Label { id: String::new(), text: String::new(), x: 50.0, y: 50.0, size: 2.0, color: "#000000".into() }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Decor {
    pub compass: bool,
    pub scale: bool,
    pub cartouche: bool,
    pub title: String,
    pub scale_text: String,
}

impl Default for Decor {
    fn default() -> Self {
        Decor { compass: true, scale: false, cartouche: true, title: String::new(), scale_text: String::new() }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Layers {
    pub terrain: bool,
    pub regions: bool,
    pub paths: bool,
    pub pins: bool,
    pub labels: bool,
}

impl Default for Layers {
    fn default() -> Self {
        Layers { terrain: true, regions: true, paths: true, pins: true, labels: true }
    }
}

impl Layers {
    pub fn get(&self, k: &str) -> bool {
        match k {
            "terrain" => self.terrain,
            "regions" => self.regions,
            "paths" => self.paths,
            "pins" => self.pins,
            _ => self.labels,
        }
    }
    pub fn set(&mut self, k: &str, v: bool) {
        match k {
            "terrain" => self.terrain = v,
            "regions" => self.regions = v,
            "paths" => self.paths = v,
            "pins" => self.pins = v,
            _ => self.labels = v,
        }
    }
}

/// A map (MapDoc). Missing parts come in as the web's `fullDoc` fills them.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MapDoc {
    pub style: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub terrain: Option<Terrain>,
    pub smooth: bool,
    pub regions: Vec<Region>,
    pub paths: Vec<MapPath>,
    pub labels: Vec<Label>,
    pub decor: Decor,
    pub layers: Layers,
    pub snap: bool,
}

impl Default for MapDoc {
    fn default() -> Self {
        default_doc("parchment")
    }
}

pub fn default_doc(style: &str) -> MapDoc {
    MapDoc { style: style.into(), terrain: None, smooth: true, regions: vec![], paths: vec![], labels: vec![], decor: Decor::default(), layers: Layers::default(), snap: false }
}

/// A map from the server, with anything missing (or unknown) filled in.
pub fn full_doc(v: &serde_json::Value) -> MapDoc {
    let mut d: MapDoc = serde_json::from_value(v.clone()).unwrap_or_default();
    if !STYLE_KEYS.contains(&d.style.as_str()) {
        d.style = "parchment".into();
    }
    d
}

/// Rough size of a map's data, to warn before the server's cap.
pub fn doc_bytes(d: &MapDoc) -> usize {
    serde_json::to_string(d).map(|s| s.len()).unwrap_or(0)
}

/// A short id for a region, path or label (letters and digits, up to 12).
pub fn new_id(now_ms: u64, counter: u32) -> String {
    let base36 = |mut n: u64| {
        let digits = b"0123456789abcdefghijklmnopqrstuvwxyz";
        let mut s = vec![];
        loop {
            s.push(digits[(n % 36) as usize]);
            n /= 36;
            if n == 0 {
                break;
            }
        }
        s.reverse();
        String::from_utf8(s).unwrap_or_default()
    };
    let t = base36(now_ms);
    let t = &t[t.len().saturating_sub(6)..];
    let c = format!("{:0>2}", base36((counter % 1296) as u64));
    format!("{t}{c}").chars().take(12).collect()
}

/// 0–100, one decimal place; on the snap grid (every 2.5) when snapping.
pub fn snap(v: f64, on: bool) -> f64 {
    let c = v.clamp(0.0, 100.0);
    if on {
        js_round(c / 2.5) * 2.5
    } else {
        r1(c)
    }
}

// ── Terrain ───────────────────────────────────────────────────────────────────────────────

pub const DEFAULT_TERRAIN: (usize, usize) = (50, 35);

pub fn blank_terrain(cols: usize, rows: usize) -> Terrain {
    let (c, r) = (cols.min(limits::COLS), rows.min(limits::ROWS));
    Terrain { cols: c, rows: r, cells: ".".repeat(c * r) }
}

/// Paints a round brush (radius in cells) at x, y (0–100). `None` when nothing changes.
pub fn paint(t: &Terrain, x: f64, y: f64, radius: f64, letter: char) -> Option<Terrain> {
    let (cx, cy) = (x / 100.0 * t.cols as f64, y / 100.0 * t.rows as f64);
    let mut cells: Vec<char> = t.cells.chars().collect();
    if cells.len() != t.cols * t.rows {
        cells.resize(t.cols * t.rows, '.');
    }
    let r = radius.max(0.5);
    let mut changed = false;
    let mut row = (cy - r).floor() as i64;
    while row <= (cy + r).ceil() as i64 {
        if row >= 0 && (row as usize) < t.rows {
            let mut col = (cx - r).floor() as i64;
            while col <= (cx + r).ceil() as i64 {
                if col >= 0 && (col as usize) < t.cols {
                    let (dx, dy) = (col as f64 + 0.5 - cx, row as f64 + 0.5 - cy);
                    if dx * dx + dy * dy <= r * r {
                        let i = row as usize * t.cols + col as usize;
                        if cells[i] != letter {
                            cells[i] = letter;
                            changed = true;
                        }
                    }
                }
                col += 1;
            }
        }
        row += 1;
    }
    changed.then(|| Terrain { cols: t.cols, rows: t.rows, cells: cells.into_iter().collect() })
}

/// Paints along a stroke (every half cell), so a quick drag leaves no gaps.
pub fn paint_stroke(t: &Terrain, from: Point, to: Point, radius: f64, letter: char) -> Option<Terrain> {
    let cell_w = 100.0 / t.cols as f64;
    let steps = (((to[0] - from[0]).hypot(to[1] - from[1])) / (cell_w * 0.5)).ceil().max(1.0) as usize;
    let mut out: Option<Terrain> = None;
    for i in 0..=steps {
        let f = i as f64 / steps as f64;
        let cur = out.as_ref().unwrap_or(t);
        if let Some(n) = paint(cur, from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f, radius, letter) {
            out = Some(n);
        }
    }
    out
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Run {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// The painted cells of one letter, as rectangles (runs along each row), in drawing units.
pub fn terrain_runs(t: &Terrain, letter: char) -> Vec<Run> {
    let (w, h) = (MAP_W / t.cols as f64, MAP_H / t.rows as f64);
    let cells: Vec<char> = t.cells.chars().collect();
    let mut out = vec![];
    for row in 0..t.rows {
        let mut start: Option<usize> = None;
        for col in 0..=t.cols {
            let on = col < t.cols && cells.get(row * t.cols + col) == Some(&letter);
            if on && start.is_none() {
                start = Some(col);
            }
            if !on
                && let Some(s) = start.take() {
                    out.push(Run { x: s as f64 * w, y: row as f64 * h, w: (col - s) as f64 * w, h });
                }
        }
    }
    out
}

pub fn painted(t: Option<&Terrain>) -> bool {
    t.is_some_and(|t| t.cells.chars().any(|c| c != '.'))
}

// ── Outlines ──────────────────────────────────────────────────────────────────────────────

/// An SVG path through the points (0–100), straight or smooth (Catmull-Rom), open or closed.
pub fn outline(points: &[Point], closed: bool, smooth: bool) -> String {
    let p: Vec<(f64, f64)> = points.iter().map(|q| (sx(q[0]), sy(q[1]))).collect();
    if p.is_empty() {
        return String::new();
    }
    if p.len() < 3 || !smooth {
        let body = p.iter().map(|(x, y)| format!("{} {}", num(r1(*x)), num(r1(*y)))).collect::<Vec<_>>().join(" L");
        return format!("M{body}{}", if closed { " Z" } else { "" });
    }
    let n = p.len() as i64;
    let at = |i: i64| if closed { p[((i % n + n) % n) as usize] } else { p[i.clamp(0, n - 1) as usize] };
    let mut d = format!("M{} {}", num(r1(p[0].0)), num(r1(p[0].1)));
    let segs = if closed { n } else { n - 1 };
    for i in 0..segs {
        let (p0, p1, p2, p3) = (at(i - 1), at(i), at(i + 1), at(i + 2));
        let c1 = (p1.0 + (p2.0 - p0.0) / 6.0, p1.1 + (p2.1 - p0.1) / 6.0);
        let c2 = (p2.0 - (p3.0 - p1.0) / 6.0, p2.1 - (p3.1 - p1.1) / 6.0);
        let _ = write!(d, " C{} {} {} {} {} {}", num(r1(c1.0)), num(r1(c1.1)), num(r1(c2.0)), num(r1(c2.1)), num(r1(p2.0)), num(r1(p2.1)));
    }
    if closed {
        d.push_str(" Z");
    }
    d
}

/// The middle of a shape's points (for its name).
pub fn centre(points: &[Point]) -> Point {
    let n = points.len().max(1) as f64;
    [points.iter().map(|p| p[0]).sum::<f64>() / n, points.iter().map(|p| p[1]).sum::<f64>() / n]
}

// ── Styles ────────────────────────────────────────────────────────────────────────────────

pub struct StyleLook {
    pub name: &'static str,
    pub bg: &'static str,
    pub ink: &'static str,
    pub edge: &'static str,
    /// l w f m s n v r
    terrain: [&'static str; 8],
}

const LETTERS: [char; 8] = ['l', 'w', 'f', 'm', 's', 'n', 'v', 'r'];
const T: [&str; 8] = ["#A9C47F", "#6FA8D6", "#4F7F4A", "#9C8A78", "#E8D49A", "#F4F7FB", "#E2552D", "#C9B08A"];

const fn look(name: &'static str, bg: &'static str, ink: &'static str, edge: &'static str, over: [Option<&'static str>; 8]) -> StyleLook {
    let mut terrain = T;
    let mut i = 0;
    while i < 8 {
        if let Some(c) = over[i] {
            terrain[i] = c;
        }
        i += 1;
    }
    StyleLook { name, bg, ink, edge, terrain }
}

// The order of the overrides: l w f m s n v r.
static STYLES: [StyleLook; 10] = [
    look("Parchment", "#EAD9B5", "#4A3626", "#B89A6A", [Some("#C9B98A"), Some("#9CB7C0"), Some("#7F8F5A"), Some("#9A8064"), None, None, None, None]),
    look("Island", "#20283A", "#F3EAD9", "#3A4A66", [Some("#3B5A45"), Some("#2B3B5A"), Some("#2F4B36"), Some("#6D7F6A"), Some("#B9A774"), None, None, None]),
    look("Space", "#0E0B24", "#E9E3FF", "#2C2560", [Some("#5B4B8A"), Some("#25407A"), Some("#3F7A6B"), Some("#8A7BB0"), Some("#B79B6A"), Some("#D9E4FF"), None, Some("#7C6FB0")]),
    look("City", "#D9D6CF", "#2C2C34", "#A9A59C", [Some("#C3D3A8"), None, Some("#7FA36B"), Some("#9A9590"), None, None, None, Some("#F7F5EF")]),
    look("Forest", "#34513A", "#F1EBD9", "#22382A", [Some("#5E7F4F"), Some("#5A8FA8"), Some("#203C28"), None, None, None, None, Some("#A68A5E")]),
    look("Snow", "#EEF3F8", "#2A3446", "#B9C8D9", [Some("#DCE6EF"), Some("#8DB6DA"), Some("#4C6E62"), Some("#A9B4C2"), None, Some("#FFFFFF"), None, None]),
    look("Desert", "#E8C98E", "#4A2F18", "#C79A5C", [Some("#D7AE6E"), Some("#5FA3B8"), Some("#7A8F4A"), Some("#A9774A"), Some("#F1DBA8"), None, None, None]),
    look("Sky", "#A9D2F3", "#1E3550", "#7FB2DC", [Some("#F7FBFF"), Some("#7FB8E6"), Some("#9FD49A"), Some("#D5DDE8"), Some("#FFE9B0"), None, None, None]),
    look("Underground", "#2A211C", "#F0E2CF", "#120D0A", [Some("#5A4636"), Some("#24505F"), Some("#3D5E3A"), Some("#77675A"), Some("#8E7550"), None, None, Some("#A3896A")]),
    look("Blank grid", "#F6F4EE", "#2A2A33", "#D8D4C8", [None; 8]),
];

pub fn style(key: &str) -> &'static StyleLook {
    &STYLES[STYLE_KEYS.iter().position(|k| *k == key).unwrap_or(0)]
}

impl StyleLook {
    pub fn terrain(&self, letter: char) -> &'static str {
        LETTERS.iter().position(|c| *c == letter).map(|i| self.terrain[i]).unwrap_or("#000000")
    }
}

/// The terrain kinds in the order the web's Paint sheet lists them (TERRAIN_NAMES).
pub const TERRAIN_NAMES: &[(char, &str)] = &[('l', "Land"), ('w', "Water"), ('f', "Forest"), ('m', "Mountains"), ('s', "Sand"), ('n', "Snow"), ('v', "Lava"), ('r', "Roads")];
/// The order they're painted in (water under land under the rest).
pub const TERRAIN_ORDER: [char; 8] = ['w', 'l', 's', 'n', 'f', 'm', 'v', 'r'];

/// A small seeded generator (mulberry32), so a style's stars, trees or rocks are the same every time.
pub struct Seeded(u32);

impl Seeded {
    pub fn new(seed: u32) -> Self {
        Seeded(seed)
    }
    pub fn next_f64(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }
}

// ── Pins ──────────────────────────────────────────────────────────────────────────────────

pub const PIN_NAMES: &[&str] = &["Castle", "House", "School", "Tower", "Cave", "Shop", "Forest", "Mountain", "Lighthouse", "Ship", "Portal", "Star", "Ruin", "Tree", "Temple", "Café"];
/// Each pin's glyph, drawn in a 24 × 24 box (same order as PIN_ICONS).
pub const PIN_GLYPHS: &[&str] = &[
    "M4 21V9h3v3h2V9h2v3h2V9h2v3h2V9h3v12h-6v-4a2 2 0 0 0-4 0v4z",
    "M3 11l9-7 9 7v10h-6v-6H9v6H3z",
    "M12 3l10 5-10 5L2 8zM6 11v4c0 2 3 4 6 4s6-2 6-4v-4l-6 3z",
    "M8 21V9H6V3h3v2h2V3h2v2h2V3h3v6h-2v12z",
    "M2 20c1-8 5-14 10-14s9 6 10 14h-6c0-3-2-6-4-6s-4 3-4 6z",
    "M3 9l2-5h14l2 5c0 2-1 3-3 3s-3-1-3-3c0 2-1 3-3 3s-3-1-3-3c0 2-1 3-3 3S3 11 3 9zM5 13h14v8h-5v-5h-4v5H5z",
    "M7 2l5 8H9.5l3.5 5H8v5H6v-5H1l3.5-5H2zM17 6l4 6h-2l3 4h-4v4h-2v-4h-4l3-4h-2z",
    "M1 20L9 6l4 6 2-3 8 11z",
    "M10 2h4l1 4H9zM9 7h6l2 14H7zM4 4l4 2M20 4l-4 2",
    "M2 15h20l-3 6H5zM11 2v11H4zM13 5l6 8h-6z",
    "M12 2c4 0 7 4.5 7 10s-3 10-7 10-7-4.5-7-10 3-10 7-10zm0 4c-2 0-3.5 2.7-3.5 6s1.5 6 3.5 6 3.5-2.7 3.5-6-1.5-6-3.5-6z",
    "M12 2l3 7 7.5.6-5.7 4.8 1.8 7.3L12 17.8l-6.6 3.9 1.8-7.3L1.5 9.6 9 9z",
    "M2 22v-2h20v2zM4 19V8h3v11zM10.5 19V4h3v15zM17 19v-8h3v8z",
    "M12 2a6 6 0 0 1 6 6 5 5 0 0 1-4 5v9h-4v-9a5 5 0 0 1-4-5 6 6 0 0 1 6-6z",
    "M12 2l10 6H2zM4 9h16v2H4zM5 12h2.5v7H5zM10.75 12h2.5v7h-2.5zM16.5 12H19v7h-2.5zM3 20h18v2H3z",
    "M3 8h13v5a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5zM16 9h1.5a3 3 0 0 1 0 6H16v-2h1.5a1 1 0 0 0 0-2H16zM2 20h16v2H2z",
];
pub const PIN_COLOURS: &[&str] = &["#F7A055", "#E2557A", "#9C6ADE", "#4F8FE0", "#3FAE8C", "#E8C547", "#8A6A4F", "#5A5A6E"];
pub const AREA_COLOURS: &[&str] = &["#E7B4EE", "#9CC2E8", "#A9D79B", "#F5C38A", "#F29C9C", "#CDB8F2", "#F2E28A", "#B9C4CC"];
pub const PATH_COLOURS: &[&str] = &["#8A6A4F", "#5FA3D6", "#E2557A", "#2A2A33", "#F7A055", "#3FAE8C"];

pub fn pin_size(size: u8) -> f64 {
    match size {
        1 => 22.0,
        3 => 40.0,
        _ => 30.0,
    }
}

pub fn glyph(icon: &str) -> &'static str {
    PIN_GLYPHS[PIN_ICONS.iter().position(|p| *p == icon).unwrap_or(11)]
}

/// A pin's look (the place's own, or a star in Kith's orange).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PinLook {
    pub icon: String,
    pub color: String,
    pub size: u8,
}

impl Default for PinLook {
    fn default() -> Self {
        PinLook { icon: "star".into(), color: "#F7A055".into(), size: 2 }
    }
}

/// A place as the map draws it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct MapPlace {
    pub id: i64,
    pub name: String,
    pub x: f64,
    pub y: f64,
    pub pin: PinLook,
}

// ── The picture ───────────────────────────────────────────────────────────────────────────

/// What part of the map is in view (drawing units; the height is w × 0.7).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View {
    pub x: f64,
    pub y: f64,
    pub w: f64,
}

pub const FULL: View = View { x: 0.0, y: 0.0, w: MAP_W };

impl View {
    /// Zoom and pan stay within reach of the map.
    pub fn clamp(self) -> View {
        let w = self.w.clamp(220.0, MAP_W);
        View { w, x: self.x.max(-w * 0.5).min(MAP_W - w * 0.5), y: self.y.max(-w * 0.35).min(MAP_H - w * 0.35) }
    }
    /// A point on the screen (0–1 across and down the stage) to the map (0–100).
    pub fn to_map(self, fx: f64, fy: f64) -> Point {
        let x = self.x + fx * self.w;
        let y = self.y + fy * self.w * 0.7;
        [(x / MAP_W * 100.0).clamp(0.0, 100.0), (y / MAP_H * 100.0).clamp(0.0, 100.0)]
    }
    /// Zooms by `f` round the point at (fx, fy) on the stage.
    pub fn zoom_at(self, fx: f64, fy: f64, f: f64) -> View {
        let [mx, my] = self.to_map(fx, fy);
        let w = (self.w / f).clamp(220.0, MAP_W);
        let (px, py) = (mx / 100.0 * MAP_W, my / 100.0 * MAP_H);
        View { w, x: px - (px - self.x) / self.w * w, y: py - (py - self.y) / (self.w * 0.7) * w * 0.7 }.clamp()
    }
}

fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            c if (c as u32) < 0x20 => {}
            c => o.push(c),
        }
    }
    o
}

/// A colour that's safe in an attribute (the server checks colours; this keeps the SVG well formed).
fn col(c: &str) -> String {
    if c.starts_with('#') && c.len() <= 9 && c[1..].chars().all(|x| x.is_ascii_hexdigit()) {
        c.into()
    } else {
        "#000000".into()
    }
}

/// The editor's marks drawn over the map (never in a download).
#[derive(Clone, Debug, Default)]
pub struct Marks<'a> {
    /// What's selected: a region, path or label id, or `pin-<id>`.
    pub selected: Option<&'a str>,
    /// The region or path being drawn, and whether it's a region.
    pub draft: &'a [Point],
    pub draft_region: bool,
    /// The editor is showing it (the snap grid and selection glow).
    pub editing: bool,
}

/// The map as SVG, exactly as MapArt draws it. `for_file`: the whole map with its size, for a
/// download (no editor marks).
pub fn map_svg(doc: &MapDoc, name: &str, places: &[MapPlace], uid: &str, view: View, marks: &Marks, for_file: bool) -> String {
    let look = style(&doc.style);
    let l = &doc.layers;
    let title = if doc.decor.title.is_empty() { name } else { doc.decor.title.as_str() };
    let (bg, ink) = (look.bg, look.ink);
    let sel = |id: &str| marks.editing && marks.selected == Some(id);
    let glow = format!(" filter=\"url(#{uid}-sel)\"");
    let mut s = String::with_capacity(16_384);
    let vb = if for_file { "0 0 1000 700".to_string() } else { format!("{} {} {} {}", num(view.x), num(view.y), num(view.w), num(view.w * 0.7)) };
    let size = if for_file { " width=\"1000\" height=\"700\"" } else { "" };
    let places_words = places.iter().map(|p| p.name.as_str()).collect::<Vec<_>>().join(", ");
    let _ = write!(
        s,
        "<svg class=\"ocm-svg\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"{vb}\"{size} role=\"img\" aria-label=\"{}\">",
        esc(&format!("{title}: {}", if places_words.is_empty() { "no places yet" } else { &places_words }))
    );
    let _ = write!(
        s,
        "<defs><radialGradient id=\"{uid}-vig\" cx=\"50%\" cy=\"50%\" r=\"70%\"><stop offset=\"60%\" stop-color=\"#000\" stop-opacity=\"0\"/><stop offset=\"100%\" stop-color=\"#6B4A22\" stop-opacity=\"0.35\"/></radialGradient>\
<filter id=\"{uid}-goo\" x=\"-5%\" y=\"-5%\" width=\"110%\" height=\"110%\"><feGaussianBlur stdDeviation=\"11\"/><feColorMatrix values=\"1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 30 -14\"/></filter>"
    );
    if marks.editing {
        let _ = write!(s, "<filter id=\"{uid}-sel\" x=\"-20%\" y=\"-20%\" width=\"140%\" height=\"140%\"><feDropShadow dx=\"0\" dy=\"0\" stdDeviation=\"6\" flood-color=\"#fff\"/></filter>");
    }
    s.push_str("</defs>");
    backdrop(&mut s, &doc.style, uid);

    if let (true, Some(t)) = (l.terrain, doc.terrain.as_ref())
        && painted(Some(t)) {
            s.push_str("<g class=\"ocm-terrain\">");
            for k in TERRAIN_ORDER {
                let runs = terrain_runs(t, k);
                if runs.is_empty() {
                    continue;
                }
                let filter = if doc.smooth { format!(" filter=\"url(#{uid}-goo)\"") } else { String::new() };
                let _ = write!(s, "<g fill=\"{}\"{filter}>", look.terrain(k));
                for r in runs {
                    let _ = write!(s, "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"/>", num(r.x), num(r.y), num(r.w + 0.6), num(r.h + 0.6));
                }
                s.push_str("</g>");
            }
            s.push_str("</g>");
        }
    if l.regions {
        for r in &doc.regions {
            let [cx, cy] = centre(&r.points);
            let c = col(&r.color);
            let _ = write!(s, "<g data-kind=\"region\" data-id=\"{}\" class=\"ocm-region\">", esc(&r.id));
            let g = if sel(&r.id) { glow.as_str() } else { "" };
            let _ = write!(s, "<path d=\"{}\" fill=\"{c}\" fill-opacity=\"0.32\" stroke=\"{c}\" stroke-width=\"4\" stroke-dasharray=\"14 8\"{g}/>", outline(&r.points, true, doc.smooth));
            if !r.name.is_empty() {
                let _ = write!(
                    s,
                    "<text x=\"{}\" y=\"{}\" text-anchor=\"middle\" font-size=\"26\" font-weight=\"800\" letter-spacing=\"4\" fill=\"{ink}\" opacity=\"0.75\" font-family=\"Georgia, serif\">{}</text>",
                    num(sx(cx)),
                    num(sy(cy)),
                    esc(&r.name.to_uppercase())
                );
            }
            s.push_str("</g>");
        }
    }
    if l.paths {
        for p in &doc.paths {
            let w = if p.kind == "river" { p.width * 4.0 } else { p.width * 2.5 };
            let d = outline(&p.points, false, doc.smooth || p.kind == "river");
            let dash = if p.style == "dashed" { format!(" stroke-dasharray=\"{} {}\"", num(w * 2.2), num(w * 1.6)) } else { String::new() };
            let g = if sel(&p.id) { glow.as_str() } else { "" };
            let _ = write!(
                s,
                "<g data-kind=\"path\" data-id=\"{}\" class=\"ocm-path\"><path d=\"{d}\" fill=\"none\" stroke=\"transparent\" stroke-width=\"{}\"/><path d=\"{d}\" fill=\"none\" stroke=\"{}\" stroke-width=\"{}\" stroke-linecap=\"round\" stroke-linejoin=\"round\"{dash}{g}/></g>",
                esc(&p.id),
                num(w.max(24.0)),
                col(&p.color),
                num(w)
            );
        }
    }
    if l.labels {
        for lb in &doc.labels {
            let deco = if sel(&lb.id) { " text-decoration=\"underline\"" } else { "" };
            let _ = write!(
                s,
                "<text data-kind=\"label\" data-id=\"{}\" class=\"ocm-label\" x=\"{}\" y=\"{}\" text-anchor=\"middle\" font-size=\"{}\" font-weight=\"800\" fill=\"{}\" stroke=\"{bg}\" stroke-width=\"5\" paint-order=\"stroke\" font-family=\"Georgia, serif\"{deco}>{}</text>",
                esc(&lb.id),
                num(sx(lb.x)),
                num(sy(lb.y)),
                num(12.0 + lb.size * 8.0),
                col(&lb.color),
                esc(&lb.text)
            );
        }
    }
    if l.pins {
        for p in places {
            let z = pin_size(p.pin.size);
            let g = if sel(&format!("pin-{}", p.id)) { glow.as_str() } else { "" };
            let _ = write!(s, "<g data-kind=\"pin\" data-id=\"{}\" class=\"ocm-pin\" transform=\"translate({} {})\">", p.id, num(sx(p.x)), num(sy(p.y)));
            let _ = write!(
                s,
                "<path d=\"M0 0 C {} {} {} {} {} {} A {} {} 0 1 1 {} {} C {} {} {} {} 0 0 Z\" fill=\"{}\" stroke=\"#2A170C\" stroke-width=\"2\"{g}/>",
                num(-z * 0.35),
                num(-z * 0.55),
                num(-z * 0.75),
                num(-z * 0.9),
                num(-z * 0.75),
                num(-z * 1.3),
                num(z * 0.75),
                num(z * 0.75),
                num(z * 0.75),
                num(-z * 1.3),
                num(z * 0.75),
                num(-z * 0.9),
                num(z * 0.35),
                num(-z * 0.55),
                col(&p.pin.color)
            );
            let _ = write!(s, "<path d=\"{}\" fill=\"#fff\" transform=\"translate({} {}) scale({})\"/>", glyph(&p.pin.icon), num(-z * 0.45), num(-z * 1.75), num(z * 0.9 / 24.0));
            let _ = write!(
                s,
                "<text y=\"{}\" text-anchor=\"middle\" font-size=\"{}\" font-weight=\"800\" fill=\"{ink}\" stroke=\"{bg}\" stroke-width=\"4\" paint-order=\"stroke\" font-family=\"system-ui, sans-serif\">{}</text></g>",
                num(z * 0.62 + 4.0),
                13 + p.pin.size as u32 * 2,
                esc(&p.name)
            );
        }
    }
    if doc.decor.compass {
        let _ = write!(
            s,
            "<g transform=\"translate({} 82)\"><circle r=\"46\" fill=\"none\" stroke=\"{ink}\" stroke-width=\"2\" opacity=\"0.6\"/><path d=\"M0 -44 L9 0 L0 44 L-9 0 Z\" fill=\"{ink}\" opacity=\"0.85\"/><path d=\"M-44 0 L0 -7 L44 0 L0 7 Z\" fill=\"{ink}\" opacity=\"0.45\"/><text y=\"-52\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"{ink}\" font-family=\"Georgia, serif\">N</text></g>",
            num(MAP_W - 78.0)
        );
    }
    if doc.decor.scale {
        let words = if doc.decor.scale_text.is_empty() { "a day's walk" } else { doc.decor.scale_text.as_str() };
        let _ = write!(
            s,
            "<g transform=\"translate(40 {})\"><rect width=\"160\" height=\"10\" fill=\"none\" stroke=\"{ink}\" stroke-width=\"2\"/><rect width=\"40\" height=\"10\" fill=\"{ink}\"/><rect x=\"80\" width=\"40\" height=\"10\" fill=\"{ink}\"/><text y=\"-8\" font-size=\"15\" font-weight=\"800\" fill=\"{ink}\" font-family=\"system-ui, sans-serif\">{}</text></g>",
            num(MAP_H - 46.0),
            esc(words)
        );
    }
    if doc.decor.cartouche && !title.is_empty() {
        let w = (60.0 + title.encode_utf16().count() as f64 * 15.0).min(420.0);
        let _ = write!(
            s,
            "<g transform=\"translate(30 26)\"><rect width=\"{}\" height=\"56\" rx=\"10\" fill=\"{bg}\" stroke=\"{ink}\" stroke-width=\"2.5\" opacity=\"0.94\"/><text x=\"{}\" y=\"37\" text-anchor=\"middle\" font-size=\"26\" font-weight=\"600\" fill=\"{ink}\" font-family=\"Georgia, serif\">{}</text></g>",
            num(w),
            num(w / 2.0),
            esc(title)
        );
    }
    let _ = write!(s, "<text x=\"{}\" y=\"{}\" text-anchor=\"end\" font-size=\"13\" font-weight=\"800\" fill=\"{ink}\" opacity=\"0.55\" font-family=\"system-ui, sans-serif\">made in Kith</text>", num(MAP_W - 14.0), num(MAP_H - 12.0));
    if marks.editing && !for_file {
        s.push_str("<g data-ed=\"\" pointer-events=\"none\">");
        if doc.snap && view.w < MAP_W + 1.0 {
            s.push_str("<g opacity=\"0.25\">");
            for i in 0..41 {
                let _ = write!(
                    s,
                    "<g stroke=\"{ink}\" stroke-width=\"0.8\"><line x1=\"{a}\" y1=\"0\" x2=\"{a}\" y2=\"700\"/><line x1=\"0\" y1=\"{b}\" x2=\"1000\" y2=\"{b}\"/></g>",
                    a = num(i as f64 * 25.0),
                    b = num(i as f64 * 17.5)
                );
            }
            s.push_str("</g>");
        }
        if !marks.draft.is_empty() {
            let closed = marks.draft_region && marks.draft.len() > 2;
            let fill = if marks.draft_region { "rgba(231,180,238,0.25)" } else { "none" };
            let _ = write!(s, "<path d=\"{}\" fill=\"{fill}\" stroke=\"#E7B4EE\" stroke-width=\"4\" stroke-dasharray=\"10 6\"/>", outline(marks.draft, closed, false));
            for p in marks.draft {
                let _ = write!(s, "<circle cx=\"{}\" cy=\"{}\" r=\"7\" fill=\"#fff\" stroke=\"#9C6ADE\" stroke-width=\"3\"/>", num(sx(p[0])), num(sy(p[1])));
            }
        }
        s.push_str("</g>");
    }
    s.push_str("</svg>");
    if for_file {
        format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n{s}")
    } else {
        s
    }
}

fn backdrop(s: &mut String, key: &str, uid: &str) {
    let look = style(key);
    s.push_str("<g class=\"ocm-bg\" aria-hidden=\"true\">");
    let _ = write!(s, "<rect x=\"-1000\" y=\"-700\" width=\"3000\" height=\"2100\" fill=\"{}\"/><rect width=\"1000\" height=\"700\" fill=\"{}\"/>", look.edge, look.bg);
    let dots = |seed: u32, n: usize, s: &mut String, draw: &dyn Fn(f64, f64, f64) -> String| {
        let mut rnd = Seeded::new(seed);
        for _ in 0..n {
            let (x, y, r) = (rnd.next_f64() * MAP_W, rnd.next_f64() * MAP_H, rnd.next_f64());
            s.push_str(&draw(x, y, r));
        }
    };
    match key {
        "parchment" => {
            let _ = write!(s, "<rect width=\"1000\" height=\"700\" fill=\"url(#{uid}-vig)\"/>");
        }
        "island" => s.push_str("<g><path fill=\"#3B5A45\" stroke=\"#6D8F6A\" stroke-width=\"4\" d=\"M80 140 C140 42 340 28 440 84 C540 21 740 42 820 112 C950 154 960 280 860 350 C800 441 600 462 480 420 C360 469 160 448 100 364 C20 308 30 210 80 140 Z\"/><path fill=\"#4D6E4E\" d=\"M300 210 C360 168 480 182 500 231 C530 280 440 322 360 308 C290 294 260 252 300 210 Z\"/></g>"),
        "space" => dots(7, 120, s, &|x, y, r| format!("<circle cx=\"{}\" cy=\"{}\" r=\"{}\" fill=\"#fff\" opacity=\"{}\"/>", num(x), num(y), num(0.8 + r * 2.2), num(0.25 + r * 0.6))),
        "city" => {
            for i in 0..21 {
                let a = num(i as f64 * 50.0);
                let _ = write!(s, "<g stroke=\"#C8C4BA\" stroke-width=\"3\"><line x1=\"{a}\" y1=\"0\" x2=\"{a}\" y2=\"700\"/><line x1=\"0\" y1=\"{a}\" x2=\"1000\" y2=\"{a}\"/></g>");
            }
        }
        "forest" => dots(11, 140, s, &|x, y, r| format!("<circle cx=\"{}\" cy=\"{}\" r=\"{}\" fill=\"#2A4430\" opacity=\"0.6\"/>", num(x), num(y), num(5.0 + r * 9.0))),
        "snow" => dots(13, 90, s, &|x, y, r| format!("<circle cx=\"{}\" cy=\"{}\" r=\"{}\" fill=\"#C9D7E6\"/>", num(x), num(y), num(1.5 + r * 2.5))),
        "desert" => {
            for i in 0..9 {
                let _ = write!(s, "<path d=\"M-20 {} q 120 -40 250 0 t 250 0 t 250 0 t 300 0\" fill=\"none\" stroke=\"#D2AF72\" stroke-width=\"4\" opacity=\"0.7\"/>", 70 + i * 75);
            }
        }
        "sky" => dots(17, 14, s, &|x, y, r| format!("<ellipse cx=\"{}\" cy=\"{}\" rx=\"{}\" ry=\"{}\" fill=\"#fff\" opacity=\"0.55\"/>", num(x), num(y), num(40.0 + r * 60.0), num(14.0 + r * 16.0))),
        "underground" => dots(19, 160, s, &|x, y, r| format!("<circle cx=\"{}\" cy=\"{}\" r=\"{}\" fill=\"#3E322A\"/>", num(x), num(y), num(1.5 + r * 4.0))),
        "grid" => {
            for i in 0..41 {
                let (c, w) = if i % 4 != 0 { ("#E6E2D7", 1) } else { ("#D3CEC0", 2) };
                let a = num(i as f64 * 25.0);
                let _ = write!(s, "<g stroke=\"{c}\" stroke-width=\"{w}\"><line x1=\"{a}\" y1=\"0\" x2=\"{a}\" y2=\"700\"/><line x1=\"0\" y1=\"{a}\" x2=\"1000\" y2=\"{a}\"/></g>");
            }
        }
        _ => {}
    }
    s.push_str("</g>");
}

// ── What's under the pointer (the web asks the browser; here it's worked out) ─────────────

#[derive(Clone, Debug, PartialEq)]
pub enum Hit {
    Pin(i64),
    Label(String),
    Path(String),
    Region(String),
}

fn text_w(s: &str, size: f64) -> f64 {
    s.chars().count() as f64 * size * 0.56
}

fn seg_dist(p: (f64, f64), a: (f64, f64), b: (f64, f64)) -> f64 {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let len = dx * dx + dy * dy;
    let t = if len == 0.0 { 0.0 } else { (((p.0 - a.0) * dx + (p.1 - a.1) * dy) / len).clamp(0.0, 1.0) };
    (p.0 - a.0 - t * dx).hypot(p.1 - a.1 - t * dy)
}

fn inside(p: (f64, f64), poly: &[(f64, f64)]) -> bool {
    let mut inn = false;
    let n = poly.len();
    for i in 0..n {
        let (a, b) = (poly[i], poly[(i + n - 1) % n]);
        if (a.1 > p.1) != (b.1 > p.1) && p.0 < (b.0 - a.0) * (p.1 - a.1) / (b.1 - a.1) + a.0 {
            inn = !inn;
        }
    }
    inn
}

/// The topmost thing at a point on the map (0–100), as it's drawn: pins over labels over paths
/// over regions. `px`: one screen pixel in drawing units (paths are easier to tap when zoomed out).
pub fn hit(doc: &MapDoc, places: &[MapPlace], at: Point, px: f64) -> Option<Hit> {
    let p = (sx(at[0]), sy(at[1]));
    let l = &doc.layers;
    if l.pins {
        for pl in places.iter().rev() {
            let z = pin_size(pl.pin.size);
            let (x, y) = (sx(pl.x), sy(pl.y));
            let head = (p.0 - x).abs() <= z * 0.75 && p.1 <= y && p.1 >= y - z * 2.05;
            let fs = 13.0 + pl.pin.size as f64 * 2.0;
            let base = y + z * 0.62 + 4.0;
            let words = (p.0 - x).abs() <= text_w(&pl.name, fs) / 2.0 + 2.0 && p.1 <= base + 4.0 && p.1 >= base - fs;
            if head || words {
                return Some(Hit::Pin(pl.id));
            }
        }
    }
    if l.labels {
        for lb in doc.labels.iter().rev() {
            let fs = 12.0 + lb.size * 8.0;
            let (x, y) = (sx(lb.x), sy(lb.y));
            if (p.0 - x).abs() <= text_w(&lb.text, fs) / 2.0 + 3.0 && p.1 <= y + fs * 0.25 && p.1 >= y - fs * 0.85 {
                return Some(Hit::Label(lb.id.clone()));
            }
        }
    }
    if l.paths {
        for pa in doc.paths.iter().rev() {
            let w = if pa.kind == "river" { pa.width * 4.0 } else { pa.width * 2.5 };
            let reach = w.max(24.0).max(px * 12.0) / 2.0;
            let pts: Vec<(f64, f64)> = pa.points.iter().map(|q| (sx(q[0]), sy(q[1]))).collect();
            if pts.windows(2).any(|s| seg_dist(p, s[0], s[1]) <= reach) {
                return Some(Hit::Path(pa.id.clone()));
            }
        }
    }
    if l.regions {
        for r in doc.regions.iter().rev() {
            let pts: Vec<(f64, f64)> = r.points.iter().map(|q| (sx(q[0]), sy(q[1]))).collect();
            if pts.len() >= 3 && inside(p, &pts) {
                return Some(Hit::Region(r.id.clone()));
            }
        }
    }
    None
}

/// A file name for a download, as the web's `fileName(title || name, "map", "map", kind)` makes it.
pub fn file_name(name: &str, kind: &str) -> String {
    let clean: String = name.chars().filter(|c| c.is_alphanumeric() || *c == ' ' || *c == '-' || *c == '_').collect();
    let base = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    let base = if base.is_empty() { "map".to_string() } else { base };
    format!("{} map.{kind}", base.chars().take(60).collect::<String>())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terrain_starts_blank_inside_the_caps() {
        let t = blank_terrain(DEFAULT_TERRAIN.0, DEFAULT_TERRAIN.1);
        assert_eq!(t.cells.len(), t.cols * t.rows);
        assert!(!painted(Some(&t)));
        let big = blank_terrain(500, 500);
        assert_eq!((big.cols, big.rows), (limits::COLS, limits::ROWS));
    }

    #[test]
    fn a_round_brush_paints_only_the_cells_under_it() {
        let t = paint(&blank_terrain(10, 10), 50.0, 50.0, 1.5, 'w').unwrap();
        assert!(painted(Some(&t)));
        assert_eq!(t.cells.len(), 100);
        assert_eq!(t.cells.chars().filter(|c| *c == 'w').count(), 4);
        assert_eq!(t.cells.chars().next(), Some('.'));
        assert!(paint(&t, 50.0, 50.0, 1.5, 'w').is_none());
        assert!(!painted(Some(&paint(&t, 50.0, 50.0, 3.0, '.').unwrap())));
    }

    #[test]
    fn a_stroke_leaves_no_gaps_and_runs_merge() {
        let t = paint_stroke(&blank_terrain(20, 10), [0.0, 50.0], [100.0, 50.0], 0.6, 'r').unwrap();
        assert_eq!(&t.cells[100..120], "r".repeat(20));
        let runs = terrain_runs(&t, 'r');
        assert_eq!(runs.len(), 2);
        for r in runs {
            assert_eq!((r.x, r.w), (0.0, 1000.0));
        }
    }

    #[test]
    fn outlines_and_snapping() {
        assert_eq!(outline(&[[0.0, 0.0], [10.0, 10.0]], false, true), "M0 0 L100 70");
        let smooth = outline(&[[0.0, 0.0], [50.0, 0.0], [50.0, 50.0]], true, true);
        assert!(smooth.starts_with("M0 0 C") && smooth.ends_with('Z'));
        assert_eq!(outline(&[], true, true), "");
        assert_eq!(centre(&[[0.0, 0.0], [10.0, 0.0], [10.0, 10.0], [0.0, 10.0]]), [5.0, 5.0]);
        assert_eq!(snap(12.34, true), 12.5);
        assert_eq!(snap(12.34, false), 12.3);
        assert_eq!(snap(140.0, false), 100.0);
        assert_eq!(snap(-3.0, true), 0.0);
    }

    #[test]
    fn styles_pins_and_the_document() {
        for k in STYLE_KEYS {
            assert!(style(k).bg.starts_with('#') && style(k).bg.len() == 7);
        }
        assert_eq!(style("space").name, "Space");
        assert_eq!(style("space").terrain('r'), "#7C6FB0");
        assert_eq!(style("grid").terrain('l'), "#A9C47F");
        assert_eq!(PIN_ICONS.len(), 16);
        assert_eq!(PIN_GLYPHS.len(), 16);
        assert!(PIN_GLYPHS.iter().all(|g| g.starts_with('M')));
        let d = full_doc(&serde_json::json!({ "style": "space", "layers": { "terrain": false } }));
        assert_eq!(d.style, "space");
        assert!(d.smooth && !d.layers.terrain && d.layers.pins && d.decor.compass);
        let mut big = default_doc("parchment");
        big.terrain = Some(blank_terrain(64, 44));
        big.regions = (0..limits::REGIONS).map(|i| Region { id: format!("r{i}"), name: "A long region name here".into(), color: "#AABBCC".into(), points: vec![[55.5, 44.4]; 12] }).collect();
        big.labels = (0..limits::LABELS).map(|i| Label { id: format!("l{i}"), text: "A label of a fair length".into(), x: 1.0, y: 1.0, size: 2.0, color: "#000000".into() }).collect();
        assert!(doc_bytes(&big) < limits::BYTES);
        // Only the shape's own keys go back to the server (it refuses unknown ones).
        let v = serde_json::to_value(default_doc("island")).unwrap();
        let keys: Vec<&str> = v.as_object().unwrap().keys().map(|k| k.as_str()).collect();
        assert_eq!(keys.len(), 8);
        assert!(v["decor"].get("scaleText").is_some());
    }

    #[test]
    fn the_seeded_generator_matches_the_web() {
        // mulberry32(7), as ocmap.ts's `seeded` gives it.
        let mut r = Seeded::new(7);
        let a = r.next_f64();
        assert!((0.0..1.0).contains(&a));
        let mut r2 = Seeded::new(7);
        assert_eq!(r2.next_f64(), a);
        assert!((Seeded::new(1).next_f64() - 0.6270739405881613).abs() < 1e-12);
    }

    #[test]
    fn the_picture_has_every_part_and_escapes_words() {
        let mut d = default_doc("parchment");
        d.terrain = paint(&blank_terrain(50, 35), 50.0, 50.0, 2.0, 'l');
        d.regions.push(Region { id: "a1".into(), name: "North".into(), color: "#E7B4EE".into(), points: vec![[10.0, 10.0], [30.0, 10.0], [20.0, 30.0]] });
        d.labels.push(Label { id: "b1".into(), text: "<Here & there>".into(), ..Label::default() });
        let places = [MapPlace { id: 3, name: "Lantern Bay".into(), x: 40.0, y: 40.0, pin: PinLook::default() }];
        let svg = map_svg(&d, "World map", &places, "m1", FULL, &Marks::default(), true);
        assert!(svg.starts_with("<?xml"));
        assert!(svg.contains("width=\"1000\" height=\"700\""));
        assert!(svg.contains("url(#m1-goo)") && svg.contains("NORTH") && svg.contains("&lt;Here &amp; there&gt;"));
        assert!(svg.contains("Lantern Bay") && svg.contains("made in Kith") && svg.contains(">World map</text>"));
        assert!(!svg.contains("data-ed"));
        let ed = map_svg(&d, "World map", &places, "m1", FULL, &Marks { selected: Some("pin-3"), editing: true, ..Marks::default() }, false);
        assert!(ed.contains("data-ed") && ed.contains("url(#m1-sel)"));
    }

    #[test]
    fn hits_go_to_the_topmost_thing() {
        let mut d = default_doc("parchment");
        d.regions.push(Region { id: "r".into(), name: String::new(), color: "#E7B4EE".into(), points: vec![[0.0, 0.0], [60.0, 0.0], [60.0, 60.0], [0.0, 60.0]] });
        d.paths.push(MapPath { id: "p".into(), points: vec![[0.0, 30.0], [60.0, 30.0]], ..MapPath::default() });
        let places = [MapPlace { id: 9, name: "Bay".into(), x: 20.0, y: 50.0, pin: PinLook::default() }];
        assert_eq!(hit(&d, &places, [10.0, 10.0], 1.0), Some(Hit::Region("r".into())));
        assert_eq!(hit(&d, &places, [40.0, 30.0], 1.0), Some(Hit::Path("p".into())));
        assert_eq!(hit(&d, &places, [20.0, 47.0], 1.0), Some(Hit::Pin(9)));
        assert_eq!(hit(&d, &places, [90.0, 90.0], 1.0), None);
        d.layers.regions = false;
        assert_eq!(hit(&d, &places, [10.0, 10.0], 1.0), None);
    }

    #[test]
    fn zoom_and_pan_stay_on_the_map() {
        let v = FULL.zoom_at(0.5, 0.5, 2.0);
        assert_eq!(v.w, 500.0);
        assert!((v.x - 250.0).abs() < 1e-9);
        assert_eq!(FULL.zoom_at(0.5, 0.5, 100.0).w, 220.0);
        assert_eq!(View { x: 5000.0, y: -5000.0, w: 500.0 }.clamp(), View { x: 750.0, y: -175.0, w: 500.0 });
        assert_eq!(FULL.to_map(0.5, 0.5), [50.0, 50.0]);
    }

    #[test]
    fn ids_are_short_letters_and_digits() {
        let id = new_id(1_700_000_000_000, 5);
        assert!(id.len() <= 12 && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()));
        assert_ne!(new_id(1_700_000_000_000, 5), new_id(1_700_000_000_000, 6));
    }
}
