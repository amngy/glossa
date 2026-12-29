//! Turns what the speech engine hears into lines of subtitles. The engine shows words within a second, but
//! guesses each one before it hears what follows, writes few full stops and ends its lines at pauses, wherever
//! they fall in the sentence. If the viewer added the second model (parakeet.rs), that one hears the same sound
//! again every second or so, with what comes before and after. Its words replace the engine's while the line is
//! still being spoken, and its full stops end the lines. Once it heard enough of what follows, a word stays as it
//! is, so that only the end of the line still changes. A finished line never does. Japanese has a second model of
//! its own (haas.rs).

use super::engine::{Heard, Recognizer, Stream};
use super::parakeet::{Passes, Word};
use super::speakers::Speakers;
use std::sync::Arc;

const RATE: usize = super::audio::RATE;

/// Longer lines than this many letters fill more than two rows.
const LONG: usize = 100;
/// A line that has to be cut keeps at least this much. The overlay adds the next words to a shorter line
/// (`LONGEST_START` in its controller), which would only be cut again.
const SHORT: usize = 56;
/// And leaves at least this much for the next one.
const LEAST: usize = 20;
/// The same for Japanese and Chinese, which are read a short line at a time: two letters a character.
const LONG_WIDE: usize = 60;
const SHORT_WIDE: usize = 28;
const LEAST_WIDE: usize = 10;
/// Their lines also end at a comma, once they have this many letters.
const COMMA_WIDE: usize = 24;
/// With no place to cut between words, they grow up to this long before one is cut wherever it can be.
const HARD_WIDE: usize = 90;
/// This many words have to follow before the end of a sentence is believed.
const FOLLOWING: usize = 3;
/// A change of speaker counts for the word that begins at most this many seconds from it.
const NEAR: f32 = 1.0;
/// Without the second model, a word's time is this much late, about half a step of the engine.
const STEP_HEARD: f32 = 0.16;
/// Seconds of silence that end a line after the end of a sentence, and anywhere.
const PAUSE: f32 = 0.6;
const LONG_PAUSE: f32 = 1.5;

/// Seconds of new sound after which it listens again, unless it's slow.
const STEP: f32 = 1.2;
/// It may be busy for a fifth of the time.
const REST: f32 = 5.0;
/// A word stays as the second model heard it with this many seconds of sound after it.
/// With 2 s, more words were wrong in Hungarian (18.3 % against 16.3 %).
const FIXED: f32 = 3.0;
/// With less sound than this it sometimes makes words up ("Of course.", at the start of German recordings), so
/// until then its words only count once the engine heard some too.
const ENOUGH: f32 = 4.0;
/// No line is this long, whatever happens.
const WINDOW: f32 = 40.0;
/// Finished words are remembered this long, since the engine may only say them now.
const RECENT: f32 = 4.0;
/// The engine says a word about this many seconds after it began, and after it ended.
const LATE: (f32, f32) = (0.9, 0.5);

/// A word, or a character of a script without spaces. Times are seconds of the stream.
#[derive(Clone, Debug, PartialEq)]
struct Unit {
    text: String,
    /// A space comes before it.
    spaced: bool,
    start: f32,
    end: f32,
}

impl Unit {
    /// What's compared between the two models.
    fn plain(&self) -> String {
        self.text.chars().filter(|char| char.is_alphanumeric()).flat_map(char::to_lowercase).collect()
    }

    fn letters(&self) -> usize {
        self.text.chars().map(|char| if unspaced(char) { 2 } else { 1 }).sum::<usize>() + usize::from(self.spaced)
    }

    fn middle(&self) -> f32 {
        (self.start + self.end) / 2.0
    }
}

fn unspaced(char: char) -> bool {
    // Kana, Chinese characters (also the rarer ones) and their marks; Thai, Lao, Burmese and Khmer.
    matches!(char as u32, 0x3000..=0x30ff | 0x3400..=0x9fff | 0xf900..=0xfaff | 0xff00..=0xffef | 0x20000..=0x3ffff | 0x0e00..=0x0eff | 0x1000..=0x109f | 0x1780..=0x17ff)
}

/// Kana and Chinese characters, which never have spaces between them.
fn japanese(char: char) -> bool {
    unspaced(char) && !matches!(char as u32, 0x0e00..=0x17ff)
}

/// Whether a line in Japanese can begin with `next`. Its words mostly start with a Chinese character or katakana and
/// end in hiragana, so this also keeps particles with their word. "お" and "ご" begin the word after them. Other
/// scripts have their spaces, or nothing to go by.
fn between_words(before: &Unit, next: &Unit) -> bool {
    let hiragana = |char: char| matches!(char, 'ぁ'..='ゟ');
    let (Some(before), Some(first)) = (before.text.chars().last(), next.text.chars().next()) else { return true };
    next.spaced || !japanese(before) || !before.is_alphanumeric() || (hiragana(before) && !matches!(before, 'お' | 'ご') && !hiragana(first) && first != 'ー')
}

fn units(text: &str, start: f32, end: f32) -> Vec<Unit> {
    let text = text.trim();
    split(text.chars().map(|char| (char, start, end)), !text.starts_with(japanese))
}

/// Characters with their times. `spaced`: a space comes before the first.
fn split(chars: impl Iterator<Item = (char, f32, f32)>, mut spaced: bool) -> Vec<Unit> {
    let mut units: Vec<Unit> = Vec::new();
    let mut before = None;
    for (char, start, end) in chars {
        if char.is_whitespace() {
            spaced = true;
            continue;
        }
        let opens = OPENERS.contains(&char);
        let new = spaced || opens || (char.is_alphanumeric() && (unspaced(char) || before.is_some_and(unspaced)) && !before.is_some_and(|before| OPENERS.contains(&before)));
        match units.last_mut() {
            // Marks belong to the word before them.
            Some(unit) if !new => {
                unit.text.push(char);
                if char.is_alphanumeric() {
                    unit.end = end;
                }
            }
            _ => units.push(Unit { text: char.into(), spaced, start, end }),
        }
        spaced = false;
        before = Some(char);
    }
    units
}

/// The characters of a second model that writes without spaces: its pieces hold one or a few of them.
fn pieces(words: &[Word], before: f32) -> Vec<Unit> {
    let chars = words.iter().flat_map(|word| {
        let each = (word.end - word.start) / word.text.chars().filter(|char| char.is_alphanumeric()).count().max(1) as f32;
        let mut from = before + word.start;
        word.text.chars().map(move |char| {
            let start = from;
            from += if char.is_alphanumeric() { each } else { 0.0 };
            (char, start, from)
        })
    });
    split(chars, false)
}

