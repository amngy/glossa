//! The second model, which the viewer can add: NVIDIA's Parakeet TDT 0.6B v3 (CC-BY-4.0), run by the same engine
//! library as Nemotron. It needs the whole sentence to be spoken, but gets more words right and writes its own
//! punctuation. lines.rs says when it listens. It has a helper process of its own (see graphics.rs), so that its
//! gigabyte is free again as soon as it isn't needed.

use super::graphics::{connect, next_request, program, say, to_bytes, to_samples, Answer as Reply, Link};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// The languages it knows.
const LANGUAGES: [&str; 25] = [
    "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "hr", "hu", "it", "lt", "lv", "mt", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv",
    "uk",
];

/// How lines.rs uses a second model. Both in seconds.
#[derive(Clone, Copy)]
pub struct Hearing {
    /// It hears this much from before the line too.
    pub context: f32,
    /// What it hears this close to the end of the sound isn't trusted yet: the word may go on.
    pub edge: f32,
}

/// On six minutes of a talk show, the context took it from 9.5 % wrong words to 5.8 %.
pub const HEARING: Hearing = Hearing { context: 10.0, edge: 0.5 };

pub fn knows(language: &str) -> bool {
    LANGUAGES.contains(&language.split(['-', '_']).next().unwrap_or_default())
}

/// A word with its punctuation, in seconds from the start of the sound.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Word {
    pub text: String,
    /// No space comes before it: Japanese comes in pieces of one or a few characters.
    #[serde(default)]
    pub joined: bool,
    pub start: f32,
    pub end: f32,
}

pub struct Answer {
    pub words: Result<Vec<Word>, String>,
    /// In seconds.
    pub took: f32,
}

/// The argument that makes Glossa's program this model's helper instead of the app.
pub const HELPER: &str = "--second-engine";
const LIBRARY: &str = "GLOSSA_ENGINE_LIBRARY";
const MODEL: &str = "GLOSSA_ENGINE_MODEL";
/// `nvidia` or `processor`.
const DEVICE: &str = "GLOSSA_ENGINE_DEVICE";
const LISTEN: u8 = b'l';

/// The model in its helper process, which ends with this value.
pub struct Helper {
    link: Mutex<Link>,
    pub on_gpu: bool,
}

impl Helper {
    pub fn start(library: &Path, model: &Path, on_gpu: bool) -> Result<Self, String> {
        let mut command = program(HELPER)?;
        command.env(LIBRARY, library).env(MODEL, model).env(DEVICE, if on_gpu { "nvidia" } else { "processor" });
        Self::run(command, on_gpu)
    }

    fn run(command: Command, on_gpu: bool) -> Result<Self, String> {
        let (mut link, _) = connect(command)?;
        link.patience = PATIENCE;
        Ok(Self { link: Mutex::new(link), on_gpu })
    }

    /// 16 kHz mono.
    pub fn listen(&self, sound: &[f32]) -> Result<Vec<Word>, String> {
        match self.link.lock().unwrap().request(LISTEN, &to_bytes(sound))? {
            Reply::Words(words) => Ok(words),
            _ => Err("it answered out of turn".into()),
        }
    }

    /// Whether its process still runs. If not, it has to be started again.
    pub fn works(&self) -> bool {
        self.link.lock().unwrap().works()
    }
}

/// The helper's side: loads the model and answers until Glossa goes away.
pub fn run_helper() {
    let path = |name| std::env::var_os(name).map(PathBuf::from).unwrap_or_default();
    let device = if std::env::var(DEVICE).is_ok_and(|device| device == "nvidia") { 0 } else { -1 };
    let model = super::engine::Parakeet::load(&path(LIBRARY), &path(MODEL), device);
    serve(model.map(|model| move |sound: &[f32]| model.listen(sound)));
}

fn serve(model: Result<impl Fn(&[f32]) -> Result<Vec<Word>, String>, String>) {
    let listen = match model {
        Ok(listen) => listen,
        Err(error) => {
            say(&Reply::Failed(error));
            return;
        }
    };
    say(&Reply::Ready(String::new()));
    while let Some((kind, payload)) = next_request() {
        let answer = if kind == LISTEN { listen(&to_samples(&payload)) } else { Err("it was asked out of turn".into()) };
        if !say(&answer.map_or_else(Reply::Failed, Reply::Words)) {
            return;
        }
    }
}

/// One listening at a time: `start`, then its answer from `poll` or `wait`.
pub trait Passes: Send + Sync {
    fn start(&self, sound: Vec<f32>);
    fn poll(&self) -> Option<Answer>;
    fn wait(&self) -> Option<Answer>;
    fn hearing(&self) -> Hearing;
}

/// Longer than this for a few seconds of sound, and it hangs.
const PATIENCE: Duration = Duration::from_secs(30);

/// Listens on a thread of its own, so the live words don't wait for it. The thread ends with this value.
pub struct Worker {
    sounds: Option<Sender<Vec<f32>>>,
    thread: Option<JoinHandle<()>>,
    answers: Mutex<Receiver<Answer>>,
    hearing: Hearing,
}

impl Worker {
    pub fn new(hearing: Hearing, listen: impl Fn(&[f32]) -> Result<Vec<Word>, String> + Send + 'static) -> Self {
        let (sounds, waiting) = channel::<Vec<f32>>();
        let (sender, answers) = channel();
        let thread = std::thread::spawn(move || {
            for sound in waiting {
                let started = Instant::now();
                let words = listen(&sound);
                if sender.send(Answer { words, took: started.elapsed().as_secs_f32() }).is_err() {
                    return;
                }
            }
        });
        Self { sounds: Some(sounds), thread: Some(thread), answers: Mutex::new(answers), hearing }
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        // The thread holds the model, whose process should end when it's told to.
        self.sounds = None;
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Passes for Worker {
    fn start(&self, sound: Vec<f32>) {
        if let Some(sounds) = &self.sounds {
            let _ = sounds.send(sound);
        }
    }

    fn poll(&self) -> Option<Answer> {
        self.answers.lock().unwrap().try_recv().ok()
    }

    fn wait(&self) -> Option<Answer> {
        let failed = |error: &str| Answer { words: Err(error.into()), took: 0.0 };
        Some(self.answers.lock().unwrap().recv_timeout(PATIENCE).unwrap_or_else(|error| match error {
            RecvTimeoutError::Timeout => failed("it stopped answering"),
            RecvTimeoutError::Disconnected => failed("it stopped unexpectedly"),
        }))
    }

    fn hearing(&self) -> Hearing {
        self.hearing
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// What the helper process does in these tests: a "word" as long as the sound.
    pub fn serve_fake() {
        serve(Ok(|sound: &[f32]| match sound {
            [] => Err("no sound".into()),
            [first, ..] if *first > 1.0 => std::process::abort(),
            _ => Ok(vec![Word { text: "árvíztűrő.".into(), joined: false, start: 0.0, end: sound.len() as f32 / 16_000.0 }]),
        }));
    }

    #[test]
    fn words_come_back_from_the_helper() {
        let helper = Helper::run(super::super::graphics::tests::command("words"), false).unwrap();
        assert_eq!(helper.listen(&[0.5; 16_000]).unwrap(), [Word { text: "árvíztűrő.".into(), joined: false, start: 0.0, end: 1.0 }]);
        // An error doesn't end it, a crash does.
        assert_eq!(helper.listen(&[]).unwrap_err(), "no sound");
        assert!(helper.works());
        assert_eq!(helper.listen(&[2.0]).unwrap_err(), "it stopped unexpectedly");
        assert!(!helper.works());
    }
}
