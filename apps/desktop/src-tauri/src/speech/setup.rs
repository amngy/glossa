//! Fetches the speech engine and its model once, when the viewer asks for it in Settings. The files are the
//! ones apps/companion/install-windows.ps1 uses, pinned and checked by SHA-256.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::time::{Duration, Instant};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use tauri_plugin_http::reqwest;

struct Download {
    url: &'static str,
    sha256: &'static str,
    /// For showing progress; the hash is what's checked.
    bytes: u64,
}

const MODEL_FILE: &str = "nemotron-3.5-asr-streaming-0.6b.q8_0.gguf";
const MODEL: Download = Download {
    url: "https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b/resolve/ea30d66debe3740a08b573244286791d423d6b3e/nemotron-3.5-asr-streaming-0.6b.q8_0.gguf",
    sha256: "3fc991d3badad7277c11030a7519832cddaf2057aafed6d4b25147e953a070b1",
    bytes: 740_000_000,
};

/// The second model, which the viewer can add (parakeet.rs).
const SECOND_FILE: &str = "parakeet-tdt-0.6b-v3.q8_0.gguf";
const SECOND: Download = Download {
    url: "https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3/resolve/541d1f99c6b0c3cd0b11a95167540bb8edefd82b/parakeet-tdt-0.6b-v3.q8_0.gguf",
    sha256: "e3880d0aaaaf2c308ea2c35016b2b895c423eb3fda924c1b463d1c19b7f4d32e",
    bytes: 713_975_456,
};

/// The model that takes music out of the sound, which the viewer can add (clean.rs).
const CLEANER_FILE: &str = "dpdfnet8.onnx";
const CLEANER: Download = Download {
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/speech-enhancement-models/dpdfnet8.onnx",
    sha256: "2751c1f5a4e849d23a07c675b4c838158b249b42152f10cc318522dd339134f0",
    bytes: 14_623_619,
};

/// The second model for Japanese, which the viewer can add, and its own engine (haas.rs).
const JAPANESE_FILE: &str = "Haas-629M-ja-v1.5-Q8_0.gguf";
const JAPANESE: Download = Download {
    url: "https://huggingface.co/sakasegawa/Haas-ja-v1.5-GGUF/resolve/ddee7137f2df76c246607664c136d2a29aba30a2/Haas-629M-ja-v1.5-Q8_0.gguf",
    sha256: "33e969d6609e7f511b2bdadbbe32630ce86ec68f179c9d8ee51639d07aea294b",
    bytes: 683_840_800,
};
const JAPANESE_ENGINE_NAME: &str = "speech-0.20.3-windows-x64-vulkan";
const JAPANESE_ENGINE: Download = Download {
    url: "https://github.com/nyosegawa/speech.cpp/releases/download/v0.20.3/speech-0.20.3-windows-x64-vulkan.zip",
    sha256: "e4e7c6d9d8e4d136f0dd5227088a5bcbe2f360810c33c42697c047a409d72089",
    bytes: 21_526_457,
};

const SPEAKERS_FILE: &str = "Nemotron-3-Diarization.q8_0.gguf";
const SPEAKERS: Download = Download {
    url: "https://huggingface.co/nvidia/Nemotron-3-Diarization/resolve/52a432672732425e4c19765b9fec9b5810e6f4ba/Nemotron-3-Diarization.q8_0.gguf",
    sha256: "08456d9e22cd9a323c0364d98375f3746d6e68507ebb705cd46438c534c7a3a1",
    bytes: 107_012_128,
};

/// What the viewer can download.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Part {
    /// The engine and its model.
    Speech,
    Second,
    Japanese,
    Cleaner,
    Speakers,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Engine {
    /// Works on any PC.
    Cpu,
    /// NVIDIA graphics cards.
    Cuda,
    /// AMD and Intel graphics (graphics.rs).
    Vulkan,
}

/// The graphics that can recognise speech.
#[derive(Clone, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Graphics {
    None,
    Nvidia,
    /// AMD or Intel. `pc` names every such card with its driver's version.
    Other { name: String, #[serde(skip)] pc: String },
}

