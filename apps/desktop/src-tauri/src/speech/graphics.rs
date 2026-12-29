//! Runs the speech engine in a process of its own (Glossa again, with `HELPER`), for two reasons. Its model can't
//! be freed without crashing, so inside Glossa each switch between the graphics card and the processor left one
//! more in memory; a process gives everything back when it ends. And a graphics driver can crash or hang.
//!
//! On AMD and Intel graphics, through the engine's Vulkan build, it can also give wrong results without an error, so
//! there it has to get a short recording right, faster than the processor, before it's used.

use super::engine::{Heard, Nemotron, Recognizer, Stream};
use super::parakeet::Word;
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// The argument that makes Glossa's program a helper instead of the app.
pub const HELPER: &str = "--speech-engine";
const LIBRARY: &str = "GLOSSA_ENGINE_LIBRARY";
const MODEL: &str = "GLOSSA_ENGINE_MODEL";
/// `nvidia`, `graphics` or `processor`.
const DEVICE: &str = "GLOSSA_ENGINE_DEVICE";

/// Loading reads the model, and the first use has the driver compile the engine's programs.
const PATIENCE_FIRST: Duration = Duration::from_secs(120);
/// Afterwards an answer takes a fraction of a second; this long, and the driver hangs.
const PATIENCE: Duration = Duration::from_secs(15);

/// "And so, my fellow Americans": 3 seconds of John F. Kennedy's inaugural address (public domain).
const RECORDING: &[u8] = include_bytes!("fellow-americans.wav");
const WORDS: [&str; 2] = ["fellow", "americans"];
const WAV_HEADER: usize = 44;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Device {
    Processor,
    Nvidia,
    /// AMD or Intel.
    Graphics,
    /// Without the driver's matrix functions (cooperative matrices). With them, Mesa's software driver
    /// recognised nothing from version 26.2 on, without an error; without them, every word was right.
    PlainGraphics,
}

#[derive(Serialize, Deserialize)]
pub(super) enum Answer {
    /// Loaded, on this device.
    Ready(String),
    Heard(Vec<Heard>),
    /// From the second model for Japanese (haas.rs).
    Words(Vec<Word>),
    /// When the speaker changed (speakers.rs).
    Changes(Vec<f32>),
    Failed(String),
}

const OPEN: u8 = b'o';
const PUSH: u8 = b'p';
const FINISH: u8 = b'f';

pub(super) struct Link {
    child: Child,
    requests: ChildStdin,
    answers: Receiver<Answer>,
    pub(super) patience: Duration,
}

impl Link {
    pub(super) fn request(&mut self, kind: u8, payload: &[u8]) -> Result<Answer, String> {
        let mut frame = Vec::with_capacity(payload.len() + 5);
        frame.push(kind);
        frame.extend((payload.len() as u32).to_le_bytes());
        frame.extend(payload);
        if self.requests.write_all(&frame).and_then(|()| self.requests.flush()).is_err() {
            return Err("it stopped unexpectedly".into());
        }
        match self.answer()? {
            Answer::Failed(error) => Err(error),
            answer => Ok(answer),
        }
    }

    fn ask(&mut self, kind: u8, payload: &[u8]) -> Result<Vec<Heard>, String> {
        match self.request(kind, payload)? {
            Answer::Heard(heard) => {
                // By now the driver's preparations are over.
                if !heard.is_empty() {
                    self.patience = PATIENCE;
                }
                Ok(heard)
            }
            _ => Err("it answered out of turn".into()),
        }
    }

    fn answer(&mut self) -> Result<Answer, String> {
        use std::sync::mpsc::RecvTimeoutError;
        self.answers.recv_timeout(self.patience).map_err(|error| {
            // A late answer would be taken for the next one's.
            self.end();
            match error {
                RecvTimeoutError::Timeout => "it stopped answering".into(),
                RecvTimeoutError::Disconnected => "it stopped unexpectedly".into(),
            }
        })
    }
}

/// Starts a process without a window, which ends when Glossa does.
pub fn spawn_helper(command: &mut Command) -> std::io::Result<Child> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let child = command.spawn()?;
    #[cfg(windows)]
    if let Err(error) = attach(&child) {
        eprintln!("The helper process runs with Windows' own settings: {error}");
    }
    Ok(child)
}

