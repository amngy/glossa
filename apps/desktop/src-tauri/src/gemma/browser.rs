//! Gemma for the browser extension, in the program that the browser starts for it (../words.rs). It asks the Gemma that
//! the app has loaded, or loads one while the app doesn't need it. The browser only ever sees text: where Gemma answers
//! and the key for it stay here. Gemma loaded here goes when the browser ends this program.

use super::share::{Held, Owner, Share};
use super::{has_graphics, load, supported, Connection, Failure, Files, Server, PATIENCE, ROOM};
use crate::speech::pause;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::future::{poll_fn, Future};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::task::Poll;
use std::time::{Duration, Instant};
use tauri::async_runtime::{self, JoinHandle};

/// More than Gemma can read at once in any language.
const LONGEST: usize = 20_000;
/// For an answer, the wait for a busy graphics card included.
const ANSWER: Duration = Duration::from_secs(90);
/// How soon this program notices that the app wants Gemma.
const LOOK: Duration = Duration::from_millis(250);

const MISSING: &str = "Gemma isn’t downloaded yet. Open Glossa’s Windows app, go to its settings and download Gemma there.";

#[derive(Deserialize)]
#[serde(tag = "type")]
pub enum Request {
    #[serde(rename = "gemma-status")]
    Status { id: u64 },
    /// Loads Gemma and then says how it is.
    #[serde(rename = "gemma-load")]
    Load { id: u64 },
    #[serde(rename = "gemma-ask")]
    Ask { id: u64, system: String, prompt: String, temperature: Option<f64> },
    /// The answer isn't needed any more.
    #[serde(rename = "gemma-cancel")]
    Cancel { id: u64 },
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Reply {
    Gemma { id: u64, #[serde(flatten)] status: Status },
    Answer { id: u64, text: String },
    Failed { id: u64, message: String },
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Unsupported,
    Missing,
    /// Downloaded, and loaded when it's needed.
    Ready,
    Loading,
    Loaded,
}

#[derive(Serialize)]
pub struct Status {
    state: State,
    /// How long a line took the last time, if it was tried on this PC.
    ms: Option<u64>,
    /// Too slow for live lines.
    slow: bool,
    /// Why it couldn't be loaded the last time.
    problem: Option<String>,
}

pub struct Browser {
    share: Share,
    files: PathBuf,
    /// Held while loading.
    own: async_runtime::Mutex<Option<Server>>,
    problem: Mutex<Option<String>>,
    /// As many as Gemma answers at a time. Beside the app only the first is used, so that the other one is always free
    /// for the app's live lines.
    places: [async_runtime::Mutex<()>; 2],
}

impl Browser {
    /// `folder` is the app's own.
    pub fn new(folder: &Path) -> Self {
        Browser { share: Share::new(folder.into()), files: folder.join("gemma"), own: Default::default(), problem: Default::default(), places: Default::default() }
    }

    fn files(&self) -> Files {
        Files::new(self.files.clone()).with_own_engine()
    }

    fn status(&self) -> Status {
        let files = self.files();
        let running = self.share.connection(Owner::App).or_else(|| self.share.connection(Owner::Browser));
        let speed = files.speed();
        let state = match &running {
            _ if !supported() => State::Unsupported,
            Some(_) => State::Loaded,
            None if files.missing() > 0 => State::Missing,
            None if self.share.taken(Owner::App) || self.share.taken(Owner::Browser) => State::Loading,
            None => State::Ready,
        };
        Status {
            state,
            ms: speed.as_ref().map(|speed| speed.ms),
            slow: running.map_or_else(|| speed.is_some_and(|speed| speed.hopeless()), |running| running.slow),
            problem: self.problem.lock().unwrap().clone(),
        }
    }

    /// Where Gemma answers, and whose it is. Loads it if nobody has it.
    async fn connect(self: &Arc<Self>) -> Result<(Connection, Owner), String> {
        if !supported() {
            return Err("Gemma needs Windows on an Intel or AMD processor.".into());
        }
        let started = Instant::now();
        while started.elapsed() < 2 * PATIENCE {
            if let Some(connection) = self.share.connection(Owner::App) {
                return Ok((connection, Owner::App));
            }
            // Otherwise the app is loading it.
            if !self.share.taken(Owner::App) {
                let mut own = self.own.lock().await;
                if let Some(server) = own.as_mut() {
                    if server.works() {
                        return Ok((server.connection.clone(), Owner::Browser));
                    }
                    *own = None;
                }
                // Another browser's.
                if let Some(connection) = self.share.connection(Owner::Browser) {
                    return Ok((connection, Owner::Browser));
                }
                let held = self.share.take(Owner::Browser).await.map_err(|e| format!("Gemma couldn’t start: {e}"))?;
                if let Some(held) = held {
                    let loaded = self.load(held).await;
                    *self.problem.lock().unwrap() = loaded.as_ref().err().cloned();
                    *own = loaded?;
                    if own.is_some() {
                        async_runtime::spawn(self.clone().give_back());
                        continue;
                    }
                }
            }
            pause(LOOK).await;
        }
        Err("Gemma took too long to load.".into())
    }

    /// None if the app wanted it meanwhile.
    async fn load(&self, held: Held) -> Result<Option<Server>, String> {
        let files = self.files();
        if files.missing() > 0 {
            return Err(MISSING.into());
        }
        let mut loading = Box::pin(load(&files, has_graphics(), ROOM));
        let mut look = Box::pin(pause(LOOK));
        let loaded = poll_fn(|context| {
            if let Poll::Ready(loaded) = loading.as_mut().poll(context) {
                return Poll::Ready(Some(loaded));
            }
            while look.as_mut().poll(context).is_ready() {
                if self.share.taken(Owner::App) {
                    return Poll::Ready(None);
                }
                look = Box::pin(pause(LOOK));
            }
            Poll::Pending
        })
        .await;
        // Ends what was still loading, before the app hears that Gemma is free.
        drop(loading);
        let Some(loaded) = loaded else { return Ok(None) };
        let (mut server, speed) = loaded?;
        files.note(&speed);
        held.publish(&server.connection).map_err(|e| format!("Gemma couldn’t start: {e}"))?;
        server.held = Some(held);
        Ok(Some(server))
    }

    /// Ends Gemma as soon as the app wants it.
    async fn give_back(self: Arc<Self>) {
        loop {
            pause(LOOK).await;
            let wanted = self.share.taken(Owner::App);
            let mut own = self.own.lock().await;
            if wanted {
                *own = None;
            }
            if own.is_none() {
                return;
            }
        }
    }

    async fn ask(self: &Arc<Self>, system: &str, prompt: &str, temperature: f64) -> Result<String, String> {
        if system.len() + prompt.len() > LONGEST {
            return Err(super::TOO_LONG.into());
        }
        let mut tries = 0;
        loop {
            let (connection, owner) = self.connect().await?;
            let place = match self.places[1].try_lock() {
                Ok(place) if owner == Owner::Browser => place,
                _ => self.places[0].lock().await,
            };
            self.share.note_use();
            let answer = connection.ask(system, prompt, temperature, None, ANSWER).await;
            drop(place);
            match answer {
                Ok(text) => return Ok(text),
                // The app took it over or was closed, or it crashed. Then it's loaded anew.
                Err(Failure::Gone(_)) if tries < 2 => {
                    tries += 1;
                    pause(2 * LOOK).await;
                }
                Err(Failure::Gone(message) | Failure::Refused(message)) => return Err(message),
            }
        }
    }
}

/// One browser's conversation with this program about Gemma.
pub struct Talk {
    browser: Arc<Browser>,
    running: HashMap<u64, JoinHandle<()>>,
}

impl Talk {
    pub fn new(folder: &Path) -> Self {
        Talk { browser: Arc::new(Browser::new(folder)), running: HashMap::new() }
    }

    /// Answers through `reply` once there's an answer, so others can be asked for meanwhile.
    pub fn take(&mut self, request: Request, reply: impl FnOnce(Reply) + Send + 'static) {
        self.running.retain(|_, answer| !answer.inner().is_finished());
        let browser = self.browser.clone();
        let (id, work) = match request {
            Request::Status { id } => return reply(Reply::Gemma { id, status: browser.status() }),
            Request::Cancel { id } => {
                if let Some(answer) = self.running.remove(&id) {
                    answer.abort();
                }
                return;
            }
            Request::Load { id } => (
                id,
                async_runtime::spawn(async move {
                    reply(match browser.connect().await {
                        Ok(_) => Reply::Gemma { id, status: browser.status() },
                        Err(message) => Reply::Failed { id, message },
                    })
                }),
            ),
            Request::Ask { id, system, prompt, temperature } => (
                id,
                async_runtime::spawn(async move {
                    reply(match browser.ask(&system, &prompt, temperature.unwrap_or(0.0)).await {
                        Ok(text) => Reply::Answer { id, text },
                        Err(message) => Reply::Failed { id, message },
                    })
                }),
            ),
        };
        self.running.insert(id, work);
    }

    /// The browser has gone: Gemma goes too, if it's this program's.
    pub fn end(self) {
        async_runtime::block_on(async {
            for (_, answer) in self.running {
                answer.abort();
                let _ = answer.await;
            }
            *self.browser.own.lock().await = None;
        });
    }
}

#[cfg(test)]
mod tests {
    use super::super::{pc, Speed, ENGINE};
    use super::*;
    use std::sync::atomic::AtomicBool;

    #[test]
    fn says_what_is_missing_and_starts_nothing() {
        let folder = std::env::temp_dir().join(format!("glossa-gemma-browser-{}", std::process::id()));
        let browser = Arc::new(Browser::new(&folder));
        let expected = if supported() { State::Missing } else { State::Unsupported };
        assert_eq!(browser.status().state, expected);
        async_runtime::block_on(async {
            assert!(browser.ask("", "Hello", 0.0).await.is_err());
            assert!(browser.ask("", &"long ".repeat(LONGEST), 0.0).await.unwrap_err().contains("more text"));
        });
        assert!(!browser.share.taken(Owner::Browser));
        let _ = std::fs::remove_dir_all(&folder);
    }

    /// With the real model, as `translates_with_the_real_model` in gemma.rs. Two browsers and the app share one Gemma.
    #[test]
    #[ignore = "downloads 4.2 GB"]
    fn shares_one_gemma_with_the_app() {
        const SYSTEM: &str = "Translate subtitle lines into German. Reply with the translation only.";
        let folder = PathBuf::from(std::env::var("GLOSSA_TEST_DIR").expect("GLOSSA_TEST_DIR"));
        let (one, other) = (Arc::new(Browser::new(&folder)), Arc::new(Browser::new(&folder)));
        async_runtime::block_on(async {
            let files = one.files();
            files.fetch(&AtomicBool::new(false), |_, _| {}).await.unwrap();
            // Straight to the processor.
            files.note(&Speed { pc: pc(), engine: ENGINE.name.into(), graphics: false, processor_won: true, ms: 1 });
            assert_eq!(one.status().state, State::Ready);

            let started = Instant::now();
            let ask = |browser: &Arc<Browser>| {
                let browser = browser.clone();
                async_runtime::spawn(async move { browser.ask(SYSTEM, "Where is the library?", 0.0).await })
            };
            let (first, second) = (ask(&one), ask(&other));
            for answer in [first.await, second.await] {
                let said = answer.unwrap().unwrap();
                assert!(said.contains("Bibliothek"), "{said}");
            }
            println!("Two browsers had their answers after {} ms", started.elapsed().as_millis());
            assert_eq!(one.own.lock().await.is_some() as u8 + other.own.lock().await.is_some() as u8, 1, "one of them runs Gemma for both");
            assert_eq!(other.status().state, State::Loaded);

            // The app wants it.
            let share = Share::new(folder.clone());
            let started = Instant::now();
            let held = share.take(Owner::App).await.unwrap().unwrap();
            share.wait_until_free(Owner::Browser, Duration::from_secs(10)).await;
            assert!(one.own.lock().await.is_none() && other.own.lock().await.is_none());
            println!("Given back to the app after {} ms", started.elapsed().as_millis());
            let waiting = ask(&one);
            assert_eq!(one.status().state, State::Loading);
            let (mut server, _) = load(&files, false, ROOM).await.unwrap();
            held.publish(&server.connection).unwrap();
            server.held = Some(held);
            assert!(waiting.await.unwrap().unwrap().contains("Bibliothek"));
            assert!(one.own.lock().await.is_none(), "it asked the app's");

            // The app is closed while the browser waits for an answer, so the browser loads its own.
            let started = Instant::now();
            let long = one.clone();
            let long = async_runtime::spawn(async move { long.ask("", "Count from one to thirty in German words.", 0.0).await });
            pause(Duration::from_secs(1)).await;
            drop(server);
            long.await.unwrap().unwrap();
            assert!(one.own.lock().await.is_some());
            println!("Answered {} ms after the app was closed", started.elapsed().as_millis());
            assert!(one.ask(SYSTEM, &"Where is the library? ".repeat(800), 0.0).await.is_err_and(|error| error.contains("more text")));
        });
        let address = one.share.connection(Owner::Browser).unwrap().url.replace("http://", "").replace("/v1", "");
        Talk { browser: one, running: HashMap::new() }.end();
        assert!(!other.share.taken(Owner::Browser));
        assert!(std::net::TcpStream::connect(address).is_err(), "it still runs");
    }
}
