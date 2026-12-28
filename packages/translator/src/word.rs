//! What one word means in its sentence. Alone, "right" in "I'll be right back" would be the opposite of "left".
//! The model says how much each word it writes came from each word it read, so the word's meaning can be cut
//! out of the sentence's translation.

use fxtranslate::engine::{Aligned, Engine, Token};
use std::ops::Range;

/// How much of a written word must come from the word asked for. Below it, the model wasn't looking anywhere
/// in particular and its translation of the word alone is better. Tried with 10 Japanese words whose meaning
/// depends on the sentence: 1 right alone, 7 in the sentence.
const SURE: f32 = 0.7;

/// Japanese particles that mark the topic, subject or object and add nothing to a meaning.
const PARTICLES: [char; 4] = ['は', 'が', 'を', 'も'];

/// The word's translation, or none if it isn't in the sentence.
pub fn in_sentence(engine: &Engine, sentence: &str, word: &str, spaces: bool) -> Option<String> {
    let alone = super::text::join_bytes(&engine.translate(word));
    let aligned = engine.translate_aligned(sentence);
    // A click in Japanese takes a noun with its particle, テーマは.
    let noun = word.strip_suffix(PARTICLES).filter(|noun| !noun.is_empty()).map(|noun| super::text::join_bytes(&engine.translate(noun)));
    Some(pick(&aligned, word, &alone, noun.as_deref(), spaces)?.unwrap_or(alone))
}

/// The part of the translation that stands for the word; `Some(None)` if the word alone says it better.
/// `noun` is the translation of the word without its particle.
fn pick(aligned: &Aligned, word: &str, alone: &str, noun: Option<&str>, spaces: bool) -> Option<Option<String>> {
    // Offsets are in UTF-16.
    let source: Vec<u16> = aligned.source_normalized.encode_utf16().collect();
    let wanted: Vec<u16> = word.encode_utf16().collect();
    let start = (!wanted.is_empty()).then(|| source.windows(wanted.len()).position(|part| part == wanted))??;
    let end = start + wanted.len();
    let asked: Vec<usize> = (0..aligned.source_tokens.len())
        .filter(|&i| aligned.source_tokens[i].begin < end && aligned.source_tokens[i].end > start)
        .collect();

    // Letters written as bytes shift what belongs together.
    if aligned.target_text.contains("<0x") || (spaces && says(&aligned.target_text, alone)) {
        return Some(None);
    }
    let target: Vec<u16> = aligned.target_text.encode_utf16().collect();
    let mut from_word = vec![0.0; target.len()];
    for (token, weights) in aligned.target_tokens.iter().zip(&aligned.alignments) {
        let weight: f32 = asked.iter().filter_map(|&i| weights.get(i)).sum();
        from_word[token.begin.min(target.len())..token.end.min(target.len())].fill(weight);
    }
    let words = if spaces { words(&target) } else { pieces(&aligned.target_tokens, &target) };
    let share = |range: &Range<usize>| from_word[range.clone()].iter().sum::<f32>() / range.len() as f32;
    let shares: Vec<f32> = words.iter().map(share).collect();
    // "今回のテーマは" gives "this time the theme", and the model ties "time" to テーマは as much as "theme". Where the
    // sentence has the noun's own translation, that's the meaning, without neighbours.
    if let Some(noun) = noun.filter(|_| spaces) {
        let noun = noun.trim_end_matches(['.', '!', '?']).to_lowercase();
        let found = (0..words.len()).find(|&i| shares[i] >= SURE && String::from_utf16_lossy(&target[words[i].clone()]).to_lowercase() == noun);
        if let Some(i) = found {
            return Some(Some(String::from_utf16_lossy(&target[words[i].clone()])));
        }
    }
    let Some(best) = (0..words.len()).max_by(|&a, &b| shares[a].total_cmp(&shares[b])).filter(|&best| shares[best] >= SURE) else {
        return Some(None);
    };
    // A word can become several, as "気" does in "be careful".
    let belongs = |i: usize| shares[i] > SURE / 2.0;
    let first = (0..best).rev().take_while(|&i| belongs(i)).last().unwrap_or(best);
    let last = (best + 1..words.len()).take_while(|&i| belongs(i)).last().unwrap_or(best);
    Some(Some(String::from_utf16_lossy(&target[words[first].start..words[last].end]).trim().to_owned()))
}

/// Whether the sentence's translation has this word, perhaps with an ending.
fn says(translation: &str, word: &str) -> bool {
    let word = word.trim_end_matches(['.', '!', '?']).to_lowercase();
    word.chars().count() > 2 && translation.to_lowercase().split(|c: char| !c.is_alphanumeric()).any(|other| other.starts_with(&word))
}

