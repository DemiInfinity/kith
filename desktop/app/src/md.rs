//! Markdown for the UI: kith-core's safe rows → Slint's MdRow (components/markdown.slint).

use crate::{MdCell, MdRow};
use kith_core::markdown::{self, Align, Row, RowKind};
use slint::{ModelRc, SharedString, StyledText, VecModel};

/// The inline markup kith-core wrote (fully escaped) as StyledText; plain text if Slint can't take it.
pub fn styled(markup: &str, plain: &str) -> StyledText {
    StyledText::from_markdown(markup).unwrap_or_else(|_| StyledText::from_plain_text(plain))
}

fn kind(k: RowKind) -> i32 {
    match k {
        RowKind::Paragraph => 0,
        RowKind::Heading => 1,
        RowKind::Code => 2,
        RowKind::ListItem => 3,
        RowKind::TableRow => 4,
        RowKind::Hr => 5,
    }
}

fn align(a: Align) -> i32 {
    match a {
        Align::None => 0,
        Align::Left => 1,
        Align::Center => 2,
        Align::Right => 3,
    }
}

pub fn row(r: &Row) -> MdRow {
    MdRow {
        kind: kind(r.kind),
        level: r.level as i32,
        indent: r.indent as i32,
        quote: r.quote as i32,
        marker: r.marker.as_str().into(),
        checked: match r.checked {
            None => -1,
            Some(false) => 0,
            Some(true) => 1,
        },
        text: styled(&r.markup, &r.plain),
        plain: SharedString::from(r.plain.as_str()),
        lang: r.lang.as_str().into(),
        markdown: r.markdown,
        cells: ModelRc::new(VecModel::from(r.cells.iter().map(|(m, p, a)| MdCell { text: styled(m, p), plain: p.as_str().into(), align: align(*a) }).collect::<Vec<_>>())),
        header: r.header,
    }
}

/// Markdown text → the rows model a MarkdownView draws.
pub fn rows(text: &str) -> ModelRc<MdRow> {
    ModelRc::new(VecModel::from(markdown::rows(text).iter().map(row).collect::<Vec<_>>()))
}