fn text(units: &[Unit]) -> String {
    let mut text = String::new();
    for unit in units {
        if unit.spaced && !text.is_empty() {
            text.push(' ');
        }
        text.push_str(&unit.text);
    }
    text
}

const ENDS: [char; 11] = ['.', '?', '!', '…', '。', '？', '！', '।', '؟', '።', '፧'];
const COMMAS: [char; 9] = [',', ';', ':', '，', '、', '；', '،', '؛', '፣'];
const CLOSERS: [char; 10] = ['"', '\'', '”', '’', '»', '«', '」', '』', ')', '）'];
/// Marks that belong to the word after them, in scripts without spaces.
const OPENERS: [char; 6] = ['「', '『', '（', '【', '《', '〈'];
const ABBREVIATIONS: [&str; 12] = ["mr", "mrs", "ms", "dr", "prof", "st", "vs", "nr", "bzw", "ca", "sr", "jr"];

/// Whether a sentence ends with the unit at this place.
fn ends(units: &[Unit], at: usize) -> bool {
    let word = units[at].text.trim_end_matches(CLOSERS);
    if !word.ends_with(ENDS) {
        return false;
    }
    let Some(next) = units.get(at + 1) else { return true };
    if !word.ends_with('.') || word.ends_with("..") {
        return true;
    }
    let plain = units[at].plain();
    let initial = plain.chars().count() == 1 && plain.chars().all(char::is_alphabetic);
    !initial && !ABBREVIATIONS.contains(&plain.as_str()) && !next.text.starts_with(char::is_lowercase)
}

/// Whether a Japanese full stop can't be taken at its word. The second model ends whatever it heard with one, also
/// halfway through a sentence ("お話。" before "します"), and sentences rarely end in a Chinese character or katakana.
fn doubtful(unit: &Unit) -> bool {
    let word = unit.text.trim_end_matches(CLOSERS);
    let Some(word) = word.strip_suffix('。') else { return false };
    word.chars().last().is_some_and(|char| japanese(char) && char.is_alphanumeric() && !matches!(char, 'ぁ'..='ゟ'))
}

/// Where to end the line, if it's time: the last unit of it. `quiet`: seconds of silence after the last unit;
/// `more`: letters shown after it that aren't certain yet.
fn cut(units: &[Unit], quiet: f32, more: usize) -> Option<usize> {
    let count = units.len();
    let last = count.checked_sub(1)?;
    let pause = |at: usize| if at == last { quiet } else { units[at + 1].start - units[at].end };
    let follows = |at: usize| units[at + 1..].iter().map(|unit| if unit.spaced { 2 } else { 1 }).sum::<usize>() >= FOLLOWING * 2;
    let mut letters = 0;
    let lengths: Vec<usize> = units.iter().map(|unit| { letters += unit.letters(); letters }).collect();
    let wide = units.iter().filter(|unit| unit.text.starts_with(japanese)).count() * 2 > count;
    let (long, short, least) = if wide { (LONG_WIDE, SHORT_WIDE, LEAST_WIDE) } else { (LONG, SHORT, LEAST) };
    // Characters that follow count one each here, so twice as many have to.
    let clause = |at: usize| wide && lengths[at] >= COMMA_WIDE && units[at].text.ends_with(COMMAS) && follows(at);
    let over = (0..count).find(|at| pause(*at) >= LONG_PAUSE || clause(*at) || (ends(units, *at) && (pause(*at) >= PAUSE && !doubtful(&units[*at]) || follows(*at))));
    if over.map_or(letters + more, |at| lengths[at]) <= long {
        return over;
    }
    // Too long for a line: best after a comma, or else where the speaker took a breath. What's left for the next
    // line should be more than a word or two. Japanese is only cut between words: a little later, if need be.
    let total = over.map_or(letters + more, |at| lengths[at]);
    let fits = |longest: usize| -> Vec<usize> {
        let fits = |at: &usize| (short..=longest).contains(&lengths[*at]) && total - lengths[*at] >= least;
        (0..last).filter(fits).filter(|at| units[at + 1].spaced || lengths[*at] >= long * 3 / 5).collect()
    };
    let comma = fits(long).into_iter().rev().find(|at| units[*at].text.ends_with(COMMAS));
    let shorter = fits(long * 4 / 5);
    let best = |places: &[usize]| {
        let breaths = places.iter().filter(|at| pause(**at) > 0.15);
        breaths.max_by(|a, b| pause(**a).total_cmp(&pause(**b))).or(places.last()).copied()
    };
    let between = |at: &usize| between_words(&units[*at], &units[at + 1]);
    let whole: Vec<usize> = shorter.iter().copied().filter(between).collect();
    if wide {
        let later = || (0..last).filter(|at| (short..=HARD_WIDE).contains(&lengths[*at]) && total - lengths[*at] >= least).find(between);
        let found = comma.or_else(|| best(&whole)).or_else(|| fits(long).into_iter().rev().find(between)).or_else(later);
        // Rather wait for a place than cut a word in two.
        return if found.is_some() || total < HARD_WIDE { found.or(over) } else { best(&shorter) };
    }
    comma.or_else(|| best(&whole)).or_else(|| best(&shorter)).or(over)
}

/// How different two words are, from 0 to 1. Accents hardly matter ("franciak", "franciák").
fn unlike(a: &str, b: &str) -> f32 {
    if a == b {
        return 0.0;
    }
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for x in &a {
        let mut diagonal = row[0];
        row[0] += 1;
        for at in 1..row.len() {
            let best = (diagonal + usize::from(b[at - 1] != *x)).min(row[at] + 1).min(row[at - 1] + 1);
            diagonal = std::mem::replace(&mut row[at], best);
        }
    }
    row[b.len()] as f32 / a.len().max(b.len()).max(1) as f32
}

