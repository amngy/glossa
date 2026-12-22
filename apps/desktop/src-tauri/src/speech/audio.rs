//! Turns captured sound into what the speech engine takes, and decides what to feed it.

use super::engine::{Heard, Recognizer, Stream};

/// What the engine takes: 16 kHz, mono.
pub const RATE: usize = 16_000;
/// What is asked of Windows: 48 kHz stereo, a whole multiple of `RATE`.
pub const CAPTURE_RATE: usize = 48_000;
const FACTOR: usize = CAPTURE_RATE / RATE;
const TAPS: usize = 48;

/// 48 kHz stereo to 16 kHz mono, with a windowed-sinc low-pass so sounds above 8 kHz don't fold into speech.
pub struct Downsampler {
    taps: [f32; TAPS],
    /// The last `TAPS - 1` mono samples of the previous call, then this call's.
    buffer: Vec<f32>,
}

impl Downsampler {
    pub fn new() -> Self {
        // A little under the 8 kHz limit, for the filter's slope.
        let cutoff = 7_200.0 / CAPTURE_RATE as f64;
        let middle = (TAPS - 1) as f64 / 2.0;
        let raw: [f64; TAPS] = std::array::from_fn(|i| {
            let x = i as f64 - middle;
            let angle = 2.0 * std::f64::consts::PI * cutoff * x;
            let sinc = if x == 0.0 { 1.0 } else { angle.sin() / angle };
            let window = 0.54 - 0.46 * (2.0 * std::f64::consts::PI * i as f64 / (TAPS - 1) as f64).cos();
            sinc * window
        });
        let sum: f64 = raw.iter().sum();
        Self { taps: raw.map(|tap| (tap / sum) as f32), buffer: vec![0.0; TAPS - 1] }
    }

    pub fn push(&mut self, stereo: &[f32]) -> Vec<f32> {
        self.buffer.extend(stereo.chunks_exact(2).map(|pair| (pair[0] + pair[1]) / 2.0));
        let mut out = Vec::with_capacity(stereo.len() / 2 / FACTOR + 1);
        let mut at = 0;
        while at + TAPS <= self.buffer.len() {
            out.push(self.buffer[at..at + TAPS].iter().zip(&self.taps).map(|(sample, tap)| sample * tap).sum());
            at += FACTOR;
        }
        self.buffer.drain(..at);
        out
    }
}

/// A piece of captured sound, and the wall-clock time (ms) of its first sample.
pub struct Chunk {
    pub at: i64,
    pub samples: Vec<f32>,
}

/// Quieter than this is digital silence: nothing plays.
const SILENCE: f32 = 1e-4;
/// After this much silence the engine rests until something plays again. Longer than its own pause between lines.
const REST_MS: i64 = 3_000;
/// Windows may send nothing while nothing plays; a hole longer than this is filled with silence.
const HOLE_MS: i64 = 200;
/// Further behind than this, the engine can't keep up and the waiting sound is skipped.
const BEHIND_MS: i64 = 8_000;

#[derive(Debug, PartialEq)]
pub enum Said {
    /// The current guess at the line being spoken; empty if it ended without text.
    Partial(String),
    /// A finished line, in wall-clock milliseconds.
    Line { start: i64, end: i64, text: String },
    /// Sound was skipped because recognition is too slow.
    Skipped,
}

struct Open {
    stream: Box<dyn Stream>,
    started: i64,
    pushed: usize,
    quiet_ms: i64,
}

impl Open {
    fn end(&self) -> i64 {
        self.started + ms(self.pushed)
    }

    fn say(&self, heard: Vec<Heard>) -> impl Iterator<Item = Said> {
        let started = self.started;
        heard.into_iter().map(move |item| match item {
            Heard::Partial(text) => Said::Partial(text),
            Heard::Final { start, end, text } => {
                let start = started + (start * 1000.0) as i64;
                // The overlay drops lines without a length.
                Said::Line { start, end: (started + (end * 1000.0) as i64).max(start + 200), text }
            }
        })
    }
}

fn ms(samples: usize) -> i64 {
    (samples * 1000 / RATE) as i64
}

/// Feeds the engine while something plays and lets it rest otherwise, so an idle PC costs nothing. Each
/// stretch of sound is its own stream, which also keeps line times tied to the clock.
pub struct Feeder<'a> {
    engine: &'a dyn Recognizer,
    language: String,
    open: Option<Open>,
}

impl<'a> Feeder<'a> {
    pub fn new(engine: &'a dyn Recognizer, language: String) -> Self {
        Self { engine, language, open: None }
    }

    pub fn push(&mut self, chunk: &Chunk, now: i64) -> Result<Vec<Said>, String> {
        if now - chunk.at > BEHIND_MS {
            let mut said = self.finish()?;
            said.push(Said::Skipped);
            return Ok(said);
        }
        let mut said = Vec::new();
        let silent = chunk.samples.iter().all(|sample| sample.abs() < SILENCE);
        if self.open.is_none() {
            if silent {
                return Ok(said);
            }
            self.open = Some(Open { stream: self.engine.open(&self.language)?, started: chunk.at, pushed: 0, quiet_ms: 0 });
        }
        said.extend(self.fill_until(chunk.at)?);
        if silent {
            said.extend(self.feed(&chunk.samples, true)?);
        } else if self.open.is_some() {
            said.extend(self.feed(&chunk.samples, false)?);
        } else {
            // The hole before it was long enough to end the stream.
            said.extend(self.push(chunk, now)?);
        }
        Ok(said)
    }