impl Engine {
    pub fn name(self) -> &'static str {
        match self {
            Engine::Cpu => "nemo-speech-0.2.0-windows-x86_64-cpu",
            Engine::Cuda => "nemo-speech-0.2.0-windows-x86_64-cuda",
            Engine::Vulkan => "nemo-speech-0.2.0-windows-x86_64-vulkan",
        }
    }

    fn download(self) -> Download {
        match self {
            Engine::Cpu => Download {
                url: "https://github.com/NVIDIA/NeMo-Speech.cpp/releases/download/v0.2.0/nemo-speech-0.2.0-windows-x86_64-cpu.zip",
                sha256: "82c80451086e86194aba9af19f800da77cd66d1c28d993d0efceffd6cdb49bb8",
                bytes: 5_300_000,
            },
            Engine::Cuda => Download {
                url: "https://github.com/NVIDIA/NeMo-Speech.cpp/releases/download/v0.2.0/nemo-speech-0.2.0-windows-x86_64-cuda.zip",
                sha256: "9ffe5e842c39a7d3211f3b2c3b3aa1bca8c0b2455d96d961ed5f22ec5108f98d",
                bytes: 97_400_000,
            },
            Engine::Vulkan => Download {
                url: "https://github.com/NVIDIA/NeMo-Speech.cpp/releases/download/v0.2.0/nemo-speech-0.2.0-windows-x86_64-vulkan.zip",
                sha256: "edf15a04ba98740aa0ab75ae4681ac7ad0a488b22b35ce2cbebd10590bb1c1e1",
                bytes: 19_300_000,
            },
        }
    }
}

/// Everything under one folder in the app's data folder.
#[derive(Clone)]
pub struct Files(pub PathBuf);

impl Files {
    pub fn library(&self, engine: Engine) -> PathBuf {
        self.0.join(engine.name()).join("bin").join("nemo_speech_asr_c.dll")
    }

    pub fn model(&self) -> PathBuf {
        self.0.join(MODEL_FILE)
    }

    /// The processor's engine is always fetched too (5 MB), in case the graphics card's doesn't start.
    fn missing(&self, graphics: &Graphics) -> (Vec<Engine>, bool) {
        let engines = match graphics {
            Graphics::None => &[Engine::Cpu][..],
            Graphics::Nvidia => &[Engine::Cpu, Engine::Cuda],
            Graphics::Other { .. } => &[Engine::Cpu, Engine::Vulkan],
        };
        (engines.iter().copied().filter(|engine| !self.has(*engine)).collect(), !self.model().is_file())
    }

    pub fn has(&self, engine: Engine) -> bool {
        self.library(engine).is_file()
    }

    /// Whether speech can be recognised with what's here, if only on the processor.
    pub fn ready(&self) -> bool {
        self.missing_bytes(&Graphics::None) == 0
    }

    /// What is still to download, in bytes. 0 when everything is here.
    pub fn missing_bytes(&self, graphics: &Graphics) -> u64 {
        let (engines, model) = self.missing(graphics);
        engines.iter().map(|engine| engine.download().bytes).sum::<u64>() + if model { MODEL.bytes } else { 0 }
    }

    pub fn second_model(&self) -> PathBuf {
        self.0.join(SECOND_FILE)
    }

    /// The bytes still to download for the second model. 0 when it's here.
    pub fn second_missing(&self) -> u64 {
        if self.second_model().is_file() { 0 } else { SECOND.bytes }
    }

    pub async fn fetch_second(&self, cancel: &AtomicBool, progress: impl Fn(u64, u64)) -> Result<(), String> {
        if self.second_missing() == 0 {
            return Ok(());
        }
        fetch_file(SECOND.url, SECOND.sha256, SECOND.bytes, &self.second_model(), cancel, |done| progress(done, SECOND.bytes)).await
    }

    pub fn japanese_model(&self) -> PathBuf {
        self.0.join(JAPANESE_FILE)
    }

    /// Runs on the processor too.
    pub fn japanese_library(&self) -> PathBuf {
        self.0.join(JAPANESE_ENGINE_NAME).join("speech.dll")
    }

    /// The bytes still to download for the second model for Japanese. 0 when it's here.
    pub fn japanese_missing(&self) -> u64 {
        let engine = if self.japanese_library().is_file() { 0 } else { JAPANESE_ENGINE.bytes };
        engine + if self.japanese_model().is_file() { 0 } else { JAPANESE.bytes }
    }

