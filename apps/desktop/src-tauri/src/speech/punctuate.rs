//! Puts punctuation and capitals into recognised speech, on the processor: the speech model leaves most of
//! them out, most of all in English. The model is 1-800-BAD-CODE's xlm-roberta_punctuation_fullstop_truecase
//! (Apache-2.0), run by ONNX Runtime; both are an optional download (setup.rs). This is the model and its
//! tokenizer; sentences.rs decides what to ask it.

use super::sentences::{Marked, Marker};
use ort::session::Session;
use ort::value::Tensor;
use std::collections::HashMap;
use std::path::Path;

/// The languages it was trained on. Others keep what the speech model wrote.
const LANGUAGES: &[&str] = &[
    "af", "am", "ar", "bg", "bn", "de", "el", "en", "es", "et", "fa", "fi", "fr", "gu", "hi", "hr", "hu", "id", "is", "it", "ja", "kk",
    "kn", "ko", "ky", "lt", "lv", "mk", "ml", "mr", "nl", "or", "pa", "pl", "ps", "pt", "ro", "ru", "rw", "so", "sr", "sw", "ta", "te",
    "tr", "uk", "zh",
];

/// What the model can put before and after a token, in the order of its answers.
const BEFORE: &[&str] = &["", "¿"];
const ACRONYM: &str = "acronym";
const AFTER: &[&str] = &["", ACRONYM, ".", ",", "?", "？", "，", "。", "、", "・", "।", "؟", "،", ";", "።", "፣", "፧"];

/// Its longest input, without the start and end tokens.
const MAX_TOKENS: usize = 254;

pub fn knows(language: &str) -> bool {
    LANGUAGES.contains(&language.split('-').next().unwrap_or(language))
}

pub struct Punctuation {
    tokenizer: Tokenizer,
    session: Session,
}

impl Punctuation {
    pub fn load(runtime: &Path, model: &Path, tokenizer: &Path) -> Result<Self, String> {
        let tokenizer = Tokenizer::parse(&std::fs::read(tokenizer).map_err(|e| e.to_string())?)?;
        // Only the first call loads the library; later ones find it loaded.
        let environment = ort::init_from(runtime).map_err(|e| e.to_string())?.with_telemetry(false).build().map_err(|e| e.to_string())?;
        // Two threads take 34 ms for 40 words on the owner's PC, and leave the rest to the video.
        let mut builder = Session::builder(&environment).map_err(|e| e.to_string())?.with_intra_threads(2).map_err(|e| e.to_string())?;
        let session = builder.commit_from_file(model).map_err(|e| e.to_string())?;
        Ok(Self { tokenizer, session })
    }
}

