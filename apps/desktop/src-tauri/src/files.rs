use std::path::Path;
use tauri::ipc::Response;

/// Larger than any subtitle file; keeps a wrong path from reading a whole video.
const MAX_BYTES: u64 = 20 * 1024 * 1024;
const SUBTITLE_EXTENSIONS: [&str; 7] = ["srt", "vtt", "ass", "ssa", "ttml", "dfxp", "xml"];

/// Reads the subtitle file mpv is showing, so Glossa has all its lines, not only the ones played so far.
/// Only subtitle files are read.
#[tauri::command]
pub fn read_subtitle_file(path: String) -> Result<Response, String> {
    let path = Path::new(&path);
    let extension = path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).unwrap_or_default();
    if !SUBTITLE_EXTENSIONS.contains(&extension.as_str()) {
        return Err(format!("Not a subtitle file Glossa reads: {}", path.display()));
    }
    let size = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    if size > MAX_BYTES {
        return Err("The subtitle file is too large.".into());
    }
    std::fs::read(path).map(Response::new).map_err(|e| e.to_string())
}