/// How many of the engine's units are the same speech as `words`: the fewest differences win, and times help. A
/// short word is missed or added more easily than a long one.
fn aligned(words: &[Unit], units: &[Unit]) -> usize {
    let Some(last) = words.last() else { return 0 };
    let extra = |word: &str| 0.5 + word.chars().count().min(4) as f32 / 8.0;
    let plain: Vec<String> = units.iter().map(Unit::plain).collect();
    let alone: Vec<f32> = plain.iter().map(|word| extra(word)).collect();
    let mut row = vec![0.0; units.len() + 1];
    for at in 0..units.len() {
        row[at + 1] = row[at] + alone[at];
    }
    for word in words {
        let word = word.plain();
        let mut diagonal = row[0];
        row[0] += extra(&word);
        for at in 1..row.len() {
            let best = (diagonal + unlike(&plain[at - 1], &word)).min(row[at] + extra(&word)).min(row[at - 1] + alone[at - 1]);
            diagonal = std::mem::replace(&mut row[at], best);
        }
    }
    let misplaced = |at: usize| {
        let early = units[..at].iter().filter(|unit| unit.start > last.end + 1.0).count();
        early + units[at..].iter().filter(|unit| unit.end < last.end - 1.0).count()
    };
    let cost = |at: usize| row[at] + 0.3 * misplaced(at) as f32;
    // What the engine said well before the last of them can't come after it. Without spaces, the two can be so many
    // characters apart that skipping them all would cost more than leaving them.
    let before = units.iter().take_while(|unit| unit.end < last.end - 1.0).count();
    (before..row.len()).rev().min_by(|a, b| cost(*a).total_cmp(&cost(*b))).unwrap_or(before)
}

/// An engine whose lines are cut by `Lines`.
pub struct Cutting<'a> {
    pub engine: &'a dyn Recognizer,
    pub second: Option<Arc<dyn Passes>>,
    /// If the viewer wants a new line for each speaker.
    pub speakers: Option<Arc<dyn Speakers>>,
}

impl Recognizer for Cutting<'_> {
    fn open(&self, language: &str) -> Result<Box<dyn Stream>, String> {
        Ok(Box::new(Lines::new(self.engine.open(language)?, self.second.clone(), self.speakers.clone())))
    }
}

struct Lines {
    engine: Box<dyn Stream>,
    second: Option<Arc<dyn Passes>>,
    /// The sound the second model may still need, and how many samples came before it.
    sound: Vec<f32>,
    dropped: usize,
    /// The engine's words that aren't in a finished line (or were only recently): of its finished lines, then of
    /// the one it's in, of which the first `used` are done with.
    closed: Vec<Unit>,
    open: Vec<Unit>,
    used: usize,
    /// The second model's words after the last finished line, and the end of the sound it heard.
    words: Vec<Unit>,
    heard: f32,
    /// Its words in finished lines, for as long as the engine may still say them.
    recent: Vec<Unit>,
    /// The last of them, kept until the next line: the second model hears it again, at a slightly different time.
    last: Option<Unit>,
    /// Everything before this second is in finished lines.
    done: f32,
    /// The end of the sound it's listening to now, and whether that's all there is for the moment.
    running: Option<(f32, bool)>,
    /// How long it took the last time, in seconds.
    took: f32,
    /// The engine ended a line, so there's probably something to finish.
    due: bool,
    shown: String,
    speakers: Option<Arc<dyn Speakers>>,
    /// Changes of speaker that aren't in the lines yet, in seconds.
    changes: Vec<f32>,
    /// Someone else speaks in the line that comes next, so it starts with a dash, as subtitles do.
    turned: bool,
}

impl Lines {
    fn new(engine: Box<dyn Stream>, second: Option<Arc<dyn Passes>>, speakers: Option<Arc<dyn Speakers>>) -> Self {
        if let Some(speakers) = &speakers {
            speakers.restart();
        }
        Self {
            speakers,
            changes: Vec::new(),
            turned: false,
            engine,
            second,
            sound: Vec::new(),
            dropped: 0,
            closed: Vec::new(),
            open: Vec::new(),
            used: 0,
            words: Vec::new(),
            heard: 0.0,
            recent: Vec::new(),
            last: None,
            done: 0.0,
            running: None,
            took: 0.0,
            due: false,
            shown: String::new(),
        }
    }

    /// Seconds of sound so far.
    fn now(&self) -> f32 {
        (self.dropped + self.sound.len()) as f32 / RATE as f32
    }

    /// The engine's words that aren't done with.
    fn first(&self) -> Vec<Unit> {
        self.closed.iter().chain(self.open.iter().skip(self.used)).cloned().collect()
    }

    fn forget_first(&mut self, count: usize) {
        let closed = count.min(self.closed.len());
        self.closed.drain(..closed);
        self.used += count - closed;
    }

    /// Takes what the engine says. Words keep the time they were first heard at. Says whether it ended a line.
    fn take(&mut self, heard: Vec<Heard>) -> bool {
        let mut ended = false;
        let now = self.now();
        for item in heard {
            let (said, times) = match item {
                Heard::Partial(said) => (said, None),
                Heard::Final { start, end, text } => (text, Some((start, end))),
            };
            let mut units = units(&said, (now - LATE.0).max(0.0), (now - LATE.1).max(0.0));
            for (unit, before) in units.iter_mut().zip(&self.open) {
                (unit.start, unit.end) = (before.start, before.end);
            }
            self.open = units;
            if let Some((start, end)) = times {
                let mut rest = self.open.split_off(self.used.min(self.open.len()));
                if self.second.is_none() {
                    // The engine knows these times better.
                    for unit in &mut rest {
                        unit.start = unit.start.clamp(start, end.max(start));
                        unit.end = unit.end.clamp(start, end.max(start));
                    }
                    if let (0, Some(first)) = (self.used, rest.first_mut()) {
                        first.start = start;
                    }
                    if let Some(last) = rest.last_mut() {
                        last.end = end;
                    }
                }
                self.closed.append(&mut rest);
                ended = true;
            }
            if ended || self.open.is_empty() {
                self.open.clear();
                self.used = 0;
            }
        }
        ended
    }

    fn line(&mut self, units: &[Unit], out: &mut Vec<Heard>) {
        let (Some(first), Some(last)) = (units.first(), units.last()) else { return };
        out.push(Heard::Final { start: first.start, end: last.end.max(first.start), text: self.written(units) });
        self.shown.clear();
        self.turned = false;
    }

    fn written(&self, units: &[Unit]) -> String {
        let text = text(units);
        if self.turned && !text.is_empty() {
            format!("- {text}")
        } else {
            text
        }
    }

