//! The character sheet as a PDF, for "Print or save as PDF" (SheetView.tsx prints the page with a
//! print stylesheet; the app writes the same sheet, in ink on white, as an A4 PDF and opens it in
//! Preview). No PDF library: one page or more of Helvetica text, colour swatches and the saved
//! picture. Real names are taken out of every line, as on the web.

use super::{credit_words, real_names, scrub_names, sheet_kind, you_wrote, Character, Sheet};
use std::io::Write;

const W: f64 = 595.28;
const H: f64 = 841.89;
const M: f64 = 40.0;

/// Helvetica's widths (thousandths of the size) for ASCII 32–126.
const WIDTHS: [u16; 95] = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/// A character in WinAnsi (the standard fonts' encoding), or None if it can't be printed.
fn win_ansi(c: char) -> Option<u8> {
    Some(match c {
        ' '..='~' => c as u8,
        '‘' => 0x91,
        '’' => 0x92,
        '“' => 0x93,
        '”' => 0x94,
        '•' => 0x95,
        '–' => 0x96,
        '—' => 0x97,
        '…' => 0x85,
        '€' => 0x80,
        '™' => 0x99,
        '\u{a0}'..='\u{ff}' => c as u32 as u8,
        _ => return None,
    })
}

fn width(s: &str, size: f64) -> f64 {
    s.chars()
        .filter_map(win_ansi)
        .map(|b| if (32..127).contains(&b) { WIDTHS[(b - 32) as usize] as f64 } else { 556.0 })
        .sum::<f64>()
        * size
        / 1000.0
}

/// Lines of at most `max` points wide.
fn wrap(text: &str, size: f64, max: f64) -> Vec<String> {
    let mut out = vec![];
    for para in text.split('\n') {
        let mut line = String::new();
        for word in para.split_whitespace() {
            let next = if line.is_empty() { word.to_string() } else { format!("{line} {word}") };
            if width(&next, size) <= max || line.is_empty() {
                line = next;
            } else {
                out.push(std::mem::take(&mut line));
                line = word.to_string();
            }
        }
        out.push(line);
    }
    out
}

fn pdf_string(s: &str) -> Vec<u8> {
    let mut b = vec![b'('];
    for c in s.chars() {
        let Some(x) = win_ansi(c) else { continue };
        if matches!(x, b'(' | b')' | b'\\') {
            b.push(b'\\');
        }
        b.push(x);
    }
    b.push(b')');
    b
}

#[derive(Clone, Copy)]
enum Font {
    Regular,
    Bold,
    Italic,
}

struct Doc {
    pages: Vec<Vec<u8>>,
    y: f64,
}

impl Doc {
    fn new() -> Doc {
        Doc { pages: vec![vec![]], y: H - M }
    }
    fn out(&mut self) -> &mut Vec<u8> {
        self.pages.last_mut().expect("a page")
    }
    /// Room for `h` more points, or a new page.
    fn need(&mut self, h: f64) {
        if self.y - h < M {
            self.pages.push(vec![]);
            self.y = H - M;
        }
    }
    fn text(&mut self, x: f64, y: f64, s: &str, font: Font, size: f64, rgb: (f64, f64, f64)) {
        let f = match font {
            Font::Regular => "F1",
            Font::Bold => "F2",
            Font::Italic => "F3",
        };
        let mut b = format!("{} {} {} rg BT /{f} {size} Tf {x:.2} {y:.2} Td ", rgb.0, rgb.1, rgb.2).into_bytes();
        b.extend(pdf_string(s));
        b.extend(b" Tj ET\n");
        self.out().extend(b);
    }
    /// Wrapped lines from the cursor down.
    fn para(&mut self, x: f64, s: &str, font: Font, size: f64, rgb: (f64, f64, f64), max: f64) {
        for l in wrap(s, size, max) {
            self.need(size * 1.4);
            self.y -= size * 1.4;
            self.text(x, self.y + size * 0.3, &l, font, size, rgb);
        }
    }
    fn rect(&mut self, x: f64, y: f64, w: f64, h: f64, fill: (f64, f64, f64)) {
        let b = format!("{} {} {} rg {x:.2} {y:.2} {w:.2} {h:.2} re f\n", fill.0, fill.1, fill.2);
        self.out().extend(b.into_bytes());
    }
    fn heading(&mut self, s: &str) {
        self.need(40.0);
        self.y -= 22.0;
        self.text(M, self.y, &s.to_uppercase(), Font::Bold, 9.0, GREY);
        self.y -= 4.0;
    }
}

