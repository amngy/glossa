import { baseLanguage, glossAfter, languageName, rubyIn, tokenize, type Cue, type RubySpan, type PictureRow } from '@glossa/core';
import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Logo } from '@/components/Logo';
import { languageOptions, likelyLanguages, type LanguageOption } from '@/lib/languages';
import { downloadPage } from '@/lib/local-translator';
import { press } from '@/lib/overlay-root';
import { MAX_SUBTITLE_POSITION, SCREEN_EDGE_POSITION } from '@/lib/settings';
import { useStore, type Store } from '@/lib/store';
import { vocabKey } from '@/lib/vocab-store';
import type { SubtitleController } from './controller';
import { AskPanel } from './AskPanel';
import { AskIcon, CloseIcon, DownloadIcon, FileIcon, HistoryIcon, ListIcon, MouseIcon, NextIcon, PauseLineIcon, PictureTextIcon, PreviousIcon, ReplayIcon, SettingsIcon, SparkleIcon, TranslateIcon } from './icons';
import { clock, LineList } from './LineList';
import { controlScale, useLook } from './look';
import { readingSpans } from './readings';
import { PREVIOUS_LINE_SECONDS } from './spoken-line';
import { LIVE_INDEX, PAGE_INDEX, PICTURE_KEY, TRANSCRIPT_KEY, type CardAnchor, type CardState, type GlossPiece, type LineTranslation, type OverlayState, type VideoBox } from './state';
import { WordCard } from './WordCard';
import { findWord, positionOf } from './word-focus';

/** Keeps keyboard focus on the player so YouTube's shortcuts keep working after a click. */
const keepFocus = (event: MouseEvent) => event.preventDefault();

const TRANSLATION_LABELS = { show: 'Translation: shown', blur: 'Translation: blurred until hover', hide: 'Translation: hidden' };

/** Lets the viewer drag the subtitles up or down, for example off subtitles burned into the video. */
function startMove(event: PointerEvent, controller: SubtitleController, rootRef: RefObject<HTMLDivElement>, maxRaise: number) {
  if (event.button !== 0 || !rootRef.current) return;
  event.preventDefault();
  const handle = event.currentTarget as HTMLElement;
  // Lines over text in the picture have their own place, which dragging moves them from.
  if (rootRef.current.querySelector('.glossa-over-picture')) return liftOverPicture(event, handle, controller, rootRef.current);
  const height = rootRef.current.getBoundingClientRect().height || 1;
  const startY = event.clientY;
  const lowest = lowestPosition(controller.store.get(), rootRef.current);
  const startPosition = Math.max(lowest, Math.min(maxRaise, controller.store.get().settings.subtitlePosition));
  const positionAt = (y: number) => {
    const position = Math.min(maxRaise, startPosition + ((startY - y) / height) * 100);
    if (position > lowest) return position;
    // Dragged as far as they go: they stay at the edge, however tall the lines are later.
    return lowest < 0 ? SCREEN_EDGE_POSITION : 0;
  };
  handle.setPointerCapture(event.pointerId);
  const move = (e: PointerEvent) => controller.moveSubtitles(positionAt(e.clientY), false);
  const end = (e: PointerEvent) => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', end);
    handle.removeEventListener('pointercancel', end);
    controller.moveSubtitles(positionAt(e.clientY), true);
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}

function liftOverPicture(event: PointerEvent, handle: HTMLElement, controller: SubtitleController, root: HTMLElement) {
  const player = root.getBoundingClientRect();
  const subs = handle.closest('.glossa-subs')!.getBoundingClientRect();
  const height = player.height || 1;
  const startY = event.clientY;
  const from = controller.store.get().pictureLift ?? 0;
  // Only as far as the lines can be seen to go, or dragging back would first have to undo the rest.
  const by = (y: number) => Math.max(subs.bottom - player.bottom, Math.min(subs.top - player.top, startY - y));
  const move = (e: PointerEvent) => controller.moveOverPicture(from + (by(e.clientY) / height) * 100);
  const end = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', end);
    handle.removeEventListener('pointercancel', end);
  };
  handle.setPointerCapture(event.pointerId);
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}

/** The position at which the lines as they are now reach the screen's edge; 0 where they stop at their usual spot. */
function lowestPosition({ toScreenEdge, controlsHeight, playerHeight }: OverlayState, root: HTMLElement): number {
  if (!toScreenEdge || !playerHeight) return 0;
  // Room kept free under a short line (style.css) can go below the edge too.
  const room = root.querySelector('.glossa-growing .glossa-room');
  const last = room?.lastElementChild;
  const empty = room && last ? Math.max(0, room.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom) : 0;
  return -((controlsHeight + empty) / playerHeight) * 100;
}