    pub async fn fetch_japanese(&self, cancel: &AtomicBool, progress: impl Fn(u64, u64)) -> Result<(), String> {
        let total = self.japanese_missing();
        let mut before = 0;
        if !self.japanese_library().is_file() {
            let archive = self.0.join(format!("{JAPANESE_ENGINE_NAME}.zip"));
            fetch_file(JAPANESE_ENGINE.url, JAPANESE_ENGINE.sha256, JAPANESE_ENGINE.bytes, &archive, cancel, |done| progress(done, total)).await?;
            unpack(&archive, &self.0, JAPANESE_ENGINE_NAME)?;
            if !self.japanese_library().is_file() {
                return Err("The speech engine’s archive doesn’t hold what Glossa expects.".into());
            }
            before = JAPANESE_ENGINE.bytes;
        }
        if !self.japanese_model().is_file() {
            fetch_file(JAPANESE.url, JAPANESE.sha256, JAPANESE.bytes, &self.japanese_model(), cancel, |done| progress(before + done, total)).await?;
        }
        Ok(())
    }

    pub fn cleaner(&self) -> PathBuf {
        self.0.join(CLEANER_FILE)
    }

    /// The bytes still to download for cleaning the sound. 0 when it's here.
    pub fn cleaner_missing(&self) -> u64 {
        if self.cleaner().is_file() { 0 } else { CLEANER.bytes }
    }

    pub async fn fetch_cleaner(&self, cancel: &AtomicBool, progress: impl Fn(u64, u64)) -> Result<(), String> {
        if self.cleaner_missing() == 0 {
            return Ok(());
        }
        fetch_file(CLEANER.url, CLEANER.sha256, CLEANER.bytes, &self.cleaner(), cancel, |done| progress(done, CLEANER.bytes)).await
    }

    pub fn speaker_model(&self) -> PathBuf {
        self.0.join(SPEAKERS_FILE)
    }

    /// The bytes still to download for telling speakers apart. 0 when it's here.
    pub fn speakers_missing(&self) -> u64 {
        if self.speaker_model().is_file() { 0 } else { SPEAKERS.bytes }
    }

    pub async fn fetch_speakers(&self, cancel: &AtomicBool, progress: impl Fn(u64, u64)) -> Result<(), String> {
        if self.speakers_missing() == 0 {
            return Ok(());
        }
        fetch_file(SPEAKERS.url, SPEAKERS.sha256, SPEAKERS.bytes, &self.speaker_model(), cancel, |done| progress(done, SPEAKERS.bytes)).await
    }

    /// Downloads what's missing. `progress` hears the bytes done and the total.
    pub async fn fetch(&self, graphics: &Graphics, cancel: &AtomicBool, progress: impl Fn(u64, u64)) -> Result<(), String> {
        fs::create_dir_all(&self.0).map_err(|e| format!("Couldn’t create {}: {e}", self.0.display()))?;
        let total = self.missing_bytes(graphics);
        let (engines, model) = self.missing(graphics);
        let mut before = 0;
        for engine in engines {
            let download = engine.download();
            let archive = self.0.join(format!("{}.zip", engine.name()));
            fetch_file(download.url, download.sha256, download.bytes, &archive, cancel, |done| progress(before + done, total)).await?;
            unpack(&archive, &self.0, engine.name())?;
            if !self.library(engine).is_file() {
                return Err("The speech engine’s archive doesn’t hold what Glossa expects.".into());
            }
            before += download.bytes;
        }
        if model {
            fetch_file(MODEL.url, MODEL.sha256, MODEL.bytes, &self.model(), cancel, |done| progress(before + done, total)).await?;
        }
        Ok(())
    }
}

fn in_system32(file: &str) -> bool {
    std::env::var_os("SystemRoot").is_some_and(|root| Path::new(&root).join("System32").join(file).is_file())
}

