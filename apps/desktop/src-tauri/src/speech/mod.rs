//! Subtitles from whatever plays on the PC: captures the sound, recognises it here and sends the lines to
//! the overlay as the extension's `AsrEvent`s (apps/extension/lib/asr.ts). Windows only so far.
#![cfg_attr(not(windows), allow(dead_code))]

mod audio;
#[cfg(windows)]
mod capture;
mod engine;
mod setup;

use serde::Serialize;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::menu::MenuItem;
use tauri::{AppHandle, Emitter, Manager, State, Wry};

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_millis() as i64)
}

#[derive(Default)]
pub struct Speech {
    /// Set to end the current session; replaced by the next one.
    session: Mutex<Option<Arc<AtomicBool>>>,
    /// Loaded once and kept. Only one session uses it at a time, since each holds this lock while it runs.
    #[cfg(windows)]
    engine: Mutex<Option<(bool, engine::Nemotron)>>,
    downloading: AtomicBool,
    cancel_download: AtomicBool,
    /// The tray's "Start listening" item.
    pub menu_item: Mutex<Option<MenuItem<Wry>>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    supported: bool,
    listening: bool,
    downloading: bool,
    /// 0 when speech recognition is ready.
    missing_bytes: u64,
    nvidia: bool,
    folder: String,
    /// A scripted demo plays instead of the PC's sound.
    demo: bool,
}

fn files(app: &AppHandle) -> Result<setup::Files, String> {
    Ok(setup::Files(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("speech")))
}

fn emit(app: &AppHandle, event: Value) {
    let _ = app.emit("asr", event);
}

fn set_listening(app: &AppHandle, listening: bool) {
    if let Some(item) = app.state::<Speech>().menu_item.lock().unwrap().as_ref() {
        let _ = item.set_text(if listening { "Stop listening" } else { "Start listening" });
    }
}

#[tauri::command]
pub fn speech_status(app: AppHandle, state: State<'_, Speech>) -> Result<Status, String> {
    let files = files(&app)?;
    let nvidia = setup::has_nvidia();
    Ok(Status {
        supported: cfg!(windows) || demo().is_some(),
        listening: state.session.lock().unwrap().is_some(),
        downloading: state.downloading.load(Ordering::Relaxed),
        missing_bytes: if demo().is_some() { 0 } else { files.missing_bytes(nvidia) },
        nvidia,
        folder: files.0.display().to_string(),
        demo: demo().is_some(),
    })
}

/// Downloads the engine and the model, reporting `speech-progress` as it goes.
#[tauri::command]
pub async fn speech_download(app: AppHandle, state: State<'_, Speech>) -> Result<(), String> {
    if state.downloading.swap(true, Ordering::Relaxed) {
        return Err("The download is already running.".into());
    }
    state.cancel_download.store(false, Ordering::Relaxed);
    let last = Mutex::new(0);
    let report = |done: u64, total: u64| {
        let mut last = last.lock().unwrap();
        // Once per megabyte is plenty.
        if done < *last || done - *last > 1_000_000 {
            *last = done;
            let _ = app.emit("speech-progress", json!({ "done": done, "total": total }));
        }
    };
    let result = match files(&app) {
        Ok(files) => files.fetch(setup::has_nvidia(), &state.cancel_download, report).await,
        Err(error) => Err(error),
    };
    state.downloading.store(false, Ordering::Relaxed);
    result
}

#[tauri::command]
pub fn speech_cancel_download(state: State<'_, Speech>) {
    state.cancel_download.store(true, Ordering::Relaxed);
}

/// Starts listening, ending the session before it. `source` is `apps` or `device` (capture.rs); with
/// `processor`, the graphics card is left alone.
#[tauri::command]
pub fn listen_start(app: AppHandle, state: State<'_, Speech>, language: String, source: String, processor: bool) -> Result<(), String> {
    if !cfg!(windows) && demo().is_none() {
        return Err("Listening to the PC’s sound only works on Windows so far.".into());
    }
    let stop = Arc::new(AtomicBool::new(false));
    if let Some(old) = state.session.lock().unwrap().replace(stop.clone()) {
        old.store(true, Ordering::Relaxed);
    }
    set_listening(&app, true);
    std::thread::spawn(move || {
        let result = listen(&app, &language, &source, processor, &stop);
        let state = app.state::<Speech>();
        // A newer session may have replaced this one; then the overlay is already following that.
        let current = {
            let mut session = state.session.lock().unwrap();
            let current = session.as_ref().is_some_and(|flag| Arc::ptr_eq(flag, &stop));
            if current {
                *session = None;
            }
            current
        };
        if !current {
            return;
        }
        set_listening(&app, false);
        match result {
            Ok(()) => emit(&app, json!({ "kind": "stopped" })),
            Err(message) => emit(&app, json!({ "kind": "error", "message": message })),
        }
    });
    Ok(())
}

