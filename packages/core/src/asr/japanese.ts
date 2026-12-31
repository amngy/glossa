/**
 * Where Japanese sentences end, for speech models that hardly say so: Parakeet's Japanese model writes one full stop
 * at the end of the sound it gets, wherever that falls in the sentence, and mostly none inside it. The words and the
 * pauses after them tell. Measured on acted lines of games and anime, see `docs/sound-and-packs.md`.
 */

const POLITE = 'です|ます|ません|でした|ました|でしょう?|ましょう|ください|下さい|なさい|だろう?|じゃん|っす';
/** What only the end of a sentence has, so a short breath after it is enough. */
const ENDING = new RegExp(`(?:${POLITE})(?:[よねかわな]|よね|よな|っけ|もん)?$|(?:だよ|だね|だわ|だぞ|だぜ|よね|かな|かよ|のよ|のね|わよ|わね|っけ)$|[ぁ-ん][よわぞぜね]$`);
/** Plain verbs and adjectives end a sentence, but also stand before a noun (普通じゃない人), which only a real pause rules out. */
const PLAIN_ENDING = /[ぁ-ん][ただいうくぐすつぬぶむるなかの]$|^(?:はい|うん|ええ)$/;
/** These look like one of the endings and never are. */
const NO_ENDING = /(?:[こそあど]の|[こそあど]んな|[こそど]う|もう|[のたるない]よう|ような|とか|なんか|また)$/;
/** An ending needs a sentence before it: かな alone may be the start of a name. */
const SHORTEST = 4;
/** Endings that lead on to the rest of the sentence. */
const LEADS_ON = /(?:から|けど|けれど|けれども|ので|のに)$/;
/** With these the word before them isn't over yet: です|が, ます|けど. */
const CARRIES_ON = /^(?:[がねけしのっわなとー]|か(?!わ)|よ(?![ろうく]))/;
const BREATH = 0.27;
const PAUSE = 0.5;

/** The mark that belongs between recognised Japanese and what follows after `pause` seconds: 。, 、 or none. */
export function japaneseMark(before: string, next: string, pause: number): '。' | '、' | '' {
  if (pause < BREATH) return '';
  const goesOn = CARRIES_ON.test(next);
  if (LEADS_ON.test(before)) return goesOn ? '' : '、';
  if (NO_ENDING.test(before)) return '';
  if (ENDING.test(before) && before.length >= SHORTEST && (pause >= PAUSE || !goesOn)) return '。';
  return pause >= PAUSE && PLAIN_ENDING.test(before) && (before.length >= SHORTEST || /^[^ぁ-ん]|^(?:はい|うん|ええ)$/.test(before)) ? '。' : '';
}

/** A full stop after one of these is only where the speaker breathed: 今の私は。 */
const UNFINISHED = /(?:[ぁ-ん\p{Script=Han}\p{Script=Katakana}][はがをにへも]|[ぁ-ん][てで]|から|けど|けれど|けれども|ので|のに)。$/u;

/** `text` with a comma for its full stop, if that stands in the middle of a Japanese sentence; else undefined. */
export function reopened(text: string): string | undefined {
  const line = text.trimEnd();
  return UNFINISHED.test(line) ? `${line.slice(0, -1)}、` : undefined;
}

const HIRAGANA = /[ぁ-ゟ]/;

/**
 * Whether a line of Japanese can end between these characters. Words mostly start with a Chinese character or katakana
 * and end in hiragana. お and ご begin the word after them, and の belongs to it. (The desktop app cuts by the same rule, in lines.rs.)
 */
export function betweenJapaneseWords(before: string, next: string): boolean {
  if (!/[\p{L}\p{N}]/u.test(before)) return true;
  return HIRAGANA.test(before) && !/[おごの]/.test(before) && !HIRAGANA.test(next) && next !== 'ー';
}
