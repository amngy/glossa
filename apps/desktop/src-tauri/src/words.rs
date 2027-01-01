//! The saved words that the app shares with the browser extension: one file in the app's own folder. The app
//! reads it through the commands below. The extension reaches it with native messaging: the browser starts
//! this program with the extension's address as an argument, and speaks to it over stdin and stdout. That
//! works while the app is closed, and there's no port a website could talk to. The browser starts it only for
//! the extensions named in the manifest that `register` writes. The extension asks Gemma the same way (gemma/browser.rs).
//!
//! This side doesn't look inside the file. Merging is in packages/core/src/word-list.ts, for both sides.

use crate::gemma::browser as gemma;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;

/// As in apps/extension/lib/shared-words.ts.
const HOST: &str = "com.glossa.words";
/// The extension's IDs in Chrome, Edge and Brave.
const CHROME_ORIGINS: &[&str] = &[
    // What the `key` in apps/extension/wxt.config.ts gives a build loaded from a folder.
    "chrome-extension://ifjnjihdpegigjmpamidpemajjhabbme/",
    // The Chrome Web Store's version.
    "chrome-extension://klnibggdamnhabbedfiflkcnnefbmolk/",
];
/// The ID in apps/extension/wxt.config.ts for Firefox.
const FIREFOX_ID: &str = "{4f6f1c2e-8a7b-4c39-9d0e-6b2f3a1c5e77}";

/// Browsers take at most 1 MB per message from a program. A character is at most 4 bytes, or 2 once escaped.
const PART_CHARS: usize = 200_000;
/// What browsers send at most.
const MAX_REQUEST: usize = 64 * 1024 * 1024;

/// The app's own folder, the same as Tauri's `app_local_data_dir`, which isn't there without the app running.
fn folder() -> Result<PathBuf, String> {
    let root = if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
            .or_else(|| std::env::var_os("HOME").map(|home| Path::new(&home).join(".local/share")))
    };
    Ok(root.ok_or("Glossa can’t find your folder for app data.")?.join("org.glossa.desktop"))
}

#[derive(Serialize)]
pub struct Words {
    text: Option<String>,
    version: String,
}

fn version_of(text: Option<&str>) -> String {
    text.map(|text| Sha256::digest(text).iter().map(|byte| format!("{byte:02x}")).collect()).unwrap_or_default()
}

/// Held while the file is read or replaced. The system lets go of it if the program ends.
fn lock(folder: &Path) -> io::Result<File> {
    fs::create_dir_all(folder)?;
    let file = File::options().create(true).truncate(false).write(true).open(folder.join("words.lock"))?;
    file.lock()?;
    Ok(file)
}

