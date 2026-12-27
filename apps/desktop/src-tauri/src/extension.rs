//! Sets up the browser extension without a store. Browsers let no program add an extension from outside
//! their stores, so the viewer adds it once by hand ("Load unpacked"). Glossa carries the files, puts them
//! where they can stay, says what to do, and keeps them up to date. The extension notices new files by
//! itself (apps/extension/lib/app-update.ts). Firefox adds a file signed by Mozilla when the viewer opens it
//! and presses Add; a newer version is added the same way. Nothing in the browser or its profile is changed from here.

use serde::Serialize;
use std::collections::HashSet;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::{fs, io};
use tauri::{AppHandle, Manager};

/// A zip of uncompressed files, compressed as a whole. Empty in a build made without the extension (build.rs).
const PACKED: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/extension.zip.br"));
/// Signed by Mozilla. Empty until the app's version has been released (build.rs).
const XPI: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/extension.xpi"));
const BUILD: &str = env!("GLOSSA_EXTENSION_BUILD");
/// Names the build the folder holds. The extension reads it too.
const BUILD_FILE: &str = "glossa-app.txt";

struct Browser {
    id: &'static str,
    name: &'static str,
    /// Below Program Files or the user's own AppData\Local.
    path: &'static str,
}

const BROWSERS: [Browser; 3] = [
    Browser { id: "chrome", name: "Chrome", path: "Google/Chrome/Application/chrome.exe" },
    Browser { id: "edge", name: "Edge", path: "Microsoft/Edge/Application/msedge.exe" },
    Browser { id: "brave", name: "Brave", path: "BraveSoftware/Brave-Browser/Application/brave.exe" },
];

const FIREFOX: Browser = Browser { id: "firefox", name: "Firefox", path: "Mozilla Firefox/firefox.exe" };

impl Browser {
    fn find(&self) -> Option<PathBuf> {
        ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]
            .iter()
            .filter_map(std::env::var_os)
            .map(|root| Path::new(&root).join(self.path))
            .find(|path| path.is_file())
    }
}

#[derive(Serialize)]
pub struct Found {
    id: &'static str,
    name: &'static str,
}

#[derive(Serialize)]
pub struct Status {
    /// This build of the app carries the extension.
    included: bool,
    /// Its files are in the folder.
    unpacked: bool,
    folder: String,
    browsers: Vec<Found>,
    /// This build carries the file for Firefox.
    firefox: bool,
}

#[derive(Serialize)]
pub struct FirefoxFile {
    path: String,
    /// Firefox was started with it. Otherwise the viewer opens it from Firefox's add-ons page.
    opened: bool,
}

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("browser-extension"))
}

#[tauri::command]
pub fn extension_status(app: AppHandle) -> Result<Status, String> {
    let folder = folder(&app)?;
    Ok(Status {
        included: !PACKED.is_empty(),
        unpacked: folder.join(BUILD_FILE).is_file(),
        folder: folder.display().to_string(),
        browsers: BROWSERS.iter().filter(|b| b.find().is_some()).map(|b| Found { id: b.id, name: b.name }).collect(),
        firefox: !XPI.is_empty(),
    })
}

#[tauri::command(async)]
pub fn extension_unpack(app: AppHandle) -> Result<(), String> {
    if PACKED.is_empty() {
        return Err("This build of Glossa doesn’t include the extension.".into());
    }
    let folder = folder(&app)?;
    extension_zip().and_then(|zip| unpack(&zip, BUILD, &folder)).map_err(|e| format!("Couldn’t save the extension’s files: {e}"))
}

/// Opens a browser's window. Its extensions page can't be opened from outside, so the viewer pastes the address.
#[tauri::command]
pub fn extension_open_browser(id: String) -> Result<(), String> {
    let browser = BROWSERS.iter().find(|browser| browser.id == id).ok_or("Glossa doesn’t know this browser.")?;
    let program = browser.find().ok_or_else(|| format!("{} isn’t where Glossa expects it. Open it yourself.", browser.name))?;
    std::process::Command::new(program).spawn().map(drop).map_err(|e| format!("Couldn’t open {}: {e}", browser.name))
}

