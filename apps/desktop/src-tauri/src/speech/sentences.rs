//! Cuts recognised speech into whole sentences with the punctuation model (punctuate.rs). The speech engine
//! ends its lines at pauses, wherever they fall in the sentence. Here a sentence becomes a line once enough
//! follows to be sure of its end, and what comes after it stays the line being spoken.

use super::audio::Said;
use unicode_normalization::UnicodeNormalization;

/// A character of the text with what the model puts around it.
pub struct Marked {
    pub text: String,
    /// A sentence ends here.
    pub ends: bool,
}

pub trait Marker {
    /// Answers for each character of `text` (lower case, no punctuation, single spaces), with a space before the first.
    fn mark(&mut self, text: &str) -> Result<Vec<Marked>, String>;
}

/// This many words have to follow before the end of a sentence is believed.
const FOLLOWING: usize = 3;
/// The same in characters, for scripts without spaces.
const FOLLOWING_CHARS: usize = 6;
/// Speech without the end of a sentence is cut after this many words, or characters without spaces.
const LONGEST: usize = 30;
const LONGEST_CHARS: usize = 70;
/// After this much silence the sentence is over. The engine waited too before it ended its own line.
const OVER_MS: i64 = 500;
/// The engine hears a word about this long after it was begun.
const LATE_MS: i64 = 400;

/// A word, or a character of a script without spaces.
#[derive(Clone, Debug)]
struct Unit {
    text: String,
    /// A space comes before it.
    spaced: bool,
    start: i64,
    end: i64,
}

pub struct Sentences<'a> {
    marker: &'a mut dyn Marker,
    /// Words of finished engine lines that aren't in a sentence of ours yet.
    tail: Vec<Unit>,
    /// The words of the engine's unfinished line, and how many of them are already in a sentence of ours.
    open: Vec<Unit>,
    used: usize,
    /// How long nothing was said, without pauses of the app that plays.
    quiet_ms: i64,
    ticked: i64,
    shown: String,
}

impl<'a> Sentences<'a> {
    pub fn new(marker: &'a mut dyn Marker) -> Self {
        Self { marker, tail: Vec::new(), open: Vec::new(), used: 0, quiet_ms: 0, ticked: 0, shown: String::new() }
    }

    /// Takes what the engine said and gives what to show for it.
    pub fn take(&mut self, said: Vec<Said>, now: i64) -> Result<Vec<Said>, String> {
        let mut out = Vec::new();
        for item in said {
            self.quiet_ms = 0;
            self.ticked = now;
            match item {
                Said::Partial(text) => {
                    self.hear(&text, now);
                    if text.is_empty() {
                        self.used = 0;
                    }
                }
                Said::Line { start, end, text } => {
                    self.hear(&text, now);
                    let mut rest = self.open.split_off(self.used.min(self.open.len()));
                    // The engine knows these times better.
                    if let (0, Some(first)) = (self.used, rest.first_mut()) {
                        first.start = start;
                    }
                    for unit in &mut rest {
                        unit.start = unit.start.clamp(start, end);
                        unit.end = unit.end.clamp(start, end);
                    }
                    if let Some(last) = rest.last_mut() {
                        last.end = end;
                    }
                    self.tail.append(&mut rest);
                    self.open.clear();
                    self.used = 0;
                }
                Said::Skipped => {
                    self.finish(&mut out)?;
                    out.push(Said::Skipped);
                    continue;
                }
            }
            self.settle(false, &mut out)?;
        }
        Ok(out)
    }

    /// Call regularly: silence ends the sentence, unless the app that plays is only paused.
    pub fn tick(&mut self, now: i64, paused: bool) -> Result<Vec<Said>, String> {
        let mut out = Vec::new();
        if !paused {
            self.quiet_ms += now - self.ticked;
        }
        self.ticked = now;
        if self.open.is_empty() && !self.tail.is_empty() && self.quiet_ms >= OVER_MS {
            self.settle(true, &mut out)?;
        }
        Ok(out)
    }

    /// The end of listening.
    pub fn finish(&mut self, out: &mut Vec<Said>) -> Result<(), String> {
        let rest = self.open.split_off(self.used.min(self.open.len()));
        self.tail.extend(rest);
        self.open.clear();
        self.used = 0;
        self.settle(true, out)
    }

    /// Words keep the time they were first heard at. The engine only adds to its line.
    fn hear(&mut self, text: &str, now: i64) {
        let mut units = units(text, now);
        for (unit, before) in units.iter_mut().zip(&self.open) {
            (unit.start, unit.end) = (before.start, before.end);
        }
        self.open = units;
    }