export function useAnchor(subsRef: RefObject<HTMLDivElement>, rootRef: RefObject<HTMLDivElement>) {
  return (element: Element): CardAnchor => {
    const box = subsRef.current!.getBoundingClientRect();
    const root = rootRef.current!.getBoundingClientRect();
    const target = element.getBoundingClientRect();
    // Readings stick out above the word.
    const wordTop = Math.min(target.top, ...[...element.querySelectorAll('rt')].map((reading) => reading.getBoundingClientRect().top));
    // Over the first row, the card stands clear of the panel, however thick a style makes it.
    const panelTop = element.closest('.glossa-current, .glossa-previous')?.getBoundingClientRect().top ?? wordTop;
    const top = wordTop - panelTop < target.height / 2 ? Math.min(wordTop, panelTop) : wordTop;
    const margin = 8;
    return {
      x: target.left - box.left + target.width / 2,
      top: top - box.top,
      bottom: target.bottom - box.top,
      boxHeight: box.height,
      minX: root.left - box.left + margin,
      maxX: root.right - box.left - margin,
      spaceAbove: top - root.top,
      spaceBelow: root.bottom - target.bottom,
    };
  };
}

/** Whether the picked word's meaning shows under it. There's room for it from the click on, so nothing moves when it arrives. */
function showsMeaning({ card, settings }: OverlayState): boolean {
  return card?.kind === 'word' && card.cueIndex > PAGE_INDEX && settings.wordMeaning && card.translation.state !== 'idle' && card.translation.state !== 'error';
}

/** What the picked word means, between its row and the next. It has the card's translation, so it asks for nothing new. */
function Meaning({ card, lang }: { card: CardState; lang: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const text = card.translation.state === 'done' ? card.translation.value : '';
  // Keep it on the line's panel: widen a panel that is narrower, and move it in from the edges.
  useLayoutEffect(() => {
    const meaning = ref.current;
    const panel = meaning?.closest<HTMLElement>('.glossa-current, .glossa-previous');
    if (!meaning || !panel) return;
    meaning.style.translate = '';
    panel.style.minWidth = `${meaning.offsetWidth}px`;
    const inner = meaning.getBoundingClientRect();
    const outer = panel.getBoundingClientRect();
    const margin = 6;
    const shift = Math.max(outer.left + margin - inner.left, 0) + Math.min(outer.right - margin - inner.right, 0);
    if (shift) meaning.style.translate = `${shift}px`;
    return () => {
      panel.style.minWidth = '';
    };
  });
  return (
    <>
      <span class="glossa-meaning-room" />
      {text && (
        <span ref={ref} class="glossa-meaning" lang={lang}>
          {text}
        </span>
      )}
    </>
  );
}

/** A recognised line is gone for a moment between being spoken and being finished: the picking waits this long for it. */
const LINE_GAP_MS = 600;

/**
 * Keeps the focus where the keyboard is picking words: on the word, or on its card while that's open.
 * Real focus, so that screen readers follow it and Tab goes on from there.
 */
export function usePickingFocus(rootRef: RefObject<HTMLDivElement>, { picking, card }: OverlayState, controller: SubtitleController) {
  const focusedFor = useRef<string>();
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!picking) {
      focusedFor.current = undefined;
      return;
    }
    const target = card ? root?.querySelector<HTMLElement>('.glossa-card') : root && findWord(root, picking);
    // The whole overlay is gone (an ad).
    if (!root) return controller.stopPicking();
    if (!target) {
      const timer = setTimeout(() => controller.stopPicking(), LINE_GAP_MS);
      return () => clearTimeout(timer);
    }
    const wanted = card ? `card ${card.id}` : `${picking.cueIndex} ${picking.start}`;
    // A button of the toolbar or the card keeps it, until the button is gone.
    const inside = root.contains((root.getRootNode() as ShadowRoot | Document).activeElement);
    if (wanted !== focusedFor.current || !inside) target.focus({ preventScroll: true });
    focusedFor.current = wanted;
    if (!card) controller.pickWord(positionOf(target));
  });
}

/** Picking ends when the focus leaves the overlay (Tab, a click on the page), not when the window loses it. */
export function pickingFocusOut(event: FocusEvent, controller: SubtitleController): void {
  const root = event.currentTarget as HTMLElement;
  if (event.relatedTarget && !root.contains(event.relatedTarget as Node)) return controller.stopPicking();
  // The focused button or card may just have gone, and the focus moves on once that's drawn.
  setTimeout(() => {
    const inside = root.contains((root.getRootNode() as ShadowRoot | Document).activeElement);
    const { picking } = controller.store.get();
    if (picking && !inside && findWord(root, picking) && document.hasFocus()) controller.stopPicking();
  });
}

