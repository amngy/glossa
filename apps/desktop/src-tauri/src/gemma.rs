//! Gemma, the AI model Glossa runs by itself: Google's gemma4 E4B in llama.cpp's server, which is a process on this
//! PC that only answers Glossa. Both are fetched once, when the viewer asks for them. The pages talk to it as to
//! any other AI server (../../src/gemma.ts), the browser extension through browser.rs.
//!
//! It must never be the viewer's problem that a model is big: before loading, Glossa checks that Windows has the
//! memory, and after loading it times a line. Where either fails, the pages use the built-in translator.

pub mod browser;
mod share;

use crate::speech::{self, fetch_missing, missing_bytes, pause, Download};
use serde::{Deserialize, Serialize};
use serde_json::json;
use share::{Held, Owner, Share};
use std::fs::{self, File};
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_http::reqwest;

/// llama.cpp for Windows. Its Vulkan build runs on NVIDIA, AMD and Intel cards and, without one, on the processor.
const ENGINE: Download = Download {
    name: "llama-b13758",
    holds: &["llama-server.exe"],
    url: "https://github.com/ggml-org/llama.cpp/releases/download/b13758/llama-b13758-bin-win-vulkan-x64.zip",
    sha256: "f868abcb3ec32af029ce12c76dda66067c9ee930f191ea5f33f76c8866365f27",
    bytes: 31_000_000,
};

/// Without the part for pictures and sound, which is a file of its own.
const MODEL: Download = Download {
    name: "gemma-4-E4B-it-qat-UD-Q4_K_XL.gguf",
    holds: &[],
    url: "https://huggingface.co/unsloth/gemma-4-E4B-it-qat-GGUF/resolve/8c5a9e4fd5482e2be20fe0bf013b4c262a8f4265/gemma-4-E4B-it-qat-UD-Q4_K_XL.gguf",
    sha256: "df0fd4ee07072c607c29a0a1cb4f98918426cca12f45a2776bdd6ee6d09a4de3",
    bytes: 4_215_695_776,
};

/// What Windows must still be able to hand out before Gemma is loaded: Gemma's own 3.5 GB, and enough for the other
/// programs to go on. A program that asks for more than there is crashes, and it needn't be Glossa.
const ROOM: usize = 4_500_000_000;

/// Reading the model from a slow disk, and the driver's preparations the first time.
const PATIENCE: Duration = Duration::from_secs(120);
/// Timing a card that needs longer than this for the first line, driver's preparations included, or for one of the next
/// is no use: the processor takes over. An old or emulated card can take minutes.
const FIRST_LINE: Duration = Duration::from_secs(45);
const NEXT_LINE: Duration = Duration::from_secs(10);
/// Live lines come every few seconds, and speech recognition needs its share of the PC too.
const SLOW_MS: u64 = 1000;
/// On a card this quick, the processor can't win, so it isn't tried.
const QUICK_MS: u64 = 500;
/// Given back after this long without a question, while Glossa isn't listening.
const IDLE: Duration = Duration::from_secs(10 * 60);

#[derive(Default)]
pub struct Gemma {
    /// Held while loading, so that both windows can ask for it at once.
    server: tauri::async_runtime::Mutex<Option<Server>>,
    loaded: AtomicBool,
    last_used: Mutex<Option<Instant>>,
    problem: Mutex<Option<String>>,
    downloading: AtomicBool,
    cancel: AtomicBool,
}

struct Server {
    process: Child,
    connection: Connection,
    /// Let go of after the process has ended.
    held: Option<Held>,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}

/// What the pages need to talk to it.
#[derive(Clone, Serialize, Deserialize)]
pub struct Connection {
    url: String,
    /// New each time. Without it, any web page could ask this address too.
    key: String,
    /// Too slow for live lines.
    slow: bool,
}

/// How Gemma did here, kept beside it. Other graphics, a new driver or another engine make it void.
#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
struct Speed {
    pc: String,
    engine: String,
    graphics: bool,
    /// It was quicker there than the graphics card, so the card isn't tried at each start.
    processor_won: bool,
    /// For one subtitle line.
    ms: u64,
}

impl Speed {
    fn slow(&self) -> bool {
        self.ms > SLOW_MS
    }