/// This PC's graphics. Looked up once: a new card or driver needs a restart anyway.
pub fn graphics() -> &'static Graphics {
    static FOUND: OnceLock<Graphics> = OnceLock::new();
    FOUND.get_or_init(|| {
        // To try the AMD and Intel engine with other graphics.
        let forced = std::env::var("GLOSSA_GRAPHICS").is_ok_and(|wanted| wanted == "vulkan");
        if !forced && in_system32("nvcuda.dll") {
            return Graphics::Nvidia;
        }
        // Drivers bring Vulkan's own library.
        if !in_system32("vulkan-1.dll") {
            return Graphics::None;
        }
        let cards = cards(forced).unwrap_or_else(|error| {
            eprintln!("Couldn't list the graphics cards: {error}");
            Vec::new()
        });
        match cards.iter().max_by_key(|card| card.memory) {
            Some(best) => {
                let pc: Vec<String> = cards.iter().map(|card| format!("{} {:x}", card.name, card.driver)).collect();
                Graphics::Other { name: best.name.clone(), pc: pc.join(", ") }
            }
            None => Graphics::None,
        }
    })
}

struct Card {
    name: String,
    /// Its own memory; graphics in the processor have little or none.
    memory: usize,
    driver: i64,
}

/// The AMD and Intel graphics, or with `any` all of them.
#[cfg(windows)]
fn cards(any: bool) -> windows::core::Result<Vec<Card>> {
    use windows::core::Interface;
    use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIDevice, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE};
    const AMD: u32 = 0x1002;
    const INTEL: u32 = 0x8086;
    let mut cards = Vec::new();
    unsafe {
        let factory: IDXGIFactory1 = CreateDXGIFactory1()?;
        // Fails after the last one.
        for index in 0.. {
            let Ok(adapter) = factory.EnumAdapters1(index) else { break };
            let about = adapter.GetDesc1()?;
            let software = about.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0;
            if !any && (software || ![AMD, INTEL].contains(&about.VendorId)) {
                continue;
            }
            let name = String::from_utf16_lossy(&about.Description);
            cards.push(Card {
                name: name.trim_end_matches('\0').trim().to_owned(),
                memory: about.DedicatedVideoMemory,
                driver: adapter.CheckInterfaceSupport(&IDXGIDevice::IID).unwrap_or(0),
            });
        }
    }
    Ok(cards)
}

#[cfg(not(windows))]
fn cards(_any: bool) -> Result<Vec<Card>, String> {
    Ok(Vec::new())
}

/// Downloads under another name until it's checked, so a broken download is never taken as done. One that
/// was interrupted goes on where it stopped. `bytes` is the size the file should have, give or take rounding:
/// a server that sends far more is cut off before it fills the disk.
pub async fn fetch_file(url: &str, sha256: &str, bytes: u64, to: &Path, cancel: &AtomicBool, progress: impl Fn(u64)) -> Result<(), String> {
    fetch_with(&PATIENCE, url, sha256, limit(bytes), to, cancel, progress).await
}

/// Room for the sizes above that are rounded.
fn limit(bytes: u64) -> u64 {
    bytes + bytes / 8 + 1_000_000
}

struct Patience {
    /// Without a byte. A connection can go silent without ever failing.
    stalled: Duration,
    /// Before each new try in a row that brought nothing. Together they outlast a short dropout, and someone who is
    /// offline still learns about it soon.
    waits: &'static [Duration],
}

const PATIENCE: Patience = Patience {
    stalled: Duration::from_secs(30),
    waits: &[Duration::from_secs(1), Duration::from_secs(2), Duration::from_secs(4), Duration::from_secs(8), Duration::from_secs(15)],
};

const STOPPED: &str = "The download was stopped. Start it again to go on.";

async fn fetch_with(patience: &Patience, url: &str, sha256: &str, most: u64, to: &Path, cancel: &AtomicBool, progress: impl Fn(u64)) -> Result<(), String> {
    let client = reqwest::Client::builder().connect_timeout(patience.stalled).read_timeout(patience.stalled).build().map_err(|e| e.to_string())?;
    let size = || fs::metadata(to.with_extension("part")).map_or(0, |part| part.len());
    let mut waits = patience.waits.iter();
    loop {
        let before = size();
        let error = match fetch_once(&client, url, sha256, most, to, cancel, &progress).await {
            Err(Broken::Connection(error)) => error,
            Err(Broken::Other(message)) => return Err(message),
            Ok(()) => return Ok(()),
        };
        eprintln!("The download broke off: {error:?}");
        if size() > before {
            waits = patience.waits.iter();
        }
        // A file that isn't there won't be there in a moment either.
        let hopeless = error.status().is_some_and(|status| status.is_client_error() && !matches!(status.as_u16(), 408 | 429));
        let Some(wait) = waits.next().filter(|_| !hopeless) else {
            return Err(in_plain_words(url, error.status().map(|status| status.as_u16())));
        };
        let started = Instant::now();
        while started.elapsed() < *wait {
            if cancel.load(Ordering::Relaxed) {
                return Err(STOPPED.into());
            }
            pause(Duration::from_millis(100).min(*wait)).await;
        }
    }
}

