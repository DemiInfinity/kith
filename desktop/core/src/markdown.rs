//! Pip's replies (and desk items in "md" format) are Markdown. This turns them into a plain tree with
//! the same safety rules as the web client's parser (client/src/lib/markdown.ts):
//!
//! - Raw HTML is never interpreted: `<script>` stays the text "<script>".
//! - A link only becomes a link when its address is http, https or mailto; anything else stays
//!   text. Control characters and spaces in an address are refused outright.
//! - Images are never loaded: `![alt](url)` becomes a link (when the address is allowed), so
//!   nothing is fetched from the web just by showing a message.
//! - ```md / ```markdown fences are flagged `markdown` and shown verbatim, like every code block.
//! - Single newlines are line breaks, as in chat. Bare https:// addresses become links.
//! - Very long text is cut; very deep nesting is shown as plain text. Nothing panics.
//!
//! Parsing is pulldown-cmark (CommonMark + tables, strikethrough, task lists). The UI then draws
//! the tree with `flatten` (rows) and `inline_markup`, which writes each row's inline content back
//! out as a tiny, fully escaped CommonMark string for Slint's StyledText. Because every character
//! of her (or Pip's) text is escaped there, only the bold/italic/strike/code/link markup this module
//! itself writes can ever take effect.

use pulldown_cmark::{Alignment, CodeBlockKind, Event, HeadingLevel, Options, Parser, Tag, TagEnd};

/// Longer text is cut (with an ellipsis) rather than parsed: chat never needs this much.
pub const MAX_LENGTH: usize = 100_000;
/// How deep quotes, lists and emphasis may nest before the rest is shown as plain text.
pub const MAX_DEPTH: usize = 16;

#[derive(Clone, Debug, PartialEq)]
pub enum Inline {
    Text(String),
    Strong(Vec<Inline>),
    Em(Vec<Inline>),
    Del(Vec<Inline>),
    Code(String),
    Link { href: String, host: String, children: Vec<Inline> },
    Br,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Align {
    None,
    Left,
    Center,
    Right,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ListItem {
    pub checked: Option<bool>,
    pub children: Vec<Block>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Block {
    Paragraph(Vec<Inline>),
    Heading { level: u8, children: Vec<Inline> },
    Code { lang: String, text: String, markdown: bool },
    Quote(Vec<Block>),
    List { ordered: bool, start: u64, loose: bool, items: Vec<ListItem> },
    Table { align: Vec<Align>, header: Vec<Vec<Inline>>, rows: Vec<Vec<Vec<Inline>>> },
    Hr,
}

// ── Links ──────────────────────────────────────────────────────────────────────────────────────

/// The address if it is safe to link to (http, https or mailto), otherwise None.
pub fn safe_href(raw: &str) -> Option<String> {
    let href = raw.trim();
    if href.is_empty() || href.chars().any(|c| (c as u32) <= 0x20 || (0x7f..=0x9f).contains(&(c as u32)) || c.is_whitespace()) {
        return None;
    }
    let lower = href.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        let after = &href[href.find("://")? + 3..];
        if after.is_empty() || after.starts_with(['/', '?', '#']) {
            return None;
        }
        let u = url::Url::parse(href).ok()?;
        return (matches!(u.scheme(), "http" | "https") && u.host().is_some()).then(|| u.to_string());
    }
    if let Some(addr) = lower.strip_prefix("mailto:") {
        let mut parts = addr.split('@');
        let (a, b, rest) = (parts.next(), parts.next(), parts.next());
        if rest.is_none() && a.is_some_and(|a| !a.is_empty()) && b.is_some_and(|b| !b.is_empty()) {
            return Some(href.to_string());
        }
    }
    None
}

/// The part of an address worth showing beside a link: the host, or the email address.
pub fn link_host(href: &str) -> String {
    if href.len() >= 7 && href[..7].eq_ignore_ascii_case("mailto:") {
        return href[7..].to_string();
    }
    url::Url::parse(href)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_string()))
        .unwrap_or_default()
}