    /// A graphics card may only have been full, so it gets another chance. The rest stays slow.
    fn hopeless(&self) -> bool {
        self.slow() && (self.processor_won || !has_graphics())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    supported: bool,
    downloading: bool,
    /// Still to download. 0 when it's here.
    missing_bytes: u64,
    loaded: bool,
    /// How it did when it was loaded last.
    speed: Option<Timing>,
    /// Always too slow for live lines here, so there's no point in loading it before someone asks for an explanation.
    hopeless: bool,
    /// Why it couldn't be loaded the last time.
    problem: Option<String>,
}

#[derive(Serialize)]
pub struct Timing {
    ms: u64,
    slow: bool,
}

struct Files {
    folder: PathBuf,
    /// Another build of the engine, if one is named: to try it where ours doesn't run, for example on Linux.
    own_engine: Option<PathBuf>,
}

impl Files {
    fn new(folder: PathBuf) -> Self {
        Files { folder, own_engine: None }
    }

    fn with_own_engine(self) -> Self {
        Files { own_engine: own_engine(), ..self }
    }

    fn program(&self) -> PathBuf {
        self.own_engine.clone().unwrap_or_else(|| ENGINE.path(&self.folder))
    }

    fn model(&self) -> PathBuf {
        MODEL.path(&self.folder)
    }

    fn downloads(&self) -> &'static [&'static Download] {
        if self.own_engine.is_some() { &[&MODEL] } else { &[&ENGINE, &MODEL] }
    }

    fn missing(&self) -> u64 {
        missing_bytes(self.downloads(), &self.folder)
    }

    async fn fetch(&self, cancel: &AtomicBool, progress: impl Fn(u64, u64)) -> Result<(), String> {
        fetch_missing(self.downloads(), &self.folder, cancel, progress).await
    }

    fn speed(&self) -> Option<Speed> {
        let speed: Speed = serde_json::from_slice(&fs::read(self.folder.join("speed.json")).ok()?).ok()?;
        (speed.pc == pc() && speed.engine == ENGINE.name).then_some(speed)
    }

    fn note(&self, speed: &Speed) {
        if let Err(error) = fs::write(self.folder.join("speed.json"), serde_json::to_vec(speed).expect("plain data")) {
            eprintln!("Couldn't note how fast Gemma is: {error}");
        }
    }
}

fn own_engine() -> Option<PathBuf> {
    std::env::var_os("GLOSSA_LLAMA_SERVER").map(PathBuf::from)
}

fn supported() -> bool {
    cfg!(all(windows, target_arch = "x86_64")) || own_engine().is_some()
}

fn has_graphics() -> bool {
    *speech::graphics() != speech::Graphics::None
}

fn pc() -> String {
    format!("{:?}", speech::graphics())
}

fn files(app: &AppHandle) -> Result<Files, String> {
    Ok(Files::new(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("gemma")).with_own_engine())
}

fn share(app: &AppHandle) -> Result<Share, String> {
    Ok(Share::new(app.path().app_local_data_dir().map_err(|e| e.to_string())?))
}

/// Whether Windows would hand out this much memory now. Asking for it is the only sure way to know: how much is left
/// says nothing where Windows may still enlarge its page file. It's given back at once, and never written to.
fn has_room(bytes: usize) -> bool {
    let mut memory = Vec::<u8>::new();
    let given = memory.try_reserve_exact(bytes).is_ok();
    // Or the compiler leaves out what nobody uses.
    std::hint::black_box(&memory);
    given
}

const NO_ROOM: &str = "Windows doesn’t have enough free memory for Gemma right now. Close programs you don’t need, such as browser tabs, then try again.";