const INK: (f64, f64, f64) = (0.11, 0.07, 0.10);
const GREY: (f64, f64, f64) = (0.35, 0.29, 0.35);
const PLUM: (f64, f64, f64) = (0.54, 0.35, 0.56);

fn hex_rgb(h: &str) -> (f64, f64, f64) {
    let n = u32::from_str_radix(h.trim_start_matches('#'), 16).unwrap_or(0xD9A3E0);
    (((n >> 16) & 255) as f64 / 255.0, ((n >> 8) & 255) as f64 / 255.0, (n & 255) as f64 / 255.0)
}

/// An RGB picture: width, height and its bytes.
pub type Rgb<'a> = (u32, u32, &'a [u8]);

/// The sheet as a PDF. `picture` is the saved picture as RGB bytes (already on white).
pub fn character_sheet(sheet: &Sheet, all: &[Character], me: &str, companion: &str, picture: Option<Rgb>) -> Vec<u8> {
    character_sheet_with_map(sheet, all, me, companion, picture, None)
}

/// The sheet, and after it their home world's map (SheetView's "Print their world’s map too":
/// the web's PrintMap after the sheet), across the page's width.
pub fn character_sheet_with_map(sheet: &Sheet, all: &[Character], me: &str, companion: &str, picture: Option<Rgb>, map: Option<Rgb>) -> Vec<u8> {
    let names = real_names(&[me]);
    let clean = |s: &str| scrub_names(s, &names);
    let mut d = Doc::new();
    let text_w = W - 2.0 * M;

    // The head: picture, "CHARACTER SHEET", name, kind, catchphrase.
    let pic_w = 84.0;
    let left = if picture.is_some() { M + pic_w + 16.0 } else { M };
    if picture.is_some() {
        let b = format!("q {pic_w} 0 0 {pic_w} {M} {:.2} cm /Im1 Do Q\n", H - M - pic_w);
        d.out().extend(b.into_bytes());
    }
    let name = clean(if sheet.name.trim().is_empty() { "New character" } else { sheet.name.trim() });
    d.y -= 12.0;
    d.text(left, d.y, "CHARACTER SHEET", Font::Bold, 9.0, GREY);
    d.y -= 4.0;
    d.para(left, &name, Font::Bold, 24.0, INK, W - M - left);
    let kind = clean(&sheet_kind(sheet));
    if !kind.is_empty() {
        d.para(left, &kind, Font::Bold, 11.0, GREY, W - M - left);
    }
    if let Some(q) = sheet.catchphrase.as_deref().filter(|q| !q.is_empty()) {
        d.para(left, &format!("“{}”", clean(q)), Font::Italic, 14.0, PLUM, W - M - left);
    }
    if picture.is_some() {
        d.y = d.y.min(H - M - pic_w);
    }

    d.heading("Turnaround and expressions");
    d.para(M, "Coming soon: views from every side and a row of faces, from their 3D look.", Font::Regular, 10.0, GREY, text_w);

    d.heading("Traits");
    let traits = sheet.traits();
    d.para(M, &if traits.is_empty() { "None picked yet.".to_string() } else { traits.join(", ") }, Font::Regular, 11.0, if traits.is_empty() { GREY } else { INK }, text_w);

    d.heading("Palette");
    if sheet.palette.is_empty() {
        d.para(M, "No colours yet.", Font::Regular, 11.0, GREY, text_w);
    } else {
        d.need(44.0);
        d.y -= 30.0;
        for (i, c) in sheet.palette.iter().enumerate() {
            let x = M + i as f64 * 62.0;
            d.rect(x, d.y, 26.0, 26.0, hex_rgb(c));
            d.text(x, d.y - 11.0, &c.to_uppercase(), Font::Bold, 8.0, GREY);
        }
        d.y -= 14.0;
    }

    d.heading("About them");
    let rows = [("Personality", "personality"), ("Powers or talents", "powers"), ("Likes", "likes"), ("Dislikes", "dislikes"), ("Look notes", "look"), ("Theme song", "themeSong")];
    let mut any = false;
    for (label, k) in rows {
        let v = sheet.field(k).trim();
        if v.is_empty() {
            continue;
        }
        any = true;
        let credit = credit_words(sheet, k, companion);
        d.para(M, &format!("{label}{}", if credit.is_empty() { String::new() } else { format!("  ({credit})") }), Font::Bold, 10.0, INK, text_w);
        d.para(M, &clean(v), Font::Regular, 11.0, INK, text_w);
        d.y -= 3.0;
    }
    if !any {
        d.para(M, "—", Font::Regular, 11.0, GREY, text_w);
    }

    d.heading("Relationships");
    if sheet.relationships.is_empty() {
        d.para(M, "No one yet.", Font::Regular, 11.0, GREY, text_w);
    }
    for r in &sheet.relationships {
        let who = r.with_id.and_then(|w| all.iter().find(|c| c.id == w)).map(|c| c.sheet.name.clone()).unwrap_or(r.with.clone());
        let who = clean(&who);
        let note = if r.note.is_empty() { String::new() } else { format!(" · {}", clean(&r.note)) };
        d.para(M, &format!("•  {} of {}{note}", r.kind, if who.is_empty() { "someone".into() } else { who }), Font::Regular, 11.0, INK, text_w);
    }

    d.heading("Story hooks");
    if sheet.hooks().is_empty() {
        d.para(M, "No story hooks yet.", Font::Regular, 11.0, GREY, text_w);
    }
    for h in sheet.hooks() {
        let pitch = if h.pitch.is_empty() { String::new() } else { format!(" · {}", clean(&h.pitch)) };
        d.para(M, &format!("•  {}{pitch}", clean(&h.title)), Font::Regular, 11.0, INK, text_w);
    }

    if !sheet.backstory.trim().is_empty() {
        let credit = credit_words(sheet, "backstory", companion);
        d.heading(&format!("Backstory{}", if credit.is_empty() { String::new() } else { format!("  ({credit})") }));
        d.para(M, &clean(&sheet.backstory), Font::Regular, 11.0, INK, text_w);
    }

    d.need(30.0);
    d.y -= 26.0;
    d.text(M, d.y, "Made in the Kith OC workshop", Font::Bold, 9.0, GREY);
    if let Some(n) = you_wrote(sheet) {
        let s = format!("you wrote {n}%");
        d.text(W - M - width(&s, 9.0), d.y, &s, Font::Bold, 9.0, GREY);
    }
    let map = map.filter(|(w, h, _)| *w > 0 && *h > 0);
    if let Some((w, h, _)) = map {
        let mw = text_w;
        let mh = mw * h as f64 / w as f64;
        d.need(mh + 16.0);
        d.y -= mh + 16.0;
        let b = format!("q {mw:.2} 0 0 {mh:.2} {M} {:.2} cm /Im2 Do Q\n", d.y);
        d.out().extend(b.into_bytes());
    }
    assemble(&d.pages, picture, map)
}

