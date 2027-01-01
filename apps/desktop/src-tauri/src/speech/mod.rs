//! Subtitles from whatever plays on the PC: captures the sound, recognises it here and sends the lines to
//! the overlay as the extension's `AsrEvent`s (apps/extension/lib/asr.ts). Windows only so far.
#![cfg_attr(not(windows), allow(dead_code))]

mod audio;
#[cfg(windows)]
mod capture;
mod clean;
mod engine;
mod graphics;
pub mod haas;
mod lines;
pub mod parakeet;
mod setup;
pub mod speakers;

pub use graphics::{run_helper, spawn_helper, HELPER};
pub use setup::{fetch_file, fetch_missing, graphics, missing_bytes, pause, Download, Graphics};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::Path;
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
    /// Loaded once and kept, since loading takes seconds. Only one session uses it at a time: each holds this lock
    /// while it runs.
    #[cfg(windows)]
    engine: Mutex<Option<Loaded>>,
    /// Where the engine loaded last runs, for Settings. Apart from `engine`, which a session holds while it runs.
    running: Mutex<Option<Running>>,
    /// One at a time.
    downloading: Mutex<Option<setup::Part>>,
    cancel_download: AtomicBool,
    /// The tray's "Start listening" item.
    pub menu_item: Mutex<Option<MenuItem<Wry>>>,
}

