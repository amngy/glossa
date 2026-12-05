import { baseLanguage } from './language';

/** The parts of a `SpeechSynthesisVoice` this needs, so it works without browser types. */
export interface VoiceLike {
  lang: string;
  name: string;
  default?: boolean;
  /** False for voices that send the text to a remote speech service. */
  localService: boolean;
}

const normalized = (tag: string) => tag.replace('_', '-').toLowerCase();

/**
 * The on-device voice that best speaks `lang`: an exact regional match (pt-BR) over any other
 * regional variant, then natural-sounding voices. Voices that send the text to a remote service
 * are never picked (privacy). Returns undefined when no such voice speaks the language, so the
 * caller can say so instead of reading it with an English voice.
 */
export function pickVoice<T extends VoiceLike>(voices: readonly T[], lang: string): T | undefined {
  const wanted = normalized(lang);
  const score = (voice: T) =>
    (normalized(voice.lang) === wanted ? 4 : 0) + (/natural|neural/i.test(voice.name) ? 2 : 0) + (voice.default ? 1 : 0);
  return voices
    .filter((voice) => voice.localService && baseLanguage(voice.lang) === baseLanguage(lang))
    .sort((a, b) => score(b) - score(a))[0];
}

/** The languages the offline voice pack (Supertonic 3) speaks. It has no Chinese. */
const PACK_VOICE_LANGUAGES = new Set(
  'ar bg cs da de el en es et fi fr hi hr hu id it ja ko lt lv nl pl pt ro ru sk sl sv tr uk vi'.split(' '),
);

/**
 * `text` as the offline voice model wants it: wrapped in its language tag, in pieces short enough for
 * the model (it cuts longer input short). Undefined when it doesn't speak the language.
 */
export function packVoiceInput(text: string, lang: string): string[] | undefined {
  const base = baseLanguage(lang);
  if (!PACK_VOICE_LANGUAGES.has(base)) return undefined;
  const max = base === 'ja' || base === 'ko' ? 120 : 300;
  const pieces: string[] = [];
  let rest = text.replace(/[<>]/g, ' ').trim();
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const end = lastBreak(head);
    pieces.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) pieces.push(rest);
  return pieces.map((piece) => `<${base}>${piece}</${base}>`);
}

/** Where to cut `head`: after its last sentence end, else after its last comma or space, else at its end. */
function lastBreak(head: string): number {
  return (/^.*[.!?。！？]/s.exec(head) ?? /^.*[,、，\s]/s.exec(head))?.[0].length ?? head.length;
}
