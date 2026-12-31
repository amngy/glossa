//! The second model for Japanese, which the viewer can add: Third Intelligence's Haas-ja v1.5 (Apache 2.0), run by
//! speech.cpp (MIT). lines.rs uses it the way it uses Parakeet, which doesn't know Japanese. Its engine's libraries
//! have the same names as those of the first model's engine, so it runs in a process of its own (Glossa again, with
//! `HELPER`), which also ends with its 2 GB of graphics memory when another language is chosen.
//!
//! It gives way on the graphics card: with too little memory free, or once the card gets busy with something else, it
//! goes on with the processor. A full card makes everything on the PC stutter, the video above all.

use super::engine::{describe, open_library, open_system_library, text};
use super::graphics::{connect, next_request, say, to_bytes, to_samples, Answer, Link};
use super::parakeet::{Hearing, Word};
use libloading::Library;
use std::ffi::{c_char, c_void, CString};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::ptr::{null, null_mut};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// The argument that makes Glossa's program this model's helper instead of the app.
pub const HELPER: &str = "--japanese-engine";
const LIBRARY: &str = "GLOSSA_ENGINE_LIBRARY";
const MODEL: &str = "GLOSSA_ENGINE_MODEL";
/// `gpu` or `cpu`, as speech.cpp calls them.
const DEVICE: &str = "GLOSSA_ENGINE_DEVICE";

const LISTEN: u8 = b'l';
/// An answer takes about 0.1 s on a graphics card and 1 s on a processor.
const PATIENCE: Duration = Duration::from_secs(20);
/// It was trained on up to 30 s, and loses sentences in more. Seconds.
const LONGEST: usize = 28;
/// On more threads it would take the first model's time.
const THREADS: i32 = 4;
/// On the graphics card only the last step runs on the processor. Its threads wait by spinning, so the library's own
/// choice kept 2.5 cores busy; one gives the same text as fast.
const THREADS_BESIDE_CARD: i32 = 1;

/// The graphics card needs this much free memory before the model is loaded there, in bytes: 2 GB for the model and
/// some for the video. Once it's loaded, less than `FULL` means that something else wants the memory: Windows then
/// moves memory out of the card, and with 0.4 GB as the limit a 5 GB model loaded beside it went unnoticed.
const NEEDED: u64 = 3_000_000_000;
const FULL: u64 = 600_000_000;
/// This many answers in a row that took longer than this mean that the card is busy. Usually one takes 0.1 s.
const BUSY: (usize, Duration) = (3, Duration::from_millis(500));

/// After a pause, it often leaves out the start of a sentence if it hears much from before the pause: with 10 s,
/// 8.8 % of the characters were wrong in read speech, with 2 s 3.6 %. With none, some came twice. Its words can be
/// trusted closer to the end than Parakeet's: with 0.3 s, a slow line is finished 0.25 s sooner.
pub const HEARING: Hearing = Hearing { context: 2.0, edge: 0.3 };

pub fn knows(language: &str) -> bool {
    language.split(['-', '_']).next() == Some("ja")
}

/// The model in its helper process, which ends with this value.
pub struct Haas {
    running: Mutex<Running>,
    /// Starts it on `gpu` or `cpu`.
    command: Box<dyn Fn(&str) -> Command + Send + Sync>,
    failed: AtomicBool,
}

struct Running {
    link: Link,
    device: String,
    on_graphics: bool,
    /// How many of the last answers took too long.
    slow: usize,
}

impl Running {
    fn start(command: Command, on_graphics: bool) -> Result<Self, String> {
        let (mut link, device) = connect(command)?;
        link.patience = PATIENCE;
        Ok(Self { link, device, on_graphics, slow: 0 })
    }
}

impl Haas {
    /// On the graphics card if wanted and possible, or else on the processor.
    pub fn start(library: &Path, model: &Path, graphics: bool) -> Result<Self, String> {
        let program = std::env::current_exe().map_err(|e| e.to_string())?;
        let (library, model) = (library.to_owned(), model.to_owned());
        let command = move |device: &str| {
            let mut command = Command::new(&program);
            command.arg(HELPER).env(LIBRARY, &library).env(MODEL, &model).env(DEVICE, device);
            // The engine looks for parts of itself there too, which else could be the downloads folder.
            command.current_dir(library.parent().unwrap_or(&library));
            command
        };
        Self::run(command, graphics && free_memory().is_none_or(|free| free >= NEEDED))
    }

    fn run(command: impl Fn(&str) -> Command + Send + Sync + 'static, graphics: bool) -> Result<Self, String> {
        let on_graphics = graphics.then(|| Running::start(command("gpu"), true)).and_then(|running| {
            running.inspect_err(|error| eprintln!("The Japanese model doesn't run on the graphics card: {error}")).ok()
        });
        let running = on_graphics.map_or_else(|| Running::start(command("cpu"), false), Ok)?;
        Ok(Self { running: Mutex::new(running), command: Box::new(command), failed: AtomicBool::new(false) })
    }

