//! Says when someone else starts to speak, so that lines.rs can start a new line there: NVIDIA's Nemotron 3
//! Diarization (OpenMDW-1.1), run by the same engine library as Nemotron, in a helper process of its own (see
//! graphics.rs). Only on NVIDIA graphics: the processor needs about three times as long as the sound takes.
//!
//! On six-voice YouTube debates and news it found 87 % of the changes about a second after they happened, with
//! less than one wrong one a minute; in four-person meetings, under half.

use super::engine::{describe, open_library, text};
use super::graphics::{connect, next_request, program, say, to_bytes, to_samples, Answer, Link};
use libloading::Library;
use std::ffi::{c_char, c_void, CString};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;

const RATE: usize = super::audio::RATE;

/// What lines.rs asks. Times are seconds since the last `restart`.
pub trait Speakers: Send + Sync {
    fn restart(&self);
    fn hear(&self, sound: &[f32]);
    /// The changes found since the last call.
    fn changes(&self) -> Vec<f32>;
}

/// A speaker counts as talking from this probability.
const TALKING: f32 = 0.5;
/// Someone else has to talk this long, in seconds, before it counts.
const HOLD: f32 = 0.4;

/// Turns the model's answer, how likely each speaker is talking at each moment, into the moments the talker changes.
struct Tracker {
    /// Seconds per frame.
    frame: f64,
    frames: usize,
    /// Since which frame each speaker has been talking.
    since: Vec<Option<usize>>,
    current: Option<usize>,
    /// Who may be taking over, since which frame, and for how many frames so far.
    next: Option<(usize, usize, usize)>,
}

impl Tracker {
    fn new(frame: f64, speakers: usize) -> Self {
        Self { frame, frames: 0, since: vec![None; speakers], current: None, next: None }
    }

    /// One frame. Returns when the speaker changed, once that's sure.
    fn push(&mut self, row: &[f32]) -> Option<f32> {
        let now = self.frames;
        self.frames += 1;
        for (since, probability) in self.since.iter_mut().zip(row) {
            *since = (*probability > TALKING).then(|| since.unwrap_or(now));
        }
        // With two talking at once, the one who began last is the news.
        let talking = (0..self.since.len()).filter_map(|speaker| Some((self.since[speaker]?, speaker)));
        let (_, speaker) = talking.max_by(|a, b| a.0.cmp(&b.0).then(row[a.1].total_cmp(&row[b.1])))?;
        if Some(speaker) == self.current {
            self.next = None;
            return None;
        }
        let (from, held) = match self.next {
            Some((next, from, held)) if next == speaker => (from, held + 1),
            _ => (now, 1),
        };
        if (held as f64 * self.frame) < f64::from(HOLD) - 1e-6 {
            self.next = Some((speaker, from, held));
            return None;
        }
        self.next = None;
        // The first to talk doesn't take over from anyone.
        self.current.replace(speaker).map(|_| (from as f64 * self.frame) as f32)
    }
}

type Handle = *mut c_void;

// include/nemo_speech/diar.h of the pinned release.
#[repr(C)]
struct Config {
    size: usize,
    model: *const c_char,
    gpu: i32,
    preset: *const c_char,
    chunk_frames: i32,
    right_context_frames: i32,
    left_context_frames: i32,
    fifo_frames: i32,
    spkcache_frames: i32,
    update_period_frames: i32,
}

struct Api {
    create: unsafe extern "C" fn(*const Config, *mut Handle) -> i32,
    last_error: unsafe extern "C" fn() -> *const c_char,
    speakers: unsafe extern "C" fn(Handle) -> i32,
    seconds_per_frame: unsafe extern "C" fn(Handle) -> f64,
    open: unsafe extern "C" fn(Handle, *mut Handle) -> i32,
    push: unsafe extern "C" fn(Handle, *const f32, usize, i32) -> i32,
    close: unsafe extern "C" fn(Handle),
    frames: unsafe extern "C" fn(Handle) -> i64,
    first_kept: unsafe extern "C" fn(Handle) -> i64,
    probabilities: unsafe extern "C" fn(Handle, *mut f32, usize) -> i32,
}

