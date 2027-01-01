import type { Cue, DictionaryEntry, SubtitleTrack } from '@glossa/core';
import type { Settings } from '@/lib/settings';

/** `TrackOption.key` of the lines recognised from the video's audio. */
export const TRANSCRIPT_KEY = 'transcript';
/** `TrackOption.key` of the lines read from the video's picture. */
export const PICTURE_KEY = 'picture';
/** The `cueIndex` and `lineTranslations` key of the line still being recognised, which isn't in the track yet. */
export const LIVE_INDEX = -2;
/** A piece of text in a paused frame has this `cueIndex`, and those after it count down from it. */
export const PAGE_INDEX = -10;

export type Async<T> =
  | { state: 'idle' }
  /** `draft`: an earlier translation (of the live or a shorter line) shown until this one arrives. */
  | { state: 'loading'; message?: string; draft?: string }
  | { state: 'done'; value: T }
  /** `page`: the page of Glossa's settings that solves it. */
  | { state: 'error'; message: string; page?: string };

/**
 * A line's fallback translation. "needs-click" means the built-in browser
 * translator must download a language pack first, which browsers only
 * allow after a click. "needs-download" means the viewer downloads the
 * language in Glossa's settings (Firefox).
 * `covers`: the start of the line that the translation (or draft) is of, if it isn't the whole line.
 */
export type LineTranslation = (Async<string> & { covers?: string }) | { state: 'needs-click' } | { state: 'needs-download'; lang: string };

/** One piece of a line, as spoken, and what it means. */
export interface GlossPiece {
  source: string;
  gloss: string;
}

/** Where to draw a card, in pixels relative to the subtitle box. */
export interface CardAnchor {
  /** Horizontal center of the clicked element. */
  x: number;
  /** Top edge of the clicked element. */
  top: number;
  boxHeight: number;
  /** Allowed horizontal range, so the card stays inside the player. */
  minX: number;
  maxX: number;
  /** Bottom edge of the clicked element. */
  bottom: number;
  /** Room between the clicked element and the top of the player. */
  spaceAbove: number;
  /** Room between the clicked element and the bottom of the player. */
  spaceBelow: number;
  /** For a word in the list of all lines: its row, in the player. The card is drawn there, not at the subtitles. */
  listRow?: VideoBox;
}

/** A word on screen: its line, and where it starts in it. */
export interface WordPosition {
  cueIndex: number;
  start: number;
}

export interface CardState {
  id: number;
  kind: 'word' | 'sentence';
  /** Empty for sentence cards. */
  word: string;
  /** Where the clicked word starts in the line. */
  wordStart?: number;
  cueIndex: number;
  sentence: string;
  lang: string;
  anchor: CardAnchor;
  translation: Async<string>;
  entries: Async<DictionaryEntry[]>;
  /** The viewer asked their AI model for the definition after the dictionary had none. */
  aiLookup?: boolean;
  explanation: Async<string>;
  /** Why Listen did nothing, e.g. no voice for the language. */
  speechError?: { message: string; page?: string };
  /** Listen was pressed and nothing is heard yet. */
  speaking?: 'normal' | 'slow';
}

/** A subtitle track the viewer can pick in the toolbar. */
export interface TrackOption {
  key: string;
  name: string;
}