fn image_object(w: u32, h: u32, rgb: &[u8]) -> Vec<u8> {
    let mut z = flate2::write::ZlibEncoder::new(vec![], flate2::Compression::default());
    let _ = z.write_all(rgb);
    let data = z.finish().unwrap_or_default();
    let mut o = format!("<< /Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length {} >>\nstream\n", data.len()).into_bytes();
    o.extend(data);
    o.extend(b"\nendstream");
    o
}

fn assemble(pages: &[Vec<u8>], picture: Option<Rgb>, map: Option<Rgb>) -> Vec<u8> {
    // Objects: 1 catalog, 2 pages, 3–5 fonts, 6 image (or empty), then a page and its content each.
    let mut objs: Vec<Vec<u8>> = vec![];
    let first_page = 7;
    let kids: Vec<String> = (0..pages.len()).map(|i| format!("{} 0 R", first_page + i * 2)).collect();
    objs.push(b"<< /Type /Catalog /Pages 2 0 R >>".to_vec());
    objs.push(format!("<< /Type /Pages /Kids [{}] /Count {} >>", kids.join(" "), pages.len()).into_bytes());
    for f in ["Helvetica", "Helvetica-Bold", "Helvetica-Oblique"] {
        objs.push(format!("<< /Type /Font /Subtype /Type1 /BaseFont /{f} /Encoding /WinAnsiEncoding >>").into_bytes());
    }
    match picture {
        Some((w, h, rgb)) => objs.push(image_object(w, h, rgb)),
        None => objs.push(b"<< >>".to_vec()),
    }
    // The map's picture is the object after the last page.
    let map_obj = first_page + pages.len() * 2;
    let mut xs = vec![];
    if picture.is_some() {
        xs.push("/Im1 6 0 R".to_string());
    }
    if map.is_some() {
        xs.push(format!("/Im2 {map_obj} 0 R"));
    }
    let xobj = if xs.is_empty() { String::new() } else { format!("/XObject << {} >>", xs.join(" ")) };
    for (i, content) in pages.iter().enumerate() {
        objs.push(format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {W} {H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> {xobj} >> /Contents {} 0 R >>", first_page + i * 2 + 1).into_bytes());
        let mut o = format!("<< /Length {} >>\nstream\n", content.len()).into_bytes();
        o.extend(content);
        o.extend(b"\nendstream");
        objs.push(o);
    }
    if let Some((w, h, rgb)) = map {
        objs.push(image_object(w, h, rgb));
    }
    let mut out = b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n".to_vec();
    let mut offsets = vec![];
    for (i, o) in objs.iter().enumerate() {
        offsets.push(out.len());
        out.extend(format!("{} 0 obj\n", i + 1).into_bytes());
        out.extend(o);
        out.extend(b"\nendobj\n");
    }
    let xref = out.len();
    out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objs.len() + 1).into_bytes());
    for o in offsets {
        out.extend(format!("{o:010} 00000 n \n").into_bytes());
    }
    out.extend(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objs.len() + 1).into_bytes());
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn makes_a_pdf_without_her_name() {
        let sheet: Sheet = serde_json::from_value(json!({
            "name": "Luna", "species": "wolf girl", "catchphrase": "Not today!", "traits": ["brave"], "palette": ["#D9A3E0"],
            "backstory": "Sam Lee found her by the lighthouse. (A long story.)", "likes": "ramen", "relationships": [{ "with": "Kit", "kind": "rival", "note": "" }],
        }))
        .unwrap();
        let pdf = character_sheet(&sheet, &[], "Sam Lee", "Pip", Some((1, 1, &[255, 0, 0])));
        // KITH_PDF_OUT=<file> keeps it, to look at.
        if let Some(p) = std::env::var_os("KITH_PDF_OUT") {
            let px: Vec<u8> = (0..64 * 64).flat_map(|i| [(i % 64 * 4) as u8, 120, 200]).collect();
            std::fs::write(p, character_sheet(&sheet, &[], "Sam Lee", "Pip", Some((64, 64, &px)))).unwrap();
        }
        let s = String::from_utf8_lossy(&pdf);
        assert!(s.starts_with("%PDF-1.4"));
        assert!(s.ends_with("%%EOF\n"));
        assert!(s.contains("(Luna)"));
        assert!(s.contains("/Im1 Do"));
        assert!(!s.contains("Sam"), "her real name never goes on the sheet");
        assert!(s.contains("\\(A long story.\\)"));
        // A long backstory runs on to more pages rather than off the bottom.
        let long = Sheet { name: "B".into(), backstory: "word ".repeat(4000), ..Default::default() };
        let pdf = character_sheet(&long, &[], "", "Pip", None);
        let s = String::from_utf8_lossy(&pdf);
        let count: usize = s.split("/Count ").nth(1).and_then(|r| r.split(' ').next()).and_then(|n| n.parse().ok()).unwrap_or(0);
        assert!(count >= 3, "{count} pages");
    }

    #[test]
    fn the_home_worlds_map_follows_the_sheet() {
        let sheet = Sheet { name: "Luna".into(), ..Default::default() };
        let px = vec![200u8; 10 * 7 * 3];
        let pdf = character_sheet_with_map(&sheet, &[], "", "Pip", None, Some((10, 7, &px)));
        let s = String::from_utf8_lossy(&pdf);
        assert!(s.contains("/Im2 Do"));
        assert!(!s.contains("/Im1"));
        let count: usize = s.split("/Count ").nth(1).and_then(|r| r.split(' ').next()).and_then(|n| n.parse().ok()).unwrap_or(0);
        // The map's picture is the object after the last page's content.
        let obj = 7 + count * 2;
        assert!(s.contains(&format!("/Im2 {obj} 0 R")));
        assert!(s.contains(&format!("{obj} 0 obj\n<< /Type /XObject")));
        assert!(!String::from_utf8_lossy(&character_sheet(&sheet, &[], "", "Pip", None)).contains("/Im2"));
    }

    #[test]
    fn lines_wrap_to_the_page() {
        let l = wrap("the quick brown fox jumps over the lazy dog", 11.0, 100.0);
        assert!(l.len() > 1);
        assert!(l.iter().all(|x| width(x, 11.0) <= 100.0));
        assert_eq!(pdf_string("a(b)😀’"), b"(a\\(b\\)\x92)".to_vec());
    }
}
