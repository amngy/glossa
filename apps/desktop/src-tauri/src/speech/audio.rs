//! Turns captured sound into what the speech engine takes, and decides what to feed it.

use super::engine::{Heard, Recognizer, Stream};
use crate::media::MediaState;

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
pub const SILENCE: f32 = 1e-4;
/// After this much silence the engine rests until something plays again. Longer than its own pause between lines.
const REST_MS: i64 = 3_000;
/// When an app that was playing goes silent, the silence waits this long for word that the app was paused.
const PAUSE_NEWS_MS: i64 = 1_000;
/// Silence between pressing play and the first sound, up to this long, still belongs to the pause.
const RESUME_MS: i64 = 2_000;
/// How often to ask whether something plays.
const ASK_MS: i64 = 250;
/// Windows may send nothing while nothing plays; a hole longer than this is filled with silence.
const HOLE_MS: i64 = 200;
/// Each stream starts with this much silence, in samples: an older version of the model lost the first word
/// of 5 of 7 recordings that began with speech at once, and none after half a second of silence.
const LEAD: usize = RATE / 2;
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
    pushed: usize,
    /// The clock at certain samples of the stream; one more after each pause, whose silence the engine never gets.
    anchors: Vec<(usize, i64)>,
    /// The clock at the end of the sound taken so far, given to the engine or not.
    until: i64,
    quiet_ms: i64,
    /// Silence not given to the engine yet, in samples: the app may turn out to be paused.
    held: usize,
    /// An app was playing during this stream.
    played: bool,
    /// That app is paused: the engine waits in the middle of its line.
    paused: bool,
    /// The clock when the paused app was first seen not to be paused any more.
    resumed: Option<i64>,
}

impl Open {
    fn clock(&self, seconds: f32) -> i64 {
        let sample = (seconds * RATE as f32) as usize;
        let (from, at) = self.anchors.iter().rev().find(|(from, _)| *from <= sample).unwrap_or(&self.anchors[0]);
        at + ms(sample.saturating_sub(*from))
    }

    fn say(&self, heard: Vec<Heard>) -> Vec<Said> {
        let place = |item| match item {
            Heard::Partial(text) => Said::Partial(text),
            Heard::Final { start, end, text } => {
                let start = self.clock(start);
                // The overlay drops lines without a length.
                Said::Line { start, end: self.clock(end).max(start + 200), text }
            }
        };
        heard.into_iter().map(place).collect()
    }

    fn give(&mut self, samples: &[f32]) -> Result<Vec<Said>, String> {
        let heard = self.stream.push(samples)?;
        self.pushed += samples.len();
        Ok(self.say(heard))
    }

    fn rest(&mut self) -> Result<Vec<Said>, String> {
        let heard = self.stream.rest()?;
        Ok(self.say(heard))
    }

    fn give_held(&mut self) -> Result<Vec<Said>, String> {
        let held = std::mem::take(&mut self.held);
        if held == 0 { Ok(Vec::new()) } else { self.give(&vec![0.0; held]) }
    }
}

fn ms(samples: usize) -> i64 {
    (samples * 1000 / RATE) as i64
}

/// Feeds the engine while something plays and lets it rest otherwise, so an idle PC costs nothing. Each
/// stretch of sound is its own stream, except that a paused video goes on where it stopped: the engine would
/// take the silence for the end of the sentence, and start the rest of it without knowing what came before.
pub struct Feeder<'a> {
    engine: &'a dyn Recognizer,
    language: String,
    media: &'a dyn Fn() -> MediaState,
    asked: i64,
    answer: MediaState,
    open: Option<Open>,
}

impl<'a> Feeder<'a> {
    pub fn new(engine: &'a dyn Recognizer, language: String, media: &'a dyn Fn() -> MediaState) -> Self {
        Self { engine, language, media, asked: i64::MIN / 2, answer: MediaState::None, open: None }
    }

    fn media(&mut self, at: i64) -> MediaState {
        if at - self.asked >= ASK_MS {
            self.asked = at;
            self.answer = (self.media)();
        }
        self.answer
    }

    pub fn push(&mut self, chunk: &Chunk, now: i64) -> Result<Vec<Said>, String> {
        if now - chunk.at > BEHIND_MS {
            let mut said = self.finish()?;
            said.push(Said::Skipped);
            return Ok(said);
        }
        let silent = chunk.samples.iter().all(|sample| sample.abs() < SILENCE);
        let mut said = self.fill_until(chunk.at)?;
        if silent {
            said.extend(self.silence(chunk.samples.len())?);
            return Ok(said);
        }
        if self.open.is_none() {
            let mut stream = self.engine.open(&self.language)?;
            stream.push(&[0.0; LEAD])?;
            self.open = Some(Open {
                stream,
                pushed: LEAD,
                anchors: vec![(LEAD, chunk.at)],
                until: chunk.at,
                quiet_ms: 0,
                held: 0,
                played: false,
                paused: false,
                resumed: None,
            });
        }
        let playing = self.media(chunk.at) == MediaState::Playing;
        let open = self.open.as_mut().expect("opened above");
        open.played |= playing;
        if open.paused {
            open.paused = false;
            open.resumed = None;
            open.anchors.push((open.pushed, chunk.at));
        }
        said.extend(open.give_held()?);
        said.extend(open.give(&chunk.samples)?);
        open.until += ms(chunk.samples.len());
        open.quiet_ms = 0;
        Ok(said)
    }

    /// Nothing was captured for a while: the engine needs the silence to end its line.
    pub fn idle(&mut self, now: i64) -> Result<Vec<Said>, String> {
        self.fill_until(now)
    }