fn current(folder: &Path) -> io::Result<Option<String>> {
    match fs::read_to_string(folder.join("words.json")) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn read(folder: &Path) -> io::Result<Words> {
    let _lock = lock(folder)?;
    let text = current(folder)?;
    Ok(Words { version: version_of(text.as_deref()), text })
}

/// Replaces the file, unless it isn't the one that was read as `version` any more.
fn write(folder: &Path, text: &str, version: &str) -> io::Result<bool> {
    let _lock = lock(folder)?;
    if version_of(current(folder)?.as_deref()) != version {
        return Ok(false);
    }
    // Written beside it first, so a crash never leaves half a list.
    let new = folder.join("words.json.new");
    let mut options = File::options();
    options.create(true).truncate(true).write(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&new)?;
    file.write_all(text.as_bytes())?;
    file.sync_all()?;
    drop(file);
    fs::rename(&new, folder.join("words.json"))?;
    Ok(true)
}

fn failed(error: io::Error) -> String {
    format!("Couldn’t open the shared word list: {error}")
}

#[tauri::command(async)]
pub fn words_read() -> Result<Words, String> {
    read(&folder()?).map_err(failed)
}

#[tauri::command(async)]
pub fn words_write(text: String, version: String) -> Result<bool, String> {
    write(&folder()?, &text, &version).map_err(failed)
}

/// When the file last changed, in milliseconds; 0 if there is none.
#[tauri::command(async)]
pub fn words_modified() -> Result<u64, String> {
    let modified = fs::metadata(folder()?.join("words.json")).and_then(|data| data.modified());
    Ok(modified.ok().and_then(|time| time.duration_since(UNIX_EPOCH).ok()).map_or(0, |time| time.as_millis() as u64))
}

/// Saves a file the viewer asked for in their Downloads folder, beside any with the same name.
#[tauri::command(async)]
pub fn save_to_downloads(app: tauri::AppHandle, name: String, text: String) -> Result<String, String> {
    use tauri::Manager;
    let folder = app.path().download_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    save_new(&folder, &name, &text).map(|path| path.display().to_string()).map_err(|e| format!("Couldn’t save the file: {e}"))
}

fn save_new(folder: &Path, name: &str, text: &str) -> io::Result<PathBuf> {
    let name = Path::new(name);
    let (Some(stem), Some(extension), 1) = (name.file_stem(), name.extension(), name.components().count()) else {
        return Err(io::ErrorKind::InvalidInput.into());
    };
    let (stem, extension) = (stem.to_string_lossy(), extension.to_string_lossy());
    for n in 1..1000 {
        let path = folder.join(if n == 1 { format!("{stem}.{extension}") } else { format!("{stem} ({n}).{extension}") });
        match File::options().write(true).create_new(true).open(&path) {
            Ok(mut file) => return file.write_all(text.as_bytes()).map(|()| path),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
    }
    Err(io::ErrorKind::AlreadyExists.into())
}

// ----------------------------------------------------------- the browser's side

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Request {
    Read,
    Write { text: String, version: String },
    #[serde(untagged)]
    Gemma(gemma::Request),
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Reply<'a> {
    Text { part: &'a str, more: bool, version: &'a str, missing: bool },
    Written { ok: bool },
    Error { message: String },
}

/// Whether a browser started this program for the extension. Chrome gives the extension's address first,
/// Firefox the manifest's path and then the extension's ID.
pub fn started_by_browser() -> bool {
    let mut args = std::env::args().skip(1);
    let first = args.next();
    first.as_deref().is_some_and(|origin| CHROME_ORIGINS.contains(&origin)) || (first.is_some() && args.next().as_deref() == Some(FIREFOX_ID))
}

/// Answers the browser until it closes the connection.
pub fn serve() {
    let _ = answer(&mut io::stdin().lock(), &Arc::new(Mutex::new(io::stdout())), folder());
}

fn answer<Output: Write + Send + 'static>(input: &mut impl Read, output: &Arc<Mutex<Output>>, folder: Result<PathBuf, String>) -> io::Result<()> {
    let mut gemma = folder.as_deref().ok().map(gemma::Talk::new);
    let result = answer_each(input, output, folder, &mut gemma);
    if let Some(gemma) = gemma {
        gemma.end();
    }
    result
}

fn answer_each<Output: Write + Send + 'static>(
    input: &mut impl Read,
    output: &Arc<Mutex<Output>>,
    folder: Result<PathBuf, String>,
    gemma: &mut Option<gemma::Talk>,
) -> io::Result<()> {
    loop {
        // Each message is its length, in this machine's byte order, and that much JSON.
        let mut length = [0; 4];
        if input.read_exact(&mut length).is_err() {
            return Ok(());
        }
        let length = u32::from_ne_bytes(length) as usize;
        if length > MAX_REQUEST {
            return send(output, &Reply::Error { message: "The word list is too long to share.".into() });
        }
        let mut message = Vec::new();
        input.take(length as u64).read_to_end(&mut message)?;
        if message.len() < length {
            return Ok(());
        }
        let result = folder.clone().and_then(|folder| match serde_json::from_slice(&message) {
            Ok(Request::Read) => read(&folder).map(Answer::Words).map_err(failed),
            Ok(Request::Write { text, version }) => write(&folder, &text, &version).map(Answer::Written).map_err(failed),
            Ok(Request::Gemma(request)) => Ok(Answer::Later(request)),
            Err(error) => Err(format!("Glossa’s app doesn’t understand the extension. Update both. ({error})")),
        });
        match result {
            Ok(Answer::Words(words)) => send_text(output, &words)?,
            Ok(Answer::Written(ok)) => send(output, &Reply::Written { ok })?,
            Ok(Answer::Later(request)) => {
                let output = output.clone();
                // There is one wherever there's a folder.
                if let Some(gemma) = gemma {
                    // If it can't be sent, the browser has gone, which the next read notices.
                    gemma.take(request, move |reply| drop(send(&output, &reply)));
                }
            }
            Err(message) => send(output, &Reply::Error { message })?,
        }
    }
}