impl Api {
    unsafe fn load(path: &Path) -> Result<Self, String> {
        let library = open_library(path)?;
        #[cfg(windows)]
        if let Err(error) = super::engine::smaller::limit(path) {
            eprintln!("The speech engine reserves more memory than it needs: {error}");
        }
        macro_rules! symbol {
            ($name:literal) => {
                *library.get(concat!($name, "\0").as_bytes()).map_err(|e| describe(&e))?
            };
        }
        let api = Self {
            create: symbol!("nemo_speech_diar_create"),
            last_error: symbol!("nemo_speech_asr_last_error"),
            speakers: symbol!("nemo_speech_diar_num_speakers"),
            seconds_per_frame: symbol!("nemo_speech_diar_seconds_per_frame"),
            open: symbol!("nemo_speech_diar_stream_open"),
            push: symbol!("nemo_speech_diar_stream_push_f32"),
            close: symbol!("nemo_speech_diar_stream_close"),
            frames: symbol!("nemo_speech_diar_frame_count"),
            first_kept: symbol!("nemo_speech_diar_frame_probs_start"),
            probabilities: symbol!("nemo_speech_diar_frame_probs"),
        };
        // It stays loaded until the process ends, like the model: unloading it under the model crashed on Windows.
        std::mem::forget(library);
        Ok(api)
    }

    fn check(&self, status: i32) -> Result<(), String> {
        if status == 0 {
            return Ok(());
        }
        Err(unsafe { text((self.last_error)()) })
    }
}

/// The model hands out every frame it has kept each time, so after this many seconds it starts a new stream at
/// the next quiet moment. It then has to learn the voices again, which costs at most the change that falls there.
const RENEW: usize = 300 * RATE;
/// Quieter than this counts as that moment.
const QUIET: f32 = 0.005;

/// The loaded model and the stream it's in. It stays in memory until its process ends.
struct Model {
    api: Api,
    model: Handle,
    speakers: usize,
    frame: f64,
    stream: Handle,
    tracker: Tracker,
    /// Samples before this stream, and in it.
    before: usize,
    in_stream: usize,
    /// Frames of this stream already looked at.
    seen: usize,
    probabilities: Vec<f32>,
}

impl Model {
    /// `device`: a graphics card's number, or -1 for the processor.
    fn load(library: &Path, model: &Path, device: i32) -> Result<Self, String> {
        let api = unsafe { Api::load(library)? };
        let path = CString::new(model.to_string_lossy().as_bytes()).map_err(|e| e.to_string())?;
        // Steps of 9 frames of 80 ms, and 4 of what follows: it's known about a second later.
        let config = Config {
            size: size_of::<Config>(),
            model: path.as_ptr(),
            gpu: device,
            preset: null(),
            chunk_frames: 9,
            right_context_frames: 4,
            left_context_frames: -1,
            fifo_frames: 0,
            spkcache_frames: 0,
            update_period_frames: 0,
        };
        let mut handle = null_mut();
        api.check(unsafe { (api.create)(&config, &mut handle) })?;
        let speakers = unsafe { (api.speakers)(handle) }.max(1) as usize;
        let frame = unsafe { (api.seconds_per_frame)(handle) };
        let mut model = Self {
            api,
            model: handle,
            speakers,
            frame,
            stream: null_mut(),
            tracker: Tracker::new(frame, speakers),
            before: 0,
            in_stream: 0,
            seen: 0,
            probabilities: Vec::new(),
        };
        model.open()?;
        // The first time takes longer.
        model.hear(&vec![0.0; 2 * RATE])?;
        model.restart()?;
        Ok(model)
    }

    fn open(&mut self) -> Result<(), String> {
        if !self.stream.is_null() {
            unsafe { (self.api.close)(self.stream) };
            self.stream = null_mut();
        }
        self.api.check(unsafe { (self.api.open)(self.model, &mut self.stream) })?;
        self.tracker = Tracker::new(self.frame, self.speakers);
        self.in_stream = 0;
        self.seen = 0;
        Ok(())
    }

    /// Times count from here.
    fn restart(&mut self) -> Result<(), String> {
        self.before = 0;
        self.open()
    }

