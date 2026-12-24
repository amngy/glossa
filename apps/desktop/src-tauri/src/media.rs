//! Pauses and resumes whatever plays, through Windows' media controls (what the keyboard's play key and the
//! volume flyout use). Browsers and most players take part; an app that doesn't can't be paused from here.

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

    /// What Glossa paused, so only that is resumed.
    static PAUSED: Mutex<Vec<Session>> = Mutex::new(Vec::new());

    fn playing(session: &Session) -> bool {
        session.GetPlaybackInfo().and_then(|info| info.PlaybackStatus()).is_ok_and(|status| status == Playback::Playing)
    }

    pub fn pause() -> windows::core::Result<bool> {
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
        *PAUSED.lock().unwrap() = paused;
        Ok(any)
    }

    pub fn resume() {
        for session in PAUSED.lock().unwrap().drain(..) {
            let _ = session.TryPlayAsync().and_then(|asked| asked.join());
        }
    }

    pub fn resumed() -> bool {
        PAUSED.lock().unwrap().iter().any(playing)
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
    pub fn pause() -> Result<bool, String> {
        Ok(false)
    }
    pub fn resume() {}
    pub fn resumed() -> bool {
        false
    }
    pub fn state() -> Result<super::MediaState, String> {
        Ok(super::MediaState::None)
    }
}

/// Pauses what plays. False if nothing could be paused.
#[tauri::command(async)]
pub fn media_pause() -> bool {
    platform::pause().unwrap_or(false)
}

/// Plays what `media_pause` paused.
#[tauri::command(async)]
pub fn media_resume() {
    platform::resume();
}

/// Whether something `media_pause` paused plays again, e.g. because the viewer pressed play in the app.
#[tauri::command(async)]
pub fn media_resumed() -> bool {
    platform::resumed()
}

/// Whether something plays or is paused, e.g. because the viewer pressed pause in the app itself.
#[tauri::command(async)]
pub fn media_state() -> MediaState {
    state()
}