enum Answer {
    Words(Words),
    Written(bool),
    Later(gemma::Request),
}

fn send(output: &Mutex<impl Write>, reply: &impl Serialize) -> io::Result<()> {
    let bytes = serde_json::to_vec(reply)?;
    let mut output = output.lock().unwrap();
    output.write_all(&(bytes.len() as u32).to_ne_bytes())?;
    output.write_all(&bytes)?;
    output.flush()
}

fn send_text(output: &Mutex<impl Write>, words: &Words) -> io::Result<()> {
    let mut rest = words.text.as_deref().unwrap_or_default();
    loop {
        let end = rest.char_indices().nth(PART_CHARS).map_or(rest.len(), |(index, _)| index);
        let (part, after) = rest.split_at(end);
        rest = after;
        let more = !rest.is_empty();
        send(output, &Reply::Text { part, more, version: &words.version, missing: words.text.is_none() })?;
        if !more {
            return Ok(());
        }
    }
}

// ----------------------------------------------------- telling the browsers

/// Tells the browsers where this program is, for the current user. At every start, since the viewer may keep
/// the program anywhere and move it.
pub fn register() {
    std::thread::spawn(|| {
        if let Err(error) = try_register() {
            eprintln!("Couldn’t tell the browsers about Glossa: {error}");
        }
    });
}

fn manifest(program: &Path, who: &str, ids: &[&str]) -> String {
    serde_json::json!({
        "name": HOST,
        "description": "Glossa's desktop app: shares saved words and Gemma with the browser extension",
        "path": program,
        "type": "stdio",
        who: ids,
    })
    .to_string()
}

fn write_if_changed(path: &Path, text: &str) -> io::Result<()> {
    if fs::read_to_string(path).is_ok_and(|old| old == text) {
        return Ok(());
    }
    fs::create_dir_all(path.parent().unwrap_or(path))?;
    fs::write(path, text)
}

#[cfg(windows)]
fn try_register() -> Result<(), String> {
    use windows::core::HSTRING;
    use windows::Win32::System::Registry::{RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ};

    let program = std::env::current_exe().map_err(|e| e.to_string())?;
    let folder = folder()?.join("native-messaging");
    let chrome = folder.join("chrome.json");
    let firefox = folder.join("firefox.json");
    write_if_changed(&chrome, &manifest(&program, "allowed_origins", CHROME_ORIGINS)).map_err(|e| e.to_string())?;
    write_if_changed(&firefox, &manifest(&program, "allowed_extensions", &[FIREFOX_ID])).map_err(|e| e.to_string())?;
    // Brave and Chromium look under Chrome's or their own name, depending on the version.
    let browsers = [
        ("Google\\Chrome", &chrome),
        ("Chromium", &chrome),
        ("Microsoft\\Edge", &chrome),
        ("BraveSoftware\\Brave-Browser", &chrome),
        ("Mozilla", &firefox),
    ];
    for (browser, manifest) in browsers {
        let key = HSTRING::from(format!("Software\\{browser}\\NativeMessagingHosts\\{HOST}"));
        let value = HSTRING::from(manifest.as_os_str());
        // The size is in bytes and counts the zero at the end.
        let size = (value.len() as u32 + 1) * 2;
        unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, &key, None, REG_SZ.0, Some(value.as_ptr().cast()), size) }
            .ok()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Only for browsers that are there: they are recognised by their settings folder.
