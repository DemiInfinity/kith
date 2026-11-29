//! SVG things from the desk (sketches, palettes, posters), made safe to draw natively.
//!
//! The SVG is parsed as XML (no DTD, so no entity tricks) and written out again with only SVG
//! elements and plain attributes: no scripts, no `<foreignObject>`, no `<image>` (nothing is ever
//! fetched or read from disk), no event handlers, no links out, and no reference that isn't to
//! something inside the same picture (`#id`). What comes out is drawn with Slint's SVG support.

const SVG_NS: &str = "http://www.w3.org/2000/svg";
const XLINK_NS: &str = "http://www.w3.org/1999/xlink";
const MAX: usize = 4 << 20;

/// Elements that are dropped with everything inside them.
const DROP: &[&str] = &["script", "foreignObject", "image", "feImage", "iframe", "video", "audio", "canvas", "object", "embed", "handler", "listener", "set", "animate", "animateMotion", "animateTransform", "animateColor", "discard", "cursor", "font-face-uri"];

/// Is every `url(…)` in this value a reference inside the picture (`url(#id)`)?
fn urls_are_local(v: &str) -> bool {
    let lower = v.to_ascii_lowercase();
    let mut rest = lower.as_str();
    while let Some(i) = rest.find("url(") {
        let after = rest[i + 4..].trim_start_matches([' ', '\t', '\n', '\r', '"', '\'']);
        if !after.starts_with('#') {
            return false;
        }
        rest = &rest[i + 4..];
    }
    !lower.contains("@import") && !lower.contains("expression(") && !lower.contains("javascript:")
}

fn esc(s: &str, out: &mut String) {
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if (c as u32) < 0x20 && !matches!(c, '\n' | '\r' | '\t') => {}
            c => out.push(c),
        }
    }
}

fn write(n: roxmltree::Node, out: &mut String) {
    if n.is_text() {
        if let Some(t) = n.text() {
            esc(t, out);
        }
        return;
    }
    if !n.is_element() {
        return;
    }
    let tag = n.tag_name();
    if tag.namespace() != Some(SVG_NS) || DROP.contains(&tag.name()) {
        return;
    }
    // A link out becomes a plain group: its picture stays, the link goes.
    let name = if tag.name() == "a" { "g" } else { tag.name() };
    if name == "style" {
        let css: String = n.children().filter_map(|c| c.text()).collect();
        if !urls_are_local(&css) {
            return;
        }
    }
    out.push('<');
    out.push_str(name);
    if n.parent().is_some_and(|p| p.is_root()) {
        out.push_str(" xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\"");
    }
    for a in n.attributes() {
        let an = a.name();
        let key = match a.namespace() {
            None => an.to_string(),
            Some(XLINK_NS) if an == "href" => "xlink:href".into(),
            Some("http://www.w3.org/XML/1998/namespace") if an == "space" => "xml:space".into(),
            _ => continue,
        };
        let v = a.value();
        let lower = an.to_ascii_lowercase();
        if lower.starts_with("on") || key == "xmlns" {
            continue;
        }
        if (lower == "href" || key == "xlink:href") && !v.trim_start().starts_with('#') {
            continue;
        }
        if !urls_are_local(v) {
            continue;
        }
        out.push(' ');
        out.push_str(&key);
        out.push_str("=\"");
        esc(v, out);
        out.push('"');
    }
    out.push('>');
    for c in n.children() {
        write(c, out);
    }
    out.push_str("</");
    out.push_str(name);
    out.push('>');
}

/// The picture, safe to draw; None if it isn't an SVG we can read.
pub fn clean(svg: &str) -> Option<String> {
    if svg.len() > MAX {
        return None;
    }
    let opts = roxmltree::ParsingOptions { allow_dtd: false, ..Default::default() };
    let doc = roxmltree::Document::parse_with_options(svg, opts).ok()?;
    let root = doc.root_element();
    if root.tag_name().name() != "svg" || root.tag_name().namespace() != Some(SVG_NS) {
        return None;
    }
    let mut out = String::with_capacity(svg.len());
    write(root, &mut out);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::clean;

    #[test]
    fn scripts_handlers_images_and_links_out_go() {
        let s = clean(r##"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10" onload="alert(1)">
            <script>alert(1)</script>
            <defs><linearGradient id="g"><stop offset="0" stop-color="#f00"/></linearGradient></defs>
            <rect width="10" height="10" fill="url(#g)" onclick="x()"/>
            <image href="https://evil.example/x.png" width="5" height="5"/>
            <use xlink:href="other.svg#a"/><use href="#g"/>
            <a href="https://evil.example"><circle r="2" fill="url(https://evil.example/f)" stroke="red"/></a>
            <foreignObject><div xmlns="http://www.w3.org/1999/xhtml">hi</div></foreignObject>
            <style>rect { fill: url(http://evil.example/p) }</style>
            <style>circle { stroke: blue }</style>
            <text x="1" y="5" style="font-family: sans">A &amp; B</text>
        </svg>"##)
        .unwrap();
        for bad in ["script", "alert", "onload", "onclick", "evil.example", "image", "other.svg", "foreignObject", "<a"] {
            assert!(!s.contains(bad), "{bad} in {s}");
        }
        for good in ["url(#g)", "<use href=\"#g\">", "<g><circle r=\"2\" stroke=\"red\">", "circle { stroke: blue }", "A &amp; B", "viewBox=\"0 0 10 10\""] {
            assert!(s.contains(good), "{good} missing from {s}");
        }
        assert!(s.starts_with("<svg xmlns=\"http://www.w3.org/2000/svg\""));
    }

    #[test]
    fn not_svg_or_tricky_xml_is_refused() {
        assert!(clean("<html><body/></html>").is_none());
        assert!(clean("<svg>no namespace</svg>").is_none());
        assert!(clean(r#"<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg xmlns="http://www.w3.org/2000/svg">&a;</svg>"#).is_none());
        assert!(clean("not xml at all").is_none());
    }
}
