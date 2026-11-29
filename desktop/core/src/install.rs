//! Installing a verified update (docs/updates.md › 7, step 5). Only ever called with an archive
//! that updates::verify has passed.
//!
//! 1. Unpack the `.app.tar.gz` into a staging folder next to the running app (same volume, so the
//!    swap is a rename). The tar crate refuses entries that climb out of the folder.
//! 2. Check the unpacked bundle: exactly one `.app`, its CFBundleIdentifier is this app's and its
//!    CFBundleShortVersionString is the version the feed promised.
//! 3. Swap: the running app is renamed aside, the new one renamed into place; if that fails the old
//!    one is put back. The old copy is removed only once the new one is in place.
//!
//! The update came from our own download (not a browser), so it carries no quarantine flag to strip.

use crate::updates::UpdateError;
use std::fs;
use std::path::{Path, PathBuf};

fn err(e: impl std::fmt::Display) -> UpdateError {
    UpdateError::Install(e.to_string())
}

/// The bundle's id and version, from its Info.plist.
pub fn bundle_info(app: &Path) -> Result<(String, String), UpdateError> {
    let v = plist::Value::from_file(app.join("Contents/Info.plist")).map_err(err)?;
    let d = v.as_dictionary().ok_or_else(|| err("Info.plist isn't a dictionary"))?;
    let s = |k: &str| d.get(k).and_then(|x| x.as_string()).map(str::to_string).ok_or_else(|| err(format!("Info.plist has no {k}")));
    Ok((s("CFBundleIdentifier")?, s("CFBundleShortVersionString")?))
}

/// Unpacks and checks; returns the staged `.app`. The caller swaps it in with `swap`.
pub fn stage(archive: &[u8], app: &Path, bundle_id: &str, version: &str) -> Result<PathBuf, UpdateError> {
    let parent = app.parent().ok_or_else(|| err("the app has no folder"))?;
    let staging = parent.join(format!(".kith-update-{}", std::process::id()));
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging).map_err(err)?;
    let result = (|| {
        let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(archive));
        tar.set_preserve_permissions(true);
        tar.set_overwrite(false);
        tar.unpack(&staging).map_err(err)?;
        let apps: Vec<PathBuf> = fs::read_dir(&staging)
            .map_err(err)?
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().is_some_and(|x| x == "app") && p.is_dir())
            .collect();
        let [new_app] = apps.as_slice() else { return Err(err("the archive should hold exactly one app")) };
        let (id, v) = bundle_info(new_app)?;
        if id != bundle_id {
            return Err(err(format!("it's for another app ({id})")));
        }
        if v != version {
            return Err(err(format!("it's version {v}, not {version}")));
        }
        Ok(new_app.clone())
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&staging);
    }
    result
}

/// Puts the staged app where the running one is, keeping the old one until that has worked.
pub fn swap(staged: &Path, app: &Path) -> Result<(), UpdateError> {
    let parent = app.parent().ok_or_else(|| err("the app has no folder"))?;
    let old = parent.join(format!(".kith-old-{}", std::process::id()));
    let _ = fs::remove_dir_all(&old);
    fs::rename(app, &old).map_err(err)?;
    if let Err(e) = fs::rename(staged, app) {
        // Put the old one back.
        let _ = fs::rename(&old, app);
        return Err(err(e));
    }
    let _ = fs::remove_dir_all(&old);
    if let Some(staging) = staged.parent() {
        let _ = fs::remove_dir_all(staging);
    }
    Ok(())
}

/// The `.app` this program is running from, if it is in one.
pub fn running_bundle() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?.canonicalize().ok()?;
    exe.ancestors().find(|p| p.extension().is_some_and(|x| x == "app")).map(Path::to_path_buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plist(id: &str, v: &str) -> String {
        format!(r#"<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>{id}</string><key>CFBundleShortVersionString</key><string>{v}</string></dict></plist>"#)
    }

    fn archive(id: &str, v: &str) -> Vec<u8> {
        let mut b = tar::Builder::new(flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast()));
        let add = |b: &mut tar::Builder<_>, path: &str, data: &[u8]| {
            let mut h = tar::Header::new_gnu();
            h.set_size(data.len() as u64);
            h.set_mode(0o755);
            h.set_cksum();
            b.append_data(&mut h, path, data).unwrap();
        };
        add(&mut b, "Kith.app/Contents/Info.plist", plist(id, v).as_bytes());
        add(&mut b, "Kith.app/Contents/MacOS/kith", b"new");
        b.into_inner().unwrap().finish().unwrap()
    }

    fn installed(dir: &Path) -> PathBuf {
        let app = dir.join("Kith.app");
        fs::create_dir_all(app.join("Contents/MacOS")).unwrap();
        fs::write(app.join("Contents/Info.plist"), plist("app.kith.desktop", "0.1.0")).unwrap();
        fs::write(app.join("Contents/MacOS/kith"), b"old").unwrap();
        app
    }

    #[test]
    fn stages_checks_and_swaps() {
        let d = tempfile::tempdir().unwrap();
        let app = installed(d.path());
        let staged = stage(&archive("app.kith.desktop", "0.2.0"), &app, "app.kith.desktop", "0.2.0").unwrap();
        swap(&staged, &app).unwrap();
        assert_eq!(fs::read(app.join("Contents/MacOS/kith")).unwrap(), b"new");
        assert_eq!(bundle_info(&app).unwrap().1, "0.2.0");
        // Nothing left lying about.
        assert_eq!(fs::read_dir(d.path()).unwrap().count(), 1);
    }

    #[test]
    fn refuses_another_apps_bundle_or_the_wrong_version() {
        let d = tempfile::tempdir().unwrap();
        let app = installed(d.path());
        assert!(stage(&archive("com.evil.app", "0.2.0"), &app, "app.kith.desktop", "0.2.0").is_err());
        assert!(stage(&archive("app.kith.desktop", "0.3.0"), &app, "app.kith.desktop", "0.2.0").is_err());
        assert!(stage(b"not a tarball", &app, "app.kith.desktop", "0.2.0").is_err());
        assert_eq!(fs::read(app.join("Contents/MacOS/kith")).unwrap(), b"old");
        assert_eq!(fs::read_dir(d.path()).unwrap().count(), 1);
    }
}