    /// Turns finished sentences into lines and shows the rest as the line being spoken. `over`: nothing follows.
    fn settle(&mut self, over: bool, out: &mut Vec<Said>) -> Result<(), String> {
        let mut units: Vec<Unit> = self.tail.iter().chain(self.open.iter().skip(self.used)).cloned().collect();
        let mut marked = self.mark(&units)?;
        loop {
            let count = units.len();
            // How much follows each word: words, or characters of a script without spaces.
            let follows = |at: usize| {
                let rest = &units[at + 1..];
                let words = rest.iter().filter(|unit| unit.spaced).count();
                words >= FOLLOWING || rest.len() - words >= FOLLOWING_CHARS
            };
            let sentence = (0..count).find(|at| marked[*at].ends && (over || follows(*at)));
            let words = units.iter().filter(|unit| unit.spaced).count();
            let long = words > LONGEST || count - words > LONGEST_CHARS;
            let cut = sentence.or_else(|| {
                if over {
                    return count.checked_sub(1);
                }
                // Better at a comma than anywhere.
                let comma = || (0..count).rev().find(|at| follows(*at) && marked[*at].text.ends_with([',', '，', '、', '،', '፣']));
                if long { comma().or(Some(count - 1 - FOLLOWING.min(count - 1))) } else { None }
            });
            let Some(cut) = cut else { break };
            let line: Vec<Unit> = units.drain(..=cut).collect();
            let text: String = marked.drain(..=cut).map(|unit| unit.text).collect();
            let from_tail = line.len().min(self.tail.len());
            self.tail.drain(..from_tail);
            self.used += line.len() - from_tail;
            let (start, end) = (line[0].start, line[line.len() - 1].end);
            out.push(Said::Line { start, end: end.max(start + 200), text: text.trim().to_owned() });
            self.shown.clear();
        }
        let mut rest: String = marked.into_iter().map(|unit| unit.text).collect();
        // Every text seems to end where it was cut off.
        rest.truncate(rest.trim_end_matches(['.', '?', '。', '？', '।', '؟', '።', '፧']).len());
        let rest = rest.trim();
        if rest != self.shown {
            self.shown = rest.to_owned();
            out.push(Said::Partial(rest.to_owned()));
        }
        Ok(())
    }

    /// The units' text as the model writes it, with a space where there was one.
    fn mark(&mut self, units: &[Unit]) -> Result<Vec<Marked>, String> {
        if units.is_empty() {
            return Ok(Vec::new());
        }
        let text: String = units.iter().flat_map(|unit| [if unit.spaced { " " } else { "" }, unit.text.as_str()]).collect();
        // Its first answer is for the space before the text. Past the model's limit the words stay as they are.
        let mut answers = self.marker.mark(text.trim_start())?.into_iter().skip(1);
        let mut answer = |char: char| answers.next().unwrap_or_else(|| Marked { text: char.into(), ends: false });
        let mark = |(index, unit): (usize, &Unit)| {
            let mut whole = Marked { text: String::new(), ends: false };
            let space = (unit.spaced && index > 0).then_some(' ');
            for char in space.into_iter().chain(unit.text.chars()) {
                let next = answer(char);
                whole.text.push_str(&next.text);
                whole.ends |= next.ends;
            }
            whole
        };
        Ok(units.iter().enumerate().map(mark).collect())
    }
}

fn unspaced(char: char) -> bool {
    // Kana, Chinese characters (also the rarer ones) and their marks; Thai, Lao, Burmese and Khmer.
    matches!(char as u32, 0x3000..=0x30ff | 0x3400..=0x9fff | 0xf900..=0xfaff | 0x20000..=0x3ffff | 0x0e00..=0x0eff | 0x1000..=0x109f | 0x1780..=0x17ff)
}