fn link(href: String, children: Vec<Inline>) -> Inline {
    let host = link_host(&href);
    Inline::Link { href, host, children: unlink(children) }
}

/// Links can't hold links: any inside a label become their plain contents.
fn unlink(nodes: Vec<Inline>) -> Vec<Inline> {
    nodes
        .into_iter()
        .flat_map(|n| match n {
            Inline::Link { children, .. } => unlink(children),
            Inline::Strong(k) => vec![Inline::Strong(unlink(k))],
            Inline::Em(k) => vec![Inline::Em(unlink(k))],
            Inline::Del(k) => vec![Inline::Del(unlink(k))],
            other => vec![other],
        })
        .collect()
}

/// Trailing punctuation usually belongs to the sentence, not the address.
fn trim_bare_url(mut url: &str) -> &str {
    loop {
        let Some(last) = url.chars().last() else { return url };
        if ".,:;!?'\"*_~".contains(last) {
            url = &url[..url.len() - 1];
            continue;
        }
        if last == ')' && url.matches('(').count() < url.matches(')').count() {
            url = &url[..url.len() - 1];
            continue;
        }
        return url;
    }
}

/// Bare http(s):// addresses in plain text become links.
fn autolink(text: &str, out: &mut Vec<Inline>) {
    let mut rest = text;
    let mut prev_word = false;
    loop {
        let found = (0..rest.len()).find(|&i| {
            rest.is_char_boundary(i)
                && (rest[i..].len() >= 7)
                && (rest[i..].get(..7).is_some_and(|s| s.eq_ignore_ascii_case("http://")) || rest[i..].get(..8).is_some_and(|s| s.eq_ignore_ascii_case("https://")))
                && !(if i == 0 { prev_word } else { rest[..i].chars().last().is_some_and(char::is_alphanumeric) })
        });
        let Some(i) = found else {
            push_text(out, rest);
            return;
        };
        let end = rest[i..].find(|c: char| c.is_whitespace() || c == '<' || c == '>').map_or(rest.len(), |e| i + e);
        let url = trim_bare_url(&rest[i..end]);
        match safe_href(url) {
            Some(href) => {
                push_text(out, &rest[..i]);
                out.push(link(href, vec![Inline::Text(url.to_string())]));
                rest = &rest[i + url.len()..];
            }
            None => {
                let step = i + rest[i..].chars().next().map_or(1, char::len_utf8);
                push_text(out, &rest[..step]);
                rest = &rest[step..];
            }
        }
        prev_word = false;
        if rest.is_empty() {
            return;
        }
    }
}

fn push_text(out: &mut Vec<Inline>, text: &str) {
    if text.is_empty() {
        return;
    }
    if let Some(Inline::Text(t)) = out.last_mut() {
        t.push_str(text);
    } else {
        out.push(Inline::Text(text.to_string()));
    }
}

// ── Parsing ────────────────────────────────────────────────────────────────────────────────────

enum Kind {
    Root,
    Para,
    Heading(u8),
    Quote,
    List { ordered: bool, start: u64, loose: bool, items: Vec<ListItem> },
    Item { checked: Option<bool> },
    Code { lang: String, text: String },
    Html,
    Strong,
    Em,
    Del,
    Link(Option<String>),
    Image(Option<String>),
    Table { align: Vec<Align>, header: Vec<Vec<Inline>>, rows: Vec<Vec<Vec<Inline>>> },
    Head,
    Row,
    Cell,
}

struct Frame {
    kind: Kind,
    inlines: Vec<Inline>,
    blocks: Vec<Block>,
    cells: Vec<Vec<Inline>>,
}

impl Frame {
    fn new(kind: Kind) -> Frame {
        Frame { kind, inlines: Vec::new(), blocks: Vec::new(), cells: Vec::new() }
    }
    /// Tight list items carry their text without a paragraph: make one.
    fn flush_loose_text(&mut self) {
        if !self.inlines.is_empty() {
            let k = std::mem::take(&mut self.inlines);
            self.blocks.push(Block::Paragraph(k));
        }
    }
    fn is_block_container(&self) -> bool {
        matches!(self.kind, Kind::Root | Kind::Quote | Kind::Item { .. })
    }
}

