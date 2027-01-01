//! Takes most of the music out of the sound before it's recognised, for viewers who turn that on: DPDFNet-8
//! (Ceva, Apache-2.0), a small noise remover that runs on the processor. It lowers singing less than
//! instruments, and lyrics in the speaker's pauses still get through (#136 has the measurements).

use super::audio::{Chunk, RATE, SILENCE};
use glossa_network::{Network, Tensor};
use std::collections::VecDeque;
use std::f32::consts::PI;
use std::path::Path;

/// What the model takes: 20 ms of sound every 10 ms, as a spectrum.
const HOP: usize = 160;
const WINDOW: usize = 2 * HOP;
const BINS: usize = HOP + 1;
/// The model answers this many hops late; it hears that much of what follows.
const LATE: usize = 4;
/// How far the sound that comes out lags behind: the model, the overlap of its windows and a hop still filling up.
const LAG: usize = (LATE + 2) * HOP;
/// Its memory, which starts with what it expects of each band's loudness.
const STATE: usize = 66_928;
const LOUDNESS: [(usize, f32, f32); 2] = [(32, -60.0, -90.0), (96, 1e-3, 1e-4)];

/// This much of the sound stays as it was. Without it, quiet music costs more words than it would uncleaned:
/// 20.0 % wrong under a song 5 dB below the speech, against 17.1 % untouched and 16.4 % with it.
const KEEP: f32 = 0.25;

/// A gap in the sound longer than this starts anew.
const HOLE_MS: i64 = 200;
/// Further behind than this, the sound goes on uncleaned until the PC has caught up.
const BEHIND_MS: i64 = 2_000;

type Spectrum = [[f32; 2]; BINS];

/// Removes noise from one spectrum after the other.
pub trait Enhance: Send {
    fn frame(&mut self, spectrum: &Spectrum) -> Result<Spectrum, String>;
    fn reset(&mut self);
}

struct Model {
    network: Network,
    state: Tensor,
}

fn first_state() -> Tensor {
    let mut state = Vec::with_capacity(STATE);
    for (bands, from, to) in LOUDNESS {
        state.extend((0..bands).map(|band| from + (to - from) * band as f32 / (bands - 1) as f32));
    }
    state.resize(STATE, 0.0);
    Tensor::new(vec![STATE], state)
}

fn as_input(spectrum: &Spectrum) -> Tensor {
    Tensor::new(vec![1, 1, BINS, 2], spectrum.as_flattened().to_vec())
}

impl Enhance for Model {
    fn frame(&mut self, spectrum: &Spectrum) -> Result<Spectrum, String> {
        let mut out = self.network.run(vec![as_input(spectrum), self.state.clone()])?;
        self.state = out.pop().ok_or("no state")?;
        let mut cleaned = [[0.0; 2]; BINS];
        cleaned.as_flattened_mut().copy_from_slice(out[0].floats()?);
        Ok(cleaned)
    }

    fn reset(&mut self) {
        self.state = first_state();
    }
}

pub fn load(model: &Path) -> Result<Cleaner, String> {
    let file = std::fs::read(model).map_err(|e| e.to_string())?;
    let network = Network::new(&file, &[as_input(&[[0.0; 2]; BINS]), first_state()])?;
    Ok(Cleaner::new(Box::new(Model { network, state: first_state() })))
}

pub struct Cleaner {
    enhance: Box<dyn Enhance>,
    window: [f32; WINDOW],
    /// cos and sin of each step of the circle, for the Fourier transform.
    circle: [[f32; 2]; WINDOW],
    /// The last window of sound that came in, and the one being put together from what the model returned.
    heard: [f32; WINDOW],
    said: [f32; WINDOW],
    waiting: Vec<f32>,
    cleaned: VecDeque<f32>,
    original: VecDeque<f32>,
    /// When the next chunk should start.
    next: i64,
    /// Samples of silence since the last sound.
    quiet: usize,
    failed: bool,
}

impl Cleaner {
    fn new(enhance: Box<dyn Enhance>) -> Self {
        let mut cleaner = Self {
            enhance,
            window: std::array::from_fn(|i| {
                let slope = (PI * (i as f32 + 0.5) / WINDOW as f32).sin();
                (PI / 2.0 * slope * slope).sin()
            }),
            circle: std::array::from_fn(|i| {
                let angle = 2.0 * PI * i as f32 / WINDOW as f32;
                [angle.cos(), angle.sin()]
            }),
            heard: [0.0; WINDOW],
            said: [0.0; WINDOW],
            waiting: Vec::new(),
            cleaned: VecDeque::new(),
            original: VecDeque::new(),
            next: 0,
            quiet: 0,
            failed: false,
        };
        cleaner.reset();
        cleaner
    }

