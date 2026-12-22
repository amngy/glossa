//! Subtitles from whatever plays on the PC: captures the sound, recognises it here and sends the lines to
//! the overlay as the extension's `AsrEvent`s (apps/extension/lib/asr.ts). Windows only so far.
#![cfg_attr(not(windows), allow(dead_code))]

mod audio;
#[cfg(windows)]
mod capture;
mod engine;
mod graphics;
mod punctuate;
mod sentences;
mod setup;

pub use graphics::{run_helper, HELPER};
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
    engine: Mutex<Option<Loaded>>,
    downloading: AtomicBool,
    cancel_download: AtomicBool,
    /// The tray's "Start listening" item.
    pub menu_item: Mutex<Option<MenuItem<Wry>>>,
}

#[cfg(windows)]
struct Loaded {
    engine: Box<dyn engine::Recognizer + Send>,
    /// Where it runs, for the log.
    on: String,
    /// What was asked for, which isn't always where it runs. Another choice loads anew.
    wanted: setup::Engine,
    /// It runs in a helper process, on AMD or Intel graphics.
    helped: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    supported: bool,
    listening: bool,
    downloading: bool,
    /// Speech can be recognised with what's downloaded, if only on the processor.
    ready: bool,
    /// Still to download for the best this PC can do.
    missing_bytes: u64,
    graphics: setup::Graphics,
    /// Why AMD or Intel graphics aren't used, once they've been tried.
    graphics_problem: Option<String>,
    folder: String,
    /// A scripted demo plays instead of the PC's sound.
    demo: bool,
}

fn files(app: &AppHandle) -> Result<setup::Files, String> {
    Ok(setup::Files(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("speech")))
}

/// What's known about using this PC's AMD or Intel graphics; none if it has other graphics.
fn verdicts(files: &setup::Files) -> Option<graphics::Verdicts> {
    match setup::graphics() {
        setup::Graphics::Other { pc, .. } => {
            Some(graphics::Verdicts { file: files.0.join("graphics.json"), pc: pc.clone(), engine: setup::Engine::Vulkan.name() })
        }
        _ => None,
    }
}