/** The video's position in the viewport, for overlays that aren't placed inside the site's player. */
export interface VideoBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface OverlayState {
  settings: Settings;
  /** There's a video to show subtitles over (on YouTube: a watch page). */
  active: boolean;
  status: 'idle' | 'loading' | 'ready' | 'no-subtitles' | 'error';
  error?: string;
  /** Shown in the toolbar in place of the status, e.g. while speech is being recognised. */
  notice?: string;
  /**
   * A download for the language of the video. `rough`: lines are written already, with the small pack. `picked`: the
   * viewer named it, else Glossa heard it. Null: Glossa couldn't tell the language, so the viewer picks it.
   */
  speechOffer?: { language: string; sizeMB: number; rough: boolean; picked: boolean } | { language: null; rough?: undefined; picked?: undefined };
  /** Why there are no subtitles and what helps, if the site's integration knows; shown with `no-subtitles`. */
  noSubtitlesHint?: string;
  /** Subtitle tracks the site offers for the current video. */
  tracks: TrackOption[];
  trackKey: string | null;
  track?: SubtitleTrack;
  /** A translation of `track` into the native language (on YouTube, its machine translation), when available. */
  translationTrack?: SubtitleTrack;
  /** The track's language was guessed, so the toolbar lets the viewer correct it. */
  languageGuessed: boolean;
  /** The viewer can load a subtitle file from their computer. */
  canLoadFile: boolean;
  /** Unset when the overlay fills its host (YouTube's player). */
  box?: VideoBox;
  /**
   * A line still being recognised, shown in place of `displayIndex`'s cue. Only the first `settledLength`
   * characters are final (clickable); the rest is provisional. Its translation lives at `LIVE_INDEX`.
   */
  live?: { cue: Cue; settledLength: number; previousIndex?: number };
  /** The transcript's lines show up word by word, so they start at a fixed place and keep room to grow. */
  wordByWord?: boolean;
  /** Index into `track.cues` of the line on screen, or -1. */
  displayIndex: number;
  /** The panel for questions about the video is open. */
  askOpen: boolean;
  /** The list of all lines is open. */
  listOpen: boolean;
  /** The last line that has started, on screen or not, or -1. */
  lineIndex: number;
  /** The furthest line playback got to: what comes after it could give the story away. */
  reachedIndex: number;
  lineTranslations: ReadonlyMap<number, LineTranslation>;
  /** Source-order glosses of transcribed lines (#46), keyed like `lineTranslations`, glossed pieces in order. */
  glosses: ReadonlyMap<number, readonly GlossPiece[]>;
  /** Whether the player's controls are showing (or the mouse is over the video); this reveals the toolbar. */
  controlsVisible: boolean;
  /**
   * Pixels from the bottom of the player to the top of its control bar.
   * The bar catches the mouse even while it's hidden, so the subtitles sit above it.
   */
  controlsHeight: number;
  /** The subtitles can be dragged below their usual spot, down to the screen's edge (the desktop app). */
  toScreenEdge?: boolean;
  /** The mouse is over the subtitles (with a short grace period after it leaves). */
  hovering: boolean;
  adShowing: boolean;
  /** The subtitle reader is installed. */
  pictureReady: boolean;
  /** Where the video's picture is drawn, in the viewport, while text is read from it. */
  pictureRect?: VideoBox;
  /** The other text in the paused frame, each piece as a line of its own. */
  picturePage?: Cue[];
  /** The language of that text, where it was read next to subtitles that may be in another one. */
  picturePageLang?: string;
  /** How far the viewer dragged the lines up from over the picture's text, in percent of the player's height. */
  pictureLift?: number;
  playerHeight: number;
  card?: CardState;
  /** The word picked with the keyboard, which has the focus (or its card has). The video is paused meanwhile. */
  picking?: WordPosition;
  /** `vocabKey`s of saved words, for highlighting. */
  savedKeys: ReadonlySet<string>;
  /** `vocabKey`s of words marked as known: never highlighted. */
  knownKeys: ReadonlySet<string>;
  browserTranslatorMissing: boolean;
}

export function initialState(settings: Settings): OverlayState {
  return {
    settings,
    active: false,
    languageGuessed: false,
    canLoadFile: false,
    status: 'idle',
    tracks: [],
    trackKey: null,
    displayIndex: -1,
    askOpen: false,
    listOpen: false,
    lineIndex: -1,
    reachedIndex: -1,
    lineTranslations: new Map(),
    glosses: new Map(),
    controlsVisible: false,
    controlsHeight: 0,
    hovering: false,
    adShowing: false,
    pictureReady: false,
    playerHeight: 480,
    savedKeys: new Set(),
    knownKeys: new Set(),
    browserTranslatorMissing: false,
  };
}