#[tauri::command]
pub fn listen_stop(state: State<'_, Speech>) {
    if let Some(stop) = state.session.lock().unwrap().as_ref() {
        stop.store(true, Ordering::Relaxed);
    }
}

/// `GLOSSA_DEMO=<file>` plays scripted events instead of listening, to work on the overlay and to try the app
/// without sound, a model or (for the overlay) Windows: one JSON `[milliseconds, event]` per line, where a line's times count back from now.
fn demo() -> Option<String> {
    std::env::var("GLOSSA_DEMO").ok()
}

fn play_demo(app: &AppHandle, language: &str, path: &str, stop: &AtomicBool) -> Result<(), String> {
    emit(app, json!({ "kind": "listening", "language": language }));
    let script = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let started = now_ms();
    for line in script.lines().filter(|line| !line.trim().is_empty()) {
        let (at, mut event): (i64, Value) = serde_json::from_str(line).map_err(|e| e.to_string())?;
        while now_ms() < started + at {
            if stop.load(Ordering::Relaxed) {
                return Ok(());
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        for spoken in event["lines"].as_array_mut().into_iter().flatten() {
            for key in ["startWall", "endWall"] {
                spoken[key] = json!(now_ms() + spoken[key].as_i64().unwrap_or(0));
            }
        }
        emit(app, event);
    }
    while !stop.load(Ordering::Relaxed) {
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    Ok(())
}

#[cfg(not(windows))]
fn listen(app: &AppHandle, language: &str, _source: &str, _processor: bool, stop: &AtomicBool) -> Result<(), String> {
    match demo() {
        Some(path) => play_demo(app, language, &path, stop),
        None => Err("Listening to the PC’s sound only works on Windows so far.".into()),
    }
}

#[cfg(windows)]
fn load_engine(files: &setup::Files, gpu: bool) -> Result<engine::Nemotron, String> {
    use setup::Engine;
    let load = |engine| engine::Nemotron::load(&files.library(engine), &files.model(), engine == Engine::Cuda);
    if gpu {
        match load(Engine::Cuda) {
            Ok(loaded) => return Ok(loaded),
            // A driver that's too old, for example. The processor is slower but works.
            Err(error) => eprintln!("The graphics card's engine didn't start: {error}"),
        }
    }
    load(Engine::Cpu)
}

#[cfg(windows)]
fn listen(app: &AppHandle, language: &str, source: &str, processor: bool, stop: &AtomicBool) -> Result<(), String> {
    use audio::{Chunk, Feeder, Said};
    use std::sync::mpsc::{channel, RecvTimeoutError};
    use std::time::Duration;

    if let Some(path) = demo() {
        return play_demo(app, language, &path, stop);
    }
    let source = if source == "device" { capture::Source::Device } else { capture::Source::Apps };
    let files = files(app)?;
    let nvidia = setup::has_nvidia();
    if files.missing_bytes(nvidia) > 0 {
        return Err("Download speech recognition in Glossa’s settings first.".into());
    }
    let state = app.state::<Speech>();
    // Waits here until the session before this one has ended.
    let mut loaded = state.engine.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let gpu = nvidia && !processor;
    if loaded.as_ref().is_none_or(|(wanted_gpu, _)| *wanted_gpu != gpu) {
        emit(app, json!({ "kind": "loading", "message": "Loading speech recognition…" }));
        *loaded = Some((gpu, load_engine(&files, gpu)?));
    }
    let (_, engine) = loaded.as_ref().expect("loaded above");
    eprintln!("Recognising speech on the {}.", if engine.on_gpu { "graphics card" } else { "processor" });
    if stop.load(Ordering::Relaxed) {
        return Ok(());
    }

    let send = |said: Vec<Said>| {
        for item in said {
            emit(app, match item {
                Said::Partial(text) => json!({ "kind": "partial", "text": text }),
                Said::Line { start, end, text } => json!({ "kind": "lines", "lines": [{ "startWall": start, "endWall": end, "text": text }] }),
                Said::Skipped => json!({ "kind": "loading", "message": "Speech recognition can’t keep up on this PC, so some speech was skipped." }),
            });
        }
    };
    let (sender, chunks) = channel::<Chunk>();
    std::thread::scope(|scope| {
        let capturing = scope.spawn(move || {
            capture::run(source, stop, &sender, |_| emit(app, json!({ "kind": "listening", "language": language })))
                .map_err(|e| format!("Glossa couldn’t listen to this PC’s sound: {e}"))
        });
        let mut feeder = Feeder::new(engine, language.to_owned(), &crate::media::state);
        let recognised = (|| {
            loop {
                match chunks.recv_timeout(Duration::from_millis(200)) {
                    Ok(chunk) => {
                        let said = feeder.push(&chunk, now_ms())?;
                        if said.contains(&Said::Skipped) {
                            // Go on with what plays now.
                            while chunks.try_recv().is_ok() {}
                        }
                        send(said);
                    }
                    Err(RecvTimeoutError::Timeout) => send(feeder.idle(now_ms())?),
                    Err(RecvTimeoutError::Disconnected) => break,
                }
            }
            send(feeder.finish()?);
            Ok(())
        })();
        stop.store(true, Ordering::Relaxed);
        let captured = capturing.join().unwrap_or_else(|_| Err("Glossa stopped listening unexpectedly.".into()));
        captured.and(recognised)
    })
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use engine::{Heard, Recognizer};

    /// Downloads the engine and the model and recognises a WAV file (48 kHz stereo, 16 bit), as CI does:
    /// `GLOSSA_TEST_DIR` is where the files go, `GLOSSA_TEST_WAV` the speech, `GLOSSA_TEST_WORDS` what must be heard.
    #[test]
    #[ignore = "downloads about 850 MB"]
    fn recognises_speech() {
        let files = setup::Files(std::env::var("GLOSSA_TEST_DIR").unwrap().into());
        // Both engines, so the graphics card's falling back to the processor is covered.
        tauri::async_runtime::block_on(files.fetch(true, &AtomicBool::new(false), |_, _| {})).unwrap();
        assert_eq!(files.missing_bytes(true), 0);
        let wav = std::fs::read(std::env::var("GLOSSA_TEST_WAV").unwrap()).unwrap();
        let data = wav.windows(4).position(|w| w == b"data").unwrap() + 8;
        let stereo: Vec<f32> = wav[data..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();
        let mut samples = audio::Downsampler::new().push(&stereo);
        samples.extend(vec![0.0; audio::RATE]);
        let seconds = samples.len() as f32 / audio::RATE as f32;
        let mut failed = Vec::new();
        for gpu in [false, true] {
            let started = std::time::Instant::now();
            let engine = match load_engine(&files, gpu) {
                Ok(engine) => engine,
                Err(error) => {
                    failed.push(error);
                    continue;
                }
            };
            println!("gpu wanted: {gpu}, used: {}, loaded in {:?}", engine.on_gpu, started.elapsed());
            let started = std::time::Instant::now();
            let mut stream = engine.open("en").unwrap();
            let mut heard = Vec::new();
            for piece in samples.chunks(1280) {
                heard.extend(stream.push(piece).unwrap());
            }
            heard.extend(stream.finish().unwrap());
            println!("{:.1}x real time", seconds / started.elapsed().as_secs_f32());
            let mut said = String::new();
            for item in &heard {
                if let Heard::Final { start, end, text } = item {
                    println!("{start:.2}-{end:.2} {text}");
                    said.push_str(&text.to_lowercase());
                    assert!(start < end && *end <= seconds);
                }
            }
            assert!(heard.iter().any(|item| matches!(item, Heard::Partial(_))));
            for word in std::env::var("GLOSSA_TEST_WORDS").unwrap().split_whitespace() {
                assert!(said.contains(word), "{word} not in: {said}");
            }
        }
        assert!(failed.is_empty(), "{failed:?}");
    }

    /// Whether Windows lets Glossa listen at all. Prints what happened, since CI machines may have no sound.
    #[test]
    #[ignore = "needs Windows' audio service"]
    fn captures_sound() {
        for source in [capture::Source::Apps, capture::Source::Device] {
            let stop = AtomicBool::new(false);
            let (sender, chunks) = std::sync::mpsc::channel();
            let result = std::thread::scope(|scope| {
                scope.spawn(|| {
                    std::thread::sleep(std::time::Duration::from_secs(4));
                    stop.store(true, Ordering::Relaxed);
                });
                capture::run(source, &stop, &sender, |used| println!("{source:?}: capturing with {used:?}"))
            });
            drop(sender);
            let got: Vec<audio::Chunk> = chunks.iter().collect();
            let peak = got.iter().flat_map(|chunk| &chunk.samples).fold(0f32, |peak, v| peak.max(v.abs()));
            println!("{source:?}: {result:?}, {} samples, peak {peak}", got.iter().map(|chunk| chunk.samples.len()).sum::<usize>());
        }
    }
}