    fn fill_until(&mut self, until: i64) -> Result<Vec<Said>, String> {
        let Some(hole) = self.open.as_ref().map(|open| until - open.until) else { return Ok(Vec::new()) };
        if hole <= HOLE_MS {
            return Ok(Vec::new());
        }
        let said = self.silence(hole.min(REST_MS) as usize * RATE / 1000)?;
        if let Some(open) = self.open.as_mut() {
            open.until = until;
        }
        Ok(said)
    }

    fn silence(&mut self, samples: usize) -> Result<Vec<Said>, String> {
        let Some(at) = self.open.as_ref().map(|open| open.until + ms(samples)) else { return Ok(Vec::new()) };
        let media = self.media(at);
        let Some(open) = self.open.as_mut() else { return Ok(Vec::new()) };
        open.until = at;
        if open.played && media == MediaState::Paused {
            open.paused = true;
            open.resumed = None;
            open.held = 0;
            return open.rest();
        }
        if open.paused {
            if at - *open.resumed.get_or_insert(at) < RESUME_MS {
                return open.rest();
            }
            // It plays without sound, or was closed: the line ends after all.
            open.paused = false;
            open.resumed = None;
            open.played = false;
            open.quiet_ms = 0;
            open.anchors.push((open.pushed, at - ms(samples)));
        }
        open.quiet_ms += ms(samples);
        open.held += samples;
        if open.played && open.quiet_ms < PAUSE_NEWS_MS {
            return open.rest();
        }
        let mut said = open.give_held()?;
        if open.quiet_ms >= REST_MS {
            said.extend(self.finish()?);
        }
        Ok(said)
    }

    /// Ends the stream and returns its last lines.
    pub fn finish(&mut self) -> Result<Vec<Said>, String> {
        let Some(mut open) = self.open.take() else { return Ok(Vec::new()) };
        let heard = open.stream.finish()?;
        Ok(open.say(heard))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    /// Says "word" once per stream, half a second into the sound, and records what it was given.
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
            // Without the silence before it.
            if samples != [0.0; LEAD] {
                self.0.lock().unwrap()[self.1] += samples.len();
            }
            Ok(Vec::new())
        }
        fn finish(&mut self) -> Result<Vec<Heard>, String> {
            Ok(vec![Heard::Final { start: 1.0, end: 1.5, text: "word".into() }])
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
        let mut feeder = Feeder::new(&engine, "ja".into(), &|| MediaState::None);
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
        let mut feeder = Feeder::new(&engine, "ja".into(), &|| MediaState::None);
        feeder.push(&tone(0, 500), 500).unwrap();
        let said = feeder.push(&tone(60_000, 500), 60_500).unwrap();
        assert_eq!(said, vec![Said::Line { start: 500, end: 1000, text: "word".into() }]);
        assert_eq!(streams.lock().unwrap().len(), 2);
        assert_eq!(feeder.finish().unwrap(), vec![Said::Line { start: 60_500, end: 61_000, text: "word".into() }]);
    }

    #[test]
    fn skips_sound_when_the_engine_is_too_slow() {
        let engine = Fake(Arc::default());
        let mut feeder = Feeder::new(&engine, "ja".into(), &|| MediaState::None);
        feeder.push(&tone(0, 500), 500).unwrap();
        assert_eq!(feeder.push(&tone(500, 500), 9_000).unwrap().last(), Some(&Said::Skipped));
    }

    #[test]
    fn a_paused_video_goes_on_in_the_same_stream() {
        use std::cell::Cell;
        let streams = Arc::new(Mutex::new(Vec::new()));
        let engine = Fake(streams.clone());
        let media = Cell::new(MediaState::Playing);
        let ask = || media.get();
        let mut feeder = Feeder::new(&engine, "en".into(), &ask);
        for i in 0..10 {
            feeder.push(&tone(i * 80, 80), i * 80 + 80).unwrap();
        }
        // The sound stops a little before Windows says that the video is paused, 0.8 s in.
        feeder.idle(1_300).unwrap();
        media.set(MediaState::Paused);
        for now in [1_600, 5_000, 60_000] {
            assert!(feeder.idle(now).unwrap().is_empty());
        }
        // It plays a little before its first sound.
        media.set(MediaState::Playing);
        feeder.idle(60_300).unwrap();
        feeder.push(&tone(60_500, 80), 60_580).unwrap();
        feeder.push(&tone(60_580, 420), 61_000).unwrap();
        // One stream, which got only the sound: 0.8 s and 0.5 s.
        assert_eq!(*streams.lock().unwrap(), vec![1_300 * 16]);
        // The word from 0.5 s to 1.0 s of the stream began before the pause and ended after it.
        assert_eq!(feeder.finish().unwrap(), vec![Said::Line { start: 500, end: 60_700, text: "word".into() }]);
    }

    #[test]
    fn a_line_ends_when_the_paused_app_is_closed_or_another_app_was_the_paused_one() {
        use std::cell::Cell;
        let engine = Fake(Arc::default());
        let media = Cell::new(MediaState::Playing);
        let ask = || media.get();
        let mut feeder = Feeder::new(&engine, "en".into(), &ask);
        feeder.push(&tone(0, 500), 500).unwrap();
        media.set(MediaState::Paused);
        assert!(feeder.idle(10_000).unwrap().is_empty());
        media.set(MediaState::None);
        let mut said = Vec::new();
        for now in 1..40 {
            said.extend(feeder.idle(10_000 + now * 250).unwrap());
        }
        assert_eq!(said.len(), 1);

        // A player that stayed paused says nothing about the app that was heard.
        media.set(MediaState::Paused);
        feeder.push(&tone(30_000, 500), 30_500).unwrap();
        assert_eq!(feeder.idle(34_000).unwrap().len(), 1);
    }
}