export function Line({
  cue,
  index,
  state,
  controller,
  anchorFor,
  tabStop = false,
  settledLength = Infinity,
  placeOf,
}: {
  cue: Cue;
  index: number;
  state: OverlayState;
  controller: SubtitleController;
  anchorFor: (element: Element) => CardAnchor;
  /** Tab reaches this line (at its first word, or the picked one). */
  tabStop?: boolean;
  /** Words starting at or after this many characters are provisional: grey and not clickable. */
  settledLength?: number;
  /** For a line that's in the video's picture: where the word from `start` to `end` is. Its words lie over it. */
  placeOf?: (start: number, end: number) => Record<string, string> | undefined;
}) {
  const lang = (index <= PAGE_INDEX ? state.picturePageLang : undefined) ?? state.track!.lang;
  const tokens = useMemo(() => tokenize(cue.text, lang), [cue.text, lang]);
  const wantReadings = state.settings.showReadings && ['ja', 'zh'].includes(baseLanguage(lang)) && settledLength === Infinity;
  const [spans, setSpans] = useState<RubySpan[]>([]);
  useEffect(() => {
    let current = true;
    setSpans([]);
    if (wantReadings) void readingSpans(cue.text, lang, state.settings.japaneseReadings).then((found) => current && setSpans(found));
    return () => {
      current = false;
    };
  }, [cue.text, wantReadings, state.settings.japaneseReadings]);
  let offset = 0;
  const selected = state.card?.kind === 'word' && state.card.cueIndex === index ? state.card.word : null;
  // A word can be in the line twice: only the one that was clicked is picked.
  const starts: number[] = [];
  if (selected !== null) {
    let at = 0;
    for (const token of tokens) {
      if (token.text === selected) starts.push(at);
      at += token.text.length;
    }
  }
  const clicked = state.card?.wordStart;
  const { picking } = state;
  const firstWord = tokens.findIndex((token) => token.isWord);
  const firstStart = tokens.slice(0, firstWord).reduce((length, token) => length + token.text.length, 0);
  const tabStart = picking ? (picking.cueIndex === index ? picking.start : -1) : tabStop ? firstStart : -1;
  const pickedAt = clicked !== undefined && starts.includes(clicked) ? clicked : starts[0];

  return (
    // An application, so that screen readers leave the arrow keys to it. They read its label, not what's inside.
    <div class="glossa-line" lang={lang} role="application" aria-roledescription="subtitle line" aria-label={cue.text}>
      {tokens.map((token, i) => {
        const start = offset;
        offset += token.text.length;
        if (!token.isWord) {
          if (placeOf) return null;
          const parts = token.text.split('\n');
          return parts.map((part, j) => [j > 0 && <br key={`${i}-${j}-br`} />, part]);
        }
        if (start >= settledLength) return <span key={i} class="glossa-word-provisional">{token.text}</span>;
        const classes = ['glossa-word'];
        const key = vocabKey(token.text, lang);
        if (!state.knownKeys.has(key)) {
          if (state.savedKeys.has(key)) classes.push('glossa-word-saved');
          else if (state.settings.markNewWords) classes.push('glossa-word-new');
        }
        if (start === pickedAt) classes.push('glossa-word-selected');
        return (
          <span
            key={i}
            class={classes.join(' ')}
            role="button"
            aria-haspopup="dialog"
            aria-description={classes.includes('glossa-word-saved') ? 'saved word' : undefined}
            tabIndex={start === tabStart ? 0 : -1}
            data-cue={index}
            data-start={start}
            style={placeOf?.(start, offset)}
            onFocus={() => controller.pickWord({ cueIndex: index, start })}
            onMouseDown={keepFocus}
            onClick={(event) => {
              if (picking) controller.pickWord({ cueIndex: index, start });
              controller.openWordCard(token.text, index, anchorFor(event.currentTarget), start);
            }}
          >
            {rubyIn(cue.text, spans, start, offset).map((part, j) =>
              part.ruby ? (
                <ruby key={j}>
                  {part.text}
                  <rt>{part.ruby}</rt>
                </ruby>
              ) : (
                part.text
              ),
            )}
            {start === pickedAt && !placeOf && showsMeaning(state) && <Meaning card={state.card!} lang={state.settings.nativeLanguage} />}
          </span>
        );
      })}
    </div>
  );
}

export function translates({ settings, track }: OverlayState): boolean {
  return !!track && settings.translationDisplay !== 'hide' && baseLanguage(track.lang) !== baseLanguage(settings.nativeLanguage);
}

function Retry({ message, onClick }: { message: string; onClick: () => void }) {
  return (
    <button class="glossa-translation glossa-translation-action" title={message} onMouseDown={keepFocus} onClick={onClick}>
      Translation failed: retry
    </button>
  );
}

function lineTranslation(index: number, state: OverlayState, controller: SubtitleController): LineTranslation | undefined {
  const fromTrack = controller.translations.fromTrack(index);
  const own = state.lineTranslations.get(index);
  // The site's translation fills in while the viewer's own translator is still working (or failed).
  return fromTrack && (!controller.translations.prefersOwn() || own?.state !== 'done') ? { state: 'done', value: fromTrack } : own;
}

/**
 * Has a screen reader say each finished line, or its translation, if the viewer asked for it. Lines still being
 * recognised are left out: they change with every word.
 */
function Announcer({ state, controller }: { state: OverlayState; controller: SubtitleController }) {
  const { settings, track, displayIndex } = state;
  if (settings.announceLines === 'off') return null;
  const cue = track?.cues[displayIndex];
  const translated = settings.announceLines === 'translation' && translates(state);
  const translation = translated && cue ? lineTranslation(displayIndex, state, controller) : undefined;
  const text = !cue ? '' : !translated ? cue.text : translation?.state === 'done' ? translation.value : '';
  return (
    <div class="glossa-announcer" aria-live="polite" lang={translated ? settings.nativeLanguage : track?.lang}>
      {text}
    </div>
  );
}

