//! Pauses and resumes whatever plays, through Windows' media controls (what the keyboard's play key and the
//! volume flyout use). Browsers and most players take part; an app that doesn't can't be paused from here.

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter};

/// What the apps that take part in Windows' media controls are doing.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaState {
    /// At least one plays.
    Playing,
    /// None plays and at least one is paused.
    Paused,
    None,
}

pub fn state() -> MediaState {
    platform::state().unwrap_or(MediaState::None)
}

#[cfg(windows)]
mod platform {
    use std::sync::Mutex;
    use std::time::Duration;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Playback,
    };

    /// What Glossa paused, so only that is resumed, and which of the page's pauses that was.
    static PAUSED: Mutex<(u32, Vec<Session>)> = Mutex::new((0, Vec::new()));

    fn playing(session: &Session) -> bool {
        session.GetPlaybackInfo().and_then(|info| info.PlaybackStatus()).is_ok_and(|status| status == Playback::Playing)
    }

    pub fn pause(turn: u32) -> windows::core::Result<bool> {
        let sessions: Vec<Session> = Manager::RequestAsync()?.join()?.GetSessions()?.into_iter().filter(playing).collect();
        for session in &sessions {
            let _ = session.TryPauseAsync().and_then(|asked| asked.join());
        }
        // An app can accept and do nothing, so look whether it really paused.
        for _ in 0..10 {
            if sessions.iter().all(|session| !playing(session)) {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let paused: Vec<Session> = sessions.into_iter().filter(|session| !playing(session)).collect();
        let any = !paused.is_empty();
        *PAUSED.lock().unwrap() = (turn, paused);
        Ok(any)
    }

    pub fn resume() {
        for session in PAUSED.lock().unwrap().1.drain(..) {
            let _ = session.TryPlayAsync().and_then(|asked| asked.join());
        }
    }

    pub fn resumed() -> (u32, bool) {
        let paused = PAUSED.lock().unwrap();
        (paused.0, paused.1.iter().any(playing))
    }

    pub fn state() -> windows::core::Result<super::MediaState> {
        let mut state = super::MediaState::None;
        for session in Manager::RequestAsync()?.join()?.GetSessions()? {
            match session.GetPlaybackInfo().and_then(|info| info.PlaybackStatus()) {
                Ok(Playback::Playing) => return Ok(super::MediaState::Playing),
                Ok(Playback::Paused) => state = super::MediaState::Paused,
                _ => {}
            }
        }
        Ok(state)
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn pause(_turn: u32) -> Result<bool, String> {
        Ok(false)
    }
    pub fn resume() {}
    pub fn resumed() -> (u32, bool) {
        (0, false)
    }
    pub fn state() -> Result<super::MediaState, String> {
        Ok(super::MediaState::None)
    }
}

/// Pauses what plays. False if nothing could be paused. `turn` counts the page's pauses.
#[tauri::command(async)]
pub fn media_pause(turn: u32) -> bool {
    platform::pause(turn).unwrap_or(false)
}

/// Plays what `media_pause` paused.
#[tauri::command(async)]
pub fn media_resume() {
    platform::resume();
}

/// What the page follows to see that the viewer pressed pause or play in the app itself.
#[derive(Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct News {
    state: MediaState,
    /// Something `media_pause` paused plays again, and which pause that was.
    resumed: bool,
    turn: u32,
    in_front: String,
}

const LOOK: std::time::Duration = std::time::Duration::from_millis(250);
static WATCHING: AtomicBool = AtomicBool::new(false);
/// The page has just asked, so it doesn't know the last news.
static ASKED: AtomicBool = AtomicBool::new(false);

/// The page needs the news (`media` event) only while it listens or holds a line.
#[tauri::command]
pub fn media_watch(on: bool) {
    ASKED.store(on, Ordering::Relaxed);
    WATCHING.store(on, Ordering::Relaxed);
}

/// Looks regularly and tells the overlay's page what changed. Checked here and not by the page, for which each look
/// is a request through the web view's network process and back.
pub fn watch(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut last = None;
        loop {
            std::thread::sleep(LOOK);
            if !WATCHING.load(Ordering::Relaxed) {
                continue;
            }
            if ASKED.swap(false, Ordering::Relaxed) {
                last = None;
            }
            let (turn, resumed) = platform::resumed();
            let news = Some(News { state: state(), resumed, turn, in_front: crate::screen::window_in_front() });
            if news != last {
                let _ = app.emit_to("overlay", "media", &news);
                last = news;
            }
        }
    });
}