    /// Where someone else starts to speak among `units`: the last unit of the line to end there. A change before
    /// the first of them only marks the next line. `known`: every word that began before this second is among them.
    /// `late`: their times may be this much after the words.
    fn turn(&mut self, units: &[Unit], known: f32, late: f32) -> Option<usize> {
        while let Some(&change) = self.changes.first() {
            if change < self.done - NEAR {
                self.changes.remove(0);
                continue;
            }
            // The new speaker's words may not be there yet, and then the old one's last word looks nearest.
            if change > units.last()?.start + 0.3 || change + 0.4 > known {
                return None;
            }
            self.changes.remove(0);
            let off = |at: &usize| (units[*at].start - late - change).abs();
            let first = (0..units.len()).min_by(|a, b| off(a).total_cmp(&off(b)))?;
            if first == 0 {
                self.turned = true;
            } else if off(&first) <= NEAR {
                return Some(first - 1);
            }
        }
        None
    }

    fn show(&mut self, units: &[Unit], out: &mut Vec<Heard>) {
        let text = self.written(units);
        if text != self.shown {
            self.shown.clone_from(&text);
            out.push(Heard::Partial(text));
        }
    }

    /// Without the second model: the engine's own lines, cut at the ends of sentences and when they get long.
    fn settle_alone(&mut self, ended: bool, out: &mut Vec<Heard>) {
        let mut units = self.first();
        let known = if ended { f32::INFINITY } else { self.now() - LATE.1 };
        loop {
            // The engine's times are those it was first heard at, a step or so after the word.
            let turn = self.turn(&units, known, STEP_HEARD);
            let Some(at) = turn.or_else(|| cut(&units, if ended { f32::INFINITY } else { 0.0 }, 0)) else { break };
            let line: Vec<Unit> = units.drain(..=at).collect();
            self.forget_first(line.len());
            self.done = line[at].end;
            self.line(&line, out);
            self.turned |= turn.is_some();
        }
        self.show(&units, out);
    }

    /// With it: finishes lines from its words, and shows the rest with what only the engine heard so far.
    fn settle(&mut self, over: bool, still: bool, out: &mut Vec<Heard>) {
        let until = if over { f32::INFINITY } else { self.heard };
        let edge = self.second.as_ref().map_or(0.0, |second| second.hearing().edge);
        // Words both finished with long ago.
        let old = self.recent.iter().take_while(|word| word.end < self.heard - RECENT).count();
        if old > 0 {
            let count = aligned(&self.recent[..old], &self.first());
            self.forget_first(count);
            self.recent.drain(..old);
        }
        let trusted = if over || still { self.words.len() } else { self.words.iter().take_while(|word| word.end <= until - edge).count() };
        let mut words = self.words[..trusted].to_vec();
        let known: Vec<Unit> = self.recent.iter().chain(&words).cloned().collect();
        let mut rest = self.first();
        rest.drain(..aligned(&known, &rest));

        let more = rest.iter().map(Unit::letters).sum();
        let known = if over || still { f32::INFINITY } else { until - edge };
        loop {
            let turn = self.turn(&words, known, 0.0);
            let Some(at) = turn.or_else(|| words.last().and_then(|last| cut(&words, until - last.end, more))) else { break };
            let line: Vec<Unit> = words.drain(..=at).collect();
            self.words.drain(..=at);
            self.done = line[at].end;
            self.line(&line, out);
            self.turned |= turn.is_some();
            self.last = line.last().cloned();
            self.recent.extend(line);
        }

        // Words that only the engine heard. Where the second model heard others around them, it's right.
        let age = |unit: &Unit| until - unit.end;
        if words.is_empty() && !rest.is_empty() {
            let past = rest.iter().take_while(|unit| age(unit) >= LONG_PAUSE).count();
            let beside = self.recent.last().is_some_and(|word| rest[0].start < word.end + LONG_PAUSE);
            if past == rest.len() && beside {
                self.forget_first(self.first().len());
                self.recent.clear();
                rest.clear();
            }
            while let Some(at) = rest[..past.min(rest.len())].last().and_then(|last| cut(&rest[..past.min(rest.len())], if past >= rest.len() { until - last.end } else { 0.0 }, 0)) {
                let line: Vec<Unit> = rest.drain(..=at).collect();
                self.done = self.done.max(line[at].end);
                self.last = None;
                self.forget_first(self.first().len() - rest.len());
                self.recent.clear();
                self.words.retain(|word| word.middle() > line[at].end);
                self.line(&line, out);
            }
        }
        if self.words.is_empty() && rest.is_empty() {
            self.done = self.done.max(self.heard - 2.0);
        }

        if let (Some(last), true) = (words.last_mut(), rest.is_empty()) {
            // It ends every text with a full stop, wherever the sound stopped.
            last.text.truncate(last.text.trim_end_matches(['.', '。']).len());
        }
        words.extend(rest);
        self.show(&words, out);
    }

    /// Has the second model listen to the line so far.
    fn listen_again(&mut self, still: bool) {
        let Some(second) = &self.second else { return };
        let now = self.now();
        let from = (self.done - second.hearing().context).max(now - WINDOW).max(0.0);
        let unneeded = ((from * RATE as f32) as usize).saturating_sub(self.dropped).min(self.sound.len());
        self.sound.drain(..unneeded);
        self.dropped += unneeded;
        second.start(self.sound.clone());
        self.running = Some((now, still));
        self.due = false;
    }

    fn listen_again_if_due(&mut self) {
        if self.second.is_none() || self.running.is_some() {
            return;
        }
        let new = self.now() - self.heard;
        // With nothing said for a while, there's no hurry.
        let calm = self.words.is_empty() && self.shown.is_empty() && self.now() - self.recent.last().map_or(0.0, |word| word.end) > 5.0;
        let step = STEP.max(self.took * REST) * if calm { 3.0 } else { 1.0 };
        let long = self.shown.chars().count() > LONG && new > STEP.max(self.took * 2.0);
        if new >= step || long || (self.due && new > 0.2) {
            self.listen_again(false);
        }
    }