fn units(text: &str, now: i64) -> Vec<Unit> {
    let text: Vec<char> = text.nfkc().flat_map(char::to_lowercase).collect();
    let mut units: Vec<Unit> = Vec::new();
    let mut open = false;
    let mut spaced = true;
    for (at, &char) in text.iter().enumerate() {
        let inside = |other: Option<&char>| other.is_some_and(|other| other.is_alphanumeric() && !unspaced(*other));
        let mark = ".,?!;:…。、？！，；：¿¡।؟،؛።፣፧\"“”„«»「」『』".contains(char);
        // "3.5" and "10:30" stay whole.
        if char.is_whitespace() || (mark && !(at > 0 && inside(text.get(at - 1)) && inside(text.get(at + 1)))) {
            open = false;
            spaced |= char.is_whitespace();
        } else if open && !unspaced(char) {
            units.last_mut().expect("open").text.push(char);
        } else {
            units.push(Unit { text: char.into(), spaced, start: now - LATE_MS, end: now });
            open = !unspaced(char);
            spaced = false;
        }
    }
    units
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Ends a sentence after each of these words and at the end, and puts a comma after "so".
    struct Fake(&'static [&'static str]);

    impl Marker for Fake {
        fn mark(&mut self, text: &str) -> Result<Vec<Marked>, String> {
            assert!(!text.starts_with(' ') && !text.contains("  "), "{text:?}");
            let text = format!(" {text}");
            Ok(text
                .char_indices()
                .map(|(at, char)| {
                    let to = at + char.len_utf8();
                    let word_ends = text[to..].is_empty() || text[to..].starts_with(' ') || unspaced(char);
                    let ends = word_ends && (self.0.iter().any(|word| text[..to].ends_with(word)) || text[to..].is_empty());
                    let comma = word_ends && text[..to].ends_with(" so");
                    Marked { text: format!("{char}{}", if ends { "." } else if comma { "," } else { "" }), ends }
                })
                .collect())
        }
    }

    fn partial(text: &str) -> Vec<Said> {
        vec![Said::Partial(text.into())]
    }

    fn line(start: i64, end: i64, text: &str) -> Said {
        Said::Line { start, end, text: text.into() }
    }

    #[test]
    fn a_sentence_becomes_a_line_once_enough_follows() {
        let mut fake = Fake(&["it"]);
        let mut sentences = Sentences::new(&mut fake);
        assert_eq!(sentences.take(partial("Don't worry"), 1_000).unwrap(), partial("don't worry"));
        assert_eq!(sentences.take(partial("Don't worry about it. There's"), 2_000).unwrap(), partial("don't worry about it. there's"));
        assert_eq!(
            sentences.take(partial("Don't worry about it. There's so much oil"), 3_000).unwrap(),
            vec![line(600, 2_000, "don't worry about it."), Said::Partial("there's so, much oil".into())]
        );
        // The engine ends its line in the middle of the sentence, which goes on in its next one.
        assert!(sentences.take(vec![line(700, 2_900, "Don't worry about it. There's so much oil")], 3_800).unwrap().is_empty());
        assert!(sentences.tick(4_000, false).unwrap().is_empty());
        // Paused, however long.
        assert!(sentences.tick(90_000, true).unwrap().is_empty());
        assert_eq!(sentences.take(partial("on this"), 90_500).unwrap(), partial("there's so, much oil on this"));
        sentences.take(vec![line(90_100, 90_600, "on this flywheel")], 91_400).unwrap();
        assert!(sentences.tick(91_600, false).unwrap().is_empty());
        assert_eq!(sentences.tick(92_000, false).unwrap(), vec![line(1_600, 90_600, "there's so, much oil on this flywheel.")]);
        assert!(sentences.tick(99_000, false).unwrap().is_empty());
    }

    #[test]
    fn long_speech_is_cut_at_a_comma() {
        let mut fake = Fake(&[]);
        let mut sentences = Sentences::new(&mut fake);
        let words = format!("{} so {}", vec!["word"; 20].join(" "), vec!["more"; 12].join(" "));
        let said = sentences.take(partial(&words), 1_000).unwrap();
        assert_eq!(said, vec![line(600, 1_000, &format!("{} so,", vec!["word"; 20].join(" "))), Said::Partial(vec!["more"; 12].join(" "))]);
    }

    #[test]
    fn scripts_without_spaces_and_numbers() {
        let mut fake = Fake(&["ね"]);
        let mut sentences = Sentences::new(&mut fake);
        let said = sentences.take(partial("天気がいいですね、散歩に行きま"), 1_000).unwrap();
        assert_eq!(said, vec![line(600, 1_000, "天気がいいですね."), Said::Partial("散歩に行きま".into())]);
        let texts: Vec<String> = units("It's 3.5 at 10:30, (OK)?", 0).into_iter().map(|unit| unit.text).collect();
        assert_eq!(texts, ["it's", "3.5", "at", "10:30", "(ok)"]);
    }

    #[test]
    fn a_line_that_ends_without_text_leaves_the_words_before_it() {
        let mut fake = Fake(&[]);
        let mut sentences = Sentences::new(&mut fake);
        sentences.take(vec![line(0, 900, "one two")], 1_700).unwrap();
        assert_eq!(sentences.take(partial("uh"), 1_800).unwrap(), partial("one two uh"));
        assert_eq!(sentences.take(partial(""), 1_900).unwrap(), partial("one two"));
        let mut out = Vec::new();
        sentences.finish(&mut out).unwrap();
        assert_eq!(out, vec![line(0, 900, "one two.")]);
    }
}