const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function Translation({ index, state, controller }: { index: number; state: OverlayState; controller: SubtitleController }) {
  const { settings } = state;
  if (!translates(state)) return null;

  const line = lineTranslation(index, state, controller);
  const blurred = settings.translationDisplay === 'blur' ? ' glossa-blurred' : '';
  const text = line?.state === 'done' ? line.value : line?.state === 'loading' ? line.draft : undefined;
  // The rest of the line, piece by piece, goes on in the same row until the whole line is translated. A row of its
  // own would push the translation down and let it jump back up at the end.
  const whole = line?.state === 'done' && line.covers === undefined;
  const covers = line && 'covers' in line ? line.covers : undefined;
  const rest = whole || settings.sourceGloss !== 'pending' ? [] : glossAfter(state.glosses.get(index) ?? [], text ? (covers ?? '') : '');
  // A title that's already in the language translated into comes back as it was: not worth writing over the picture.
  const cue = state.track?.cues[index];
  if (cue?.picture && text && letters(text) === letters(cue.text)) return null;
  if (text || rest.length > 0) {
    return (
      <div class={`glossa-translation${blurred}`}>
        {text}
        {rest.length > 0 && (
          <span class="glossa-rest">
            {text && ' · '}
            <GlossPieces pieces={rest} />
          </span>
        )}
      </div>
    );
  }

  switch (line?.state) {
    case 'loading':
      return <div class="glossa-translation glossa-muted">…</div>;
    case 'needs-click':
      return (
        <button class="glossa-translation glossa-translation-action" onMouseDown={keepFocus} onClick={() => controller.translateLineNow(index)}>
          Show translation (the first time downloads a language pack)
        </button>
      );
    case 'needs-download':
      return (
        <button class="glossa-translation glossa-translation-action" onMouseDown={keepFocus} onClick={() => controller.openSettings(downloadPage(line.lang))}>
          Download the {languageName(line.lang)} translation in Glossa’s settings
        </button>
      );
    case 'error':
      // Lines that show up word by word share one message below them.
      return wordByWord(state) ? null : <Retry message={line.message} onClick={() => controller.translateLineNow(index)} />;
    default:
      return null;
  }
}

const wordByWord = (state: OverlayState): boolean => !!state.wordByWord && state.trackKey === TRANSCRIPT_KEY;

/** Says once that translating fails, and keeps saying it until a line is translated. */
function TranslationFailed({ indexes, state, controller }: { indexes: number[]; state: OverlayState; controller: SubtitleController }) {
  if (!translates(state)) return null;
  for (const index of indexes) {
    const line = state.lineTranslations.get(index);
    if (line?.state === 'error') return <Retry message={line.message} onClick={() => controller.translateLineNow(index)} />;
    if (line && line.state !== 'loading') return null;
  }
  return null;
}

/** The likely languages, then the others. */
/** What Glossa heard, when it needs the viewer for more: a download, or the language itself. */
function SpeechOffer({ offer, small, controller }: { offer: NonNullable<OverlayState['speechOffer']>; /** The player has no room for the sentence. */ small: boolean; controller: SubtitleController }) {
  const { language } = offer;
  const name = language && languageName(language);
  return (
    <div class="glossa-offer" role="group" aria-label="Glossa’s speech recognition">
      <strong>{!name ? 'Glossa can’t tell which language this is' : offer.picked ? `${name} needs a download` : `This sounds like ${name}`}</strong>
      {language && (
        <>
          {!small && <span>{offer.rough ? 'These lines are rough. A better download makes far fewer mistakes.' : 'Glossa can write subtitles for it after one download.'}</span>}
          <button class="glossa-offer-main" onClick={() => controller.getSpeech(language)}>
            Get {name} speech ({Math.round(offer.sizeMB)} MB)
          </button>
        </>
      )}
      <select
        class="glossa-select"
        aria-label="Spoken language"
        value=""
        onChange={(event) => controller.setSpokenLanguage(event.currentTarget.value)}
      >
        <option value="">{name ? `Not ${name}?` : 'Pick the language…'}</option>
        <LanguageOptions current={language ?? ''} />
      </select>
      <button class="glossa-offer-later" onClick={() => controller.closeSpeechOffer(true)}>
        {language ? 'No, thanks' : 'Close'}
      </button>
    </div>
  );
}

function LanguageOptions({ current }: { current: string }) {
  const options = languageOptions(current);
  const likely = likelyLanguages(current, []);
  const list = (some: LanguageOption[]) =>
    some.map((option) => (
      <option key={option.code} value={option.code}>
        {option.label}
      </option>
    ));
  return (
    <>
      <optgroup label="Suggested">{list(likely.flatMap((code) => options.find((option) => option.code === code) ?? []))}</optgroup>
      <optgroup label="All languages">{list(options.filter((option) => !likely.includes(option.code)))}</optgroup>
    </>
  );
}

function GlossPieces({ pieces }: { pieces: readonly GlossPiece[] }) {
  return (
    <>
      {pieces.map((piece, i) => (
        <span key={i} class="glossa-gloss-piece" title={piece.source}>
          {piece.gloss || '…'}
        </span>
      ))}
    </>
  );
}

/**
 * The line glossed piece by piece in the speaker's order (#46), for verb-final speech whose fluent
 * translation has to wait for the end of the sentence. This row is for viewers who always want it; by default
 * the pieces fill in the translation's row until the line is translated (`Translation`).
 */
function Gloss({ index, state }: { index: number; state: OverlayState }) {
  const { settings } = state;
  const pieces = state.glosses.get(index);
  if (!pieces?.length || settings.sourceGloss !== 'always' || settings.translationDisplay === 'hide') return null;
  const blurred = settings.translationDisplay === 'blur' ? ' glossa-blurred' : '';
  return (
    <div class={`glossa-gloss${blurred}`} aria-label="Word-order gloss">
      <GlossPieces pieces={pieces} />
    </div>
  );
}