    /// The second model's answer, if it's there. Says whether it is.
    fn answer(&mut self, wait: bool, over: bool, out: &mut Vec<Heard>) -> bool {
        let (Some(second), Some((until, still))) = (&self.second, self.running) else { return false };
        let Some(answer) = (if wait { second.wait() } else { second.poll() }) else { return false };
        self.running = None;
        self.took = answer.took;
        match answer.words {
            Ok(words) => {
                let fixed = self.words.iter().take_while(|word| word.end <= self.heard - FIXED).count();
                self.words.truncate(fixed);
                self.heard = until;
                let guess = until < ENOUGH && !over && self.recent.is_empty() && self.first().is_empty();
                if !guess {
                    self.words.extend(self.after_done(&words));
                }
                self.settle(over, still, out);
            }
            Err(error) => {
                eprintln!("The second speech model failed, going on without it: {error}");
                self.second = None;
                self.settle_alone(over, out);
            }
        }
        true
    }

    /// The words after the last one that stays, which it may hear at a slightly different time now.
    fn after_done(&self, words: &[Word]) -> Vec<Unit> {
        let before = self.dropped as f32 / RATE as f32;
        let words: Vec<Unit> = if words.iter().any(|word| word.joined) {
            pieces(words, before)
        } else {
            words
                .iter()
                .filter(|word| !word.text.trim().is_empty())
                .map(|word| Unit { text: word.text.trim().into(), spaced: true, start: before + word.start, end: before + word.end })
                .collect()
        };
        let done = self.words.last().map_or(self.done, |word| word.end.max(self.done));
        let Some(last) = self.words.last().or(self.last.as_ref()) else { return words.into_iter().filter(|word| word.middle() > done).collect() };
        // Before a pause, a word can seem to last much longer than the first time.
        let distance = |word: &Unit| (word.middle() - last.middle()).abs().min((word.start - last.start).abs());
        // The same character is often there twice within half a second, so those before it have a say too.
        let tail: Vec<String> = if last.text.chars().any(unspaced) {
            self.recent.iter().chain(&self.words).rev().skip(1).take(3).map(Unit::plain).collect()
        } else {
            Vec::new()
        };
        let others = |at: usize| words[..at].iter().rev().zip(&tail).filter(|(word, before)| word.plain() != **before).count();
        let cost = |at: usize| distance(&words[at]) + 0.1 * others(at) as f32;
        let same = (0..words.len()).filter(|at| words[*at].plain() == last.plain() && distance(&words[*at]) < 0.4);
        match same.min_by(|a, b| cost(*a).total_cmp(&cost(*b))) {
            Some(at) => words[at + 1..].to_vec(),
            // It's written differently now ("sixes", "6s"), so only the times are left to go by.
            None => words.into_iter().filter(|word| word.middle() > done && word.start > last.middle()).collect(),
        }
    }
}

impl Stream for Lines {
    fn push(&mut self, samples: &[f32]) -> Result<Vec<Heard>, String> {
        self.sound.extend(samples);
        if let Some(speakers) = &self.speakers {
            speakers.hear(samples);
            self.changes.extend(speakers.changes());
        }
        let heard = self.engine.push(samples)?;
        let mut out = Vec::new();
        let news = !heard.is_empty();
        let ended = self.take(heard);
        if self.second.is_none() {
            self.dropped += std::mem::take(&mut self.sound).len();
            if news {
                self.settle_alone(ended, &mut out);
            }
            return Ok(out);
        }
        self.due |= ended;
        if !self.answer(false, false, &mut out) && news {
            self.settle(false, false, &mut out);
        }
        self.listen_again_if_due();
        Ok(out)
    }

    /// The sound stopped, maybe in the middle of a sentence: the viewer may want to read it now.
    fn rest(&mut self) -> Result<Vec<Heard>, String> {
        let mut out = Vec::new();
        self.answer(false, false, &mut out);
        if self.second.is_some() && self.running.is_none() && self.now() > self.heard {
            self.listen_again(true);
        }
        Ok(out)
    }

    fn finish(&mut self) -> Result<Vec<Heard>, String> {
        let heard = self.engine.finish()?;
        self.take(heard);
        let mut out = Vec::new();
        self.answer(true, false, &mut out);
        if self.second.is_some() {
            self.listen_again(true);
            self.answer(true, true, &mut out);
        } else {
            self.settle_alone(true, &mut out);
        }
        Ok(out)
    }
}

impl Drop for Lines {
    fn drop(&mut self) {
        // Its answer would be taken for one about the next stream.
        if let (Some(second), Some(_)) = (&self.second, self.running) {
            second.wait();
        }
    }
}

#[cfg(test)]
pub mod tests {
    use super::super::parakeet::{Answer, Hearing, HEARING};
    use super::*;
    use std::sync::Mutex;

    /// Says each text once the sound is this long, in seconds.
    struct Script(Vec<(f32, Heard)>, usize);

    impl Stream for Script {
        fn push(&mut self, samples: &[f32]) -> Result<Vec<Heard>, String> {
            self.1 += samples.len();
            let now = self.1 as f32 / RATE as f32 + 0.001;
            let count = self.0.iter().take_while(|(at, _)| *at <= now).count();
            Ok(self.0.drain(..count).map(|(_, heard)| heard).collect())
        }

        fn finish(&mut self) -> Result<Vec<Heard>, String> {
            Ok(self.0.drain(..).map(|(_, heard)| heard).collect())
        }
    }

    /// Answers at once. The tests' samples hold their own time, so it knows which part it hears. Also has its `Hearing`.
    pub struct Now<F>(pub F, pub Mutex<Option<Answer>>, pub Hearing);

    impl<F: Fn(&[f32]) -> Result<Vec<Word>, String> + Send + Sync> Passes for Now<F> {
        fn start(&self, sound: Vec<f32>) {
            *self.1.lock().unwrap() = Some(Answer { words: self.0(&sound), took: 0.05 });
        }
        fn poll(&self) -> Option<Answer> {
            self.1.lock().unwrap().take()
        }
        fn wait(&self) -> Option<Answer> {
            self.poll()
        }
        fn hearing(&self) -> Hearing {
            self.2
        }
    }