/// Saves the signed file and opens it in Firefox, which asks the viewer whether to add it.
#[tauri::command(async)]
pub fn extension_open_firefox(app: AppHandle) -> Result<FirefoxFile, String> {
    if XPI.is_empty() {
        return Err("This build of Glossa doesn’t include the extension for Firefox.".into());
    }
    let folder = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("firefox-extension");
    let path = folder.join("glossa.xpi");
    fs::create_dir_all(&folder).and_then(|()| fs::write(&path, XPI)).map_err(|e| format!("Couldn’t save the extension’s file: {e}"))?;
    let opened = FIREFOX.find().is_some_and(|firefox| std::process::Command::new(firefox).arg(&path).spawn().is_ok());
    Ok(FirefoxFile { path: path.display().to_string(), opened })
}

/// When the app starts: brings the folder up to date, if the viewer has set the extension up.
pub fn update(app: &AppHandle) {
    let Ok(folder) = folder(app) else { return };
    let outdated = fs::read_to_string(folder.join(BUILD_FILE)).is_ok_and(|build| build.trim() != BUILD);
    if PACKED.is_empty() || !outdated {
        return;
    }
    std::thread::spawn(move || {
        // It's tried again at the next start: the build's name is written last.
        if let Err(error) = extension_zip().and_then(|zip| unpack(&zip, BUILD, &folder)) {
            eprintln!("Couldn’t update the browser extension: {error}");
        }
    });
}

fn extension_zip() -> io::Result<Vec<u8>> {
    let mut zip = Vec::new();
    brotli_decompressor::Decompressor::new(PACKED, 1 << 16).read_to_end(&mut zip)?;
    Ok(zip)
}

/// Writes the files over the old ones, in the same folder, since the browser remembers where it is. The
/// build's name comes last, so the extension never reloads into half an update.
fn unpack(zip: &[u8], build: &str, folder: &Path) -> io::Result<()> {
    let mut archive = zip::ZipArchive::new(Cursor::new(zip))?;
    let mut kept = HashSet::from([folder.join(BUILD_FILE)]);
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        let Some(path) = entry.enclosed_name() else { continue };
        if entry.is_dir() {
            continue;
        }
        let path = folder.join(path);
        fs::create_dir_all(path.parent().unwrap_or(folder))?;
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes)?;
        fs::write(&path, bytes)?;
        kept.insert(path);
    }
    remove_others(folder, &kept)?;
    fs::write(folder.join(BUILD_FILE), build)
}

/// Removes what an earlier version left. The folder is Glossa's own.
fn remove_others(folder: &Path, kept: &HashSet<PathBuf>) -> io::Result<()> {
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let path = entry.path();
        if entry.file_type()?.is_dir() {
            // The browser keeps its own files in folders starting with "_".
            if !entry.file_name().to_string_lossy().starts_with('_') {
                remove_others(&path, kept)?;
            }
        } else if !kept.contains(&path) {
            fs::remove_file(&path)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn zip_of(files: &[(&str, &str)]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, text) in files {
            zip.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    #[test]
    fn updates_the_folder_in_place() {
        let folder = std::env::temp_dir().join(format!("glossa-extension-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        let read = |name: &str| fs::read_to_string(folder.join(name)).ok();

        unpack(&zip_of(&[("manifest.json", "1"), ("chunks/old.js", "old")]), "one", &folder).unwrap();
        assert_eq!(read("chunks/old.js").as_deref(), Some("old"));
        assert_eq!(read(BUILD_FILE).as_deref(), Some("one"));

        fs::create_dir_all(folder.join("_metadata")).unwrap();
        fs::write(folder.join("_metadata/rules"), "the browser's").unwrap();
        unpack(&zip_of(&[("manifest.json", "2"), ("chunks/new.js", "new"), ("../outside.js", "no")]), "two", &folder).unwrap();
        assert_eq!(read("manifest.json").as_deref(), Some("2"));
        assert_eq!(read("chunks/new.js").as_deref(), Some("new"));
        assert_eq!(read("chunks/old.js"), None);
        assert_eq!(read("_metadata/rules").as_deref(), Some("the browser's"));
        assert_eq!(read(BUILD_FILE).as_deref(), Some("two"));
        assert!(!folder.parent().unwrap().join("outside.js").exists());
        fs::remove_dir_all(&folder).unwrap();
    }

    /// The build the app carries, when there is one, is an extension.
    #[test]
    fn carries_the_extension() {
        if PACKED.is_empty() {
            return;
        }
        let mut archive = zip::ZipArchive::new(Cursor::new(extension_zip().unwrap())).unwrap();
        assert!(archive.by_name("manifest.json").is_ok());
        assert!(archive.by_name("background.js").is_ok());
    }
}