#[cfg(target_os = "linux")]
fn try_register() -> Result<(), String> {
    let program = std::env::current_exe().map_err(|e| e.to_string())?;
    let home = PathBuf::from(std::env::var_os("HOME").ok_or("there is no home folder")?);
    let chrome = manifest(&program, "allowed_origins", CHROME_ORIGINS);
    let firefox = manifest(&program, "allowed_extensions", &[FIREFOX_ID]);
    let browsers = [
        (".config/google-chrome", "NativeMessagingHosts", &chrome),
        (".config/chromium", "NativeMessagingHosts", &chrome),
        (".config/microsoft-edge", "NativeMessagingHosts", &chrome),
        (".config/BraveSoftware/Brave-Browser", "NativeMessagingHosts", &chrome),
        (".mozilla", "native-messaging-hosts", &firefox),
    ];
    for (browser, hosts, manifest) in browsers {
        let browser = home.join(browser);
        if browser.is_dir() {
            write_if_changed(&browser.join(hosts).join(format!("{HOST}.json")), manifest).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[cfg(not(any(windows, target_os = "linux")))]
fn try_register() -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("glossa-words-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        folder
    }

    fn ask(folder: &Path, requests: &[serde_json::Value]) -> Vec<serde_json::Value> {
        let mut input = Vec::new();
        for request in requests {
            let bytes = serde_json::to_vec(request).unwrap();
            input.extend((bytes.len() as u32).to_ne_bytes());
            input.extend(bytes);
        }
        let output = Arc::new(Mutex::new(Vec::new()));
        answer(&mut input.as_slice(), &output, Ok(folder.into())).unwrap();
        let output = output.lock().unwrap();
        let mut replies = Vec::new();
        let mut rest = output.as_slice();
        while !rest.is_empty() {
            let (length, after) = rest.split_at(4);
            let length = u32::from_ne_bytes(length.try_into().unwrap()) as usize;
            assert!(length < 1024 * 1024, "browsers refuse messages over 1 MB");
            replies.push(serde_json::from_slice(&after[..length]).unwrap());
            rest = &after[length..];
        }
        replies
    }

    #[test]
    fn never_overwrites_what_it_has_not_seen() {
        let folder = test_folder("versions");
        let empty = read(&folder).unwrap();
        assert_eq!((empty.text, empty.version.as_str()), (None, ""));
        assert!(write(&folder, "one", "").unwrap());
        assert!(!write(&folder, "two", "").unwrap());
        let one = read(&folder).unwrap();
        assert_eq!(one.text.as_deref(), Some("one"));
        assert!(write(&folder, "two", &one.version).unwrap());
        assert_eq!(read(&folder).unwrap().text.as_deref(), Some("two"));
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn answers_the_browser_in_parts_that_fit() {
        let folder = test_folder("browser");
        let long = "\"日本語😀\\\n".repeat(150_000);
        let replies = ask(
            &folder,
            &[
                serde_json::json!({ "type": "read" }),
                serde_json::json!({ "type": "write", "text": long, "version": "" }),
                serde_json::json!({ "type": "write", "text": "other", "version": "" }),
                serde_json::json!({ "type": "read" }),
                serde_json::json!({ "type": "what" }),
            ],
        );
        assert_eq!(replies[0], serde_json::json!({ "type": "text", "part": "", "more": false, "version": "", "missing": true }));
        assert_eq!(replies[1], serde_json::json!({ "type": "written", "ok": true }));
        assert_eq!(replies[2], serde_json::json!({ "type": "written", "ok": false }));
        let parts = &replies[3..replies.len() - 1];
        assert!(parts.len() > 1);
        assert_eq!(parts.iter().map(|part| part["part"].as_str().unwrap()).collect::<String>(), long);
        assert_eq!(parts.last().unwrap()["more"], false);
        assert_eq!(replies.last().unwrap()["type"], "error");
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn saves_beside_older_files_and_only_in_the_folder() {
        let folder = test_folder("downloads");
        fs::create_dir_all(&folder).unwrap();
        assert_eq!(save_new(&folder, "words.json", "1").unwrap(), folder.join("words.json"));
        assert_eq!(save_new(&folder, "words.json", "2").unwrap(), folder.join("words (2).json"));
        assert!(save_new(&folder, "../words.json", "3").is_err());
        fs::remove_dir_all(&folder).unwrap();
    }
}