/// Starts a helper process and waits until its model is loaded. Also says on which device.
pub(super) fn connect(mut command: Command) -> Result<(Link, String), String> {
    let mut child = spawn_helper(command.stdin(Stdio::piped()).stdout(Stdio::piped())).map_err(|e| e.to_string())?;
    let requests = child.stdin.take().expect("piped");
    let output = child.stdout.take().expect("piped");
    let (sender, answers) = channel();
    std::thread::spawn(move || {
        let mut output = BufReader::new(output);
        let mut line = Vec::new();
        // The engine's libraries may print too; only answers are JSON of this shape.
        while output.read_until(b'\n', &mut line).is_ok_and(|read| read > 0) {
            if let Ok(answer) = serde_json::from_slice(&line) {
                if sender.send(answer).is_err() {
                    return;
                }
            }
            line.clear();
        }
    });
    let mut link = Link { child, requests, answers, patience: PATIENCE_FIRST };
    match link.answer()? {
        Answer::Ready(device) => Ok((link, device)),
        Answer::Failed(error) => Err(error),
        _ => Err("it answered out of turn".into()),
    }
}

/// Has Windows end the helper whenever Glossa ends, also by a crash, so that its gigabytes never stay behind. And
/// keeps the helper at full speed: Windows may slow down processes that have no window.
#[cfg(windows)]
fn attach(child: &Child) -> windows::core::Result<()> {
    use std::os::windows::io::AsRawHandle;
    use std::sync::OnceLock;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows::Win32::System::Threading::{
        ProcessPowerThrottling, SetProcessInformation, PROCESS_POWER_THROTTLING_CURRENT_VERSION, PROCESS_POWER_THROTTLING_EXECUTION_SPEED,
        PROCESS_POWER_THROTTLING_STATE,
    };
    // A handle as a number, since handles can't be shared between threads. Never closed, so it closes with Glossa.
    static JOB: OnceLock<windows::core::Result<isize>> = OnceLock::new();
    let process = HANDLE(child.as_raw_handle());
    let throttling = PROCESS_POWER_THROTTLING_STATE {
        Version: PROCESS_POWER_THROTTLING_CURRENT_VERSION,
        ControlMask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED,
        StateMask: 0,
    };
    let job = JOB.get_or_init(|| unsafe {
        let job = CreateJobObjectW(None, PCWSTR::null())?;
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, (&raw const limits).cast(), size_of_val(&limits) as u32)?;
        Ok(job.0 as isize)
    });
    unsafe {
        AssignProcessToJobObject(HANDLE(job.clone()? as *mut _), process)?;
        SetProcessInformation(process, ProcessPowerThrottling, (&raw const throttling).cast(), size_of_val(&throttling) as u32)
    }
}

/// The helper's side of `Link`: an answer, on a line of its own, whatever the engine printed before. False once
/// Glossa is gone.
pub(super) fn say(answer: &Answer) -> bool {
    let line = format!("\n{}\n", serde_json::to_string(answer).expect("plain data"));
    let mut out = std::io::stdout().lock();
    out.write_all(line.as_bytes()).and_then(|()| out.flush()).is_ok()
}

/// The next request's kind and content; none once Glossa is gone.
pub(super) fn next_request() -> Option<(u8, Vec<u8>)> {
    let mut requests = std::io::stdin().lock();
    let mut head = [0; 5];
    requests.read_exact(&mut head).ok()?;
    let mut payload = vec![0; u32::from_le_bytes([head[1], head[2], head[3], head[4]]) as usize];
    requests.read_exact(&mut payload).ok()?;
    Some((head[0], payload))
}

pub(super) fn to_bytes(samples: &[f32]) -> Vec<u8> {
    samples.iter().flat_map(|sample| sample.to_le_bytes()).collect()
}

pub(super) fn to_samples(bytes: &[u8]) -> Vec<f32> {
    bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect()
}

impl Link {
    /// Ends the helper, and with it its use of the graphics card.
    pub(super) fn end(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }

    pub(super) fn works(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
}

impl Drop for Link {
    fn drop(&mut self) {
        self.end();
    }
}

/// Glossa's program, as the helper that `argument` stands for.
#[cfg(not(test))]
pub(super) fn program(argument: &str) -> Result<Command, String> {
    let mut command = Command::new(std::env::current_exe().map_err(|e| e.to_string())?);
    command.arg(argument);
    Ok(command)
}

/// In tests, the program is the tests' own.
#[cfg(test)]
pub(super) fn program(argument: &str) -> Result<Command, String> {
    Ok(tests::command(argument))
}

/// The first model in a helper process. It ends with this value, or with Glossa.
pub struct Helper {
    link: Arc<Mutex<Link>>,
    pub device: String,
}

impl Helper {
    pub fn start(library: &Path, model: &Path, device: Device) -> Result<Self, String> {
        let mut command = program(HELPER)?;
        let name = match device {
            Device::Processor => "processor",
            Device::Nvidia => "nvidia",
            Device::Graphics | Device::PlainGraphics => "graphics",
        };
        command.env(LIBRARY, library).env(MODEL, model).env(DEVICE, name);
        if device == Device::PlainGraphics {
            command.env("GGML_VK_DISABLE_COOPMAT", "1");
        }
        Self::run(command)
    }