    /// Where it runs, for the log.
    pub fn device(&self) -> String {
        self.running.lock().unwrap().device.clone()
    }

    /// For now: it moves to the processor when the card gets busy.
    pub fn on_graphics(&self) -> bool {
        self.running.lock().unwrap().on_graphics
    }

    /// Whether it still answers. If not, it has to be started again.
    pub fn works(&self) -> bool {
        !self.failed.load(Ordering::Relaxed)
    }

    /// 16 kHz mono.
    pub fn listen(&self, sound: &[f32]) -> Result<Vec<Word>, String> {
        let skipped = sound.len().saturating_sub(LONGEST * super::audio::RATE);
        let mut words = self.answer(&sound[skipped..]).inspect_err(|_| self.failed.store(true, Ordering::Relaxed))?;
        let before = skipped as f32 / super::audio::RATE as f32;
        for word in &mut words {
            word.start += before;
            word.end += before;
        }
        Ok(words)
    }

    fn answer(&self, sound: &[f32]) -> Result<Vec<Word>, String> {
        let mut running = self.running.lock().unwrap();
        let started = Instant::now();
        let answer = running.link.request(LISTEN, &to_bytes(sound));
        if running.on_graphics {
            running.slow = if started.elapsed() > BUSY.1 { running.slow + 1 } else { 0 };
            let full = free_memory().is_some_and(|free| free < FULL);
            if full || running.slow >= BUSY.0 {
                eprintln!("The graphics card is {}, so the Japanese model goes on with the processor.", if full { "full" } else { "busy" });
                running.link.end();
                *running = Running::start((self.command)("cpu"), false)?;
            }
        }
        match answer? {
            Answer::Words(words) => Ok(words),
            _ => Err("it answered out of turn".into()),
        }
    }
}

/// The free memory of the NVIDIA graphics card in bytes, whichever programs use the rest. None for other cards.
fn free_memory() -> Option<u64> {
    #[repr(C)]
    #[derive(Default)]
    struct Memory {
        total: u64,
        free: u64,
        used: u64,
    }
    struct Nvml {
        card: Handle,
        memory: unsafe extern "C" fn(Handle, *mut Memory) -> i32,
        _library: Library,
    }
    // NVML may be used from any thread.
    unsafe impl Send for Nvml {}
    unsafe impl Sync for Nvml {}
    // It comes with the driver.
    static NVML: OnceLock<Option<Nvml>> = OnceLock::new();
    let nvml = NVML.get_or_init(|| unsafe {
        let library = open_system_library(if cfg!(windows) { "nvml.dll" } else { "libnvidia-ml.so.1" })?;
        let start = *library.get::<unsafe extern "C" fn() -> i32>(b"nvmlInit_v2\0").ok()?;
        let find = *library.get::<unsafe extern "C" fn(u32, *mut Handle) -> i32>(b"nvmlDeviceGetHandleByIndex_v2\0").ok()?;
        let memory = *library.get(b"nvmlDeviceGetMemoryInfo\0").ok()?;
        let mut card = null_mut();
        (start() == 0 && find(0, &mut card) == 0).then_some(Nvml { card, memory, _library: library })
    });
    let nvml = nvml.as_ref()?;
    let mut memory = Memory::default();
    (unsafe { (nvml.memory)(nvml.card, &mut memory) } == 0).then_some(memory.free)
}

type Handle = *mut c_void;

/// The functions of speech.h (API 4.9) that are needed here. Everything is behind pointers, so there are no structs.
struct Api {
    last_error: unsafe extern "C" fn() -> *const c_char,
    device_count: unsafe extern "C" fn() -> usize,
    device_kind: unsafe extern "C" fn(usize, *mut i32) -> i32,
    device_description: unsafe extern "C" fn(usize) -> *const c_char,
    params_new: unsafe extern "C" fn(*mut Handle) -> i32,
    params_free: unsafe extern "C" fn(Handle),
    params_device: unsafe extern "C" fn(Handle, *const c_char) -> i32,
    params_threads: unsafe extern "C" fn(Handle, i32) -> i32,
    params_warmup: unsafe extern "C" fn(Handle, i32) -> i32,
    load: unsafe extern "C" fn(*const c_char, Handle, *mut Handle) -> i32,
    free: unsafe extern "C" fn(Handle),
    request_new: unsafe extern "C" fn(Handle, *mut Handle) -> i32,
    request_free: unsafe extern "C" fn(Handle),
    set_audio: unsafe extern "C" fn(Handle, *const f32, usize, i32) -> i32,
    set_bool: unsafe extern "C" fn(Handle, i32, i32) -> i32,
    transcribe: unsafe extern "C" fn(Handle) -> i32,
    result: unsafe extern "C" fn(Handle) -> Handle,
    token_count: unsafe extern "C" fn(Handle) -> usize,
    token: unsafe extern "C" fn(Handle, usize, *mut f64, *mut f64, *mut *const c_char) -> i32,
    /// Keeps the functions above loaded.
    _library: Library,
}