fn in_plain_words(url: &str, status: Option<u16>) -> String {
    let site = reqwest::Url::parse(url).ok().and_then(|url| url.host_str().map(str::to_owned)).unwrap_or_default();
    match status {
        Some(status) => format!("The download failed, because {site} didn’t give out the file (error {status}). Please try again later."),
        None => format!("The download failed, because Glossa couldn’t reach {site}. Check your internet connection, then press Download again. It goes on where it stopped."),
    }
}

pub async fn pause(time: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(time)).await;
}

enum Broken {
    Connection(reqwest::Error),
    Other(String),
}

async fn fetch_once(client: &reqwest::Client, url: &str, sha256: &str, most: u64, to: &Path, cancel: &AtomicBool, progress: &impl Fn(u64)) -> Result<(), Broken> {
    let offline = Broken::Connection;
    let disk = |e: std::io::Error| Broken::Other(format!("Couldn’t save the download: {e}"));
    let part = to.with_extension("part");
    let mut hash = Sha256::new();
    let mut done = 0u64;
    if let Ok(mut file) = File::open(&part) {
        let mut buffer = vec![0; 1 << 20];
        loop {
            let read = file.read(&mut buffer).map_err(disk)?;
            if read == 0 {
                break;
            }
            hash.update(&buffer[..read]);
            done += read as u64;
        }
    }
    let mut request = client.get(url);
    if done > 0 {
        request = request.header("Range", format!("bytes={done}-"));
    }
    let mut response = request.send().await.map_err(offline)?;
    // 416: the whole file was already here.
    let complete = done > 0 && response.status().as_u16() == 416;
    if !complete {
        response = response.error_for_status().map_err(offline)?;
        if response.status().as_u16() != 206 {
            hash = Sha256::new();
            done = 0;
        }
        let mut file = OpenOptions::new().create(true).write(true).append(done > 0).truncate(done == 0).open(&part).map_err(disk)?;
        while let Some(bytes) = response.chunk().await.map_err(offline)? {
            if cancel.load(Ordering::Relaxed) {
                return Err(Broken::Other(STOPPED.into()));
            }
            done += bytes.len() as u64;
            if done > most {
                drop(file);
                let _ = fs::remove_file(&part);
                return Err(Broken::Other("The download was far bigger than it should be, so it was deleted. Try again.".into()));
            }
            file.write_all(&bytes).map_err(disk)?;
            hash.update(&bytes);
            progress(done);
        }
        file.flush().map_err(disk)?;
    }
    let found: String = hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect();
    if found != sha256 {
        let _ = fs::remove_file(&part);
        return Err(Broken::Other("The downloaded file isn’t the expected one, so it was deleted. Try again.".into()));
    }
    fs::rename(&part, to).map_err(disk)
}