function Toolbar({
  state,
  controller,
  onExplainLine,
  hasLine,
  rootRef,
  maxRaise,
}: {
  state: OverlayState;
  controller: SubtitleController;
  onExplainLine: ((element: Element) => void) | null;
  hasLine: boolean;
  rootRef: RefObject<HTMLDivElement>;
  maxRaise: number;
}) {
  const { settings, tracks, status, track } = state;
  const fileInput = useRef<HTMLInputElement>(null);
  const statusText =
    state.notice ??
    (status === 'loading'
      ? 'Loading subtitles…'
      : status === 'no-subtitles'
        ? (state.noSubtitlesHint ?? (state.canLoadFile ? 'No subtitles found. Load a subtitle file:' : 'No subtitles for this video'))
        : status === 'error'
          ? state.error
          : null);

  return (
    <div class="glossa-toolbar" role="toolbar" aria-label="Glossa">
      <span
        class="glossa-brand glossa-handle"
        title="Drag to move the subtitles up or down. Double-click to put them back."
        onPointerDown={(event) => startMove(event, controller, rootRef, maxRaise)}
        onDblClick={() => (rootRef.current?.querySelector('.glossa-over-picture') ? controller.moveOverPicture(0) : controller.moveSubtitles(0, true))}
      >
        <Logo size={20} />
        Glossa
      </span>
      {statusText && <span class="glossa-status">{statusText}</span>}
      {state.track && (
        <>
          <button class="glossa-tool" title="Previous line (A)" aria-label="Previous line" onMouseDown={keepFocus} onClick={() => controller.previousLine()}>
            <PreviousIcon />
          </button>
          <button class="glossa-tool" title="Replay line (S)" aria-label="Replay line" onMouseDown={keepFocus} onClick={() => controller.replayLine()}>
            <ReplayIcon />
          </button>
          <button class="glossa-tool" title="Next line (D)" aria-label="Next line" onMouseDown={keepFocus} onClick={() => controller.nextLine()}>
            <NextIcon />
          </button>
          <span class="glossa-divider" />
          <button
            class={`glossa-tool${settings.translationDisplay !== 'show' ? ' glossa-tool-dim' : ''}`}
            title={`${TRANSLATION_LABELS[settings.translationDisplay]} (Q to change)`}
            aria-label={TRANSLATION_LABELS[settings.translationDisplay]}
            onMouseDown={keepFocus}
            onClick={() => controller.cycleTranslationDisplay()}
          >
            <TranslateIcon />
            <span class="glossa-tool-label">{settings.translationDisplay}</span>
          </button>
          <button
            class={`glossa-tool${settings.pauseOnHover ? ' glossa-tool-on' : ''}`}
            title={`Pause while the mouse is over the subtitles: ${settings.pauseOnHover ? 'on' : 'off'}`}
            aria-label="Pause while the mouse is over the subtitles"
            aria-pressed={settings.pauseOnHover}
            onMouseDown={keepFocus}
            onClick={() => controller.togglePauseOnHover()}
          >
            <MouseIcon />
          </button>
          <button
            class={`glossa-tool${settings.autoPause ? ' glossa-tool-on' : ''}`}
            title={`Pause after every line: ${settings.autoPause ? 'on' : 'off'}`}
            aria-label="Pause after every line"
            aria-pressed={settings.autoPause}
            onMouseDown={keepFocus}
            onClick={() => controller.toggleAutoPause()}
          >
            <PauseLineIcon />
            <span class="glossa-tool-label">line</span>
          </button>
          {onExplainLine && (
            <button
              class="glossa-tool"
              title="Explain this line with AI"
              aria-label="Explain this line with AI"
              disabled={!hasLine}
              onMouseDown={keepFocus}
              onClick={(event) => onExplainLine(event.currentTarget)}
            >
              <SparkleIcon />
            </button>
          )}
        </>
      )}
      {status === 'no-subtitles' && !state.notice && state.trackKey !== PICTURE_KEY && state.pictureReady && (
        <button class="glossa-tool glossa-tool-on" onMouseDown={keepFocus} onClick={() => controller.selectTrack(PICTURE_KEY)}>
          Read the picture
        </button>
      )}
      {tracks.length > 1 && (
        <select
          class="glossa-select"
          title="Subtitle track"
          aria-label="Subtitle track"
          value={state.trackKey ?? ''}
          onChange={(event) => controller.selectTrack(event.currentTarget.value)}
        >
          {!state.trackKey && <option value="">Choose subtitles…</option>}
          {tracks.map((option) => (
            <option key={option.key} value={option.key}>
              {option.name}
            </option>
          ))}
        </select>
      )}
      {track && state.languageGuessed && (
        <select
          class="glossa-select"
          title={state.trackKey === TRANSCRIPT_KEY ? 'Spoken language, as Glossa heard it. Pick another if that’s wrong.' : 'Language of these subtitles'}
          aria-label={state.trackKey === TRANSCRIPT_KEY ? 'Spoken language' : 'Language of these subtitles'}
          value={track.lang}
          onChange={({ currentTarget: { value } }) => (state.trackKey === TRANSCRIPT_KEY ? controller.setSpokenLanguage(value) : controller.setTrackLanguage(value))}
        >
          <LanguageOptions current={track.lang} />
        </select>
      )}
      {track && track.cues.length > 0 && (
        <button
          class={`glossa-tool${state.askOpen ? ' glossa-tool-on' : ''}`}
          title="Ask the video"
          aria-label="Ask the video"
          aria-pressed={state.askOpen}
          onMouseDown={keepFocus}
          onClick={() => controller.toggleAsk()}
        >
          <AskIcon />
        </button>
      )}
      {controller.hasLineList && track && (
        <button
          class={`glossa-tool${state.listOpen ? ' glossa-tool-on' : ''}`}
          title="List of all lines (H)"
          aria-label="List of all lines"
          aria-pressed={state.listOpen}
          onMouseDown={keepFocus}
          onClick={() => controller.toggleList()}
        >
          <ListIcon />
        </button>
      )}
      {controller.openHistory && track && (
        <button class="glossa-tool" title="History of lines (H)" aria-label="History of lines" onMouseDown={keepFocus} onClick={() => controller.openHistory?.()}>
          <HistoryIcon />
        </button>
      )}
      {state.trackKey === TRANSCRIPT_KEY && !!track?.cues.length && (
        <button
          class="glossa-tool"
          title="Save the transcribed lines as a subtitle file (.vtt)"
          aria-label="Save the transcribed lines as a subtitle file"
          onMouseDown={keepFocus}
          onClick={() => controller.exportTranscript()}
        >
          <DownloadIcon />
        </button>
      )}
      {state.pictureReady && state.track && state.trackKey !== PICTURE_KEY && (
        <button
          class="glossa-tool"
          title="Pause and make the text in the picture clickable"
          aria-label="Pause and make the text in the picture clickable"
          onMouseDown={keepFocus}
          onClick={() => void controller.readFrame()}
        >
          <PictureTextIcon />
        </button>
      )}
      {state.canLoadFile && (
        <>
          <button
            class="glossa-tool"
            title="Load a subtitle file (.srt, .vtt, .ass or .ttml)"
            aria-label="Load a subtitle file"
            onMouseDown={keepFocus}
            onClick={() => press(fileInput.current)}
          >
            <FileIcon />
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".srt,.vtt,.ass,.ssa,.ttml,.dfxp,.xml,text/vtt"
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) controller.loadFile(file);
            }}
          />
        </>
      )}
      <button class="glossa-tool" title="Glossa settings" aria-label="Glossa settings" onMouseDown={keepFocus} onClick={() => controller.openSettings()}>
        <SettingsIcon />
      </button>
    </div>
  );
}