    fn reset(&mut self) {
        self.enhance.reset();
        self.heard = [0.0; WINDOW];
        self.said = [0.0; WINDOW];
        self.waiting.clear();
        // Silence in front, so that each chunk gives one of the same length.
        self.cleaned = VecDeque::from(vec![0.0; HOP]);
        self.original = VecDeque::from(vec![0.0; LAG]);
    }

    /// Returns as much sound as it's given, `LAG` older. Silence stays silent, which the feeder counts on.
    pub fn push(&mut self, chunk: Chunk, now: i64) -> Chunk {
        let millis = |samples: usize| (samples * 1000 / RATE) as i64;
        let behind = now - chunk.at > BEHIND_MS;
        let silent = chunk.samples.iter().all(|sample| sample.abs() < SILENCE);
        self.quiet = if silent { self.quiet + chunk.samples.len() } else { 0 };
        if (chunk.at - self.next).abs() > HOLE_MS {
            self.reset();
        }
        self.next = chunk.at + millis(chunk.samples.len());
        // Nothing plays, so there's nothing to do.
        if self.failed || behind || self.quiet > RATE {
            // The sound before this doesn't belong to what comes next.
            self.next = 0;
            return chunk;
        }

        self.waiting.extend(&chunk.samples);
        self.original.extend(&chunk.samples);
        let waiting = std::mem::take(&mut self.waiting);
        let mut hops = waiting.chunks_exact(HOP);
        for hop in &mut hops {
            if let Err(error) = self.hop(hop) {
                eprintln!("The sound isn't cleaned any more: {error}");
                self.failed = true;
                return chunk;
            }
        }
        self.waiting = hops.remainder().to_vec();

        let original: Vec<f32> = self.original.drain(..chunk.samples.len()).collect();
        let mixed: Vec<f32> = self.cleaned.drain(..original.len()).zip(&original).map(|(cleaned, original)| cleaned * (1.0 - KEEP) + original * KEEP).collect();
        let audible = mixed.iter().any(|sample| sample.abs() >= SILENCE) && original.iter().any(|sample| sample.abs() >= SILENCE);
        Chunk { at: chunk.at - millis(LAG), samples: if audible { mixed } else { original } }
    }