fn start(files: &Files, graphics: bool) -> Result<Server, String> {
    let failed = |e: std::io::Error| format!("Gemma couldn’t start: {e}");
    let port = TcpListener::bind("127.0.0.1:0").and_then(|free| free.local_addr()).map_err(failed)?.port();
    let mut random = [0; 16];
    getrandom::fill(&mut random).map_err(|e| format!("Gemma couldn’t start: {e}"))?;
    let key: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
    let program = files.program();
    let mut command = Command::new(&program);
    command
        // It looks for parts of itself where it's started, which else is where Glossa was started, e.g. in the downloads folder.
        .current_dir(program.parent().unwrap_or(&files.folder))
        .arg("--model")
        .arg(files.model())
        .args(["--host", "127.0.0.1", "--port", &port.to_string()])
        // Lines and the row of word meanings under them take turns, and each keeps its instructions in a place of its
        // own: a line then needs 126 instead of 307 tokens read, a row 34 instead of 192.
        .args(["--parallel", "2", "--no-kv-unified", "--ctx-size", "4096", "--ctx-checkpoints", "4"])
        // By default it keeps up to 8 GB of earlier conversations.
        .args(["--cache-ram", "0"])
        // A subtitle is over before a model has thought about it. The limit stops one that rambles.
        .args(["--reasoning", "off", "--predict", "1024"])
        .args(["--no-ui", "--no-slots", "--offline"])
        // Not among the arguments, which other programs can read.
        .env("LLAMA_API_KEY", &key)
        .stdin(Stdio::null())
        .stdout(Stdio::null());
    if !graphics {
        command.args(["--device", "none"]);
    }
    // What it prints says where the model went, and nothing about the lines.
    let log = File::create(files.folder.join("log.txt")).map_or_else(|_| Stdio::null(), Stdio::from);
    let process = speech::spawn_helper(command.stderr(log)).map_err(failed)?;
    Ok(Server { process, connection: Connection { url: format!("http://127.0.0.1:{port}/v1"), key, slow: false }, held: None })
}

impl Server {
    fn works(&mut self) -> bool {
        matches!(self.process.try_wait(), Ok(None))
    }

    async fn ready(&mut self) -> Result<(), String> {
        let client = local();
        let health = self.connection.url.replace("/v1", "/health");
        let started = Instant::now();
        while started.elapsed() < PATIENCE {
            if !self.works() {
                return Err("Gemma stopped while it was loading.".into());
            }
            // Refused until it listens, then 503 until the model is loaded.
            if client.get(&health).timeout(Duration::from_secs(5)).send().await.is_ok_and(|answer| answer.status().is_success()) {
                return Ok(());
            }
            pause(Duration::from_millis(100)).await;
        }
        Err("Gemma took too long to load.".into())
    }

    async fn ask(&self, system: &str, line: &str, patience: Duration) -> Result<String, String> {
        self.connection.ask(system, line, 0.0, Some(60), patience).await.map_err(|(Failure::Gone(message) | Failure::Refused(message))| message)
    }

    /// How long a line takes once the instructions were read, in a request like the pages' (prompts.ts).
    async fn time(&self) -> Result<u64, String> {
        const SYSTEM: &str = "You are a professional subtitle translator. Translate the way a native speaker would say it in this scene: natural and idiomatic, never word for word. Keep the meaning, tone and register. Reply with the translation only: no quotes, notes, explanations or alternatives.";
        const EARLIER: &str = "Earlier lines, for context only:\n\"I was going to call you yesterday, but then my sister came over.\"\n\"She stayed until midnight and told me everything about her new job.\"\n\nTranslate only this English subtitle line into German:\n";
        self.ask(SYSTEM, &format!("{EARLIER}So, how are you?"), FIRST_LINE).await?;
        let mut times = Vec::new();
        for line in ["Do you still want to go to the cinema with us tomorrow evening?", "I don't think he knows what he's doing.", "We should leave now, or we'll miss the last train."] {
            let started = Instant::now();
            self.ask(SYSTEM, &format!("{EARLIER}{line}"), NEXT_LINE).await?;
            times.push(started.elapsed().as_millis() as u64);
        }
        times.sort_unstable();
        Ok(times[1])
    }
}

enum Failure {
    /// Nothing answers there (any more).
    Gone(String),
    Refused(String),
}

const TOO_LONG: &str = "That’s more text than Gemma can read at once.";