fn level(h: HeadingLevel) -> u8 {
    match h {
        HeadingLevel::H1 => 1,
        HeadingLevel::H2 => 2,
        HeadingLevel::H3 => 3,
        HeadingLevel::H4 => 4,
        HeadingLevel::H5 => 5,
        HeadingLevel::H6 => 6,
    }
}

/// Parse Markdown text into blocks. Never panics; any input gives some tree.
pub fn parse_markdown(src: &str) -> Vec<Block> {
    let mut text = src.replace("\r\n", "\n").replace('\r', "\n");
    if text.len() > MAX_LENGTH {
        let mut cut = MAX_LENGTH;
        while !text.is_char_boundary(cut) {
            cut -= 1;
        }
        text.truncate(cut);
        text.push('…');
    }
    let opts = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    let mut stack: Vec<Frame> = vec![Frame::new(Kind::Root)];

    for ev in Parser::new_ext(&text, opts) {
        match ev {
            Event::Start(tag) => {
                let kind = match tag {
                    Tag::Paragraph => Kind::Para,
                    Tag::Heading { level: l, .. } => Kind::Heading(level(l)),
                    Tag::BlockQuote(_) => Kind::Quote,
                    Tag::CodeBlock(k) => Kind::Code {
                        lang: match k {
                            CodeBlockKind::Fenced(l) => l.split_whitespace().next().unwrap_or("").to_ascii_lowercase(),
                            CodeBlockKind::Indented => String::new(),
                        },
                        text: String::new(),
                    },
                    Tag::HtmlBlock => Kind::Html,
                    Tag::List(start) => Kind::List { ordered: start.is_some(), start: start.unwrap_or(1), loose: false, items: Vec::new() },
                    Tag::Item => Kind::Item { checked: None },
                    Tag::Emphasis => Kind::Em,
                    Tag::Strong => Kind::Strong,
                    Tag::Strikethrough => Kind::Del,
                    Tag::Link { dest_url, .. } => Kind::Link(safe_href(&dest_url)),
                    Tag::Image { dest_url, .. } => Kind::Image(safe_href(&dest_url)),
                    Tag::Table(a) => Kind::Table {
                        align: a
                            .iter()
                            .map(|x| match x {
                                Alignment::None => Align::None,
                                Alignment::Left => Align::Left,
                                Alignment::Center => Align::Center,
                                Alignment::Right => Align::Right,
                            })
                            .collect(),
                        header: Vec::new(),
                        rows: Vec::new(),
                    },
                    Tag::TableHead => Kind::Head,
                    Tag::TableRow => Kind::Row,
                    Tag::TableCell => Kind::Cell,
                    // Footnotes, definition lists, metadata, sub/superscript: their text as a paragraph.
                    _ => Kind::Para,
                };
                let top = stack.last_mut().expect("root");
                let block_start = !matches!(kind, Kind::Strong | Kind::Em | Kind::Del | Kind::Link(_) | Kind::Image(_));
                if block_start && top.is_block_container() {
                    top.flush_loose_text();
                }
                // A paragraph inside a list item: the list is loose.
                let in_item = matches!(stack.last().map(|f| &f.kind), Some(Kind::Item { .. }));
                if matches!(kind, Kind::Para)
                    && in_item
                    && let Some(parent) = stack.iter_mut().rev().nth(1)
                    && let Kind::List { loose, .. } = &mut parent.kind
                {
                    *loose = true;
                }
                stack.push(Frame::new(kind));
            }
            Event::End(end) => {
                if matches!(end, TagEnd::Paragraph) && !matches!(stack.last().map(|f| &f.kind), Some(Kind::Para)) {
                    continue;
                }
                if stack.len() < 2 {
                    continue;
                }
                let mut f = stack.pop().expect("frame");
                let parent = stack.last_mut().expect("parent");
                match f.kind {
                    Kind::Para => parent.blocks.push(Block::Paragraph(f.inlines)),
                    Kind::Heading(l) => parent.blocks.push(Block::Heading { level: l, children: f.inlines }),
                    Kind::Html => {
                        // Raw HTML is shown as the text it is, never interpreted.
                        let k = f.inlines;
                        if !k.is_empty() {
                            parent.blocks.push(Block::Paragraph(k));
                        }
                    }
                    Kind::Quote => {
                        f.flush_loose_text();
                        parent.blocks.push(Block::Quote(f.blocks));
                    }
                    Kind::Code { lang, mut text } => {
                        if text.ends_with('\n') {
                            text.pop();
                        }
                        let markdown = lang == "md" || lang == "markdown";
                        parent.blocks.push(Block::Code { lang, text, markdown });
                    }
                    Kind::List { ordered, start, loose, items } => parent.blocks.push(Block::List { ordered, start, loose, items }),
                    Kind::Item { checked } => {
                        f.flush_loose_text();
                        if let Kind::List { items, .. } = &mut parent.kind {
                            items.push(ListItem { checked, children: f.blocks });
                        }
                    }
                    Kind::Strong => parent.inlines.push(Inline::Strong(f.inlines)),
                    Kind::Em => parent.inlines.push(Inline::Em(f.inlines)),
                    Kind::Del => parent.inlines.push(Inline::Del(f.inlines)),
                    Kind::Link(href) => match href {
                        Some(h) => parent.inlines.push(link(h, f.inlines)),
                        None => {
                            for n in f.inlines {
                                match n {
                                    Inline::Text(t) => push_text(&mut parent.inlines, &t),
                                    other => parent.inlines.push(other),
                                }
                            }
                        }
                    },
                    Kind::Image(href) => {
                        let alt = inline_text(&f.inlines);
                        match href {
                            Some(h) => {
                                let label = if alt.trim().is_empty() { link_host(&h) } else { alt };
                                parent.inlines.push(link(h, vec![Inline::Text(label)]));
                            }
                            None => push_text(&mut parent.inlines, &alt),
                        }
                    }
                    Kind::Table { align, header, rows } => parent.blocks.push(Block::Table { align, header, rows }),
                    Kind::Head => {
                        if let Kind::Table { header, .. } = &mut parent.kind {
                            *header = f.cells;
                        }
                    }
                    Kind::Row => {
                        if let Kind::Table { rows, .. } = &mut parent.kind {
                            rows.push(f.cells);
                        }
                    }
                    Kind::Cell => parent.cells.push(f.inlines),
                    Kind::Root => {}
                }
            }
            Event::Text(t) => {
                let top = stack.last_mut().expect("root");
                match &mut top.kind {
                    Kind::Code { text, .. } => text.push_str(&t),
                    Kind::Link(_) | Kind::Image(_) => push_text(&mut top.inlines, &t),
                    _ => autolink(&t, &mut top.inlines),
                }
            }
            Event::Code(t) => stack.last_mut().expect("root").inlines.push(Inline::Code(t.to_string())),
            Event::Html(t) | Event::InlineHtml(t) => {
                let top = stack.last_mut().expect("root");
                let t = t.to_string();
                // In a raw HTML block keep its lines as lines.
                let mut lines = t.split('\n').peekable();
                while let Some(l) = lines.next() {
                    push_text(&mut top.inlines, l);
                    if lines.peek().is_some_and(|n| !n.is_empty()) {
                        top.inlines.push(Inline::Br);
                    }
                }
            }
            Event::SoftBreak | Event::HardBreak => stack.last_mut().expect("root").inlines.push(Inline::Br),
            Event::Rule => {
                let top = stack.last_mut().expect("root");
                top.flush_loose_text();
                top.blocks.push(Block::Hr);
            }
            Event::TaskListMarker(done) => {
                if let Some(f) = stack.iter_mut().rev().find(|f| matches!(f.kind, Kind::Item { .. }))
                    && let Kind::Item { checked } = &mut f.kind
                {
                    *checked = Some(done);
                }
            }
            Event::FootnoteReference(t) => push_text(&mut stack.last_mut().expect("root").inlines, &format!("[^{t}]")),
            Event::InlineMath(t) | Event::DisplayMath(t) => push_text(&mut stack.last_mut().expect("root").inlines, &t),
        }
    }
    // Anything left open (it shouldn't be) is closed into the root.
    while stack.len() > 1 {
        let mut f = stack.pop().expect("frame");
        f.flush_loose_text();
        let parent = stack.last_mut().expect("root");
        parent.blocks.extend(f.blocks);
    }
    let mut root = stack.pop().expect("root");
    root.flush_loose_text();
    root.blocks
}