/// `SPEECH_OPT_TIMESTAMPS` and `SPEECH_DEVICE_GPU`.
const TIMESTAMPS: i32 = 8;
const GPU: i32 = 1;

impl Api {
    unsafe fn load(path: &Path) -> Result<Self, String> {
        let library = open_library(path)?;
        macro_rules! symbol {
            ($name:literal) => {
                *library.get(concat!("speech_", $name, "\0").as_bytes()).map_err(|e| describe(&e))?
            };
        }
        // The bindings fit this major version.
        let version: unsafe extern "C" fn() -> i32 = symbol!("api_version_major");
        if version() != 4 {
            return Err(format!("the engine has version {} of its interface, not 4", version()));
        }
        Ok(Self {
            last_error: symbol!("last_error"),
            device_count: symbol!("device_count"),
            device_kind: symbol!("device_get_kind"),
            device_description: symbol!("device_description"),
            params_new: symbol!("load_params_new"),
            params_free: symbol!("load_params_free"),
            params_device: symbol!("load_params_set_device"),
            params_threads: symbol!("load_params_set_threads"),
            params_warmup: symbol!("load_params_set_warmup"),
            load: symbol!("model_load"),
            free: symbol!("model_free"),
            request_new: symbol!("request_new"),
            request_free: symbol!("request_free"),
            set_audio: symbol!("request_set_audio"),
            set_bool: symbol!("request_set_bool"),
            transcribe: symbol!("transcribe"),
            result: symbol!("request_result"),
            token_count: symbol!("result_token_count"),
            token: symbol!("result_token"),
            _library: library,
        })
    }

    /// Negative numbers are errors.
    fn check(&self, status: i32) -> Result<(), String> {
        if status >= 0 {
            return Ok(());
        }
        Err(unsafe { text((self.last_error)()) })
    }

    /// The first graphics card's name, which is the one `gpu` stands for.
    fn graphics(&self) -> Option<String> {
        (0..unsafe { (self.device_count)() }).find_map(|at| {
            let mut kind = 0;
            let status = unsafe { (self.device_kind)(at, &mut kind) };
            (status == 0 && kind == GPU).then(|| unsafe { text((self.device_description)(at)) })
        })
    }
}

struct Model {
    api: Api,
    model: Handle,
}

impl Model {
    fn load(library: &Path, model: &Path, device: &str) -> Result<Self, String> {
        let api = unsafe { Api::load(library)? };
        let path = CString::new(model.to_string_lossy().as_bytes()).map_err(|e| e.to_string())?;
        let name = CString::new(device).map_err(|e| e.to_string())?;
        let (mut params, mut loaded) = (null_mut(), null_mut());
        let result = unsafe {
            api.check((api.params_new)(&mut params))
                .and_then(|()| api.check((api.params_device)(params, name.as_ptr())))
                .and_then(|()| api.check((api.params_threads)(params, if device == "cpu" { THREADS } else { THREADS_BESIDE_CARD })))
                // The first use has the driver prepare the engine's programs, which can take 10 s.
                .and_then(|()| api.check((api.params_warmup)(params, 1)))
                .and_then(|()| api.check((api.load)(path.as_ptr(), params, &mut loaded)))
        };
        if !params.is_null() {
            unsafe { (api.params_free)(params) };
        }
        result?;
        Ok(Self { api, model: loaded })
    }

    fn listen(&self, sound: &[f32]) -> Result<Vec<Word>, String> {
        if sound.is_empty() {
            return Ok(Vec::new());
        }
        let api = &self.api;
        let mut request = null_mut();
        unsafe {
            api.check((api.request_new)(self.model, &mut request))?;
            let pieces = (|| {
                api.check((api.set_audio)(request, sound.as_ptr(), sound.len(), super::audio::RATE as i32))?;
                api.check((api.set_bool)(request, TIMESTAMPS, 1))?;
                api.check((api.transcribe)(request))?;
                let result = (api.result)(request);
                if result.is_null() {
                    return Ok(Vec::new());
                }
                (0..(api.token_count)(result))
                    .map(|at| {
                        let (mut start, mut end, mut piece) = (0.0, 0.0, null());
                        api.check((api.token)(result, at, &mut start, &mut end, &mut piece))?;
                        // Pieces of a rare character are empty until its last one.
                        Ok(Word { text: text(piece), joined: true, start: start as f32, end: end as f32 })
                    })
                    .filter(|word| !word.as_ref().is_ok_and(|word| word.text.is_empty()))
                    .collect()
            })();
            (api.request_free)(request);
            pieces
        }
    }
}