    fn run(command: Command) -> Result<Self, String> {
        let (link, device) = connect(command)?;
        Ok(Self { link: Arc::new(Mutex::new(link)), device })
    }

    /// Recognises the recording and returns how long that took.
    pub fn check(&self) -> Result<Duration, String> {
        check(self)
    }

    /// Whether its process still runs. If not, it has to be started again.
    pub fn works(&self) -> bool {
        self.link.lock().unwrap().works()
    }
}

fn check(engine: &dyn Recognizer) -> Result<Duration, String> {
    let samples: Vec<f32> = RECORDING[WAV_HEADER..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();
    let started = Instant::now();
    let mut stream = engine.open("en")?;
    let mut heard = Vec::new();
    for piece in samples.chunks(super::audio::RATE / 10) {
        heard.extend(stream.push(piece)?);
    }
    heard.extend(stream.finish()?);
    let took = started.elapsed();
    let said: String = heard.iter().map(|item| if let Heard::Final { text, .. } = item { text.to_lowercase() + " " } else { String::new() }).collect();
    if WORDS.iter().all(|word| said.contains(word)) {
        return Ok(took);
    }
    eprintln!("The test recording was heard as {said:?}.");
    Err("it got a test recording wrong".into())
}

impl Recognizer for Helper {
    fn open(&self, language: &str) -> Result<Box<dyn Stream>, String> {
        self.link.lock().unwrap().ask(OPEN, language.as_bytes())?;
        Ok(Box::new(HelperStream(self.link.clone())))
    }
}

/// The helper has one stream at a time; opening the next ends it.
struct HelperStream(Arc<Mutex<Link>>);

impl Stream for HelperStream {
    fn push(&mut self, samples: &[f32]) -> Result<Vec<Heard>, String> {
        self.0.lock().unwrap().ask(PUSH, &to_bytes(samples))
    }

    fn finish(&mut self) -> Result<Vec<Heard>, String> {
        self.0.lock().unwrap().ask(FINISH, &[])
    }
}

/// The helper's side: loads the engine it's told to and answers until Glossa goes away.
pub fn run_helper() {
    let path = |name| std::env::var_os(name).map(PathBuf::from).unwrap_or_default();
    let library = path(LIBRARY);
    let device = match std::env::var(DEVICE).as_deref() {
        Ok("graphics") => super::engine::graphics_device(&library),
        Ok("nvidia") => Ok((0, "graphics card".into())),
        _ => Ok((-1, "processor".into())),
    };
    let engine = device.and_then(|(index, name)| Ok((Nemotron::load(&library, &path(MODEL), index)?, name)));
    serve(engine);
}

fn serve(engine: Result<(impl Recognizer, String), String>) {
    let engine = match engine {
        Ok((engine, device)) => {
            say(&Answer::Ready(device));
            engine
        }
        Err(error) => {
            say(&Answer::Failed(error));
            return;
        }
    };
    let mut stream: Option<Box<dyn Stream>> = None;
    while let Some((kind, payload)) = next_request() {
        let result = match (kind, stream.as_mut()) {
            (OPEN, _) => {
                stream = None;
                engine.open(&String::from_utf8_lossy(&payload)).map(|opened| {
                    stream = Some(opened);
                    Vec::new()
                })
            }
            (PUSH, Some(stream)) => stream.push(&to_samples(&payload)),
            (FINISH, Some(stream)) => stream.finish(),
            _ => Err("it was asked out of turn".into()),
        };
        if !say(&result.map_or_else(Answer::Failed, Answer::Heard)) {
            return;
        }
    }
}

pub const SLOWER: &str = "it’s slower than the processor";

/// After this many failures of graphics that worked at first, Glossa stops trying them.
const FAILURES: u32 = 3;

/// What trying this PC's graphics showed, so it's done once. Kept in a file beside the engines; new
/// graphics or a new driver (`pc`) or engine make it void.
#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
pub struct Verdict {
    pc: String,
    engine: String,
    works: bool,
    /// It works as `Device::PlainGraphics`.
    plain: bool,
    failures: u32,
    /// Why the processor is used instead.
    pub problem: Option<String>,
}

impl Verdict {
    pub fn untried(&self) -> bool {
        !self.works && self.problem.is_none()
    }
}

pub struct Verdicts {
    pub file: PathBuf,
    pub pc: String,
    pub engine: &'static str,
}

impl Verdicts {
    pub fn get(&self) -> Verdict {
        std::fs::read(&self.file)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Verdict>(&bytes).ok())
            .filter(|verdict| verdict.pc == self.pc && verdict.engine == self.engine)
            .unwrap_or_else(|| Verdict { pc: self.pc.clone(), engine: self.engine.into(), ..Default::default() })
    }

    fn save(&self, verdict: &Verdict) {
        let bytes = serde_json::to_vec(verdict).expect("plain data");
        if let Err(error) = std::fs::write(&self.file, bytes) {
            eprintln!("Couldn't note how the graphics card did: {error}");
        }
    }

    pub fn forget(&self) {
        let _ = std::fs::remove_file(&self.file);
    }

    /// Graphics that worked before may only be short of memory right now, or have a driver that was just
    /// restarted, so it takes several failures to give up on them.
    pub fn failed(&self, problem: String) {
        let mut verdict = self.get();
        verdict.failures += 1;
        if !verdict.works || verdict.failures >= FAILURES {
            verdict.problem = Some(problem);
        }
        self.save(&verdict);
    }

    /// Starts the engine on the graphics card if it does better there than on the processor. The
    /// processor is only started to compare with, the first time.
    pub fn start(&self, start: impl Fn(Device) -> Result<Helper, String>) -> Result<Helper, String> {
        let mut verdict = self.get();
        if let Some(problem) = verdict.problem {
            return Err(problem);
        }
        let tried: Result<Helper, String> = (|| {
            let ready = |device| start(device).and_then(|helper| helper.check().map(|_| helper));
            let mut helper = ready(if verdict.plain { Device::PlainGraphics } else { Device::Graphics });
            if let (Err(error), false) = (&helper, verdict.works) {
                eprintln!("On the graphics card: {error}. Trying without its matrix functions.");
                verdict.plain = true;
                helper = ready(Device::PlainGraphics);
            }
            let helper = helper?;
            if !verdict.works {
                // The second time, since the first includes the driver's preparations.
                let took = helper.check()?;
                let other = start(Device::Processor).and_then(|other| other.check().and_then(|_| other.check()));
                eprintln!("The test recording took {took:?} on {}, and {other:?} on the processor.", helper.device);
                if other.is_ok_and(|other| other <= took) {
                    return Err(SLOWER.into());
                }
            }
            Ok(helper)
        })();
        match &tried {
            Ok(_) if !verdict.works => self.save(&Verdict { works: true, ..verdict }),
            Ok(_) => {}
            Err(problem) => self.failed(problem.clone()),
        }
        tried
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    const MODE: &str = "GLOSSA_TEST_HELPER";

    /// Not a test by itself: the tests start this program again with only this one, as their helper.
    #[test]
    fn helper_process() {
        match std::env::var(MODE).as_deref() {
            Ok(HELPER) => run_helper(),
            Ok(crate::speech::parakeet::HELPER) => crate::speech::parakeet::run_helper(),
            Ok("glossa") => {
                // Glossa ends without a word to its helper, which is busy.
                let helper = fake("hang").unwrap();
                std::thread::spawn(move || helper.open("en").unwrap().push(&[0.0]));
                std::thread::sleep(Duration::from_millis(100));
                std::process::exit(0);
            }
            Ok("words") => crate::speech::parakeet::tests::serve_fake(),
            Ok("missing") => serve(Err::<(Fake, String), _>("no graphics".into())),
            Ok(mode) => serve(Ok((Fake(mode.into()), "fake".into()))),
            Err(_) => {}
        }
    }

    pub fn command(mode: &str) -> Command {
        let mut command = Command::new(std::env::current_exe().unwrap());
        command.args(["--exact", "speech::graphics::tests::helper_process", "--nocapture"]).env(MODE, mode);
        command
    }

    fn fake(mode: &str) -> Result<Helper, String> {
        Helper::run(command(mode))
    }

    struct Fake(String);
    struct FakeStream(String, usize);

    impl Recognizer for Fake {
        fn open(&self, language: &str) -> Result<Box<dyn Stream>, String> {
            assert_eq!(language, "en");
            Ok(Box::new(FakeStream(self.0.clone(), 0)))
        }
    }

    impl Stream for FakeStream {
        fn push(&mut self, samples: &[f32]) -> Result<Vec<Heard>, String> {
            println!("noise from a library");
            print!("and an unfinished line");
            self.1 += samples.len();
            match self.0.as_str() {
                "crash" => std::process::abort(),
                "hang" => std::thread::sleep(Duration::from_secs(60)),
                "error" => return Err("device lost".into()),
                _ => {}
            }
            Ok(vec![Heard::Partial("ああ".into())])
        }

        fn finish(&mut self) -> Result<Vec<Heard>, String> {
            if self.0 == "slow" {
                std::thread::sleep(Duration::from_millis(300));
            }
            let text = if self.0 == "wrong" { "!!!!" } else { "And so, my fellow Americans" };
            Ok(vec![Heard::Final { start: 0.0, end: self.1 as f32 / 16_000.0, text: text.into() }])
        }
    }

    fn verdicts(name: &str) -> Verdicts {
        let file = std::env::temp_dir().join(format!("glossa-{name}-{}.json", std::process::id()));
        let _ = std::fs::remove_file(&file);
        Verdicts { file, pc: "card 1".into(), engine: "engine 1" }
    }

    #[test]
    fn speech_goes_to_the_helper_and_back() {
        let helper = fake("fast").unwrap();
        assert_eq!(helper.device, "fake");
        for _ in 0..2 {
            let mut stream = helper.open("en").unwrap();
            assert_eq!(stream.push(&[0.5; 16_000]).unwrap(), vec![Heard::Partial("ああ".into())]);
            let last = stream.finish().unwrap();
            assert_eq!(last, vec![Heard::Final { start: 0.0, end: 1.0, text: "And so, my fellow Americans".into() }]);
        }
        helper.check().unwrap();
    }

    /// The helper would hang for a minute, and holds on to this program's error output until it ends.
    #[cfg(windows)]
    #[test]
    fn a_busy_helper_ends_with_glossa() {
        let started = Instant::now();
        command("glossa").stdin(Stdio::null()).output().unwrap();
        assert!(started.elapsed() < Duration::from_secs(20), "it took {:?}", started.elapsed());
    }

    #[test]
    fn a_crash_a_hang_and_an_error_come_back_as_errors() {
        assert_eq!(fake("missing").err().unwrap(), "no graphics");
        let crashing = fake("crash").unwrap();
        assert!(crashing.works());
        assert_eq!(crashing.check().unwrap_err(), "it stopped unexpectedly");
        assert!(!crashing.works());
        assert_eq!(fake("error").unwrap().check().unwrap_err(), "device lost");
        let hanging = fake("hang").unwrap();
        hanging.link.lock().unwrap().patience = Duration::from_millis(300);
        assert_eq!(hanging.check().unwrap_err(), "it stopped answering");
        // It was ended, so the next question fails at once instead of getting the late answer.
        assert!(hanging.open("en").is_err());
    }

    #[test]
    fn graphics_are_used_only_if_right_and_faster_than_the_processor() {
        let verdicts = verdicts("trial");
        let modes = |graphics: &'static str, plain: &'static str, processor: &'static str| {
            move |device| fake(match device { Device::Graphics => graphics, Device::PlainGraphics => plain, _ => processor })
        };
        let never = |_| -> Result<Helper, String> { panic!("already decided") };
        for (mode, problem) in [("wrong", "it got a test recording wrong"), ("slow", "it’s slower than the processor"), ("crash", "it stopped unexpectedly")] {
            assert_eq!(verdicts.start(modes(mode, mode, "fast")).err().unwrap(), problem);
            // Not tried again.
            assert_eq!(verdicts.start(never).err().unwrap(), problem);
            verdicts.forget();
        }
        // Right only without the matrix functions, which is remembered.
        verdicts.start(modes("wrong", "fast", "slow")).unwrap();
        verdicts.start(|device| if device == Device::PlainGraphics { fake("fast") } else { never(device) }).unwrap();
        verdicts.forget();
        verdicts.start(modes("fast", "wrong", "slow")).unwrap();
        // The processor isn't measured again.
        verdicts.start(|device| if device == Device::Graphics { fake("fast") } else { never(device) }).unwrap();
        // A new driver: from the start.
        let updated = Verdicts { file: verdicts.file.clone(), pc: "card 1, new driver".into(), engine: "engine 1" };
        assert!(updated.start(modes("slow", "slow", "fast")).is_err());
        updated.forget();
    }

    #[test]
    fn graphics_that_worked_get_more_than_one_chance() {
        let verdicts = verdicts("chances");
        verdicts.start(|device| fake(if device == Device::Processor { "slow" } else { "fast" })).unwrap();
        for _ in 1..FAILURES {
            verdicts.failed("device lost".into());
            assert_eq!(verdicts.get().problem, None);
        }
        verdicts.failed("device lost".into());
        assert_eq!(verdicts.get().problem.as_deref(), Some("device lost"));
        verdicts.forget();
    }
}
