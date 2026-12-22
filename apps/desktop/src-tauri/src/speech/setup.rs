//! Fetches the speech engine and its model once, when the viewer asks for it in Settings. The files are the
//! ones apps/companion/install-windows.ps1 uses, pinned and checked by SHA-256.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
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

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    /// Works on any PC.
    Cpu,
    /// NVIDIA graphics cards.
    Cuda,
}

impl Engine {
    fn name(self) -> &'static str {
        match self {
            Engine::Cpu => "nemo-speech-0.2.0-windows-x86_64-cpu",
            Engine::Cuda => "nemo-speech-0.2.0-windows-x86_64-cuda",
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
    fn missing(&self, nvidia: bool) -> (Vec<Engine>, bool) {
        let engines = if nvidia { &[Engine::Cpu, Engine::Cuda][..] } else { &[Engine::Cpu][..] };
        (engines.iter().copied().filter(|engine| !self.library(*engine).is_file()).collect(), !self.model().is_file())
    }

    /// What is still to download, in bytes. 0 when everything is here.
    pub fn missing_bytes(&self, nvidia: bool) -> u64 {
        let (engines, model) = self.missing(nvidia);
        engines.iter().map(|engine| engine.download().bytes).sum::<u64>() + if model { MODEL.bytes } else { 0 }
    }

    /// Downloads what's missing. `progress` hears the bytes done and the total.
    pub async fn fetch(&self, nvidia: bool, cancel: &AtomicBool, progress: impl Fn(u64, u64)) -> Result<(), String> {
        fs::create_dir_all(&self.0).map_err(|e| format!("Couldn’t create {}: {e}", self.0.display()))?;
        let total = self.missing_bytes(nvidia);
        let (engines, model) = self.missing(nvidia);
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

/// Whether an NVIDIA driver is installed.
pub fn has_nvidia() -> bool {
    std::env::var_os("SystemRoot").is_some_and(|root| Path::new(&root).join("System32").join("nvcuda.dll").is_file())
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