    /// Nothing was captured for a while: the engine needs the silence to end its line.
    pub fn idle(&mut self, now: i64) -> Result<Vec<Said>, String> {
        self.fill_until(now)
    }

    fn fill_until(&mut self, until: i64) -> Result<Vec<Said>, String> {
        let Some(hole) = self.open.as_ref().map(|open| until - open.end()) else { return Ok(Vec::new()) };
        if hole <= HOLE_MS {
            return Ok(Vec::new());
        }
        self.feed(&vec![0.0; hole.min(REST_MS) as usize * RATE / 1000], true)
    }

    fn feed(&mut self, samples: &[f32], silent: bool) -> Result<Vec<Said>, String> {
        let Some(open) = self.open.as_mut() else { return Ok(Vec::new()) };
        let heard = open.stream.push(samples)?;
        open.pushed += samples.len();
        open.quiet_ms = if silent { open.quiet_ms + ms(samples.len()) } else { 0 };
        let rest = open.quiet_ms >= REST_MS;
        let mut said: Vec<Said> = open.say(heard).collect();
        if rest {
            said.extend(self.finish()?);
        }
        Ok(said)
    }

    /// Ends the stream and returns its last lines.
    pub fn finish(&mut self) -> Result<Vec<Said>, String> {
        let Some(mut open) = self.open.take() else { return Ok(Vec::new()) };
        let heard = open.stream.finish()?;
        Ok(open.say(heard).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    /// Says "word" once per stream, at its first second, and records what it was given.
    struct Fake(Arc<Mutex<Vec<usize>>>);
    struct FakeStream(Arc<Mutex<Vec<usize>>>, usize);

    impl Recognizer for Fake {
        fn open(&self, _language: &str) -> Result<Box<dyn Stream>, String> {
            let mut streams = self.0.lock().unwrap();
            streams.push(0);
            Ok(Box::new(FakeStream(self.0.clone(), streams.len() - 1)))
        }
    }

    impl Stream for FakeStream {
        fn push(&mut self, samples: &[f32]) -> Result<Vec<Heard>, String> {
            self.0.lock().unwrap()[self.1] += samples.len();
            Ok(Vec::new())
        }
        fn finish(&mut self) -> Result<Vec<Heard>, String> {
            Ok(vec![Heard::Final { start: 0.5, end: 1.0, text: "word".into() }])
        }
    }

    fn tone(at: i64, millis: usize) -> Chunk {
        Chunk { at, samples: vec![0.1; millis * 16] }
    }

    #[test]
    fn downsampler_keeps_speech_and_drops_what_would_fold() {
        let level = |hz: f32| {
            let stereo: Vec<f32> = (0..48_000)
                .flat_map(|i| {
                    let v = (2.0 * std::f32::consts::PI * hz * i as f32 / 48_000.0).sin();
                    [v, v]
                })
                .collect();
            let mut down = Downsampler::new();
            // In uneven pieces, as Windows sends them.
            let out: Vec<f32> = stereo.chunks(958).flat_map(|piece| down.push(piece)).collect();
            assert!((out.len() as i64 - 16_000).abs() < 20, "{}", out.len());
            (out[100..].iter().map(|v| v * v).sum::<f32>() / (out.len() - 100) as f32).sqrt() * 2f32.sqrt()
        };
        assert!((level(1_000.0) - 1.0).abs() < 0.02);
        assert!(level(12_000.0) < 0.02);
    }

    #[test]
    fn silence_never_wakes_the_engine_and_long_silence_rests_it() {
        let streams = Arc::new(Mutex::new(Vec::new()));
        let engine = Fake(streams.clone());
        let mut feeder = Feeder::new(&engine, "ja".into());
        feeder.push(&Chunk { at: 0, samples: vec![0.0; 1600] }, 100).unwrap();
        assert!(streams.lock().unwrap().is_empty());

        assert!(feeder.push(&tone(10_000, 1000), 11_000).unwrap().is_empty());
        assert!(feeder.idle(11_100).unwrap().is_empty());
        assert!(feeder.idle(12_500).unwrap().is_empty());
        // Line times are the stream's start on the clock plus the engine's.
        assert_eq!(feeder.idle(14_100).unwrap(), vec![Said::Line { start: 10_500, end: 11_000, text: "word".into() }]);
        assert!(feeder.idle(20_000).unwrap().is_empty());
        assert_eq!(*streams.lock().unwrap(), vec![65_600]);
    }

    #[test]
    fn a_long_hole_starts_a_new_stream() {
        let streams = Arc::new(Mutex::new(Vec::new()));
        let engine = Fake(streams.clone());
        let mut feeder = Feeder::new(&engine, "ja".into());
        feeder.push(&tone(0, 500), 500).unwrap();
        let said = feeder.push(&tone(60_000, 500), 60_500).unwrap();
        assert_eq!(said, vec![Said::Line { start: 500, end: 1000, text: "word".into() }]);
        assert_eq!(streams.lock().unwrap().len(), 2);
        assert_eq!(feeder.finish().unwrap(), vec![Said::Line { start: 60_500, end: 61_000, text: "word".into() }]);
    }

    #[test]
    fn skips_sound_when_the_engine_is_too_slow() {
        let engine = Fake(Arc::default());
        let mut feeder = Feeder::new(&engine, "ja".into());
        feeder.push(&tone(0, 500), 500).unwrap();
        assert_eq!(feeder.push(&tone(500, 500), 9_000).unwrap().last(), Some(&Said::Skipped));
    }
}
