import { baseLanguage, languageName } from './language';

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

/**
 * How fast Listen reads, normally and slowly. System voices count 1 as their own pace. The offline voice
 * talks faster than people do at 1 (Japanese about 9 morae a second, English about 190 words a minute), so
 * it synthesizes at a lower `speed`. For Slow that sound is stretched to `slowPlayback`, which slows the words
 * themselves; a lower `speed` mostly lengthens the pauses.
 */
export const SPEECH_RATES = {
  system: { normal: 0.9, slow: 0.6 },
  pack: { speed: 0.85, slowPlayback: 0.7 },
} as const;

/** Where the system that `userAgent` names adds a voice. Browsers read the list of voices when they start. */
function whereToAddVoice(userAgent: string, language: string): string {
  if (/Android/.test(userAgent)) return `in Android’s settings: search for “Text-to-speech”, then install ${language} voice data`;
  if (/Windows/.test(userAgent)) return `in Windows: Settings → Time & language → Speech → Add voices → ${language}. Then restart the browser`;
  if (/Mac/.test(userAgent)) return `on your Mac: System Settings → Accessibility → Spoken Content → System voice → Manage Voices → ${language}. Then restart the browser`;
  return `to your system, for example the package espeak-ng. Then restart the browser`;
}

/** What to do when Listen finds no voice. `pack`: Glossa's offline voice speaks `lang` but isn't installed. */
export function noVoice(lang: string, pack: boolean, userAgent: string): { message: string; page?: string } {
  const language = languageName(lang);
  const steps = whereToAddVoice(userAgent, language);
  return pack
    ? { message: `Your computer has no ${language} voice. Install Glossa’s extra voice, or add one ${steps}.`, page: 'watching' }
    : { message: `Your computer has no ${language} voice. Add one ${steps}.` };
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

/**
 * `samples` played at `rate` (below 1: slower) with the voice as high as before: 30 ms slices are laid over each
 * other every 15 ms, taken from the sound at `rate` times that step. Each is moved by up to 10 ms to where it
 * continues the slice before best, so the waves line up instead of buzzing (WSOLA).
 */
export function stretch(samples: Float32Array, sampleRate: number, rate: number): Float32Array {
  const hop = Math.round(sampleRate * 0.015);
  const reach = Math.round(sampleRate * 0.01);
  const out = new Float32Array(Math.round(samples.length / rate));
  let previous = -hop;
  for (let at = 0; at < out.length; at += hop) {
    const target = Math.round(at * rate);
    const wanted = previous + hop;
    let best = target;
    let bestScore = -Infinity;
    for (let from = Math.max(0, target - reach); from <= target + reach; from += 4) {
      let product = 0;
      let energy = 1e-9;
      for (let i = 0; i < hop; i += 3) {
        const sample = samples[from + i] ?? 0;
        product += sample * (samples[wanted + i] ?? 0);
        energy += sample * sample;
      }
      const score = product / Math.sqrt(energy);
      if (score > bestScore) [best, bestScore] = [from, score];
    }
    // The two halves of this window and of its neighbours add up to 1.
    for (let i = 0; i < 2 * hop && at + i < out.length; i++) {
      out[at + i]! += (samples[best + i] ?? 0) * (0.5 - 0.5 * Math.cos((Math.PI * i) / hop));
    }
    previous = best;
  }
  return out;
}