impl Marker for Punctuation {
    fn mark(&mut self, text: &str) -> Result<Vec<Marked>, String> {
        let mut tokens = self.tokenizer.split(text);
        // Sentences.rs never lets it get this long.
        tokens.truncate(MAX_TOKENS);
        let ids: Vec<i64> = [self.tokenizer.start].into_iter().chain(tokens.iter().map(|token| token.id)).chain([self.tokenizer.end]).collect();
        let count = ids.len();
        let input = Tensor::from_array(([1, count], ids)).map_err(|e| e.to_string())?;
        let outputs = self.session.run(ort::inputs![input]).map_err(|e| e.to_string())?;
        // Whole numbers or booleans, by output.
        let numbers = |index: usize| -> Result<Vec<i64>, String> {
            let output = &outputs[index];
            output
                .try_extract_tensor::<i64>()
                .map(|(_, values)| values.to_vec())
                .or_else(|_| output.try_extract_tensor::<bool>().map(|(_, values)| values.iter().map(|value| *value as i64).collect()))
                .map_err(|e| e.to_string())
        };
        let (before, after, capitals, ends) = (numbers(0)?, numbers(1)?, numbers(2)?, numbers(3)?);
        if before.len() != count || after.len() != count || ends.len() != count || capitals.len() % count != 0 {
            return Err("the punctuation model gave an unexpected answer".into());
        }
        let width = capitals.len() / count;
        let mut marked = Vec::new();
        for (index, token) in tokens.iter().enumerate() {
            let at = index + 1;
            let label = |labels: &[&'static str], values: &[i64]| labels.get(values[at] as usize).copied().unwrap_or("");
            let mark = label(AFTER, &after);
            let last = token.surface.chars().count() - 1;
            for (position, char) in token.surface.chars().enumerate() {
                let mut text = String::new();
                if position == token.word_start as usize {
                    text.push_str(label(BEFORE, &before));
                }
                if position < width && capitals[at * width + position] != 0 {
                    text.extend(char.to_uppercase());
                } else {
                    text.push(char);
                }
                if char != ' ' && (mark == ACRONYM || position == last) {
                    text.push_str(if mark == ACRONYM { "." } else { mark });
                }
                marked.push(Marked { text, ends: position == last && ends[at] != 0 });
            }
        }
        Ok(marked)
    }
}

/// A piece of the text, with a space first where a word starts.
struct Token {
    id: i64,
    surface: String,
    word_start: bool,
}

/// SentencePiece's unigram model: the most likely way to cut the text into known pieces.
struct Tokenizer {
    pieces: HashMap<String, (i64, f32)>,
    longest: usize,
    unknown: (i64, f32),
    start: i64,
    end: i64,
}

impl Tokenizer {
    /// Reads the pieces from a SentencePiece model file (a protocol buffer: field 1 of the model repeats, with
    /// the piece, its score and its type in fields 1 to 3).
    fn parse(file: &[u8]) -> Result<Self, String> {
        let mut pieces = HashMap::new();
        let (mut unknown, mut start, mut end, mut lowest) = (None, None, None, 0f32);
        let mut id = 0;
        for (field, value) in Fields(file) {
            let (1, Value::Bytes(piece)) = (field, value) else { continue };
            let (mut text, mut score, mut kind) = (String::new(), 0f32, 1);
            for (field, value) in Fields(piece) {
                match (field, value) {
                    (1, Value::Bytes(bytes)) => text = String::from_utf8_lossy(bytes).into_owned(),
                    (2, Value::Fixed(bits)) => score = f32::from_bits(bits),
                    (3, Value::Number(number)) => kind = number,
                    _ => {}
                }
            }
            match (kind, text.as_str()) {
                (2, _) => unknown = Some(id),
                (_, "<s>") => start = Some(id),
                (_, "</s>") => end = Some(id),
                // Normal pieces and the user's own.
                (1 | 4, _) => {
                    lowest = lowest.min(score);
                    pieces.insert(text.replace('▁', " "), (id, score));
                }
                _ => {}
            }
            id += 1;
        }
        let (Some(unknown), Some(start), Some(end)) = (unknown, start, end) else {
            return Err("the punctuation model’s word list can’t be read".into());
        };
        let longest = pieces.keys().map(|piece| piece.chars().count()).max().unwrap_or(1);
        Ok(Self { pieces, longest, unknown: (unknown, lowest - 10.0), start, end })
    }

    /// `text` has single spaces between words, and none at its ends.
    fn split(&self, text: &str) -> Vec<Token> {
        let text = format!(" {text}");
        let bounds: Vec<usize> = text.char_indices().map(|(at, _)| at).chain([text.len()]).collect();
        let count = bounds.len() - 1;
        // The best score up to each character, and the piece that ends there: where it starts and its id.
        let mut best: Vec<(f32, usize, i64)> = vec![(f32::NEG_INFINITY, 0, self.unknown.0); count + 1];
        best[0].0 = 0.0;
        for from in 0..count {
            let score = best[from].0;
            let mut single = false;
            for to in from + 1..=(from + self.longest).min(count) {
                let Some((id, piece)) = self.pieces.get(&text[bounds[from]..bounds[to]]) else { continue };
                single |= to == from + 1;
                if score + piece > best[to].0 {
                    best[to] = (score + piece, from, *id);
                }
            }
            if !single && score + self.unknown.1 > best[from + 1].0 {
                best[from + 1] = (score + self.unknown.1, from, self.unknown.0);
            }
        }
        let mut tokens: Vec<Token> = Vec::new();
        let mut to = count;
        while to > 0 {
            let (_, from, id) = best[to];
            let surface = &text[bounds[from]..bounds[to]];
            match tokens.last_mut() {
                // Neighbouring unknown characters are one token.
                Some(next) if id == self.unknown.0 && next.id == id => next.surface.insert_str(0, surface),
                _ => tokens.push(Token { id, surface: surface.to_owned(), word_start: false }),
            }
            to = from;
        }
        for token in &mut tokens {
            token.word_start = token.surface.starts_with(' ');
        }
        tokens.reverse();
        tokens
    }
}

enum Value<'a> {
    Number(u64),
    Fixed(u32),
    Bytes(&'a [u8]),
}

/// The fields of a protocol buffer message; ends at anything it can't read.
struct Fields<'a>(&'a [u8]);