impl Connection {
    async fn ask(&self, system: &str, prompt: &str, temperature: f64, most_tokens: Option<u32>, patience: Duration) -> Result<String, Failure> {
        let gone = |e: reqwest::Error| Failure::Gone(format!("Gemma didn’t answer: {}", e.without_url()));
        let mut body = json!({
            "messages": [{ "role": "system", "content": system }, { "role": "user", "content": prompt }],
            "temperature": temperature,
        });
        if let Some(most) = most_tokens {
            body["max_tokens"] = most.into();
        }
        let request = local()
            .post(format!("{}/chat/completions", self.url))
            .timeout(patience)
            .bearer_auth(&self.key)
            .header("Content-Type", "application/json")
            .body(body.to_string());
        let answer = match request.send().await {
            Err(error) if error.is_timeout() => return Err(Failure::Refused("Gemma is too busy right now. Try again in a moment.".into())),
            answer => answer.map_err(gone)?,
        };
        let status = answer.status();
        let answer: serde_json::Value = serde_json::from_slice(&answer.bytes().await.map_err(gone)?).unwrap_or_default();
        if !status.is_success() {
            let too_long = answer["error"]["type"] == "exceed_context_size_error";
            return Err(Failure::Refused(if too_long { TOO_LONG.into() } else { format!("Gemma refused the request ({}).", status.as_u16()) }));
        }
        match answer["choices"][0]["message"]["content"].as_str().map(str::trim) {
            Some(text) if !text.is_empty() => Ok(text.into()),
            _ => Err(Failure::Refused("Gemma gave no answer.".into())),
        }
    }
}

/// Never through a proxy set in Windows, which can't reach this PC's own addresses.
fn local() -> reqwest::Client {
    reqwest::Client::builder().no_proxy().build().unwrap_or_default()
}

async fn start_and_time(files: &Files, graphics: bool) -> Result<(Server, Speed), String> {
    let mut server = start(files, graphics)?;
    server.ready().await?;
    let ms = server.time().await?;
    eprintln!("Gemma takes {ms} ms a line on the {}.", if graphics { "graphics card" } else { "processor" });
    let speed = Speed { pc: pc(), engine: ENGINE.name.into(), graphics, processor_won: false, ms };
    server.connection.slow = speed.slow();
    Ok((server, speed))
}

/// Loads Gemma where it's faster: on the graphics card or, if that fails or is slow, on the processor.
async fn load(files: &Files, has_graphics: bool, room: usize) -> Result<(Server, Speed), String> {
    if files.missing() > 0 {
        return Err("Download Gemma in Glossa’s settings first.".into());
    }
    if !has_room(room) {
        return Err(NO_ROOM.into());
    }
    let known = files.speed();
    let processor_won = known.as_ref().is_some_and(|speed| speed.processor_won);
    if !has_graphics || processor_won {
        let (server, speed) = start_and_time(files, false).await?;
        return Ok((server, Speed { processor_won, ..speed }));
    }
    match start_and_time(files, true).await {
        // Compared once. If the card was the better one then and is slow now, something else is using it.
        Ok(on_card) if on_card.1.ms <= QUICK_MS || known.is_some_and(|speed| speed.graphics) => Ok(on_card),
        Ok((server, on_card)) => {
            drop(server);
            match start_and_time(files, false).await {
                Ok((server, speed)) if speed.ms < on_card.ms => Ok((server, Speed { processor_won: true, ..speed })),
                other => {
                    drop(other);
                    start_and_time(files, true).await
                }
            }
        }
        Err(error) => {
            eprintln!("Gemma doesn't run on the graphics card: {error}");
            start_and_time(files, false).await
        }
    }
}

#[tauri::command]
pub fn gemma_status(app: AppHandle, state: State<'_, Gemma>) -> Result<Status, String> {
    let files = files(&app)?;
    let speed = files.speed();
    Ok(Status {
        supported: supported(),
        downloading: state.downloading.load(Ordering::Relaxed),
        missing_bytes: files.missing(),
        loaded: state.loaded.load(Ordering::Relaxed),
        hopeless: speed.as_ref().is_some_and(Speed::hopeless),
        speed: speed.map(|speed| Timing { ms: speed.ms, slow: speed.slow() }),
        problem: state.problem.lock().unwrap().clone(),
    })
}

/// Downloads the engine and the model, reporting `gemma-progress` as it goes. Only ever called for a click on the
/// button that says how much it is.
#[tauri::command]
pub async fn gemma_download(app: AppHandle, state: State<'_, Gemma>) -> Result<(), String> {
    let files = files(&app)?;
    if state.downloading.swap(true, Ordering::Relaxed) {
        return Err("The download is already running.".into());
    }
    state.cancel.store(false, Ordering::Relaxed);
    let last = Mutex::new(0);
    let result = files
        .fetch(&state.cancel, |done, total| {
            let mut last = last.lock().unwrap();
            if done < *last || done - *last > 5_000_000 || done == total {
                *last = done;
                let _ = app.emit("gemma-progress", json!({ "done": done, "total": total }));
            }
        })
        .await;
    state.downloading.store(false, Ordering::Relaxed);
    result
}

