//! Pauses and resumes whatever plays, through Windows' media controls (what the keyboard's play key and the
//! volume flyout use). Browsers and most players take part; an app that doesn't can't be paused from here.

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