/// The plain words of some inline content (for labels, copying, screen readers).
pub fn inline_text(nodes: &[Inline]) -> String {
    let mut s = String::new();
    for n in nodes {
        match n {
            Inline::Text(t) | Inline::Code(t) => s.push_str(t),
            Inline::Br => s.push('\n'),
            Inline::Strong(k) | Inline::Em(k) | Inline::Del(k) => s.push_str(&inline_text(k)),
            Inline::Link { children, .. } => s.push_str(&inline_text(children)),
        }
    }
    s
}

// ── Inline markup for Slint's StyledText ─────────────────────────────────────────────────────

/// Writes text so CommonMark reads it back as exactly these characters: every ASCII punctuation
/// mark is backslash-escaped (so `<`, `[`, `*`, `#`, `` ` ``, `&` can't start anything), and
/// leading spaces are dropped (so nothing becomes an indented code block).
fn escape(text: &str, out: &mut String) {
    let mut line_start = out.is_empty() || out.ends_with('\n');
    for c in text.chars() {
        if line_start && (c == ' ' || c == '\t') {
            continue;
        }
        line_start = false;
        match c {
            '\n' => {
                out.push_str("\\\n");
                line_start = true;
            }
            c if c.is_ascii_punctuation() => {
                out.push('\\');
                out.push(c);
            }
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
}

fn markup_into(nodes: &[Inline], depth: usize, out: &mut String) {
    for n in nodes {
        match n {
            Inline::Text(t) => escape(t, out),
            Inline::Br => out.push_str("\\\n"),
            _ if depth >= MAX_DEPTH => escape(&inline_text(std::slice::from_ref(n)), out),
            Inline::Code(t) => {
                let t: String = t.chars().map(|c| if c == '\n' || c.is_control() { ' ' } else { c }).collect();
                if t.trim().is_empty() {
                    escape(&t, out);
                    continue;
                }
                let longest = t.split(|c| c != '`').map(str::len).max().unwrap_or(0);
                let fence = "`".repeat(longest + 1);
                out.push_str(&fence);
                out.push(' ');
                out.push_str(&t);
                out.push(' ');
                out.push_str(&fence);
            }
            Inline::Strong(k) | Inline::Em(k) | Inline::Del(k) => {
                let mark = match n {
                    Inline::Strong(_) => "**",
                    Inline::Em(_) => "*",
                    _ => "~~",
                };
                let mut inner = String::new();
                markup_into(k, depth + 1, &mut inner);
                // Emphasis can't start or end with a space in CommonMark; keep the spaces outside.
                let trimmed = inner.trim_matches(' ');
                if trimmed.is_empty() || trimmed.ends_with('\\') {
                    out.push_str(&inner);
                    continue;
                }
                let lead = &inner[..inner.len() - inner.trim_start_matches(' ').len()];
                let tail = &inner[inner.trim_end_matches(' ').len()..];
                out.push_str(lead);
                out.push_str(mark);
                out.push_str(trimmed);
                out.push_str(mark);
                out.push_str(tail);
            }
            Inline::Link { href, children, .. } => {
                let mut label = String::new();
                markup_into(children, depth + 1, &mut label);
                // Re-checked here, and written so the address can't break out of the brackets.
                match safe_href(href).filter(|h| !h.contains(['<', '>', '\\', ' ', '\n'])) {
                    Some(h) if !label.trim().is_empty() => {
                        out.push('[');
                        out.push_str(&label);
                        out.push_str("](<");
                        out.push_str(&h);
                        out.push_str(">)");
                    }
                    _ => out.push_str(&label),
                }
            }
        }
    }
}

/// Inline content as an escaped CommonMark string, for Slint's StyledText.
pub fn inline_markup(nodes: &[Inline]) -> String {
    let mut out = String::new();
    markup_into(nodes, 0, &mut out);
    while out.ends_with("\\\n") {
        out.truncate(out.len() - 2);
    }
    out
}

// ── Rows for the UI ──────────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RowKind {
    Paragraph,
    Heading,
    Code,
    ListItem,
    TableRow,
    Hr,
}

/// One line of the Markdown view: the UI draws each kind its own way.
#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    pub kind: RowKind,
    /// Heading level (1-6).
    pub level: u8,
    /// List nesting (0 at the top).
    pub indent: u8,
    /// Quote nesting (0 outside a quote).
    pub quote: u8,
    /// "•", "3.", or "" for a continuation of a list item.
    pub marker: String,
    /// For task lists: Some(done).
    pub checked: Option<bool>,
    /// The inline content, as markup for StyledText (empty for code and rules).
    pub markup: String,
    /// The same words, plain (for code it's the code itself).
    pub plain: String,
    /// For code: its language, and whether it's a Markdown sample shown verbatim.
    pub lang: String,
    pub markdown: bool,
    /// Table cells: (markup, plain, align).
    pub cells: Vec<(String, String, Align)>,
    pub header: bool,
}