impl Drop for Model {
    fn drop(&mut self) {
        unsafe { (self.api.free)(self.model) }
    }
}

/// The helper's side: loads the model and answers until Glossa goes away.
pub fn run_helper() {
    let path = |name| std::env::var_os(name).map(PathBuf::from).unwrap_or_default();
    let device = std::env::var(DEVICE).unwrap_or_default();
    let model = Model::load(&path(LIBRARY), &path(MODEL), &device).and_then(|model| {
        // The first time takes longer.
        model.listen(&vec![0.0; super::audio::RATE])?;
        let name = if device == "cpu" { None } else { model.api.graphics() };
        Ok((move |sound: &[f32]| model.listen(sound), name.unwrap_or_else(|| "processor".into())))
    });
    serve(model);
}

fn serve(model: Result<(impl Fn(&[f32]) -> Result<Vec<Word>, String>, String), String>) {
    let listen = match model {
        Ok((listen, device)) => {
            say(&Answer::Ready(device));
            listen
        }
        Err(error) => {
            say(&Answer::Failed(error));
            return;
        }
    };
    while let Some((kind, payload)) = next_request() {
        let answer = if kind == LISTEN { listen(&to_samples(&payload)) } else { Err("it was asked out of turn".into()) };
        if !say(&answer.map_or_else(Answer::Failed, Answer::Words)) {
            return;
        }
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    const MODE: &str = "GLOSSA_TEST_JAPANESE";

    /// Not a test by itself: the tests start this program again with only this one, as their helper.
    #[test]
    fn helper_process() {
        let word = |sound: &[f32]| Word { text: "海。".into(), joined: true, start: 0.5, end: sound.len() as f32 / 16_000.0 };
        match std::env::var(MODE).as_deref() {
            Ok("real") => run_helper(),
            Ok("slow") => serve(Ok((|sound: &[f32]| { std::thread::sleep(BUSY.1 * 2); Ok(vec![word(sound)]) }, "busy card".into()))),
            Ok("missing") => serve(Err::<(fn(&[f32]) -> Result<Vec<Word>, String>, String), _>("no model".into())),
            Ok(mode) => serve(Ok((|sound: &[f32]| if mode == "crash" { std::process::abort() } else { Ok(vec![word(sound)]) }, "fake".into()))),
            Err(_) => {}
        }
    }

    fn command(mode: &str) -> Command {
        let mut command = Command::new(std::env::current_exe().unwrap());
        command.args(["--exact", "speech::haas::tests::helper_process", "--nocapture"]).env(MODE, mode);
        command
    }

    /// With the real model, for the test in mod.rs.
    #[cfg(windows)]
    pub fn real(library: &Path, model: &Path, graphics: bool) -> Result<Haas, String> {
        let (library, model) = (library.to_owned(), model.to_owned());
        let start = move |device: &str| {
            let mut command = command("real");
            command.env(LIBRARY, &library).env(MODEL, &model).env(DEVICE, device);
            command
        };
        Haas::run(start, graphics)
    }

    #[test]
    fn words_come_back_from_the_helper() {
        let haas = Haas::run(|_| command("fake"), false).unwrap();
        assert_eq!(haas.device(), "fake");
        assert_eq!(haas.listen(&[0.1; 16_000]).unwrap(), [Word { text: "海。".into(), joined: true, start: 0.5, end: 1.0 }]);
        // Of longer sound, only the end is heard, and the times still count from its start.
        let long = haas.listen(&vec![0.1; 40 * 16_000]).unwrap();
        assert_eq!((long[0].start, long[0].end), (12.5, 40.0));
        assert!(haas.works());
    }

    #[test]
    fn it_leaves_a_busy_graphics_card() {
        let haas = Haas::run(|device| command(if device == "gpu" { "slow" } else { "fake" }), true).unwrap();
        for _ in 1..BUSY.0 {
            assert_eq!(haas.listen(&[0.1; 100]).unwrap().len(), 1);
            assert_eq!(haas.device(), "busy card");
        }
        // No answer is lost on the way.
        assert_eq!(haas.listen(&[0.1; 100]).unwrap().len(), 1);
        assert_eq!(haas.device(), "fake");
        assert!(haas.listen(&[0.1; 100]).unwrap().len() == 1 && haas.works());
    }

    #[test]
    fn a_helper_that_ends_is_noticed() {
        assert_eq!(Haas::run(|_| command("missing"), true).err().unwrap(), "no model");
        let haas = Haas::run(|_| command("crash"), false).unwrap();
        assert!(haas.listen(&[0.1; 100]).is_err() && !haas.works());
    }
}
