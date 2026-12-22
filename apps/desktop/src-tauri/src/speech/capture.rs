//! The PC's sound, through Windows' own loopback capture (WASAPI). Nothing is recorded or saved.

use super::audio::{Chunk, Downsampler, CAPTURE_RATE, RATE};
use super::now_ms;
use serde::Deserialize;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use wasapi::{AudioClient, Direction, SampleType, StreamMode, WaveFormat};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// Every app except Glossa, so its own Listen voice isn't transcribed. Needs Windows 11 or a late Windows 10.
    Apps,
    /// Everything the default output device plays, for apps that the first way hears as silence.
    Device,
}

/// Sent on in pieces of this many 16 kHz samples (80 ms).
const PIECE: usize = RATE * 80 / 1000;
const WAIT_MS: u32 = 100;

fn open(source: Source) -> Result<AudioClient, String> {
    let format = WaveFormat::new(32, 32, SampleType::Float, CAPTURE_RATE, 2, None);
    let mut client = match source {
        // `false`: everything but this process and the ones it started (WebView2, which plays the voice).
        Source::Apps => AudioClient::new_application_loopback_client(std::process::id(), false),
        // Follows the default device when the viewer switches to headphones.
        Source::Device => AudioClient::new_default_device_client(Direction::Render),
    }
    .map_err(|e| e.to_string())?;
    let mode = StreamMode::EventsShared { autoconvert: true, buffer_duration_hns: 200_000 };
    client.initialize_client(&format, Direction::Capture, mode, None).map_err(|e| e.to_string())?;
    Ok(client)
}

/// Captures until `stop` is set or the receiver is gone. `ready` hears which source works.
pub fn run(source: Source, stop: &AtomicBool, chunks: &Sender<Chunk>, ready: impl FnOnce(Source)) -> Result<(), String> {
    let _ = wasapi::initialize_mta();
    let (client, source) = match open(source) {
        Ok(client) => (client, source),
        // An older Windows 10 can't leave one app out.
        Err(_) if source == Source::Apps => (open(Source::Device)?, Source::Device),
        Err(error) => return Err(error),
    };
    let event = client.set_get_eventhandle().map_err(|e| e.to_string())?;
    let capture = client.get_audiocaptureclient().map_err(|e| e.to_string())?;
    client.start_stream().map_err(|e| e.to_string())?;
    ready(source);

    let mut bytes = VecDeque::new();
    let mut down = Downsampler::new();
    let mut waiting: Vec<f32> = Vec::new();
    while !stop.load(Ordering::Relaxed) {
        // A timeout only means that nothing plays.
        let _ = event.wait_for_event(WAIT_MS);
        while capture.get_next_packet_size().map_err(|e| e.to_string())?.unwrap_or(0) > 0 {
            let info = capture.read_from_device_to_deque(&mut bytes).map_err(|e| e.to_string())?;
            if info.flags.silent {
                bytes.iter_mut().for_each(|byte| *byte = 0);
            }
            let stereo: Vec<f32> = bytes.make_contiguous().chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
            bytes.clear();
            waiting.extend(down.push(&stereo));
        }
        if waiting.len() >= PIECE {
            let samples = std::mem::take(&mut waiting);
            let at = now_ms() - (samples.len() * 1000 / RATE) as i64;
            if chunks.send(Chunk { at, samples }).is_err() {
                break;
            }
        }
    }
    let _ = client.stop_stream();
    Ok(())
}
