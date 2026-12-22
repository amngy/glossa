//! Fetches the speech engine and its model once, when the viewer asks for it in Settings. The files are the
//! ones apps/companion/install-windows.ps1 uses, pinned and checked by SHA-256.

use super::punctuate::Punctuation;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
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

/// The punctuation model, which the viewer can add (punctuate.rs), its word list and the program that runs it:
/// ONNX Runtime, from the Python package, as its own release is five times the size.
const PUNCTUATION_MODEL: (&str, Download) = (
    "xlm-roberta-punctuation.onnx",
    Download {
        url: "https://huggingface.co/1-800-BAD-CODE/xlm-roberta_punctuation_fullstop_truecase/resolve/d1769a597ce8dfaa070d436bc67d4ee761f58884/model.onnx",
        sha256: "c43ca686dabc237c3b06be834b9423c07580fef7e2b1a6c09976f7d60caa5d89",
        bytes: 1_112_481_438,
    },
);
const PUNCTUATION_WORDS: (&str, Download) = (
    "xlm-roberta-punctuation.model",
    Download {
        url: "https://huggingface.co/1-800-BAD-CODE/xlm-roberta_punctuation_fullstop_truecase/resolve/d1769a597ce8dfaa070d436bc67d4ee761f58884/sp.model",
        sha256: "7f944d0be93b275f62e1913fd409f378ddbba108e57fe4a9cb47e8c047f6bef1",
        bytes: 5_069_059,
    },
);
const RUNTIME: (&str, Download) = (
    "onnxruntime-1.31.1",
    Download {
        url: "https://files.pythonhosted.org/packages/45/b2/793b4051d8dc6acb379ead9b72050f0ffa283ca49a6904add2e218b83e2e/onnxruntime-1.31.1-cp312-cp312-win_amd64.whl",
        sha256: "ae8a9a351efda685cc59a66226cdefaa37a126c1d66872ca23a2de9425326130",
        bytes: 14_888_466,
    },
);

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

    fn runtime(&self) -> PathBuf {
        self.0.join(RUNTIME.0).join("onnxruntime").join("capi").join("onnxruntime.dll")
    }

    /// The bytes still to download for punctuation. 0 when it's ready.
    pub fn punctuation_missing(&self) -> u64 {
        [(self.0.join(PUNCTUATION_MODEL.0), PUNCTUATION_MODEL.1.bytes), (self.0.join(PUNCTUATION_WORDS.0), PUNCTUATION_WORDS.1.bytes), (self.runtime(), RUNTIME.1.bytes)]
            .iter()
            .filter(|(file, _)| !file.is_file())
            .map(|(_, bytes)| bytes)
            .sum()
    }

    pub async fn fetch_punctuation(&self, cancel: &AtomicBool, progress: impl Fn(u64, u64)) -> Result<(), String> {
        fs::create_dir_all(&self.0).map_err(|e| format!("Couldn’t create {}: {e}", self.0.display()))?;
        let total = self.punctuation_missing();
        let mut before = 0;
        if !self.runtime().is_file() {
            let archive = self.0.join(format!("{}.zip", RUNTIME.0));
            fetch_file(&RUNTIME.1, &archive, cancel, |done| progress(done, total)).await?;
            unpack(&archive, &self.0, RUNTIME.0)?;
            before += RUNTIME.1.bytes;
        }
        for (name, download) in [PUNCTUATION_WORDS, PUNCTUATION_MODEL] {
            let file = self.0.join(name);
            if !file.is_file() {
                fetch_file(&download, &file, cancel, |done| progress(before + done, total)).await?;
                before += download.bytes;
            }
        }
        Ok(())
    }

    pub fn punctuation(&self) -> Result<Punctuation, String> {
        Punctuation::load(&self.runtime(), &self.0.join(PUNCTUATION_MODEL.0), &self.0.join(PUNCTUATION_WORDS.0))
    }

    /// Deletes the punctuation model. The program that ran it may still be loaded, and is small.
    pub fn delete_punctuation(&self) -> Result<(), String> {
        for name in [PUNCTUATION_MODEL.0, PUNCTUATION_WORDS.0] {
            match fs::remove_file(self.0.join(name)) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(format!("Couldn’t delete the punctuation model: {e}")),
                _ => {}
            }
        }
        Ok(())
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
            fetch_file(&download, &archive, cancel, |done| progress(before + done, total)).await?;
            unpack(&archive, &self.0, engine.name())?;
            if !self.library(engine).is_file() {
                return Err("The speech engine’s archive doesn’t hold what Glossa expects.".into());
            }
            before += download.bytes;
        }
        if model {
            fetch_file(&MODEL, &self.model(), cancel, |done| progress(before + done, total)).await?;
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
/// was interrupted goes on where it stopped.
async fn fetch_file(download: &Download, to: &Path, cancel: &AtomicBool, progress: impl Fn(u64)) -> Result<(), String> {
    let offline = |e: reqwest::Error| format!("The download failed: {e}. Try again to go on where it stopped.");
    let disk = |e: std::io::Error| format!("Couldn’t save the download: {e}");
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
    let mut request = reqwest::Client::new().get(download.url);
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
                return Err("The download was stopped. Start it again to go on.".into());
            }
            file.write_all(&bytes).map_err(disk)?;
            hash.update(&bytes);
            done += bytes.len() as u64;
            progress(done);
        }
        file.flush().map_err(disk)?;
    }
    let found: String = hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect();
    if found != download.sha256 {
        let _ = fs::remove_file(&part);
        return Err("The downloaded file isn’t the expected one, so it was deleted. Try again.".into());
    }
    fs::rename(&part, to).map_err(disk)
}

/// Unpacks beside its final place first, so a half-unpacked engine is never used.
fn unpack(archive: &Path, into: &Path, name: &str) -> Result<(), String> {
    let failed = |e: String| format!("Couldn’t unpack the speech engine: {e}");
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