impl Row {
    fn new(kind: RowKind, indent: u8, quote: u8) -> Row {
        Row { kind, level: 0, indent, quote, marker: String::new(), checked: None, markup: String::new(), plain: String::new(), lang: String::new(), markdown: false, cells: Vec::new(), header: false }
    }
    fn inline(kind: RowKind, nodes: &[Inline], indent: u8, quote: u8) -> Row {
        let mut r = Row::new(kind, indent, quote);
        r.markup = inline_markup(nodes);
        r.plain = inline_text(nodes);
        r
    }
}

fn flatten_into(blocks: &[Block], indent: u8, quote: u8, depth: usize, out: &mut Vec<Row>) {
    for b in blocks {
        if depth > MAX_DEPTH {
            let mut r = Row::new(RowKind::Paragraph, indent, quote);
            r.plain = plain_of(b);
            r.markup = inline_markup(&[Inline::Text(r.plain.clone())]);
            out.push(r);
            continue;
        }
        match b {
            Block::Paragraph(k) => out.push(Row::inline(RowKind::Paragraph, k, indent, quote)),
            Block::Heading { level, children } => {
                let mut r = Row::inline(RowKind::Heading, children, indent, quote);
                r.level = *level;
                out.push(r);
            }
            Block::Code { lang, text, markdown } => {
                let mut r = Row::new(RowKind::Code, indent, quote);
                r.plain = text.clone();
                r.lang = lang.clone();
                r.markdown = *markdown;
                out.push(r);
            }
            Block::Quote(k) => flatten_into(k, indent, quote.saturating_add(1), depth + 1, out),
            Block::List { ordered, start, items, .. } => {
                for (i, item) in items.iter().enumerate() {
                    let marker = if *ordered { format!("{}.", start.saturating_add(i as u64)) } else { "•".to_string() };
                    let first = out.len();
                    let (lead, rest) = match item.children.split_first() {
                        Some((Block::Paragraph(k), rest)) => (Some(k), rest),
                        _ => (None, &item.children[..]),
                    };
                    let mut r = Row::inline(RowKind::ListItem, lead.map(|k| &k[..]).unwrap_or(&[]), indent, quote);
                    r.marker = marker;
                    r.checked = item.checked;
                    out.push(r);
                    flatten_into(rest, indent.saturating_add(1), quote, depth + 1, out);
                    debug_assert!(out.len() > first);
                }
            }
            Block::Table { align, header, rows } => {
                let row = |cells: &Vec<Vec<Inline>>, header: bool| {
                    let mut r = Row::new(RowKind::TableRow, indent, quote);
                    r.header = header;
                    r.cells = (0..align.len().max(cells.len()))
                        .map(|i| {
                            let c = cells.get(i).map(|c| &c[..]).unwrap_or(&[]);
                            (inline_markup(c), inline_text(c), align.get(i).copied().unwrap_or(Align::None))
                        })
                        .collect();
                    r.plain = r.cells.iter().map(|c| c.1.as_str()).collect::<Vec<_>>().join(", ");
                    r
                };
                out.push(row(header, true));
                for cells in rows {
                    out.push(row(cells, false));
                }
            }
            Block::Hr => out.push(Row::new(RowKind::Hr, indent, quote)),
        }
    }
}