    /// 16 kHz mono. Returns the changes that became sure, in seconds.
    fn hear(&mut self, samples: &[f32]) -> Result<Vec<f32>, String> {
        let quiet = samples.iter().all(|sample| sample.abs() < QUIET);
        if quiet && self.in_stream >= RENEW {
            self.before += self.in_stream;
            self.open()?;
        }
        self.in_stream += samples.len();
        self.api.check(unsafe { (self.api.push)(self.stream, samples.as_ptr(), samples.len(), RATE as i32) })?;
        let frames = unsafe { (self.api.frames)(self.stream) }.max(0) as usize;
        if frames <= self.seen {
            return Ok(Vec::new());
        }
        let kept = unsafe { (self.api.first_kept)(self.stream) }.max(0) as usize;
        self.probabilities.resize((frames - kept) * self.speakers, 0.0);
        self.api.check(unsafe { (self.api.probabilities)(self.stream, self.probabilities.as_mut_ptr(), self.probabilities.len()) })?;
        let before = self.before as f32 / RATE as f32;
        let from = self.seen.saturating_sub(kept) * self.speakers;
        let found = self.probabilities[from..].chunks_exact(self.speakers).filter_map(|row| self.tracker.push(row)).map(|at| before + at).collect();
        self.seen = frames;
        Ok(found)
    }
}

/// The argument that makes Glossa's program this model's helper instead of the app.
pub const HELPER: &str = "--speaker-engine";
const LIBRARY: &str = "GLOSSA_ENGINE_LIBRARY";
const MODEL: &str = "GLOSSA_ENGINE_MODEL";
const RESTART: u8 = b'r';
const HEAR: u8 = b'h';
/// Longer than this for a moment of sound, and it hangs.
const PATIENCE: Duration = Duration::from_secs(20);

/// The model in its helper process, which ends with this value.
pub struct Helper {
    link: Mutex<Link>,
}

impl Helper {
    pub fn start(library: &Path, model: &Path) -> Result<Self, String> {
        let mut command = program(HELPER)?;
        command.env(LIBRARY, library).env(MODEL, model);
        let (mut link, _) = connect(command)?;
        link.patience = PATIENCE;
        Ok(Self { link: Mutex::new(link) })
    }

    fn ask(&self, kind: u8, payload: &[u8]) -> Result<Vec<f32>, String> {
        match self.link.lock().unwrap().request(kind, payload)? {
            Answer::Changes(changes) => Ok(changes),
            _ => Err("it answered out of turn".into()),
        }
    }

    /// Whether its process still runs. If not, it has to be started again.
    pub fn works(&self) -> bool {
        self.link.lock().unwrap().works()
    }
}

/// The helper's side: loads the model on the first graphics card and answers until Glossa goes away.
pub fn run_helper() {
    let path = |name| std::env::var_os(name).map(PathBuf::from).unwrap_or_default();
    let mut model = match Model::load(&path(LIBRARY), &path(MODEL), 0) {
        Ok(model) => model,
        Err(error) => {
            say(&Answer::Failed(error));
            return;
        }
    };
    say(&Answer::Ready(String::new()));
    while let Some((kind, payload)) = next_request() {
        let answer = match kind {
            RESTART => model.restart().map(|()| Vec::new()),
            HEAR => model.hear(&to_samples(&payload)),
            _ => Err("it was asked out of turn".into()),
        };
        if !say(&answer.map_or_else(Answer::Failed, Answer::Changes)) {
            return;
        }
    }
}

enum Order {
    Restart,
    Hear(Vec<f32>),
}

/// Which stream is wanted, and whether any is.
#[derive(Default)]
struct Wanted {
    stream: AtomicU32,
    stopped: AtomicBool,
}

type Found = (u32, Vec<f32>);

/// Asks the helper on a thread of its own, so the words don't wait for it. The thread ends with this value.
pub struct Worker {
    orders: Option<Sender<(u32, Order)>>,
    found: Mutex<Receiver<Found>>,
    wanted: Arc<Wanted>,
    thread: Option<JoinHandle<()>>,
}