    /// The second model hears these words, and ends whatever it hears with a full stop.
    fn second(words: &'static [(&'static str, f32, f32)]) -> Option<Arc<dyn Passes>> {
        let listen = move |sound: &[f32]| {
            let (from, to) = (sound[0], sound[sound.len() - 1]);
            let heard = words.iter().filter(|(_, start, end)| *start >= from && *end <= to);
            let mut heard: Vec<Word> = heard.map(|(text, start, end)| Word { text: text.to_string(), joined: false, start: start - from, end: end - from }).collect();
            if let Some(last) = heard.last_mut().filter(|word| !word.text.ends_with(['.', '?'])) {
                last.text.push('.');
            }
            Ok(heard)
        };
        Some(Arc::new(Now(listen, Mutex::new(None), HEARING)))
    }

    fn partial(at: f32, text: &str) -> (f32, Heard) {
        (at, Heard::Partial(text.into()))
    }

    fn line(at: f32, start: f32, end: f32, text: &str) -> (f32, Heard) {
        (at, Heard::Final { start, end, text: text.into() })
    }

    fn run(script: Vec<(f32, Heard)>, second: Option<Arc<dyn Passes>>, seconds: f32) -> (Lines, Vec<Heard>) {
        let mut lines = Lines::new(Box::new(Script(script, 0)), second, None);
        let mut out = Vec::new();
        let step = RATE / 10;
        for piece in 0..(seconds * 10.0) as usize {
            let samples: Vec<f32> = (0..step).map(|at| (piece * step + at) as f32 / RATE as f32).collect();
            out.extend(lines.push(&samples).unwrap());
        }
        (lines, out)
    }

    fn finals(heard: &[Heard]) -> Vec<&str> {
        heard.iter().filter_map(|item| if let Heard::Final { text, .. } = item { Some(text.as_str()) } else { None }).collect()
    }

    #[test]
    fn the_second_model_corrects_words_and_ends_sentences() {
        let words = &[
            ("I", 0.2, 0.3), ("have", 0.3, 0.6), ("to", 0.6, 0.7), ("nod", 0.8, 1.1), ("at", 1.1, 1.3), ("that.", 1.3, 1.6),
            ("There's", 1.7, 2.0), ("so", 2.0, 2.2), ("much", 2.2, 2.5), ("oil", 2.5, 2.9), ("here", 3.0, 3.3),
        ];
        let script = vec![
            partial(0.9, "I have to"), partial(1.8, "I have to nuts at that"), partial(2.8, "I have to nuts at that there's so much"),
            partial(3.5, "I have to nuts at that there's so much oil here"), line(4.4, 0.2, 3.3, "I have to nuts at that there's so much oil here"),
        ];
        let (mut lines, mut out) = run(script, second(words), 9.0);
        assert_eq!(finals(&out), ["I have to nod at that.", "There's so much oil here."]);
        let Heard::Final { start, end, .. } = &out[out.iter().position(|item| matches!(item, Heard::Final { .. })).unwrap()] else { panic!() };
        assert!((*start - 0.2).abs() < 0.01 && (*end - 1.6).abs() < 0.01);
        // The words show up as the engine hears them, and nothing finished comes back.
        assert_eq!(out[0], Heard::Partial("I have to".into()));
        let after = out.iter().rposition(|item| matches!(item, Heard::Final { .. })).unwrap();
        assert!(out[after + 1..].is_empty(), "{:?}", &out[after..]);
        assert!(!out.iter().any(|item| matches!(item, Heard::Partial(text) if text.contains("that that") || text.contains("here here"))), "{out:?}");
        out = lines.finish().unwrap();
        assert!(finals(&out).is_empty(), "{out:?}");
    }

    #[test]
    fn words_that_only_one_of_them_hears() {
        let words = &[("Hello", 1.0, 1.4), ("over", 1.5, 1.8), ("there.", 1.8, 2.2), ("Quiet", 8.0, 8.4), ("words.", 8.5, 9.0)];
        let script = vec![partial(1.9, "Hello over"), line(3.2, 1.0, 1.8, "Hello over"), partial(15.0, "Only here"), line(16.2, 14.2, 14.9, "Only here")];
        let (mut lines, out) = run(script, second(words), 22.0);
        assert_eq!(finals(&out), ["Hello over there.", "Quiet words.", "Only here"]);
        assert!(lines.finish().unwrap().is_empty());
    }

    #[test]
    fn long_speech_is_cut_and_a_pause_shows_the_corrected_words() {
        let text = "so when we got there the whole place was already full of people, and nobody knew who had let them in because the door was still locked and the lights were off and";
        let words: Vec<(&'static str, f32, f32)> = text.split(' ').enumerate().map(|(at, word)| (word, at as f32 * 0.3, at as f32 * 0.3 + 0.28)).collect();
        let said: Vec<&str> = text.split(' ').collect();
        let script = (1..said.len()).map(|count| partial(count as f32 * 0.3 + 0.7, &said[..count].join(" ").replace(',', ""))).collect();
        let (mut lines, out) = run(script, second(words.leak()), 10.0);
        assert_eq!(finals(&out)[0], "so when we got there the whole place was already full of people,");
        assert!(out.iter().all(|item| !matches!(item, Heard::Partial(text) if text.len() > LONG + 40)), "{out:?}");
        // The viewer pauses: what was heard last is corrected without new sound.
        let paused: Vec<Heard> = (0..3).flat_map(|_| lines.rest().unwrap()).collect();
        assert!(finals(&paused).is_empty());
        let Heard::Partial(rest) = paused.last().or(out.last()).unwrap() else { panic!() };
        let whole = finals(&out).join(" ") + " " + rest;
        assert_eq!(whole, said[..33.min(said.len())].join(" "));
    }

    #[test]
    fn a_guess_from_very_little_sound_isnt_shown() {
        let listen = |sound: &[f32]| {
            let word = |text: &str, start, end| Word { text: text.into(), joined: false, start, end };
            Ok(if sound.len() < 3 * RATE { vec![word("Of", 0.3, 0.5), word("course.", 0.5, 0.9)] } else { vec![word("Ich", 2.0, 2.3), word("auch.", 2.4, 2.8)] })
        };
        let (_, out) = run(vec![partial(3.4, "Ich auch")], Some(Arc::new(Now(listen, Mutex::new(None), HEARING))), 6.0);
        assert_eq!(finals(&out), ["Ich auch."]);
        assert!(!out.iter().any(|item| matches!(item, Heard::Partial(text) if text.contains("Of"))), "{out:?}");
    }

    #[test]
    fn the_last_word_doesnt_come_back_when_its_heard_differently() {
        let mut lines = Lines::new(Box::new(Script(Vec::new(), 0)), None, None);
        let unit = |text: &str, start, end| Unit { text: text.into(), spaced: true, start, end };
        let word = |text: &str, start, end| Word { text: text.into(), joined: false, start, end };
        (lines.last, lines.done) = (Some(unit("podium.", 5.0, 5.4)), 5.4);
        // Stretched into the silence, long after the line, and then also spelled differently.
        for text in ["podium.", "6s."] {
            let words = lines.after_done(&[word("medal", 4.6, 5.0), word(text, 5.05, 6.4), word("Next", 8.0, 8.2)]);
            assert_eq!(super::text(&words), "Next");
        }
        // The next word begins right after it.
        assert_eq!(super::text(&lines.after_done(&[word("other", 5.0, 5.35), word("Next", 5.35, 5.6)])), "Next");
    }

    /// Knows of a change at `.0` once it heard up to `.1`, both in seconds.
    struct Voices(Vec<(f32, f32)>, Mutex<usize>);

    impl Speakers for Voices {
        fn restart(&self) {}
        fn hear(&self, sound: &[f32]) {
            *self.1.lock().unwrap() += sound.len();
        }
        fn changes(&self) -> Vec<f32> {
            let now = *self.1.lock().unwrap() as f32 / RATE as f32 + 0.001;
            let before = now - 0.1;
            self.0.iter().filter(|(_, known)| *known <= now && *known > before).map(|(at, _)| *at).collect()
        }
    }

    fn run_with_voices(changes: Vec<(f32, f32)>) -> Vec<Heard> {
        let words = &[("are", 0.2, 0.4), ("you", 0.4, 0.6), ("coming", 0.6, 1.1), ("no", 1.3, 1.5), ("I", 1.6, 1.7), ("stay", 1.7, 2.1), ("here", 2.2, 2.6)];
        let script = vec![partial(1.9, "are you coming no"), partial(3.0, "are you coming no I stay here"), line(3.6, 0.2, 2.6, "are you coming no I stay here")];
        let mut lines = Lines::new(Box::new(Script(script, 0)), second(words), Some(Arc::new(Voices(changes, Mutex::new(0)))));
        let mut out = Vec::new();
        let step = RATE / 10;
        for piece in 0..90 {
            let samples: Vec<f32> = (0..step).map(|at| (piece * step + at) as f32 / RATE as f32).collect();
            out.extend(lines.push(&samples).unwrap());
        }
        out.extend(lines.finish().unwrap());
        out
    }

    #[test]
    fn someone_else_speaking_starts_a_new_line() {
        assert_eq!(finals(&run_with_voices(Vec::new())), ["are you coming no I stay here."]);
        let out = run_with_voices(vec![(1.25, 2.4)]);
        assert_eq!(finals(&out), ["are you coming", "- no I stay here."]);
        // Nothing near a word's start: whatever it was, the line isn't cut in the middle.
        assert_eq!(finals(&run_with_voices(vec![(9.0, 9.0)])), ["are you coming no I stay here."]);
    }

    #[test]
    fn a_line_isnt_cut_before_the_new_speakers_words_are_there() {
        let unit = |text: &str, start: f32| Unit { text: text.into(), spaced: true, start, end: start + 0.2 };
        let mut lines = Lines::new(Box::new(Script(Vec::new(), 0)), None, None);
        lines.changes = vec![2.0];
        // Only the old speaker's last word, which began just before the change.
        let mut words = vec![unit("are", 1.0), unit("coming", 1.8)];
        assert_eq!(lines.turn(&words, 2.1, 0.0), None);
        words.push(unit("no", 2.05));
        assert_eq!(lines.turn(&words, 3.0, 0.0), Some(1));
    }

    #[test]
    fn without_the_second_model() {
        let script = vec![
            partial(1.0, "Hallo. Wie geht"), partial(2.0, "Hallo. Wie geht es dir"), line(3.0, 0.1, 1.9, "Hallo. Wie geht es dir?"),
            partial(3.5, "今日は天気がいいですね。散歩に行きましょうか"), partial(3.8, ""), partial(4.0, "um"),
        ];
        let (mut lines, mut out) = run(script, None, 5.0);
        out.extend(lines.finish().unwrap());
        assert_eq!(finals(&out), ["Hallo.", "Wie geht es dir?", "今日は天気がいいですね。", "um"]);
        let (_, out) = run(vec![partial(1.0, &["word"; 40].join(" "))], None, 2.0);
        assert!(finals(&out)[0].len() <= LONG);
    }

    #[test]
    fn a_failing_second_model_leaves_the_engines_words() {
        let broken: Option<Arc<dyn Passes>> = Some(Arc::new(Now(|_: &[f32]| Err("no memory".into()), Mutex::new(None), HEARING)));
        let (_, out) = run(vec![partial(1.0, "one two"), line(2.5, 0.2, 1.0, "one two"), partial(3.0, "three")], broken, 4.0);
        assert_eq!(finals(&out), ["one two"]);
        assert_eq!(out.last(), Some(&Heard::Partial("three".into())));
    }

    /// Like the model for Japanese: pieces of 0.1 s per character, in this order, from these seconds on.
    fn japanese(said: &'static [(f32, &'static str)]) -> Option<Arc<dyn Passes>> {
        let listen = move |sound: &[f32]| {
            let (from, to) = (sound[0], sound[sound.len() - 1]);
            let mut heard = Vec::new();
            for (start, text) in said {
                let mut at = *start;
                for piece in text.split('|') {
                    let end = at + 0.1 * piece.chars().filter(|char| char.is_alphanumeric()).count() as f32;
                    if at >= from && end <= to {
                        heard.push(Word { text: piece.into(), joined: true, start: at - from, end: end - from });
                    }
                    at = end;
                }
            }
            if heard.last().is_some_and(|word| word.text != "。") {
                heard.push(Word { text: "。".into(), joined: true, start: to - from, end: to - from });
            }
            Ok(heard)
        };
        Some(Arc::new(Now(listen, Mutex::new(None), HEARING)))
    }

    #[test]
    fn japanese_has_no_spaces() {
        let said = &[(0.5, "19|20|年代|の|話|です|。|「|ここ|に|は|NHK|が|あった|」|と|母|は|言い|ました|。|はは|は|と|笑|った"), (8.0, "もう|一度|お願い|し|ます")];
        let script = vec![
            partial(1.6, "1920年代の"), partial(2.8, "1920年代の花しですここには"), partial(4.6, "1920年代の花しですここにはNHKがあったとハハは言いました"),
            line(6.4, 0.5, 5.0, "1920年代の花しですここにはNHKがあったとハハは言いましたははと笑った"), partial(9.6, "もう一度お願いします"), line(11.0, 8.0, 9.2, "もう一度お願いします"),
        ];
        let (mut lines, out) = run(script, japanese(said), 14.0);
        assert_eq!(finals(&out), ["1920年代の話です。", "「ここにはNHKがあった」と母は言いました。", "はははと笑った。", "もう一度お願いします。"]);
        assert!(!out.iter().any(|item| matches!(item, Heard::Partial(text) if text.contains(' ') || text.contains("したした"))), "{out:?}");
        assert!(finals(&lines.finish().unwrap()).is_empty());
    }

    #[test]
    fn pieces_become_characters() {
        let word = |text: &str, start, end| Word { text: text.into(), joined: true, start, end };
        let units = pieces(&[word("1", 1.0, 1.2), word("9", 1.2, 1.4), word("年代", 1.4, 1.8), word("、", 1.9, 1.9), word("「", 2.0, 2.0), word("今", 2.0, 2.2), word("」。", 2.2, 2.2)], 10.0);
        let found: Vec<(&str, i32, i32)> = units.iter().map(|unit| (unit.text.as_str(), (unit.start * 10.0).round() as i32, (unit.end * 10.0).round() as i32)).collect();
        assert_eq!(found, [("19", 110, 114), ("年", 114, 116), ("代、", 116, 118), ("「今」。", 120, 122)]);
        assert!(units.iter().all(|unit| !unit.spaced));
    }

    #[test]
    fn a_word_heard_twice_isnt_shown_twice() {
        let of = |text: &str, start: f32| units(text, start, start + 0.3);
        assert_eq!(aligned(&of("p franciák", 1.0), &of("pont a franciak", 1.0)), 3);
        assert_eq!(aligned(&of("p franciák", 1.0), &of("pont a franciak miatt", 1.0)), 3);
        assert_eq!(aligned(&of("one two", 1.0), &of("one two two", 1.0)), 2);
    }

    #[test]
    fn many_characters_from_before_are_skipped() {
        let old: String = ('一'..).take(40).collect();
        assert_eq!(aligned(&units("今日は", 10.0, 10.3), &units(&old, 5.0, 5.3)), 40);
    }

    #[test]
    fn japanese_lines_end_at_a_comma() {
        let of = |text: &str| {
            let units = units(text, 0.0, 0.0);
            cut(&units, 0.0, 0).map(|at| super::text(&units[..=at]))
        };
        let clause = "今日は日本の仕事についてですが、";
        assert_eq!(of(&format!("{clause}まず最初に話")).as_deref(), Some(clause));
        // Too short to stand alone, or too little heard after the comma to believe it.
        assert_eq!(of("でも、まず最初に話したいこと"), None);
        assert_eq!(of(&format!("{clause}まず")), None);
        // Lines with spaces don't end at commas.
        assert_eq!(of("Today we are talking about work in Japan, and first of all"), None);
    }

    #[test]
    fn long_japanese_is_cut_between_words() {
        let of = |text: &str| {
            let units = units(text, 0.0, 0.0);
            let at = cut(&units, 0.0, 0).unwrap();
            super::text(&units[..=at])
        };
        let before = "ちょっと前に買ったばかりの新しい";
        assert_eq!(of(&format!("{before}自転車がこわれてしまったので店の人に")), before);
        // Nothing to go by: only once it's far too long.
        assert_eq!(cut(&units(&"あ".repeat(40), 0.0, 0.0), 0.0, 0), None);
        assert!(of(&"あ".repeat(60)).chars().count() <= LONG / 2);
    }

    #[test]
    fn a_japanese_full_stop_after_half_a_word_is_not_believed() {
        let ends_line = |text: &str, quiet| cut(&units(text, 0.0, 0.0), quiet, 0).is_some();
        assert!(!ends_line("タメ口でお話。", 0.8));
        assert!(ends_line("タメ口でお話しします。", 0.8));
        // Unless nothing more is said.
        assert!(ends_line("タメ口でお話。", 2.0));
    }

    /// Sentences from a video where lines began with "てお話し" and "ど、", heard one character at a time.
    #[test]
    fn japanese_is_not_cut_inside_a_word_or_before_a_particle() {
        for (said, lines) in [
            ("今日はね、私が最近思っていることについてお話していこうと思うんだけど、そう。", vec!["今日はね、私が最近思っていることについてお話していこうと", "思うんだけど、そう。"]),
            ("ちょっと久しぶりに外で撮っているんだけれど、今日は晴れてたからお出かけ。", vec!["ちょっと久しぶりに外で撮っているんだけれど、", "今日は晴れてたからお出かけ。"]),
        ] {
            let mut heard = units(said, 0.0, 0.0);
            let mut rest: Vec<Unit> = Vec::new();
            let mut cuts = Vec::new();
            for unit in heard.drain(..) {
                rest.push(unit);
                while let Some(at) = cut(&rest, 0.0, 0) {
                    cuts.push(super::text(&rest.drain(..=at).collect::<Vec<_>>()));
                }
            }
            cuts.push(super::text(&rest));
            assert_eq!(cuts, lines);
        }
    }

    #[test]
    fn words_stay_once_enough_was_heard_after_them() {
        // It changes its mind about the first word with every second of sound.
        let listen = |sound: &[f32]| {
            let word = |text: &str, start, end| Word { text: text.into(), joined: false, start, end };
            Ok(vec![word(&format!("word{}", sound.len() / RATE), 1.0, 1.4), word("next", 1.5, 1.8)])
        };
        let (_, out) = run(vec![partial(1.9, "work next"), partial(5.0, "work next and")], Some(Arc::new(Now(listen, Mutex::new(None), HEARING))), 9.0);
        let shown: Vec<&str> = out.iter().map(|item| match item { Heard::Partial(text) | Heard::Final { text, .. } => text.as_str() }).collect();
        let last = shown.iter().filter_map(|text| text.split(' ').next()).collect::<std::collections::BTreeSet<_>>();
        assert!(last.len() <= 4, "{shown:?}");
    }

    #[test]
    fn sentences_and_abbreviations() {
        let of = |text: &str| units(text, 0.0, 0.0);
        assert!(ends(&of("Hi. There"), 0) && ends(&of("Really?\" There"), 0));
        assert!(!ends(&of("Mr. Smith"), 0) && !ends(&of("J. Smith"), 0) && !ends(&of("approx. ten"), 0));
        assert_eq!(text(&of("It's 3.5,  (OK) 天気、です")), "It's 3.5, (OK) 天気、です");
    }
}
