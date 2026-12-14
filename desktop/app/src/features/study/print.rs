//! Printing the coursework help log (Study.tsx's Print, which prints the page). The log is laid
//! out as a short document (the teacher line, then each time she asked) and handed to the Mac's
//! print panel through a text view, so she can print it or save it as a PDF. The words are written
//! as RTF made here, fully escaped; nothing else is loaded.

/// One entry: subject, when, what she asked, what Pip did.
pub struct Entry {
    pub subject: String,
    pub when: String,
    pub asked: String,
    pub help: String,
}

/// Text for RTF: `\`, `{` and `}` escaped, anything beyond ASCII as `\uN?`, new lines as `\line`.
fn esc(s: &str) -> String {
    let mut o = String::new();
    for ch in s.chars() {
        match ch {
            '\\' | '{' | '}' => {
                o.push('\\');
                o.push(ch);
            }
            '\n' => o.push_str("\\line "),
            '\r' => {}
            c if (c as u32) < 0x80 => o.push(c),
            c => {
                let mut buf = [0u16; 2];
                for u in c.encode_utf16(&mut buf) {
                    o.push_str(&format!("\\u{}?", *u as i16));
                }
            }
        }
    }
    o
}

/// The log as an RTF document (Helvetica, ink on white).
pub fn rtf(intro: &str, empty: &str, entries: &[Entry]) -> String {
    let mut o = String::from("{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0\\fswiss Helvetica;}}{\\colortbl;\\red0\\green0\\blue0;\\red90\\green90\\blue90;}\\f0\\fs22\\sa120\n");
    o.push_str(&format!("{{\\b\\fs36 {}}}\\par\n", esc("Help log")));
    o.push_str(&format!("{{\\cf2 {}}}\\par\n", esc(intro)));
    if entries.is_empty() {
        o.push_str(&format!("{}\\par\n", esc(empty)));
    }
    for e in entries {
        o.push_str(&format!("\\sb200{{\\b\\fs24 {}}}\\tab {{\\cf2 {}}}\\par\\sb0\n", esc(&e.subject), esc(&e.when)));
        o.push_str(&format!("{}\\par\n", esc(&format!("Asked: {}", e.asked))));
        o.push_str(&format!("{{\\cf2 {}}}\\par\n", esc(&e.help)));
    }
    o.push('}');
    o
}

/// Opens the print panel for the log (on the UI thread). False if printing isn't available.
#[cfg(target_os = "macos")]
pub fn print(job: &str, rtf: &str) -> bool {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSPrintOperation, NSTextView};
    use objc2_foundation::{NSData, NSPoint, NSRange, NSRect, NSSize, NSString};
    let Some(mtm) = MainThreadMarker::new() else { return false };
    // A4 less the print margins: about 6.5 inches of text across.
    let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(468.0, 600.0));
    let view = NSTextView::initWithFrame(mtm.alloc(), frame);
    let data = NSData::with_bytes(rtf.as_bytes());
    view.replaceCharactersInRange_withRTF(NSRange::new(0, 0), &data);
    view.setVerticallyResizable(true);
    view.setHorizontallyResizable(false);
    view.setMinSize(NSSize::new(468.0, 0.0));
    view.setMaxSize(NSSize::new(468.0, 1.0e7));
    view.sizeToFit();
    let op = NSPrintOperation::printOperationWithView(&view);
    op.setJobTitle(Some(&NSString::from_str(job)));
    op.setShowsPrintPanel(true);
    op.runOperation();
    true
}

#[cfg(not(target_os = "macos"))]
pub fn print(_job: &str, _rtf: &str) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_log_is_escaped_rtf() {
        let e = Entry { subject: "English {lit}".into(), when: "3 Nov 2026, 16:05".into(), asked: "Is my intro ok?\nThanks".into(), help: "Pip asked questions — and gave feedback ✓".into() };
        let r = rtf("Show this to your teacher.", "Nothing yet.", &[e]);
        assert!(r.starts_with("{\\rtf1"));
        assert!(r.ends_with('}'));
        assert!(r.contains("English \\{lit\\}"));
        assert!(r.contains("Asked: Is my intro ok?\\line Thanks"));
        assert!(r.contains("\\u8212?"));
        assert!(r.contains("\\u10003?"));
        assert!(rtf("x", "Nothing yet.", &[]).contains("Nothing yet."));
        // Outside the basic plane: a surrogate pair.
        assert_eq!(esc("😀"), "\\u-10179?\\u-8704?");
    }
}