function overlaps(row: PictureRow, others: readonly PictureRow[]): boolean {
  return others.some((other) => row.top < other.top + other.height && other.top < row.top + row.height && row.x[0]! < other.x.at(-1)! && other.x[0]! < row.x.at(-1)!);
}

/** The part of a picture row's height that's empty, at each of its two edges. */
const PICTURE_MARGIN = 0.12;

/** Where the words of a line read from the picture are, in pixels from the overlay's own corner. */
function picturePlace(rows: readonly PictureRow[], rect: VideoBox, root: DOMRect) {
  const left = rect.left - root.left;
  const top = rect.top - root.top;
  // The reader's boxes leave a margin above and below the letters, which shows with large ones.
  const margin = (row: PictureRow) => row.height * PICTURE_MARGIN;
  const middle = (Math.min(...rows.map((row) => row.x[0]!)) + Math.max(...rows.map((row) => row.x.at(-1)!))) / 2;
  // How far the translation is from the middle of the player when it's over the text.
  const aside = left + middle * rect.width - root.width / 2;
  return {
    top: top + (rows[0]!.top + margin(rows[0]!)) * rect.height,
    // As far as that, but not out of the player: percentages in `translate` are of the moved box's own width.
    aside: `clamp(calc(50% - ${root.width / 2}px), ${aside}px, calc(${root.width / 2}px - 50%))`,
    of(start: number, end: number): Record<string, string> | undefined {
      const row = rows.findLast((candidate) => candidate.start <= start);
      if (!row) return undefined;
      const from = row.x[start - row.start];
      const to = row.x[Math.min(end - row.start, row.x.length - 1)];
      if (from === undefined || to === undefined) return undefined;
      return {
        left: `${left + from * rect.width}px`,
        top: `${top + (row.top + margin(row)) * rect.height}px`,
        width: `${(to - from) * rect.width}px`,
        height: `${(row.height - 2 * margin(row)) * rect.height}px`,
        fontSize: `${row.height * rect.height * 0.7}px`,
      };
    },
  };
}

/** Room for what players put in their top corner: on YouTube only in fullscreen, elsewhere anywhere. */
const roomAtTop = ({ box, playerHeight }: OverlayState): number => (box || document.fullscreenElement ? Math.round(Math.min(72, Math.max(56, playerHeight * 0.1))) : 8);

/** The room the panel for questions gets at least, where the player has it. */
const ASK_HEIGHT = 240;