/// Unpacks beside its final place first, so a half-unpacked engine is never used.
pub fn unpack(archive: &Path, into: &Path, name: &str) -> Result<(), String> {
    let failed = |e: String| format!("Couldn’t unpack the engine: {e}");
    let temporary = into.join(format!("{name}.unpacking"));
    let _ = fs::remove_dir_all(&temporary);
    let mut zip = zip::ZipArchive::new(File::open(archive).map_err(|e| failed(e.to_string()))?).map_err(|e| failed(e.to_string()))?;
    zip.extract(&temporary).map_err(|e| failed(e.to_string()))?;
    drop(zip);
    let target = into.join(name);
    let _ = fs::remove_dir_all(&target);
    // The archive holds one folder with the release's name.
    let inner = temporary.join(name);
    let from = if inner.is_dir() { &inner } else { &temporary };
    fs::rename(from, &target).map_err(|e| failed(e.to_string()))?;
    let _ = fs::remove_dir_all(&temporary);
    let _ = fs::remove_file(archive);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::net::{TcpListener, TcpStream};

    /// Answers like a download server. `serve` gets each connection and the byte it was asked to start at.
    fn server(serve: impl Fn(&mut TcpStream, usize) + Send + 'static) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/file", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for connection in listener.incoming() {
                let mut connection = connection.unwrap();
                let lines = BufReader::new(connection.try_clone().unwrap()).lines().map_while(Result::ok);
                let head: Vec<String> = lines.take_while(|line| !line.is_empty()).collect();
                let range = head.iter().find_map(|line| line.to_lowercase().strip_prefix("range: bytes=").map(str::to_owned));
                serve(&mut connection, range.map_or(0, |range| range.trim_end_matches('-').parse().unwrap()));
            }
        });
        url
    }

    const HURRY: Patience = Patience {
        stalled: Duration::from_millis(300),
        waits: &[Duration::from_millis(50), Duration::from_millis(100), Duration::from_millis(200), Duration::from_millis(400)],
    };

    fn fetch(url: &str, name: &str, content: &[u8]) -> Result<Vec<u8>, String> {
        let to = std::env::temp_dir().join(format!("glossa-fetch-{}-{name}", std::process::id()));
        let sha256: String = Sha256::digest(content).iter().map(|byte| format!("{byte:02x}")).collect();
        let done = tauri::async_runtime::block_on(fetch_with(&HURRY, url, &sha256, limit(content.len() as u64), &to, &AtomicBool::new(false), |_| {}));
        let file = fs::read(&to);
        let _ = fs::remove_file(&to);
        let _ = fs::remove_file(to.with_extension("part"));
        done.map(|()| file.unwrap())
    }

    #[test]
    fn a_download_that_is_far_too_big_is_cut_off() {
        let url = server(|connection, _| {
            use std::io::Write;
            let _ = connection.write_all(b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n");
            // Never ends by itself.
            while connection.write_all(&[0; 65_536]).is_ok() {}
        });
        assert!(fetch(&url, "endless", b"small").unwrap_err().contains("far bigger"));
    }

    #[test]
    fn a_silent_download_goes_on_where_it_stopped() {
        let content: Vec<u8> = (0..50_000u32).map(|i| i as u8).collect();
        let whole = content.clone();
        // Each connection brings a fifth of the file and then nothing more, without closing.
        let url = server(move |connection, from| {
            let status = if from > 0 { "206 Partial Content" } else { "200 OK" };
            write!(connection, "HTTP/1.1 {status}\r\nContent-Length: {}\r\n\r\n", whole.len() - from).unwrap();
            connection.write_all(&whole[from..whole.len().min(from + 10_000)]).unwrap();
            std::mem::forget(connection.try_clone().unwrap());
        });
        assert_eq!(fetch(&url, "silent", &content).unwrap(), content);
    }

    #[test]
    fn a_download_that_brings_nothing_fails() {
        let url = server(|connection, _| std::mem::forget(connection.try_clone().unwrap()));
        assert!(fetch(&url, "nothing", b"some file").unwrap_err().contains("couldn’t reach 127.0.0.1"));
    }

    #[test]
    fn a_short_dropout_passes_unnoticed() {
        let address = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        // Nobody answers there at first.
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(200));
            let (mut connection, _) = TcpListener::bind(address).unwrap().accept().unwrap();
            let _ = BufReader::new(connection.try_clone().unwrap()).lines().map_while(Result::ok).take_while(|line| !line.is_empty()).count();
            connection.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\nsome file").unwrap();
        });
        assert_eq!(fetch(&format!("http://{address}/file"), "dropout", b"some file").unwrap(), b"some file");
    }

    #[test]
    fn a_missing_file_is_asked_for_once() {
        let asked = std::sync::Arc::new(std::sync::atomic::AtomicU32::new(0));
        let count = asked.clone();
        let url = server(move |connection, _| {
            count.fetch_add(1, Ordering::Relaxed);
            connection.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n").unwrap();
        });
        assert!(fetch(&url, "missing", b"some file").unwrap_err().contains("didn’t give out the file (error 404)"));
        assert_eq!(asked.load(Ordering::Relaxed), 1);
    }
}