/// Has the next start try the AMD or Intel graphics again.
#[tauri::command]
pub fn speech_retry_graphics(app: AppHandle) -> Result<(), String> {
    if let Some(verdicts) = verdicts(&files(&app)?) {
        verdicts.forget();
    }
    Ok(())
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
    let graphics = setup::graphics();
    Ok(Status {
        supported: cfg!(windows) || demo().is_some(),
        listening: state.session.lock().unwrap().is_some(),
        downloading: state.downloading.load(Ordering::Relaxed),
        ready: demo().is_some() || files.ready(),
        missing_bytes: if demo().is_some() { 0 } else { files.missing_bytes(graphics) },
        graphics: graphics.clone(),
        graphics_problem: verdicts(&files).and_then(|verdicts| verdicts.get().problem),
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
        Ok(files) => files.fetch(setup::graphics(), &state.cancel_download, report).await,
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

/// The engine to use, by the viewer's choice, what's downloaded and how the graphics did.
#[cfg(windows)]
fn choose(files: &setup::Files, processor: bool) -> setup::Engine {
    use setup::{Engine, Graphics};
    match setup::graphics() {
        Graphics::Nvidia if !processor => Engine::Cuda,
        Graphics::Other { .. } if !processor && files.has(Engine::Vulkan) => {
            let problem = verdicts(files).and_then(|verdicts| verdicts.get().problem);
            if problem.is_none() { Engine::Vulkan } else { Engine::Cpu }
        }
        _ => Engine::Cpu,
    }
}

#[cfg(windows)]
fn load_here(files: &setup::Files, engine: setup::Engine) -> Result<engine::Nemotron, String> {
    let devices = if engine == setup::Engine::Cuda { &[0, -1][..] } else { &[-1] };
    engine::Nemotron::load(&files.library(engine), &files.model(), devices)
}

#[cfg(windows)]
fn load_engine(files: &setup::Files, engine: setup::Engine) -> Result<Loaded, String> {
    use setup::Engine;
    let here = |engine| {
        let loaded = load_here(files, engine)?;
        let on = if loaded.on_gpu { "graphics card" } else { "processor" };
        Ok(Loaded { engine: Box::new(loaded), on: on.into(), wanted: engine, helped: false })
    };
    let start = |engine, graphics| graphics::Helper::start(&files.library(engine), &files.model(), graphics);
    let on_graphics = match engine {
        Engine::Cpu => return here(Engine::Cpu),
        Engine::Cuda => here(Engine::Cuda),
        Engine::Vulkan => verdicts(files)
            .ok_or_else(|| "there are no such graphics".to_owned())
            .and_then(|verdicts| verdicts.start(|| start(Engine::Vulkan, true), || start(Engine::Cpu, false)))
            .map(|helper| Loaded { on: helper.device.clone(), engine: Box::new(helper), wanted: engine, helped: true }),
    };
    on_graphics.or_else(|error| {
        // A driver that's too old, for example. The processor is slower but works.
        eprintln!("The graphics card isn't used: {error}");
        // Graphics that were just given up aren't wanted any more; others are left alone until Glossa restarts.
        Ok(Loaded { wanted: if engine == Engine::Vulkan { choose(files, false) } else { engine }, ..here(Engine::Cpu)? })
    })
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
    if !files.ready() {
        return Err("Download speech recognition in Glossa’s settings first.".into());
    }
    let state = app.state::<Speech>();
    // Waits here until the session before this one has ended.
    let mut loaded = state.engine.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let wanted = choose(&files, processor);
    if loaded.as_ref().is_none_or(|loaded| loaded.wanted != wanted) {
        let first = wanted == setup::Engine::Vulkan && verdicts(&files).is_some_and(|verdicts| verdicts.get().untried());
        let message = if first { "Trying your graphics card. This takes longer the first time…" } else { "Loading speech recognition…" };
        emit(app, json!({ "kind": "loading", "message": message }));
        // The engines' libraries have the same names, so the one before has to be unloaded first.
        *loaded = None;
        *loaded = Some(load_engine(&files, wanted)?);
    }
    let loaded = loaded.as_mut().expect("loaded above");
    eprintln!("Recognising speech on the {}.", loaded.on);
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
        let recognise = |engine: &dyn engine::Recognizer| -> Result<(), String> {
            let mut feeder = Feeder::new(engine, language.to_owned(), &crate::media::state);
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
        };
        let mut recognised = recognise(loaded.engine.as_ref());
        if let (Err(error), true, false) = (&recognised, loaded.helped, stop.load(Ordering::Relaxed)) {
            eprintln!("The graphics card failed: {error}");
            if let Some(verdicts) = verdicts(&files) {
                verdicts.failed(error.clone());
            }
            // The words it was hearing are lost.
            send(vec![Said::Partial(String::new())]);
            emit(app, json!({ "kind": "loading", "message": "Your graphics card stopped recognising speech. Going on with the processor…" }));
            recognised = load_engine(&files, setup::Engine::Cpu).and_then(|on_processor| {
                // Not tried again until Glossa restarts or the choice changes.
                *loaded = Loaded { wanted: choose(&files, processor), ..on_processor };
                while chunks.try_recv().is_ok() {}
                emit(app, json!({ "kind": "listening", "language": language }));
                recognise(loaded.engine.as_ref())
            });
        }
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
        // Every engine, so the graphics card's falling back to the processor is covered.
        for graphics in [setup::Graphics::Nvidia, setup::Graphics::Other { name: String::new(), pc: String::new() }] {
            tauri::async_runtime::block_on(files.fetch(&graphics, &AtomicBool::new(false), |_, _| {})).unwrap();
            assert_eq!(files.missing_bytes(&graphics), 0);
        }
        let wav = std::fs::read(std::env::var("GLOSSA_TEST_WAV").unwrap()).unwrap();
        let data = wav.windows(4).position(|w| w == b"data").unwrap() + 8;
        let stereo: Vec<f32> = wav[data..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();
        let mut samples = audio::Downsampler::new().push(&stereo);
        samples.extend(vec![0.0; audio::RATE]);
        let seconds = samples.len() as f32 / audio::RATE as f32;
        let recognise = |engine: &dyn Recognizer| {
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
        };
        for engine in [setup::Engine::Cpu, setup::Engine::Cuda] {
            let started = std::time::Instant::now();
            let loaded = load_engine(&files, engine).unwrap();
            println!("wanted: {engine:?}, used: {}, loaded in {:?}", loaded.on, started.elapsed());
            recognise(loaded.engine.as_ref());
        }

        // The same through the helper process. CI's machines have no graphics card; there, `GLOSSA_TEST_VULKAN`
        // says that a driver that does it all on the processor is installed.
        let start = |engine, graphics| graphics::tests::real(&files.library(engine), &files.model(), graphics);
        let processor = start(setup::Engine::Cpu, false).unwrap();
        println!("helper on the {}: the test recording took {:?}", processor.device, processor.check().unwrap());
        drop(processor);
        if std::env::var_os("GLOSSA_TEST_VULKAN").is_none() {
            println!("without graphics: {}", start(setup::Engine::Vulkan, true).err().unwrap());
            return;
        }
        let vulkan = start(setup::Engine::Vulkan, true).unwrap();
        println!("helper on {}: the test recording took {:?}, then {:?}", vulkan.device, vulkan.check().unwrap(), vulkan.check().unwrap());
        recognise(&vulkan);
        drop(vulkan);
        let verdicts = graphics::Verdicts { file: files.0.join("graphics-test.json"), pc: "CI".into(), engine: setup::Engine::Vulkan.name() };
        verdicts.forget();
        let chosen = verdicts.start(|| start(setup::Engine::Vulkan, true), || start(setup::Engine::Cpu, false));
        println!("chosen: {:?}", chosen.map(|helper| helper.device));
        println!("noted: {:?}", verdicts.get());
        verdicts.forget();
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