fn plain_of(b: &Block) -> String {
    match b {
        Block::Paragraph(k) | Block::Heading { children: k, .. } => inline_text(k),
        Block::Code { text, .. } => text.clone(),
        Block::Quote(k) => k.iter().map(plain_of).collect::<Vec<_>>().join("\n"),
        Block::List { items, .. } => items.iter().flat_map(|i| i.children.iter().map(plain_of)).collect::<Vec<_>>().join("\n"),
        Block::Table { header, rows, .. } => std::iter::once(header).chain(rows).map(|r| r.iter().map(|c| inline_text(c)).collect::<Vec<_>>().join(" | ")).collect::<Vec<_>>().join("\n"),
        Block::Hr => String::new(),
    }
}

/// The rows to draw for some Markdown.
pub fn flatten(blocks: &[Block]) -> Vec<Row> {
    let mut out = Vec::new();
    flatten_into(blocks, 0, 0, 0, &mut out);
    out
}

/// Markdown straight to rows.
pub fn rows(md: &str) -> Vec<Row> {
    flatten(&parse_markdown(md))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn para(md: &str) -> Vec<Inline> {
        match parse_markdown(md).into_iter().next() {
            Some(Block::Paragraph(k)) => k,
            other => panic!("not a paragraph: {other:?}"),
        }
    }

    #[test]
    fn raw_html_is_text() {
        let b = parse_markdown("<script>alert(1)</script>\n\nhi <b>there</b> <img src=x onerror=y>");
        let all: String = flatten(&b).iter().map(|r| r.plain.clone()).collect::<Vec<_>>().join("|");
        assert!(all.contains("<script>alert(1)</script>"));
        assert!(all.contains("<b>there</b>"));
        assert!(all.contains("<img src=x onerror=y>"));
        // And it's escaped for StyledText, so Slint's own HTML tags can't sneak in either.
        let r = rows("<font color=\"red\">x</font> <u>y</u>");
        assert!(r[0].markup.contains("\\<font"));
        assert!(!r[0].markup.contains("<u>"));
    }

    #[test]
    fn only_http_https_and_mailto_links() {
        assert!(matches!(&para("[a](https://example.com/x)")[0], Inline::Link { href, host, .. } if href == "https://example.com/x" && host == "example.com"));
        assert!(matches!(&para("[mail](mailto:a@b.com)")[0], Inline::Link { .. }));
        for bad in ["[a](javascript:alert(1))", "[a](java\tscript:alert(1))", "[a](data:text/html,x)", "[a](file:///etc/passwd)", "[a](//evil.com)", "[a](vbscript:x)", "[a](https://)", "<javascript:alert(1)>"] {
            let k = para(bad);
            assert!(!k.iter().any(|n| matches!(n, Inline::Link { .. })), "{bad}: {k:?}");
        }
    }

    #[test]
    fn images_become_links_never_pictures() {
        let k = para("![a cat](https://example.com/cat.png)");
        assert!(matches!(&k[0], Inline::Link { href, children, .. } if href.ends_with("cat.png") && inline_text(children) == "a cat"));
        let k = para("![x](javascript:alert(1))");
        assert_eq!(k, vec![Inline::Text("x".into())]);
    }

    #[test]
    fn md_fences_are_flagged_and_verbatim() {
        let b = parse_markdown("```md\n# Not a heading\n**not bold**\n```");
        assert_eq!(b, vec![Block::Code { lang: "md".into(), text: "# Not a heading\n**not bold**".into(), markdown: true }]);
        let b = parse_markdown("```rust\nfn x() {}\n```");
        assert!(matches!(&b[0], Block::Code { markdown: false, .. }));
        // Unclosed (a reply cut short): runs to the end.
        assert!(matches!(&parse_markdown("```\nabc")[0], Block::Code { text, .. } if text == "abc"));
    }

    #[test]
    fn single_newlines_are_breaks_and_bare_urls_link() {
        let k = para("one\ntwo https://kith.example/a. done");
        assert_eq!(k[0], Inline::Text("one".into()));
        assert_eq!(k[1], Inline::Br);
        assert!(k.iter().any(|n| matches!(n, Inline::Link { href, .. } if href == "https://kith.example/a")));
        assert!(matches!(k.last(), Some(Inline::Text(t)) if t == ". done"));
    }

    #[test]
    fn lists_tables_quotes_tasks() {
        let r = rows("- one\n- [x] two\n  - nested\n\n3. three\n4. four\n\n> quoted\n\n| a | b |\n|:-|-:|\n| 1 | 2 |\n\n---");
        let kinds: Vec<_> = r.iter().map(|r| (r.kind, r.marker.as_str(), r.indent, r.quote)).collect();
        assert_eq!(kinds[0], (RowKind::ListItem, "•", 0, 0));
        assert_eq!(r[1].checked, Some(true));
        assert_eq!(kinds[2], (RowKind::ListItem, "•", 1, 0));
        assert_eq!(kinds[3], (RowKind::ListItem, "3.", 0, 0));
        assert_eq!(kinds[4].1, "4.");
        assert_eq!((r[5].kind, r[5].quote), (RowKind::Paragraph, 1));
        assert!(r[6].header && r[6].cells[1].2 == Align::Right);
        assert_eq!(r[7].cells[0].1, "1");
        assert_eq!(r[8].kind, RowKind::Hr);
    }

    #[test]
    fn markup_is_escaped_and_only_ours_takes_effect() {
        let k = para("**bold** *it* ~~gone~~ `co`de` [link](https://a.com) 1. # <x> \\*");
        let m = inline_markup(&k);
        assert!(m.starts_with("**bold** *it* ~~gone~~"));
        assert!(m.contains("[link](<https://a.com/>)"));
        assert!(m.contains("1\\. \\# \\<x\\>"));
        // Text that looks like markup stays text.
        let m = inline_markup(&[Inline::Text("[x](javascript:y) <u>z</u> **b**".into())]);
        assert_eq!(m, "\\[x\\]\\(javascript\\:y\\) \\<u\\>z\\<\\/u\\> \\*\\*b\\*\\*");
        // Leading spaces after a break never make an indented code block.
        assert_eq!(inline_markup(&[Inline::Text("a".into()), Inline::Br, Inline::Text("     b".into())]), "a\\\nb");
    }

    #[test]
    fn never_panics_on_odd_input() {
        let deep = format!("{}x", "> ".repeat(500));
        let _ = rows(&deep);
        let _ = rows(&"- ".repeat(300));
        let _ = rows(&"*".repeat(5000));
        let _ = rows(&"[".repeat(5000));
        let _ = rows("|a|\n|-|\n|b|c|d|");
        let long = "é".repeat(MAX_LENGTH);
        assert!(rows(&long)[0].plain.ends_with('…'));
        assert!(rows("").is_empty());
    }
}
