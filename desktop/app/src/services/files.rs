//! Sharing something in chat: the Mac's open panel (rfd, which uses NSOpenPanel), and reading a
//! document's words on this Mac, as the Tauri app did (mac/src-tauri/src/files.rs): PDFKit for a
//! PDF, macOS's own textutil for Word, RTF, OpenDocument and web pages (never fetching anything a
//! document points to), the bytes for text. Only the words go to the server, with her message,
//! through the same safety check as anything she types.
//!
//! Photos aren't read here: they go to the server as they are (POST /api/uploads), and only when
//! the home server has a child-safety photo check (me.uploads.images).

use super::FilePicker;
use std::path::{Path, PathBuf};

/// Enough for a few pages of homework; the server caps it too.
pub const MAX_CHARS: usize = 12_000;

/// What this Mac reads itself (anything else goes to the server, which says what it can open).
pub const DOC_KINDS: &[&str] = &["pdf", "txt", "md", "markdown", "rtf", "doc", "docx", "odt", "html", "htm", "csv"];
pub const PHOTO_KINDS: &[&str] = &["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"];

#[derive(Clone, Debug, PartialEq)]
pub struct ReadDoc {
    pub name: String,
    pub text: String,
    pub truncated: bool,
}

pub struct MacFiles;

impl FilePicker for MacFiles {
    fn pick_document(&self) -> Option<PathBuf> {
        rfd::FileDialog::new().set_title("Show Pip a document").add_filter("Documents", DOC_KINDS).pick_file()
    }
    fn pick_photo(&self) -> Option<PathBuf> {
        rfd::FileDialog::new().set_title("Show Pip a photo").add_filter("Photos", PHOTO_KINDS).pick_file()
    }
    fn pasted_file(&self) -> Option<PathBuf> {
        pasteboard_file()
    }
}

/// The clipboard's file (a file copied in Finder), or a picture on it (a copied screenshot), saved
/// as a PNG in a private temporary folder so it goes the same way as a picked one.
#[cfg(target_os = "macos")]
fn pasteboard_file() -> Option<PathBuf> {
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeFileURL, NSPasteboardTypePNG};
    let pb = NSPasteboard::generalPasteboard();
    if let Some(s) = pb.stringForType(unsafe { NSPasteboardTypeFileURL }) {
        let url = url::Url::parse(&s.to_string()).ok()?;
        let p = url.to_file_path().ok()?;
        return p.is_file().then_some(p);
    }
    let data = pb.dataForType(unsafe { NSPasteboardTypePNG })?;
    let bytes = data.to_vec();
    if bytes.is_empty() {
        return None;
    }
    let dir = std::env::temp_dir().join(format!("kith-paste-{}", std::process::id()));
    std::fs::create_dir_all(&dir).ok()?;
    let p = dir.join("image.png");
    std::fs::write(&p, bytes).ok()?;
    Some(p)
}

#[cfg(not(target_os = "macos"))]
fn pasteboard_file() -> Option<PathBuf> {
    None
}

pub fn ext(path: &Path) -> String {
    path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

pub fn file_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "file".into())
}

/// The first `n` characters (on a character boundary).
pub fn clip(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// A document's words, read on this Mac. Err holds the words to show her.
pub fn read_document(path: &Path) -> Result<ReadDoc, String> {
    let name = file_name(path);
    let text = match ext(path).as_str() {
        "txt" | "md" | "markdown" | "csv" => String::from_utf8_lossy(&std::fs::read(path).map_err(|_| "Couldn't open that file.".to_string())?).to_string(),
        "pdf" => pdf_text(path)?,
        // rtf, doc, docx, odt, html: macOS's own converter. -noload: never fetch what a document
        // points to (an HTML page's images or styles), which would tell a stranger's server she
        // opened it; -nostore: never write those out either.
        _ => {
            let out = std::process::Command::new("/usr/bin/textutil")
                .args(["-noload", "-nostore", "-convert", "txt", "-stdout"])
                .arg(path)
                .output()
                .map_err(|e| e.to_string())?;
            if !out.status.success() {
                return Err("Couldn't read the text in that document.".into());
            }
            String::from_utf8_lossy(&out.stdout).to_string()
        }
    };
    let text = text.replace('\r', "").trim().to_string();
    if text.is_empty() {
        return Err("That document has no text Pip can read (it might be a scan).".into());
    }
    let truncated = text.chars().count() > MAX_CHARS;
    Ok(ReadDoc { name: clip(&name, 120), text: clip(&text, MAX_CHARS), truncated })
}

#[cfg(target_os = "macos")]
fn pdf_text(path: &Path) -> Result<String, String> {
    use objc2::AllocAnyThread;
    use objc2_foundation::{NSString, NSURL};
    use objc2_pdf_kit::PDFDocument;
    let p = path.to_str().ok_or("Bad file name.")?;
    let url = NSURL::fileURLWithPath(&NSString::from_str(p));
    let doc = unsafe { PDFDocument::initWithURL(PDFDocument::alloc(), &url) }.ok_or("Couldn't open that PDF.")?;
    Ok(unsafe { doc.string() }.map(|s| s.to_string()).unwrap_or_default())
}

#[cfg(not(target_os = "macos"))]
fn pdf_text(_path: &Path) -> Result<String, String> {
    Err("Couldn't open that PDF.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_text_and_says_when_its_long() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("notes.md");
        std::fs::write(&p, "# Hi\r\nthere").unwrap();
        let r = read_document(&p).unwrap();
        assert_eq!(r.name, "notes.md");
        assert_eq!(r.text, "# Hi\nthere");
        assert!(!r.truncated);
        std::fs::write(&p, "x".repeat(MAX_CHARS + 5)).unwrap();
        let r = read_document(&p).unwrap();
        assert!(r.truncated);
        assert_eq!(r.text.len(), MAX_CHARS);
        std::fs::write(&p, "  ").unwrap();
        assert!(read_document(&p).unwrap_err().contains("no text"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_rtf_with_textutil() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.rtf");
        std::fs::write(&p, r"{\rtf1\ansi Hello {\b world}}").unwrap();
        assert_eq!(read_document(&p).unwrap().text, "Hello world");
    }
}