export function Overlay({ store, controller }: { store: Store<OverlayState>; controller: SubtitleController }) {
  const whole = useStore(store);
  const listRow = whole.card?.anchor.listRow;
  // A word's card is where the word is: in the list, the subtitles don't show it.
  const state = listRow ? { ...whole, card: undefined } : whole;
  const rootRef = useRef<HTMLDivElement>(null);
  const subsRef = useRef<HTMLDivElement>(null);
  const anchorFor = useAnchor(subsRef, rootRef);
  const listRowRef = useRef<HTMLDivElement>(null);
  const listAnchorFor = useAnchor(listRowRef, rootRef);

  usePickingFocus(rootRef, whole, controller);
  const look = useLook(state.settings);

  const { settings, track, displayIndex } = state;
  const visible = settings.enabled && state.active && !state.adShowing;

  // The subtitles' own height, so they can't be raised past the top of the player.
  const [subsHeight, setSubsHeight] = useState(0);
  useEffect(() => {
    const subs = subsRef.current;
    if (!subs) return;
    const observer = new ResizeObserver(() => setSubsHeight(subs.offsetHeight));
    observer.observe(subs);
    return () => observer.disconnect();
  }, [visible]);

  const overPicture = visible && (!!state.picturePage || (!!state.track?.cues[state.displayIndex]?.picture && state.trackKey === PICTURE_KEY));
  // For a site's host.css, which may have to lift the overlay over the player's controls (YouTube).
  useEffect(() => {
    const host = (rootRef.current?.getRootNode() as Partial<ShadowRoot> | undefined)?.host;
    host?.toggleAttribute('data-glossa-picture', overPicture);
  }, [overPicture]);

  if (!visible) return null;

  const live = state.live;
  const cue = live ? live.cue : track && displayIndex >= 0 ? track.cues[displayIndex] : undefined;
  const cueIndex = live ? LIVE_INDEX : displayIndex;
  // Transcribed speech keeps two rows (the line before above the current one), so lines don't jump.
  const before = track?.cues[displayIndex - 1];
  const previousIndex = live
    ? live.previousIndex
    : state.trackKey === TRANSCRIPT_KEY && cue && before && cue.start - before.end < PREVIOUS_LINE_SECONDS
      ? displayIndex - 1
      : undefined;
  const previous = previousIndex !== undefined ? track?.cues[previousIndex] : undefined;
  const fontSize = Math.round(Math.max(15, Math.min(44, state.playerHeight * 0.042) * settings.fontScale));
  const growing = wordByWord(state);
  const canExplain = settings.ai.provider !== 'none';
  const baseline = state.controlsHeight > 0 ? state.controlsHeight : state.playerHeight * 0.035;
  const roomAbove = ((state.playerHeight - subsHeight - baseline) / state.playerHeight) * 100;
  const maxRaise = Math.max(0, Math.min(MAX_SUBTITLE_POSITION, roomAbove));
  const raise = Math.min(maxRaise, Math.max(state.toScreenEdge ? SCREEN_EDGE_POSITION : 0, settings.subtitlePosition));
  // Lowered past the edge, the block stays on the screen and gives up the room kept free under its lines instead:
  // a line that then grows pushes what's above it up.
  const fromEdge = state.controlsHeight + (raise / 100) * state.playerHeight;
  const edge = state.toScreenEdge
    ? { '--glossa-from-edge': `${Math.max(0, fromEdge)}px`, '--glossa-past-edge': `${Math.max(0, -fromEdge)}px` }
    : {};
  const fromBottom = baseline + (raise / 100) * state.playerHeight;
  const listOpen = state.listOpen && controller.hasLineList && !!track;
  const above = state.controlsHeight > 0 ? `${state.controlsHeight}px` : '3.5%';
  const box = state.box;
  const placement = box
    ? { inset: 'auto', left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` }
    : {};

  // A line that's in the picture isn't written again: its words lie over the video's, and the translation above them.
  const root = rootRef.current?.getBoundingClientRect();
  const inPicture = cue?.picture && state.trackKey === PICTURE_KEY && state.pictureRect && root ? picturePlace(cue.picture, state.pictureRect, root) : undefined;

  return (
    <div ref={rootRef} class={`glossa-root${listOpen ? ' glossa-with-list' : ''}${look.classes}`} style={{ '--glossa-font-size': `${fontSize}px`, ...look.style, ...placement }} onFocusOut={(event) => pickingFocusOut(event, controller)}>
      <Announcer state={state} controller={controller} />
      <div
        ref={subsRef}
        class={`glossa-subs${inPicture ? ' glossa-over-picture' : ''}${state.picturePage ? ' glossa-over-page' : ''}${state.hovering || state.controlsVisible || state.picking || state.askOpen ? ' glossa-show-toolbar' : ''}${state.card ? ' glossa-has-card' : ''}${showsMeaning(state) ? (state.card!.cueIndex === cueIndex ? ' glossa-has-meaning' : ' glossa-has-meaning-above') : ''}${growing ? ' glossa-growing' : ''}`}
        style={inPicture ? { bottom: `clamp(0px, ${root!.height - inPicture.top + 6 + ((state.pictureLift ?? 0) / 100) * root!.height}px, 100% - ${subsHeight}px)` } : { bottom: state.toScreenEdge ? `max(0px, calc(${above} + ${raise}%))` : `calc(${above} + ${raise}%)`, ...edge }}
        // Not for touch: a tap would count as hovering until the next tap somewhere else, and keep the video
        // paused after a word card closes (pause while hovering). Phones show the toolbar while paused instead.
        // Nor for the offer, which comes up under a pointer left on the video.
        onPointerOver={({ pointerType, target }) => pointerType !== 'touch' && ((target as Element).closest('.glossa-offer') ? controller.hoverEnd() : controller.hoverStart())}
        onPointerLeave={(event) => event.pointerType !== 'touch' && controller.hoverEnd()}
      >
        {state.speechOffer && <SpeechOffer offer={state.speechOffer} small={!!root && root.height < 300} controller={controller} />}
        <Toolbar
          state={state}
          controller={controller}
          onExplainLine={canExplain ? (element) => controller.openLineCard(cueIndex, anchorFor(element)) : null}
          hasLine={cue !== undefined}
          rootRef={rootRef}
          maxRaise={maxRaise}
        />
        {previous && previousIndex !== undefined && (
          // Another line moves up there, rather than this one changing.
          <div key={`previous-${previousIndex}`} class="glossa-previous">
            <Line cue={previous} index={previousIndex} state={state} controller={controller} anchorFor={anchorFor} />
            {settings.translatePrevious && <Translation index={previousIndex} state={state} controller={controller} />}
          </div>
        )}
        {cue && (
          <div class={`glossa-room${growing && translates(state) && controller.translations.hasTranslator() ? ' glossa-room-translated' : ''}`}>
            <div class="glossa-current" style={inPicture ? { translate: `${inPicture.aside} 0` } : undefined}>
              {!inPicture && <Line cue={cue} index={cueIndex} state={state} controller={controller} anchorFor={anchorFor} settledLength={live?.settledLength} tabStop />}
              <Gloss index={cueIndex} state={state} />
              <Translation index={cueIndex} state={state} controller={controller} />
            </div>
            {growing && (
              <TranslationFailed indexes={previousIndex === undefined ? [cueIndex] : [cueIndex, previousIndex]} state={state} controller={controller} />
            )}
          </div>
        )}
        {state.card && <WordCard card={state.card} state={state} controller={controller} />}
      </div>
      {state.askOpen && track && (
        // Above the subtitles where there's room for it, and over them on a small player or when they were moved up.
        <div class="glossa-ask-place" style={{ bottom: `${Math.max(8, Math.min(fromBottom + subsHeight + 6, state.playerHeight - ASK_HEIGHT * controlScale(settings) - 8))}px` }}>
          <div
            // Each video and track has its own lines, so another one starts over.
            key={state.trackKey}
            class="glossa-ask"
            role="dialog"
            aria-label="Ask the video"
            onWheel={(event) => event.stopPropagation()}
            onDblClick={(event) => event.stopPropagation()}
          >
            <div class="glossa-ask-header">
              Ask the video
              <button class="glossa-icon-button" title="Close (Esc)" aria-label="Close" onClick={() => controller.closeAsk()}>
                <CloseIcon />
              </button>
            </div>
            <AskPanel
              autoFocus
              cues={track.cues}
              lang={track.lang}
              title={controller.videoTitle()}
              now={() => controller.now()}
              settings={settings}
              timeOf={(cue) => clock(cue.start)}
              translationOf={(index) => controller.translations.of(index)}
              onPlay={(index) => controller.playFromAsk(index)}
              onOpenSettings={() => controller.openSettings()}
            />
          </div>
        </div>
      )}
      {state.picturePage && state.pictureRect && root && (
        <div class="glossa-picture" onPointerEnter={(event) => event.pointerType !== 'touch' && controller.hoverStart()} onPointerLeave={(event) => event.pointerType !== 'touch' && controller.hoverEnd()}>
          {state.picturePage.map((piece, i) =>
            // The line's own words are there already.
            inPicture && overlaps(piece.picture![0]!, cue!.picture!) ? null : (
              <Line
                key={`${i} ${piece.text}`}
                cue={piece}
                index={PAGE_INDEX - i}
                state={state}
                controller={controller}
                anchorFor={anchorFor}
                placeOf={picturePlace(piece.picture!, state.pictureRect!, root).of}
                // Readings wouldn't show over the picture, so none are asked for.
                settledLength={Number.MAX_SAFE_INTEGER}
              />
            ),
          )}
        </div>
      )}
      {inPicture && cue && (
        <div class="glossa-picture" onPointerEnter={(event) => event.pointerType !== 'touch' && controller.hoverStart()} onPointerLeave={(event) => event.pointerType !== 'touch' && controller.hoverEnd()}>
          <Line cue={cue} index={cueIndex} state={state} controller={controller} anchorFor={anchorFor} placeOf={inPicture.of} tabStop />
        </div>
      )}
      {listOpen && (
        // Each track has its own lines, so another one starts the list over.
        <LineList
          key={state.trackKey}
          state={whole}
          controller={controller}
          anchorFor={listAnchorFor}
          rowRef={listRowRef}
          style={{ top: `${roomAtTop(state)}px`, bottom: above }}
        />
      )}
      {listRow && (
        <div class="glossa-list-card" style={{ left: `${listRow.left}px`, top: `${listRow.top}px`, width: `${listRow.width}px`, height: `${listRow.height}px` }}>
          <WordCard card={whole.card!} state={whole} controller={controller} />
        </div>
      )}
    </div>
  );
}
