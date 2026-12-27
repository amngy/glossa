//! Translates lines and words with the models Mozilla trains for Firefox, run on the processor by `fxtranslate`.
//! The Windows app uses it as a library (apps/desktop/src-tauri/src/translate), and the extension as WebAssembly in
//! browsers that have no translator for extensions (apps/extension/entrypoints/translator-worker.ts).

mod text;
#[cfg(target_family = "wasm")]
mod wasm;
mod word;

pub use fxtranslate::engine::Engine;
pub use fxtranslate::shortlist::Shortlist;

use fxtranslate::segment::{IcuSegmenter, Segmenter};
use std::borrow::Borrow;

/// Far more than a subtitle, in bytes. The time grows with the square of a sentence's length.
pub const LONGEST: usize = 2000;

/// Translates a line, or a word as it's meant in `sentence`. With two engines, the first writes what the second reads
/// (English). `to` is the tag of the language that comes out.
pub fn run<E: Borrow<Engine>>(engines: &[E], text: &str, sentence: Option<&str>, to: &str) -> Result<String, String> {
    if text.len().max(sentence.map_or(0, str::len)) > LONGEST {
        return Err("This text is too long for the built-in translator.".into());
    }
    Ok(match sentence {
        Some(sentence) => translate_word(engines, text, sentence, to),
        None => translate(engines, text, to),
    })
}

/// Sentence by sentence, as the models learnt it, and through English if there are two engines.
fn translate<E: Borrow<Engine>>(engines: &[E], line: &str, to: &str) -> String {
    let spans = IcuSegmenter::new().sentences(line);
    let mut out = String::new();
    let mut end = 0;
    for span in &spans {
        let sentence =
            engines.iter().fold(span.of(line).to_owned(), |sentence, engine| text::join_bytes(&engine.borrow().translate_long(&sentence)));
        if !out.is_empty() {
            out.push_str(text::between(&line[end..span.start], text::has_spaces(to)));
        }
        out.push_str(sentence.trim());
        end = span.end;
    }
    out
}

fn translate_word<E: Borrow<Engine>>(engines: &[E], word: &str, line: &str, to: &str) -> String {
    let spans = IcuSegmenter::new().sentences(line);
    let sentence = spans.iter().map(|span| span.of(line)).find(|sentence| sentence.contains(word));
    let (Some(sentence), Some((first, rest))) = (sentence, engines.split_first()) else { return translate(engines, word, to) };
    // English, between two engines, has spaces.
    let spaces = !rest.is_empty() || text::has_spaces(to);
    match word::in_sentence(first.borrow(), sentence, word, spaces) {
        Some(meaning) if rest.is_empty() => meaning,
        Some(meaning) => translate(rest, &meaning, to),
        None => translate(engines, word, to),
    }
}