impl Worker {
    pub fn new(helper: Arc<Helper>) -> Self {
        let (orders, waiting) = channel::<(u32, Order)>();
        let (sender, found) = channel();
        let wanted = Arc::new(Wanted::default());
        let theirs = wanted.clone();
        let thread = std::thread::spawn(move || {
            for (stream, order) in waiting {
                // What's still waiting is of no use then, and on a busy graphics card it can be a lot.
                if theirs.stopped.load(Ordering::Relaxed) || stream != theirs.stream.load(Ordering::Relaxed) {
                    continue;
                }
                let answer = match order {
                    Order::Restart => helper.ask(RESTART, &[]),
                    Order::Hear(sound) => helper.ask(HEAR, &to_bytes(&sound)),
                };
                match answer {
                    Ok(changes) if changes.is_empty() => {}
                    Ok(changes) => {
                        if sender.send((stream, changes)).is_err() {
                            return;
                        }
                    }
                    // The lines go on without it.
                    Err(error) => {
                        eprintln!("The speaker model failed: {error}");
                        return;
                    }
                }
            }
        });
        Self { orders: Some(orders), found: Mutex::new(found), wanted, thread: Some(thread) }
    }

    fn order(&self, order: Order) {
        if let Some(orders) = &self.orders {
            let _ = orders.send((self.wanted.stream.load(Ordering::Relaxed), order));
        }
    }
}

impl Speakers for Worker {
    fn restart(&self) {
        self.wanted.stream.fetch_add(1, Ordering::Relaxed);
        self.order(Order::Restart);
    }

    fn hear(&self, sound: &[f32]) {
        self.order(Order::Hear(sound.to_vec()));
    }

    fn changes(&self) -> Vec<f32> {
        let current = self.wanted.stream.load(Ordering::Relaxed);
        // Answers about an earlier stream are of no use.
        self.found.lock().unwrap().try_iter().filter(|(stream, _)| *stream == current).flat_map(|(_, changes)| changes).collect()
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        self.wanted.stopped.store(true, Ordering::Relaxed);
        self.orders = None;
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::setup;
    use super::*;
    use std::sync::atomic::AtomicBool;

    /// Frames of 100 ms: `a` and `b` talking.
    fn changes(talk: &str) -> Vec<f32> {
        let mut tracker = Tracker::new(0.1, 2);
        let row = |frame| match frame {
            'a' => [0.9, 0.1],
            'b' => [0.1, 0.9],
            '2' => [0.9, 0.8],
            _ => [0.1, 0.1],
        };
        talk.chars().filter_map(|frame| tracker.push(&row(frame))).collect()
    }

    #[test]
    fn someone_else_has_to_talk_a_moment() {
        assert_eq!(changes("aaaaaaaabbbbbb"), [0.8]);
        // A short "mhm" and a pause change nothing; nor does the first to speak.
        assert_eq!(changes("aaaaabbbaaaaa....aaaa"), Vec::<f32>::new());
        assert_eq!(changes("aaaaa....bbbbb"), [0.9]);
    }

    #[test]
    fn whoever_starts_over_another_takes_over() {
        assert_eq!(changes("aaaaaa222222bbbb"), [0.6]);
    }

    /// The real model on the processor, with two voices one after the other: `GLOSSA_TEST_DIR` is where the files go,
    /// `GLOSSA_TEST_VOICES` the recording (16 kHz mono, 16 bit). Elsewhere than Windows, `GLOSSA_TEST_LIBRARY` and
    /// `GLOSSA_TEST_MODEL` name an engine and a model that are there already.
    #[test]
    #[ignore = "downloads about 110 MB"]
    fn finds_speakers() {
        let path = |name| std::env::var_os(name).map(PathBuf::from);
        let (library, model) = match (path("GLOSSA_TEST_LIBRARY"), path("GLOSSA_TEST_MODEL")) {
            (Some(library), Some(model)) => (library, model),
            _ => {
                let files = setup::Files(path("GLOSSA_TEST_DIR").unwrap());
                let cancel = AtomicBool::new(false);
                tauri::async_runtime::block_on(files.fetch(&setup::Graphics::None, &cancel, |_, _| {})).unwrap();
                tauri::async_runtime::block_on(files.fetch_speakers(&cancel, |_, _| {})).unwrap();
                (files.library(setup::Engine::Cpu), files.speaker_model())
            }
        };
        let mut model = Model::load(&library, &model, -1).unwrap();
        let wav = std::fs::read(path("GLOSSA_TEST_VOICES").unwrap()).unwrap();
        let data = wav.windows(4).position(|w| w == b"data").unwrap() + 8;
        let samples: Vec<f32> = wav[data..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();
        let found: Vec<f32> = samples.chunks(RATE / 10).flat_map(|piece| model.hear(piece).unwrap()).collect();
        println!("changes: {found:?}");
        assert!(!found.is_empty());
    }
}