    fn hop(&mut self, hop: &[f32]) -> Result<(), String> {
        self.heard.copy_within(HOP.., 0);
        self.heard[HOP..].copy_from_slice(hop);
        let shaped: [f32; WINDOW] = std::array::from_fn(|i| self.heard[i] * self.window[i]);
        let spectrum: Spectrum = std::array::from_fn(|bin| {
            let mut sum = [0.0; 2];
            let mut at = 0;
            for sample in shaped {
                sum[0] += sample * self.circle[at][0];
                sum[1] -= sample * self.circle[at][1];
                at = (at + bin) % WINDOW;
            }
            sum
        });
        let cleaned = self.enhance.frame(&spectrum)?;
        self.said.copy_within(HOP.., 0);
        self.said[HOP..].fill(0.0);
        for i in 0..WINDOW {
            let mut sum = 0.0;
            let mut at = 0;
            for (bin, [real, imaginary]) in cleaned.iter().enumerate() {
                // The bins between the first and the last stand for two.
                let weight = if bin == 0 || bin == BINS - 1 { 1.0 } else { 2.0 };
                sum += weight * (real * self.circle[at][0] - imaginary * self.circle[at][1]);
                at = (at + i) % WINDOW;
            }
            self.said[i] += sum / WINDOW as f32 * self.window[i];
        }
        self.cleaned.extend(&self.said[..HOP]);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Changes nothing, but answers as late as the model.
    #[derive(Default)]
    struct Same(VecDeque<Spectrum>);

    impl Enhance for Same {
        fn frame(&mut self, spectrum: &Spectrum) -> Result<Spectrum, String> {
            self.0.push_back(*spectrum);
            Ok(self.0.pop_front().unwrap())
        }
        fn reset(&mut self) {
            self.0 = VecDeque::from(vec![[[0.0; 2]; BINS]; LATE]);
        }
    }

    fn sound(from: usize, samples: usize) -> Vec<f32> {
        (from..from + samples).map(|i| (i as f32 * 0.05).sin() * 0.3 + (i as f32 * 0.71).sin() * 0.1).collect()
    }

    #[test]
    fn the_sound_stays_whole_and_its_time_right() {
        let mut cleaner = Cleaner::new(Box::new(Same::default()));
        let mut out = Vec::new();
        let mut from = 0;
        // In uneven pieces, as Windows sends them.
        for size in [1280, 1333, 1601, 1280, 2000, 1499].repeat(4) {
            let at = 10_000 + (from * 1000 / RATE) as i64;
            let chunk = cleaner.push(Chunk { at, samples: sound(from, size) }, at + 100);
            assert_eq!(chunk.samples.len(), size);
            assert_eq!(chunk.at, at - 60);
            out.extend(chunk.samples);
            from += size;
        }
        assert!(out[..LAG].iter().all(|sample| sample.abs() < 1e-5));
        // The first windows have nothing before them to overlap with.
        for (i, (out, sound)) in out[LAG..].iter().zip(sound(0, from)).enumerate().skip(HOP) {
            assert!((out - sound).abs() < 1e-3, "{i}: {out} {sound}");
        }
    }

    #[test]
    fn silence_stays_silent_and_quiet_sound_doesnt_become_silence() {
        let mut cleaner = Cleaner::new(Box::new(Same::default()));
        let mut at = 0;
        let mut push = |samples: Vec<f32>| {
            let length = (samples.len() * 1000 / RATE) as i64;
            let chunk = cleaner.push(Chunk { at, samples }, at + 100);
            at += length;
            chunk
        };
        push(sound(0, 1600));
        push(vec![0.0; 1600]);
        for _ in 0..20 {
            assert!(push(vec![0.0; 1600]).samples.iter().all(|sample| sample.abs() < SILENCE));
        }
        push(vec![2e-4; 1600]);
        assert!(push(vec![2e-4; 1600]).samples.iter().any(|sample| sample.abs() >= SILENCE));
    }

    #[test]
    fn a_slow_pc_gets_the_sound_as_it_is() {
        let mut cleaner = Cleaner::new(Box::new(Same::default()));
        let chunk = cleaner.push(Chunk { at: 0, samples: sound(0, 1280) }, 5_000);
        assert_eq!((chunk.at, chunk.samples), (0, sound(0, 1280)));
    }

    /// Cleans WAV files (16 kHz mono, 16 bit; `GLOSSA_TEST_WAVS`, separated by `;`). The model goes to
    /// `GLOSSA_TEST_DIR` if it isn't there yet, and each result next to the file as `<name>.cleaned.wav`.
    #[test]
    #[ignore = "downloads about 15 MB"]
    fn cleans_a_recording() {
        let files = super::super::setup::Files(std::env::var("GLOSSA_TEST_DIR").unwrap().into());
        std::fs::create_dir_all(&files.0).unwrap();
        tauri::async_runtime::block_on(files.fetch(super::super::setup::Part::Cleaner, &super::super::setup::Graphics::None, &std::sync::atomic::AtomicBool::new(false), |_, _| {})).unwrap();
        for path in std::env::var("GLOSSA_TEST_WAVS").unwrap().split(';') {
            clean_file(&files.cleaner(), path);
        }
    }

    fn clean_file(model: &Path, path: &str) {
        let started = std::time::Instant::now();
        let mut cleaner = load(model).unwrap();
        println!("loaded in {:?}", started.elapsed());
        let wav = std::fs::read(path).unwrap();
        let data = wav.windows(4).position(|w| w == b"data").unwrap() + 8;
        let sound: Vec<f32> = wav[data..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();
        let started = std::time::Instant::now();
        let mut out = wav[..data].to_vec();
        for (i, piece) in sound.chunks(1280).enumerate() {
            let at = 1_000 + i as i64 * 80;
            let chunk = cleaner.push(Chunk { at, samples: piece.to_vec() }, at + 80);
            out.extend(chunk.samples.iter().flat_map(|sample| ((sample * 32767.0) as i16).to_le_bytes()));
        }
        println!("{:.2} of real time", started.elapsed().as_secs_f32() / (sound.len() as f32 / RATE as f32));
        assert!(!cleaner.failed);
        std::fs::write(path.replace(".wav", ".cleaned.wav"), out).unwrap();
    }
}
