//! The second model, which the viewer can add: NVIDIA's Parakeet TDT 0.6B v3 (CC-BY-4.0), run by the same engine
//! library as Nemotron. It needs the whole sentence to be spoken, but gets more words right and writes its own
//! punctuation. lines.rs says when it listens.

use serde::{Deserialize, Serialize};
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
        // The thread holds the model, whose library may be about to be replaced by another.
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