#[tauri::command]
pub fn gemma_cancel_download(state: State<'_, Gemma>) {
    state.cancel.store(true, Ordering::Relaxed);
}

/// Deletes the engine, the model and a download that was stopped.
#[tauri::command]
pub async fn gemma_delete(app: AppHandle, state: State<'_, Gemma>) -> Result<(), String> {
    if state.downloading.load(Ordering::Relaxed) {
        return Err("Stop the download first.".into());
    }
    let mut server = state.server.lock().await;
    *server = None;
    state.loaded.store(false, Ordering::Relaxed);
    *state.problem.lock().unwrap() = None;
    let share = share(&app)?;
    // Its files can't be deleted while it runs for the browser extension.
    let _held = take(&share).await;
    let folder = files(&app)?.folder;
    if !folder.exists() {
        return Ok(());
    }
    fs::remove_dir_all(folder).map_err(|e| format!("Couldn’t delete Gemma: {e}"))
}

/// Has the program that runs Gemma for the browser extension give it back. None if that can't be settled: then both may
/// run, as if there were no sharing.
async fn take(share: &Share) -> Option<Held> {
    let held = share.take(Owner::App).await.unwrap_or_else(|error| {
        eprintln!("Couldn't tell the browser extension about Gemma: {error}");
        None
    });
    share.wait_until_free(Owner::Browser, Duration::from_secs(10)).await;
    held
}

/// Where to ask Gemma. Loads it if it isn't, which takes seconds.
#[tauri::command]
pub async fn gemma_connect(app: AppHandle, state: State<'_, Gemma>) -> Result<Connection, String> {
    let mut server = state.server.lock().await;
    *state.last_used.lock().unwrap() = Some(Instant::now());
    if let Some(running) = server.as_mut() {
        if running.works() {
            return Ok(running.connection.clone());
        }
        eprintln!("Gemma's process ended by itself.");
    }
    *server = None;
    state.loaded.store(false, Ordering::Relaxed);
    let files = files(&app)?;
    let held = if files.missing() > 0 { None } else { take(&share(&app)?).await };
    match load(&files, has_graphics(), ROOM).await {
        Ok((mut loaded, speed)) => {
            files.note(&speed);
            let connection = loaded.connection.clone();
            if let Some(Err(error)) = held.as_ref().map(|held| held.publish(&connection)) {
                eprintln!("Couldn't tell the browser extension where Gemma is: {error}");
            }
            loaded.held = held;
            *server = Some(loaded);
            state.loaded.store(true, Ordering::Relaxed);
            *state.problem.lock().unwrap() = None;
            *state.last_used.lock().unwrap() = Some(Instant::now());
            Ok(connection)
        }
        Err(problem) => {
            *state.problem.lock().unwrap() = Some(problem.clone());
            Err(problem)
        }
    }
}

