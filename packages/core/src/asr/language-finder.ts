import { COMMON_LANGUAGES } from '../text/language';

/**
 * Decides which language is spoken in a video, from what a language model hears in it: SpeechBrain's ECAPA-TDNN
 * trained on VoxLingua107. The model answers for one stretch of speech at a time; this says which stretches to
 * play to it and when its answers are enough.
 */

/** The model's languages in the order of its output. `iw`, `jw` and `no` are older codes. */
const MODEL_LANGUAGES = (
  'ab af am ar as az ba be bg bn bo br bs ca ceb cs cy da de el en eo es et eu fa fi fo fr gl gn gu gv ha haw hi hr ht hu ' +
  'hy ia id is it iw ja jw ka kk km kn ko la lb ln lo lt lv mg mi mk ml mn mr ms mt my ne nl nn no oc pa pl ps pt ro ru ' +
  'sa sco sd si sk sl sn so sq sr su sv sw ta te tg th tk tl tr tt uk ur uz vi war yi yo zh'
).split(' ');
const OLDER_CODES: Record<string, string> = { he: 'iw', nb: 'no' };
/** Only what Glossa's language lists offer, which makes it right more often. */
const CANDIDATES = COMMON_LANGUAGES.map((code) => ({ code, at: MODEL_LANGUAGES.indexOf(OLDER_CODES[code] ?? code) }));

/** An answer this likely was right 98 times in 100, also with music under the speech. */
const SURE = 0.9;
/** The best guess after `GIVE_UP` seconds of speech counts from this on. */
const LIKELY = 0.5;
/** Seconds of speech after which to ask. The model is played all of it, but at most `LONGEST` seconds. */
const LOOKS = [3, 5, 7, 10, 15, 20, 25, 30];
const LONGEST = 15;
const GIVE_UP = LOOKS.at(-1)!;
/**
 * Once it's found, a look at each further stretch of speech notices an intro in another language: every 5 seconds while
 * an intro is likely, then every 10, up to `SETTLED` seconds.
 */
const checkAfter = (looked: number): number => (looked < GIVE_UP ? 5 : 10);
const SETTLED = 120;

/** The likeliest of Glossa's languages in the model's output (logarithms of probabilities), and how likely it is. */
export function likeliestLanguage(output: ArrayLike<number>): { language: string; odds: number } {
  if (output.length !== MODEL_LANGUAGES.length) throw new Error('This isn’t the language finder’s output.');
  const weights = CANDIDATES.map(({ at }) => Math.exp(output[at]!));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const best = weights.indexOf(Math.max(...weights));
  return { language: CANDIDATES[best]!.code, odds: total > 0 ? weights[best]! / total : 0 };
}

export class LanguageFinder {
  /** What was found, or null so far. */
  language: string | null = null;
  /** It listened long enough and can't tell. */
  gaveUp = false;
  private looked = 0;
  private asked = 0;
  /** Another language than the one found, heard in the last check. */
  private doubt: string | null = null;

  /** `unwanted`: nobody needs lines in this language, so it isn't settled on while something else may still follow. */
  constructor(private readonly unwanted?: string) {}

  /** No more looks are needed. */
  get done(): boolean {
    return this.gaveUp || (this.language !== null && this.looked >= SETTLED);
  }

  /** The stretch to play to the model now, in seconds of speech since the start, or null with too little `heard` yet. */
  next(heard: number): { from: number; to: number } | null {
    if (this.done) return null;
    const to = this.language === null ? LOOKS[this.asked]! : Math.min(SETTLED, this.looked + checkAfter(this.looked));
    if (heard < to) return null;
    const from = this.language === null ? Math.max(0, to - LONGEST) : this.looked;
    if (this.language === null) this.asked++;
    this.looked = to;
    return { from, to };
  }

  /** Takes the model's output for the stretch that `next` asked for. Returns the language if that settles or changes it. */
  hear(output: ArrayLike<number>): string | null {
    const { language, odds } = likeliestLanguage(output);
    if (this.language !== null) {
      const other = odds >= SURE && language !== this.language ? language : null;
      // One odd stretch isn't enough: a quote, a song.
      const changed = other !== null && other === this.doubt;
      this.doubt = changed ? null : other;
      if (!changed) return null;
      return (this.language = other);
    }
    const last = this.looked >= GIVE_UP;
    if (odds >= SURE ? language !== this.unwanted || last : last && odds >= LIKELY) return (this.language = language);
    if (last) this.gaveUp = true;
    return null;
  }
}