impl<'a> Fields<'a> {
    fn number(&mut self) -> Option<u64> {
        let mut number = 0;
        for shift in (0..64).step_by(7) {
            let (byte, rest) = self.0.split_first()?;
            self.0 = rest;
            number |= u64::from(byte & 0x7f) << shift;
            if byte & 0x80 == 0 {
                return Some(number);
            }
        }
        None
    }

    fn take(&mut self, length: usize) -> Option<&'a [u8]> {
        let (taken, rest) = self.0.split_at_checked(length)?;
        self.0 = rest;
        Some(taken)
    }
}

impl<'a> Iterator for Fields<'a> {
    type Item = (u64, Value<'a>);

    fn next(&mut self) -> Option<Self::Item> {
        let key = self.number()?;
        let value = match key & 7 {
            0 => Value::Number(self.number()?),
            1 => Value::Bytes(self.take(8)?),
            2 => {
                let length = self.number()? as usize;
                Value::Bytes(self.take(length)?)
            }
            5 => Value::Fixed(u32::from_le_bytes(self.take(4)?.try_into().ok()?)),
            _ => return None,
        };
        Some((key >> 3, value))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn piece(text: &str, score: f32, kind: u8) -> Vec<u8> {
        let mut inner = vec![0x0a, text.len() as u8];
        inner.extend(text.as_bytes());
        inner.push(0x15);
        inner.extend(score.to_le_bytes());
        inner.extend([0x18, kind]);
        let mut field = vec![0x0a, inner.len() as u8];
        field.extend(inner);
        field
    }

    #[test]
    fn takes_the_likeliest_pieces() {
        let pieces = [("<s>", 0.0, 3), ("<pad>", 0.0, 3), ("</s>", 0.0, 3), ("<unk>", 0.0, 2), ("▁", -4.0, 1), ("a", -5.0, 1), ("b", -5.0, 1), ("▁ab", -6.0, 1)];
        let file: Vec<u8> = pieces.iter().flat_map(|(text, score, kind)| piece(text, *score, *kind)).collect();
        let tokenizer = Tokenizer::parse(&file).unwrap();
        assert_eq!((tokenizer.start, tokenizer.end), (0, 2));
        let tokens = tokenizer.split("aba xyb");
        let found: Vec<(i64, &str)> = tokens.iter().map(|token| (token.id, token.surface.as_str())).collect();
        assert_eq!(found, [(7, " ab"), (5, "a"), (4, " "), (3, "xy"), (6, "b")]);
        assert!(Tokenizer::parse(b"not a model").is_err());
    }

    /// With the real model in `GLOSSA_TEST_DIR`, against the Python package its author made for it.
    #[test]
    #[ignore = "downloads about 1.1 GB"]
    fn punctuates_like_the_original() {
        let files = crate::speech::setup::Files(std::env::var("GLOSSA_TEST_DIR").unwrap().into());
        let mut model = files.punctuation().unwrap();
        let first: Vec<i64> = model.tokenizer.split("where are you going i don't know maybe to the station").iter().map(|token| token.id).collect();
        assert_eq!(first, [7440, 621, 398, 7730, 17, 2301, 25, 18, 3714, 51139, 47, 70, 29398]);
        for (text, expected) in [
            (
                "might have to nuts at that or just don't worry about it work fine before she comes there's so much oil on this flywheel",
                "Might have to nuts at that, or just don't worry about it. Work fine before she comes. There's so much oil on this flywheel.",
            ),
            (
                "the other local beer is called manta insects were the first animals to take to the air",
                "The other local beer is called manta. Insects were the first animals to take to the air.",
            ),
            ("where are you going i don't know maybe to the station", "Where are you going? I don't know, maybe to the station."),
            (
                "ich weiß nicht ob er kommt aber wir sollten warten wo ist eigentlich dein bruder",
                "Ich weiß nicht, ob er kommt, aber wir sollten warten. Wo ist eigentlich dein Bruder?",
            ),
            ("今日は天気がいいですね散歩に行きましょうか", "今日は天気がいいですね、散歩に行きましょうか？"),
        ] {
            let started = std::time::Instant::now();
            let said: String = model.mark(text).unwrap().into_iter().map(|marked| marked.text).collect();
            println!("{:?} {said}", started.elapsed());
            assert_eq!(said.trim(), expected);
        }
    }
}