/// Gives Gemma's memory back when nobody has asked it anything for a while, the browser extension included.
pub fn watch(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(10));
        let state = app.state::<Gemma>();
        if !state.loaded.load(Ordering::Relaxed) {
            continue;
        }
        let idle = state.last_used.lock().unwrap().is_some_and(|last| last.elapsed() > IDLE)
            && !app.state::<speech::Speech>().listening()
            && !share(&app).is_ok_and(|share| share.used_within(IDLE));
        // Someone who holds it is loading it.
        if let Ok(mut server) = state.server.try_lock() {
            // If it crashed, the extension may load its own.
            if idle || !server.as_mut().is_some_and(Server::works) {
                *server = None;
                state.loaded.store(false, Ordering::Relaxed);
            }
        };
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_windows_for_the_memory_first() {
        assert!(has_room(1_000_000));
        // More than any PC has.
        assert!(!has_room(isize::MAX as usize));
        let files = Files::new(std::env::temp_dir().join(format!("glossa-gemma-{}", std::process::id())));
        fs::create_dir_all(files.program().parent().unwrap()).unwrap();
        fs::write(files.model(), "").unwrap();
        fs::write(files.program(), "").unwrap();
        assert_eq!(tauri::async_runtime::block_on(load(&files, false, isize::MAX as usize)).err().unwrap(), NO_ROOM);
        fs::remove_dir_all(&files.folder).unwrap();
    }

    #[test]
    fn a_speed_counts_for_this_pc_only() {
        let files = Files::new(std::env::temp_dir().join(format!("glossa-gemma-speed-{}", std::process::id())));
        fs::create_dir_all(&files.folder).unwrap();
        let speed = Speed { pc: pc(), engine: ENGINE.name.into(), graphics: true, processor_won: false, ms: 200 };
        files.note(&speed);
        assert_eq!(files.speed(), Some(speed.clone()));
        files.note(&Speed { pc: "another card".into(), ..speed });
        assert_eq!(files.speed(), None);
        fs::remove_dir_all(&files.folder).unwrap();
    }

    /// With the real model: GLOSSA_TEST_DIR=<a folder to keep it in> cargo test gemma -- --ignored --nocapture
    /// LLAMA_ARG_LOG_VERBOSITY=4 adds where the model went.
    #[test]
    #[ignore = "downloads 4.2 GB"]
    fn translates_with_the_real_model() {
        let files = Files::new(PathBuf::from(std::env::var("GLOSSA_TEST_DIR").expect("GLOSSA_TEST_DIR")).join("gemma")).with_own_engine();
        tauri::async_runtime::block_on(async {
            let started = Instant::now();
            files.fetch(&AtomicBool::new(false), |_, _| {}).await.unwrap();
            println!("Downloaded in {} s", started.elapsed().as_secs());
            assert_eq!(files.missing(), 0);
            let _ = fs::remove_file(files.folder.join("speed.json"));
            let print_log = || println!("{}", fs::read_to_string(files.folder.join("log.txt")).unwrap_or_default().lines().filter(|line| (line.contains("buffer size") && !line.contains(" 0.0")) || line.contains("offloaded") || line.contains("using device")).collect::<Vec<_>>().join("\n"));
            let before = committed();
            let (server, speed) = start_and_time(&files, false).await.unwrap();
            println!("Processor: {} ms a line, {} MB of memory reserved", speed.ms, committed().saturating_sub(before) / 1_000_000);
            print_log();
            let said = server.ask("Translate subtitle lines into German. Reply with the translation only.", "Where is the library?", PATIENCE).await.unwrap();
            assert!(said.contains("Bibliothek"), "{said}");
            // Another program on this PC has no key.
            let stranger = local().post(format!("{}/chat/completions", server.connection.url)).body("{}").send().await.unwrap();
            assert_eq!(stranger.status().as_u16(), 401);
            let health = server.connection.url.replace("/v1", "/health");
            drop(server);
            assert!(local().get(health).send().await.is_err(), "it still runs");

            let before = committed();
            let mut server = start(&files, true).unwrap();
            server.ready().await.unwrap();
            println!("Graphics card: {} MB of memory reserved", committed().saturating_sub(before) / 1_000_000);
            print_log();
            drop(server);

            let started = Instant::now();
            let (_server, speed) = load(&files, true, ROOM).await.unwrap();
            println!("Chose {} in {} s", if speed.graphics { "the graphics card" } else { "the processor" }, started.elapsed().as_secs());
            // The one that does it all on the processor is far slower than Gemma's own way of using it.
            if std::env::var_os("GLOSSA_TEST_VULKAN").is_some() {
                assert!(!speed.graphics);
            }
        });
    }

    /// What Windows has promised to all programs together.
    #[cfg(windows)]
    fn committed() -> u64 {
        use windows::Win32::System::ProcessStatus::{GetPerformanceInfo, PERFORMANCE_INFORMATION};
        let mut info = PERFORMANCE_INFORMATION::default();
        unsafe { GetPerformanceInfo(&mut info, size_of::<PERFORMANCE_INFORMATION>() as u32).unwrap() };
        (info.CommitTotal * info.PageSize) as u64
    }

    #[cfg(not(windows))]
    fn committed() -> u64 {
        0
    }
}
