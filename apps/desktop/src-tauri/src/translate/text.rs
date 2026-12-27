//! Small repairs to what the models write.

/// Characters the model has no piece for come out as bytes, "<0xC3><0x9C>" for "Ü". This puts them together.
pub fn join_bytes(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut bytes = Vec::new();
    let mut rest = text;
    loop {
        if let Some(byte) = byte(rest) {
            bytes.push(byte);
            rest = &rest[BYTE..];
            continue;
        }
        if !bytes.is_empty() {
            // A model can also write bytes that make no character: they're left out.
            out.extend(String::from_utf8_lossy(&bytes).chars().filter(|c| *c != char::REPLACEMENT_CHARACTER && !c.is_control()));
            bytes.clear();
        }
        let Some(next) = rest.chars().next() else { return out };
        out.push(next);
        rest = &rest[next.len_utf8()..];
    }
}

/// The length of "<0xC3>".
const BYTE: usize = 6;

fn byte(text: &str) -> Option<u8> {
    let digits = text.strip_prefix("<0x")?.get(..3)?.strip_suffix('>')?;
    u8::from_str_radix(digits, 16).ok()
}

/// Whether the language puts spaces between words.
pub fn has_spaces(tag: &str) -> bool {
    !["ja", "zh", "th"].contains(&tag.split(['-', '_']).next().unwrap_or(tag))
}

/// What goes between two translated sentences: what was between them, but languages without spaces have
/// nothing there and others need one.
pub fn between(original: &str, spaces: bool) -> &str {
    if original.is_empty() && spaces { " " } else { original }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn puts_bytes_together() {
        assert_eq!(join_bytes("Hé, <0xC3><0x9C>dv újra!"), "Hé, Üdv újra!");
        assert_eq!(join_bytes("<0xE2><0x99><0xAA> la <0xE2><0x99><0xAA>"), "♪ la ♪");
        assert_eq!(join_bytes("<0x3C>b<0x3E>"), "<b>");
        assert_eq!(join_bytes("a<0xC3>b"), "ab");
        assert_eq!(join_bytes("<0xZZ> <0x"), "<0xZZ> <0x");
        assert_eq!(join_bytes("<0xé>"), "<0xé>");
    }

    #[test]
    fn puts_a_space_between_sentences_where_the_language_has_them() {
        assert_eq!(between("", has_spaces("en")), " ");
        assert_eq!(between("", has_spaces("zh-Hant")), "");
        assert_eq!(between("  ", has_spaces("ja")), "  ");
    }
}