fn in_a_word(unit: u16) -> bool {
    // Half of a pair stands for a letter or symbol outside the usual ones.
    char::from_u32(unit.into()).is_none_or(|c| c.is_alphanumeric() || "'’-".contains(c) || is_mark(c))
}

/// Vowel signs and the like, which are part of a word in Hindi or Thai but no letters.
fn is_mark(c: char) -> bool {
    matches!(c as u32, 0x300..=0x36F | 0x591..=0x5C7 | 0x610..=0x61A | 0x64B..=0x65F | 0x900..=0xDFF | 0xE31..=0xE4E)
}

fn words(text: &[u16]) -> Vec<Range<usize>> {
    let mut words = Vec::new();
    let mut start = None;
    for i in 0..=text.len() {
        match (text.get(i).is_some_and(|unit| in_a_word(*unit)), start) {
            (true, None) => start = Some(i),
            (false, Some(from)) => {
                words.push(from..i);
                start = None;
            }
            _ => {}
        }
    }
    words
}

/// For languages that don't put spaces between words: the model's own pieces.
fn pieces(tokens: &[Token], text: &[u16]) -> Vec<Range<usize>> {
    tokens
        .iter()
        .map(|token| token.begin..token.end.min(text.len()))
        .filter(|range| range.start < range.end && text[range.clone()].iter().any(|unit| in_a_word(*unit)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tokens(text: &str, parts: &[&str]) -> Vec<Token> {
        // Offsets are in UTF-16.
        let offset = |bytes: usize| text[..bytes].encode_utf16().count();
        let mut at = 0;
        let mut tokens: Vec<Token> = parts
            .iter()
            .map(|part| {
                let begin = at + text[at..].find(part).unwrap();
                at = begin + part.len();
                Token { id: 0, begin: offset(begin), end: offset(at) }
            })
            .collect();
        tokens.push(Token { id: 0, begin: offset(text.len()), end: offset(text.len()) });
        tokens
    }

    /// "I'll be right back" in German, with what "right" and "back" gave to each word.
    fn example() -> Aligned {
        let source = "I'll be right back";
        let target = "Ich bin gleich wieder da";
        Aligned {
            source_normalized: source.into(),
            source_tokens: tokens(source, &["I'll", "be", "right", "back"]),
            target_text: target.into(),
            target_tokens: tokens(target, &["Ich", "bin", "gleich", "wieder", "da"]),
            alignments: vec![
                vec![1.0, 0.0, 0.0, 0.0, 0.0],
                vec![0.3, 0.6, 0.1, 0.0, 0.0],
                vec![0.0, 0.0, 0.9, 0.1, 0.0],
                vec![0.0, 0.0, 0.1, 0.8, 0.1],
                vec![0.0, 0.0, 0.2, 0.5, 0.3],
                vec![0.0, 0.0, 0.0, 0.0, 1.0],
            ],
        }
    }

    #[test]
    fn takes_the_meaning_from_the_sentence() {
        assert_eq!(pick(&example(), "right", "rechts", None, true), Some(Some("gleich".into())));
        assert_eq!(pick(&example(), "back", "zurück", None, true), Some(Some("wieder da".into())));
    }

    #[test]
    fn keeps_the_word_alone_when_that_is_better() {
        // The model wasn't sure.
        assert_eq!(pick(&example(), "be", "sein", None, true), Some(None));
        // The sentence says the same.
        assert_eq!(pick(&example(), "right", "Gleich.", None, true), Some(None));
        assert_eq!(pick(&example(), "left", "links", None, true), None);
        assert_eq!(pick(&example(), "", "", None, true), None);
    }

    /// "今回のテーマは" in English: the model ties "time", which is 今回, mostly to テーマは.
    #[test]
    fn takes_only_the_noun_where_the_sentence_has_its_translation() {
        let (source, target) = ("今回のテーマは", "this time the theme");
        let aligned = Aligned {
            source_normalized: source.into(),
            source_tokens: tokens(source, &["今回の", "テーマは"]),
            target_text: target.into(),
            target_tokens: tokens(target, &["this", "time", "the", "theme"]),
            alignments: vec![vec![0.96, 0.0], vec![0.35, 0.65], vec![0.55, 0.39], vec![0.0, 0.98], vec![0.0, 0.0]],
        };
        assert_eq!(pick(&aligned, "テーマは", "the theme is", Some("Theme"), true), Some(Some("theme".into())));
        // The sentence words it otherwise: all the model ties to it stays.
        assert_eq!(pick(&aligned, "テーマは", "the theme is", Some("subject"), true), Some(Some("time the theme".into())));
    }

    #[test]
    fn finds_words() {
        let text: Vec<u16> = "Don't, नमस्ते!".encode_utf16().collect();
        let found: Vec<String> = words(&text).into_iter().map(|range| String::from_utf16_lossy(&text[range])).collect();
        assert_eq!(found, ["Don't", "नमस्ते"]);
    }
}