impl Speech {
    pub fn listening(&self) -> bool {
        self.session.lock().unwrap().is_some()
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Running {
    /// On a graphics card.
    graphics: bool,
    /// The second model too; none while it isn't loaded.
    second_graphics: Option<bool>,
    /// What went wrong with the graphics card, if the processor is used because of it.
    problem: Option<String>,
}

#[cfg(windows)]
struct Loaded {
    engine: graphics::Helper,
    /// Where it runs, for the log.
    on: String,
    /// What was asked for, which isn't always where it runs. Another choice loads anew.
    wanted: setup::Engine,
    on_graphics: bool,
    /// The second model, for as long as it's wanted.
    second: Option<Arc<parakeet::Helper>>,
    /// The one for Japanese, for as long as that's listened to.
    japanese: Option<Arc<haas::Haas>>,
    /// The one that tells speakers apart, for as long as it's wanted.
    speakers: Option<Arc<speakers::Helper>>,
    /// Why the graphics card isn't used although it was wanted.
    problem: Option<String>,
}

#[cfg(windows)]
impl Loaded {
    fn running(&self) -> Running {
        let japanese = || self.japanese.as_ref().map(|japanese| japanese.on_graphics());
        let second_graphics = self.second.as_ref().map(|second| second.on_gpu).or_else(japanese);
        Running { graphics: self.on_graphics, second_graphics, problem: self.problem.clone() }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    supported: bool,
    listening: bool,
    /// What's being downloaded now.
    downloading: Option<setup::Part>,
    /// Speech can be recognised with what's downloaded, if only on the processor.
    ready: bool,
    /// Still to download for the best this PC can do.
    missing_bytes: u64,
    /// Still to download for the second model.
    second_missing_bytes: u64,
    /// Still to download for the one for Japanese.
    japanese_missing_bytes: u64,
    /// Still to download for cleaning the sound.
    cleaner_missing_bytes: u64,
    /// Still to download for telling speakers apart.
    speakers_missing_bytes: u64,
    graphics: setup::Graphics,
    /// Where speech is recognised, once it has been loaded.
    running: Option<Running>,
    /// Why AMD or Intel graphics aren't used, once they've been tried.
    graphics_problem: Option<String>,
    folder: String,
    /// What's in that folder.
    used_bytes: u64,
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

fn size(folder: &Path) -> u64 {
    let entries = std::fs::read_dir(folder).into_iter().flatten().flatten();
    entries.map(|entry| entry.metadata().map_or(0, |data| if data.is_dir() { size(&entry.path()) } else { data.len() })).sum()
}

/// Stops listening and deletes what was downloaded for it.
#[tauri::command]
pub async fn speech_delete(app: AppHandle, state: State<'_, Speech>) -> Result<(), String> {
    if state.downloading.lock().unwrap().is_some() {
        return Err("Stop the download first.".into());
    }
    if let Some(stop) = state.session.lock().unwrap().as_ref() {
        stop.store(true, Ordering::Relaxed);
    }
    let folder = files(&app)?.0;
    let deleted = tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Speech>();
        // Waits until the session has ended. The engine's files can't be deleted while it runs.
        #[cfg(windows)]
        let mut loaded = state.engine.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        #[cfg(windows)]
        {
            *loaded = None;
        }
        *state.running.lock().unwrap() = None;
        if !folder.exists() {
            return Ok(());
        }
        std::fs::remove_dir_all(folder).map_err(|e| format!("Couldn’t delete the downloads: {e}"))
    });
    deleted.await.map_err(|e| e.to_string())?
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

/// The graphics card, memory and processor, for the setup's suggestions.
#[tauri::command]
pub fn pc_check() -> setup::Pc {
    setup::pc()
}

#[tauri::command]
pub fn speech_status(app: AppHandle, state: State<'_, Speech>) -> Result<Status, String> {
    let files = files(&app)?;
    let graphics = setup::graphics();
    Ok(Status {
        supported: cfg!(windows) || demo().is_some(),
        listening: state.listening(),
        downloading: *state.downloading.lock().unwrap(),
        ready: demo().is_some() || files.ready(),
        missing_bytes: if demo().is_some() { 0 } else { files.missing(setup::Part::Speech) },
        second_missing_bytes: files.missing(setup::Part::Second),
        japanese_missing_bytes: files.missing(setup::Part::Japanese),
        cleaner_missing_bytes: files.missing(setup::Part::Cleaner),
        speakers_missing_bytes: files.missing(setup::Part::Speakers),
        graphics: graphics.clone(),
        running: state.running.lock().unwrap().clone(),
        graphics_problem: verdicts(&files).and_then(|verdicts| verdicts.get().problem),
        folder: files.0.display().to_string(),
        used_bytes: size(&files.0),
        demo: demo().is_some(),
    })
}

/// Downloads the engine and the model, or what can be added to them, reporting `speech-progress` as it goes.
#[tauri::command]
pub async fn speech_download(app: AppHandle, state: State<'_, Speech>, part: setup::Part) -> Result<(), String> {
    {
        let mut downloading = state.downloading.lock().unwrap();
        if downloading.is_some() {
            return Err("Another download is still running.".into());
        }
        *downloading = Some(part);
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
        Ok(files) => files.fetch(part, setup::graphics(), &state.cancel_download, report).await,
        Err(error) => Err(error),
    };
    *state.downloading.lock().unwrap() = None;
    result
}

#[tauri::command]
pub fn speech_cancel_download(state: State<'_, Speech>) {
    state.cancel_download.store(true, Ordering::Relaxed);
}

/// Starts listening, ending the session before it. `source` is `apps` or `device` (capture.rs); with
/// `processor`, the graphics card is left alone; with `second`, the second model corrects the lines if it's here;
/// with `cleaner`, music is taken out of the sound first, if the model for that is here; with `speakers`, someone
/// else speaking starts a new line, if the model for that is here and the graphics card is NVIDIA's.
#[tauri::command]
pub fn listen_start(app: AppHandle, state: State<'_, Speech>, language: String, source: String, processor: bool, second: bool, cleaner: bool, speakers: bool) -> Result<(), String> {
    if !cfg!(windows) && demo().is_none() {
        return Err("Listening to the PC’s sound only works on Windows so far.".into());
    }
    let stop = Arc::new(AtomicBool::new(false));
    if let Some(old) = state.session.lock().unwrap().replace(stop.clone()) {
        old.store(true, Ordering::Relaxed);
    }
    set_listening(&app, true);
    std::thread::spawn(move || {
        let result = listen(&app, &language, &source, processor, second, cleaner, speakers, &stop);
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
fn listen(app: &AppHandle, language: &str, _source: &str, _processor: bool, _second: bool, _cleaner: bool, _speakers: bool, stop: &AtomicBool) -> Result<(), String> {
    match demo() {
        Some(path) => play_demo(app, language, &path, stop),
        None => Err("Listening to the PC’s sound only works on Windows so far.".into()),
    }
}

#[cfg(windows)]
fn failed(error: String) -> String {
    format!("Speech recognition failed: {error}")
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
fn start_engine(files: &setup::Files, device: graphics::Device) -> Result<graphics::Helper, String> {
    use graphics::Device;
    let engine = match device {
        Device::Processor => setup::Engine::Cpu,
        Device::Nvidia => setup::Engine::Cuda,
        Device::Graphics | Device::PlainGraphics => setup::Engine::Vulkan,
    };
    graphics::Helper::start(&files.library(engine), &files.model(), device)
}

/// Only on the graphics card, or an error.
#[cfg(windows)]
fn load_on_graphics(files: &setup::Files, engine: setup::Engine) -> Result<Loaded, String> {
    let helper = match engine {
        setup::Engine::Cuda => start_engine(files, graphics::Device::Nvidia)?,
        _ => verdicts(files).ok_or("there are no such graphics")?.start(|device| start_engine(files, device))?,
    };
    Ok(Loaded { on: helper.device.clone(), engine: helper, wanted: engine, on_graphics: true, second: None, japanese: None, speakers: None, problem: None })
}

#[cfg(windows)]
fn load_engine(files: &setup::Files, engine: setup::Engine) -> Result<Loaded, String> {
    use setup::Engine;
    let on_processor = || {
        let helper = start_engine(files, graphics::Device::Processor)?;
        Ok(Loaded { on: helper.device.clone(), engine: helper, wanted: Engine::Cpu, on_graphics: false, second: None, japanese: None, speakers: None, problem: None })
    };
    if engine == Engine::Cpu {
        return on_processor();
    }
    load_on_graphics(files, engine).or_else(|error| {
        // A driver that's too old, for example. The processor is slower but works.
        eprintln!("The graphics card isn't used: {error}");
        // AMD and Intel graphics that were just given up aren't wanted any more.
        Ok(Loaded { wanted: if engine == Engine::Vulkan { choose(files, false) } else { engine }, problem: Some(error), ..on_processor()? })
    })
}

/// The second model runs beside the first. AMD and Intel graphics only run the first.
#[cfg(windows)]
fn load_second(files: &setup::Files, loaded: &mut Loaded) -> Result<Arc<parakeet::Helper>, String> {
    use setup::Engine;
    let on_card = loaded.on_graphics && loaded.wanted == Engine::Cuda;
    // On the processor only because the card was full, it gets another chance too.
    loaded.second = loaded.second.take().filter(|second| second.works() && (second.on_gpu || !on_card));
    if let Some(second) = &loaded.second {
        return Ok(second.clone());
    }
    let start = |engine| parakeet::Helper::start(&files.library(engine), &files.second_model(), engine == Engine::Cuda);
    let second = if on_card {
        start(Engine::Cuda).or_else(|error| {
            eprintln!("The second model doesn't run on the graphics card: {error}");
            start(Engine::Cpu)
        })
    } else {
        start(Engine::Cpu)
    };
    let second = Arc::new(second?);
    eprintln!("The second model runs on the {}.", if second.on_gpu { "graphics card" } else { "processor" });
    loaded.second = Some(second.clone());
    Ok(second)
}

/// Tells speakers apart, on NVIDIA graphics only (speakers.rs).
#[cfg(windows)]
fn load_speakers(files: &setup::Files, loaded: &mut Loaded) -> Result<Arc<speakers::Helper>, String> {
    // Its process may have ended.
    loaded.speakers = loaded.speakers.take().filter(|speakers| speakers.works());
    if let Some(speakers) = &loaded.speakers {
        return Ok(speakers.clone());
    }
    let speakers = Arc::new(speakers::Helper::start(&files.library(setup::Engine::Cuda), &files.speaker_model())?);
    loaded.speakers = Some(speakers.clone());
    Ok(speakers)
}

/// The second model for Japanese, on the graphics card if the first one is there too.
#[cfg(windows)]
fn load_japanese(files: &setup::Files, loaded: &mut Loaded) -> Result<Arc<haas::Haas>, String> {
    if let Some(japanese) = &loaded.japanese {
        return Ok(japanese.clone());
    }
    let japanese = Arc::new(haas::Haas::start(&files.japanese_library(), &files.japanese_model(), loaded.on_graphics)?);
    eprintln!("The second model runs on: {}.", japanese.device());
    loaded.japanese = Some(japanese.clone());
    Ok(japanese)
}

#[cfg(windows)]
fn listen(app: &AppHandle, language: &str, source: &str, processor: bool, second: bool, cleaner: bool, speakers: bool, stop: &AtomicBool) -> Result<(), String> {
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
    // Its process may have ended.
    *loaded = loaded.take().filter(|loaded| loaded.wanted == wanted && loaded.engine.works());
    if let Some(on_processor) = loaded.as_mut().filter(|loaded| wanted == setup::Engine::Cuda && !loaded.on_graphics) {
        // The card failed before, maybe because it was full. Until it works, the processor's engine stays. AMD and
        // Intel graphics get their next chance when Glossa restarts, since after a few they are given up.
        emit(app, json!({ "kind": "loading", "message": "Trying your graphics card again…" }));
        match load_on_graphics(&files, wanted) {
            Ok(on_graphics) => *on_processor = on_graphics,
            Err(error) => {
                eprintln!("The graphics card still isn't used: {error}");
                on_processor.problem = Some(error);
            }
        }
    }
    if loaded.is_none() {
        let first = wanted == setup::Engine::Vulkan && verdicts(&files).is_some_and(|verdicts| verdicts.get().untried());
        let message = if first { "Trying your graphics card. This takes longer the first time…" } else { "Loading speech recognition…" };
        emit(app, json!({ "kind": "loading", "message": message }));
        *state.running.lock().unwrap() = None;
        *loaded = Some(load_engine(&files, wanted).map_err(failed)?);
    }
    let loaded = loaded.as_mut().expect("loaded above");
    eprintln!("Recognising speech on the {}.", loaded.on);
    let mut passes: Option<Arc<dyn parakeet::Passes>> = None;
    if second && parakeet::knows(language) && files.missing(setup::Part::Second) == 0 {
        if loaded.second.is_none() {
            emit(app, json!({ "kind": "loading", "message": "Loading the second speech model…" }));
        }
        match load_second(&files, loaded) {
            Ok(model) => passes = Some(Arc::new(parakeet::Worker::new(parakeet::HEARING, move |sound| model.listen(sound)))),
            // The lines are only less good without it.
            Err(error) => eprintln!("The second model isn't used: {error}"),
        }
    } else {
        // It takes a gigabyte.
        loaded.second = None;
    }
    if second && haas::knows(language) && files.missing(setup::Part::Japanese) == 0 {
        // Its process may have ended.
        loaded.japanese = loaded.japanese.take().filter(|japanese| japanese.works());
        if loaded.japanese.is_none() {
            emit(app, json!({ "kind": "loading", "message": "Loading the second speech model…" }));
        }
        match load_japanese(&files, loaded) {
            Ok(model) => passes = Some(Arc::new(parakeet::Worker::new(haas::HEARING, move |sound| model.listen(sound)))),
            Err(error) => eprintln!("The second model isn't used: {error}"),
        }
    } else {
        // It takes 2 GB of graphics memory.
        loaded.japanese = None;
    }
    let mut voices: Option<Arc<dyn speakers::Speakers>> = None;
    if speakers && loaded.on_graphics && loaded.wanted == setup::Engine::Cuda && files.missing(setup::Part::Speakers) == 0 {
        match load_speakers(&files, loaded) {
            Ok(model) => voices = Some(Arc::new(speakers::Worker::new(model))),
            Err(error) => eprintln!("Speakers aren't told apart: {error}"),
        }
    } else {
        loaded.speakers = None;
    }
    let mut cleaning = None;
    if cleaner && files.missing(setup::Part::Cleaner) == 0 {
        match clean::load(&files.cleaner()) {
            Ok(cleaner) => cleaning = Some(cleaner),
            Err(error) => eprintln!("The sound isn't cleaned: {error}"),
        }
    }
    *state.running.lock().unwrap() = Some(loaded.running());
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
    let (sender, mut chunks) = channel::<Chunk>();
    std::thread::scope(|scope| {
        if let Some(mut cleaner) = cleaning {
            // On its own thread: on a PC without a graphics card, the engine needs most of this one's time.
            let (cleaned, captured) = (channel::<Chunk>(), chunks);
            chunks = cleaned.1;
            scope.spawn(move || {
                for chunk in captured {
                    if cleaned.0.send(cleaner.push(chunk, now_ms())).is_err() {
                        return;
                    }
                }
            });
        }
        let chunks = chunks;
        let capturing = scope.spawn(move || {
            capture::run(source, stop, &sender, |_| emit(app, json!({ "kind": "listening", "language": language })))
                .map_err(|e| format!("Glossa couldn’t listen to this PC’s sound: {e}"))
        });
        let recognise = |engine: &dyn engine::Recognizer, voices: Option<Arc<dyn speakers::Speakers>>| -> Result<(), String> {
            let cutting = lines::Cutting { engine, second: passes.clone(), speakers: voices };
            let mut feeder = Feeder::new(&cutting, language.to_owned(), &crate::media::state);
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
        let mut recognised = recognise(&loaded.engine, voices.take());
        if let (Err(error), true, false) = (&recognised, loaded.on_graphics, stop.load(Ordering::Relaxed)) {
            eprintln!("The graphics card failed: {error}");
            if let Some(verdicts) = verdicts(&files) {
                verdicts.failed(error.clone());
            }
            // The words it was hearing are lost.
            send(vec![Said::Partial(String::new())]);
            emit(app, json!({ "kind": "loading", "message": "Your graphics card stopped recognising speech. Going on with the processor…" }));
            recognised = load_engine(&files, setup::Engine::Cpu).and_then(|on_processor| {
                // An NVIDIA card is tried again at the next start, others when Glossa restarts or the choice changes.
                *loaded = Loaded { wanted: choose(&files, processor), second: loaded.second.take(), japanese: loaded.japanese.take(), speakers: None, problem: Some(error.clone()), ..on_processor };
                *state.running.lock().unwrap() = Some(loaded.running());
                while chunks.try_recv().is_ok() {}
                emit(app, json!({ "kind": "listening", "language": language }));
                // Not without the graphics card.
                recognise(&loaded.engine, None)
            });
        }
        stop.store(true, Ordering::Relaxed);
        let captured = capturing.join().unwrap_or_else(|_| Err("Glossa stopped listening unexpectedly.".into()));
        captured.and(recognised.map_err(failed))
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
            tauri::async_runtime::block_on(files.fetch(setup::Part::Speech, &graphics, &AtomicBool::new(false), |_, _| {})).unwrap();
            assert_eq!(files.missing_bytes(setup::Part::Speech, &graphics), 0);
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
            recognise(&loaded.engine);
        }

        // The same with Vulkan. CI's machines have no graphics card; there, `GLOSSA_TEST_VULKAN`
        // says that a driver that does it all on the processor is installed: it has to get the words right, and lose.
        if std::env::var_os("GLOSSA_TEST_VULKAN").is_some() {
            let verdicts = graphics::Verdicts { file: files.0.join("graphics-test.json"), pc: "CI".into(), engine: setup::Engine::Vulkan.name() };
            verdicts.forget();
            let chosen = verdicts.start(|device| start_engine(&files, device));
            verdicts.forget();
            assert_eq!(chosen.map(|helper| helper.device).unwrap_err(), graphics::SLOWER);
        }
    }

    /// Switches between the engines and back, with both models, and prints what that takes, which must all be free
    /// again after each. Inside Glossa's own process, every switch left 7 GB of reserved memory behind.
    #[test]
    #[ignore = "downloads about 1.5 GB"]
    fn switching_frees_the_memory() {
        let files = setup::Files(std::env::var("GLOSSA_TEST_DIR").unwrap().into());
        tauri::async_runtime::block_on(files.fetch(setup::Part::Speech, &setup::Graphics::Nvidia, &AtomicBool::new(false), |_, _| {})).unwrap();
        tauri::async_runtime::block_on(files.fetch(setup::Part::Second, &setup::Graphics::None, &AtomicBool::new(false), |_, _| {})).unwrap();
        // Of this process and its helpers, in MB.
        let reserved = |when: &str| -> f32 {
            let name = std::env::current_exe().unwrap().file_stem().unwrap().to_string_lossy().into_owned();
            let script = format!("Get-Process -Name '{name}' | ForEach-Object {{ \"$($_.PrivateMemorySize64 / 1MB) $($_.WorkingSet64 / 1MB)\" }}");
            let out = std::process::Command::new("powershell").args(["-NoProfile", "-Command", &script]).output().unwrap();
            let sizes: Vec<Vec<f32>> = String::from_utf8_lossy(&out.stdout)
                .lines()
                .map(|line| line.split_whitespace().map(|size| size.replace(',', ".").parse().unwrap()).collect())
                .collect();
            let (reserved, used): (f32, f32) = (sizes.iter().map(|size| size[0]).sum(), sizes.iter().map(|size| size[1]).sum());
            println!("MEMORY {when}: {} processes, {reserved:.0} MB reserved, {used:.0} MB in use", sizes.len());
            reserved
        };
        let wav = std::fs::read(std::env::var("GLOSSA_TEST_WAVS").unwrap()).unwrap();
        let samples: Vec<f32> = wav[44..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();
        let before = reserved("before");
        let mut most = None;
        for engine in [setup::Engine::Cpu, setup::Engine::Cuda, setup::Engine::Cpu] {
            let started = std::time::Instant::now();
            let mut loaded = load_engine(&files, engine).unwrap();
            println!("SPEED {engine:?} loaded in {:?}, on the {}", started.elapsed(), loaded.on);
            for _ in 0..3 {
                let (started, mut slowest) = (std::time::Instant::now(), 0f32);
                let mut stream = loaded.engine.open("en").unwrap();
                for piece in samples.chunks(1600) {
                    let pushed = std::time::Instant::now();
                    stream.push(piece).unwrap();
                    slowest = slowest.max(pushed.elapsed().as_secs_f32());
                }
                stream.finish().unwrap();
                println!("SPEED {engine:?} listened in {:?}, at most {slowest:.3} s at a time", started.elapsed());
            }
            reserved(&format!("{engine:?} with one model"));
            let started = std::time::Instant::now();
            let second = load_second(&files, &mut loaded).unwrap();
            println!("SPEED {engine:?} second loaded in {:?}", started.elapsed());
            let started = std::time::Instant::now();
            second.listen(&samples[..samples.len().min(10 * audio::RATE)]).unwrap();
            println!("SPEED {engine:?} second listened in {:?}", started.elapsed());
            let all = reserved(&format!("{engine:?} with both"));
            assert!(all < *most.get_or_insert(all) + 500.0, "it grew");
            // It was 7 GB before the engine was told to plan smaller (engine.rs, `smaller`).
            assert!(all < 4_000.0, "the engine reserves too much");
            drop(second);
            drop(loaded);
            assert!(reserved(&format!("{engine:?} ended")) < before + 100.0, "something was left behind");
        }
    }

    /// Runs WAV files (16 kHz mono, 16 bit; `GLOSSA_TEST_WAVS`, separated by `;`) through both models as fast as
    /// they go, in `GLOSSA_TEST_LANGUAGE`, and writes the lines to a `.json` beside each: `[start, end, text]`, and how
    /// the shown text changed. `GLOSSA_TEST_SECOND=0` leaves the second model out, `GLOSSA_TEST_PROCESSOR=1` the graphics card.
    /// Each file must hold the words of `GLOSSA_TEST_WORDS`, if any.
    #[test]
    #[ignore = "downloads about 1.5 GB"]
    fn writes_lines() {
        let var = |name: &str| std::env::var(name).unwrap_or_default();
        let files = setup::Files(var("GLOSSA_TEST_DIR").into());
        let engine = if var("GLOSSA_TEST_PROCESSOR") == "1" { setup::Engine::Cpu } else { setup::Engine::Cuda };
        let graphics = if engine == setup::Engine::Cpu { setup::Graphics::None } else { setup::Graphics::Nvidia };
        tauri::async_runtime::block_on(files.fetch(setup::Part::Speech, &graphics, &AtomicBool::new(false), |_, _| {})).unwrap();
        let mut loaded = load_engine(&files, engine).unwrap();
        type Listen = Arc<dyn Fn(&[f32]) -> Result<Vec<parakeet::Word>, String> + Send + Sync>;
        let second: Option<Listen> = if var("GLOSSA_TEST_SECOND") == "0" {
            None
        } else if haas::knows(&var("GLOSSA_TEST_LANGUAGE")) {
            tauri::async_runtime::block_on(files.fetch(setup::Part::Japanese, &setup::Graphics::None, &AtomicBool::new(false), |_, _| {})).unwrap();
            assert_eq!(files.missing(setup::Part::Japanese), 0);
            let model = haas::tests::real(&files.japanese_library(), &files.japanese_model(), engine == setup::Engine::Cuda).unwrap();
            println!("the second model runs on: {}", model.device());
            Some(Arc::new(move |sound: &[f32]| model.listen(sound)))
        } else {
            tauri::async_runtime::block_on(files.fetch(setup::Part::Second, &setup::Graphics::None, &AtomicBool::new(false), |_, _| {})).unwrap();
            let model = load_second(&files, &mut loaded).unwrap();
            Some(Arc::new(move |sound: &[f32]| model.listen(sound)))
        };
        for path in var("GLOSSA_TEST_WAVS").split(';') {
            let wav = std::fs::read(path).unwrap();
            let data = wav.windows(4).position(|w| w == b"data").unwrap() + 8;
            let samples: Vec<f32> = wav[data..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();
            let hearing = if haas::knows(&var("GLOSSA_TEST_LANGUAGE")) { haas::HEARING } else { parakeet::HEARING };
            let passes = second.clone().map(|model| {
                let listen = move |sound: &[f32]| model(sound);
                Arc::new(lines::tests::Now(listen, Mutex::new(None), hearing)) as Arc<dyn parakeet::Passes>
            });
            let cutting = lines::Cutting { engine: &loaded.engine, second: passes, speakers: None };
            let started = std::time::Instant::now();
            let mut stream = cutting.open(&var("GLOSSA_TEST_LANGUAGE")).unwrap();
            let (mut said, mut shown) = (Vec::new(), Vec::new());
            let mut take = |at: usize, heard: Vec<Heard>| {
                let at = at as f32 / audio::RATE as f32;
                for item in heard {
                    match item {
                        Heard::Partial(text) => shown.push(json!([at, text])),
                        Heard::Final { start, end, text } => {
                            shown.push(json!([at, null]));
                            said.push(json!([start, end, text]));
                        }
                    }
                }
            };
            for (at, piece) in samples.chunks(1600).enumerate() {
                take((at + 1) * 1600, stream.push(piece).unwrap());
            }
            take(samples.len(), stream.finish().unwrap());
            println!("{path}: {} lines, {:.1}x real time", said.len(), samples.len() as f32 / audio::RATE as f32 / started.elapsed().as_secs_f32());
            let text = said.iter().map(|line| line[2].as_str().unwrap_or_default()).collect::<Vec<_>>().join(" ");
            println!("{text}");
            for word in var("GLOSSA_TEST_WORDS").split_whitespace() {
                assert!(text.to_lowercase().contains(word), "{word} not in: {text}");
            }
            std::fs::write(format!("{path}.json"), json!({ "lines": said, "shown": shown }).to_string()).unwrap();
        }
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
