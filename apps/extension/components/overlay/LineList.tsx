import { baseLanguage, findText, tokenize, type Cue, type TextRange } from '@glossa/core';
import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { vocabKey } from '@/lib/vocab-store';
import type { SubtitleController } from './controller';
import { CloseIcon, HideIcon, ShowIcon } from './icons';
import type { CardAnchor, OverlayState } from './state';

/** Rows drawn together. A film has thousands; only the blocks in view and the ones next to it are in the page. */
const BLOCK = 30;
/** How far outside the view blocks are drawn, so scrolling doesn't show gaps. */
const DRAW_AHEAD = '500px 0px';
/** The list doesn't move by itself this long after the mouse moved over it, or a click would hit another line. */
const POINTER_HOLD_MS = 2000;
/** Lines that Page Up and Page Down go. */
const PAGE = 10;

const keepFocus = (event: Event) => event.preventDefault();
const keepInside = (event: Event) => event.stopPropagation();

/** A time in the video, as players write it: 1:02:03 or 2:03. */
export function clock(seconds: number): string {
  const all = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(all / 3600);
  const minutes = Math.floor(all / 60) % 60;
  return `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(all % 60)}`;
}

/** The part of a text that starts at `offset` in the whole, with what was searched for marked. */
function marked(part: string, offset: number, found: TextRange[]) {
  const pieces = [];
  let at = 0;
  for (const range of found) {
    const start = Math.max(range.start - offset, at);
    const end = Math.min(range.end - offset, part.length);
    if (end <= start) continue;
    pieces.push(part.slice(at, start), <mark key={start}>{part.slice(start, end)}</mark>);
    at = end;
  }
  return pieces.length ? [...pieces, part.slice(at)] : part;
}

function Row({
  cue,
  index,
  place,
  count,
  query,
  current,
  ahead,
  tabStop,
  translation,
  selectedStart,
  state,
}: {
  cue: Cue;
  index: number;
  /** Where it is in the list, from 1. */
  place: number;
  count: number;
  query: string;
  current: boolean;
  /** Not spoken yet, and the viewer doesn't want to know. */
  ahead: boolean;
  tabStop: boolean;
  translation: string | undefined;
  /** Where the word with the open card starts. */
  selectedStart: number | undefined;
  state: OverlayState;
}) {
  const { settings, savedKeys, knownKeys } = state;
  const lang = state.track!.lang;
  const tokens = useMemo(() => tokenize(cue.text, lang), [cue.text, lang]);
  return useMemo(() => {
    const found = findText(cue.text, query);
    let offset = 0;
    const blurred = settings.translationDisplay === 'blur' && !query;
    return (
      <div
        class={`glossa-row${current ? ' glossa-row-current' : ''}${ahead ? ' glossa-row-ahead' : ''}`}
        role="option"
        aria-selected={current}
        aria-label={`${clock(cue.start)}, ${cue.text}${translation && !blurred ? `, ${translation}` : ''}`}
        aria-posinset={place}
        aria-setsize={count}
        tabIndex={tabStop ? 0 : -1}
        data-line={index}
      >
        <span class="glossa-row-time" title="Go to this line">
          {clock(cue.start)}
        </span>
        <span class="glossa-row-text">
          <span class="glossa-row-line" lang={lang}>
            {tokens.map((token, i) => {
              const start = offset;
              offset += token.text.length;
              const text = marked(token.text, start, found);
              if (!token.isWord) return text;
              const key = vocabKey(token.text, lang);
              const mark = knownKeys.has(key) ? '' : savedKeys.has(key) ? ' glossa-word-saved' : settings.markNewWords ? ' glossa-word-new' : '';
              return (
                <span key={i} class={`glossa-row-word${mark}${start === selectedStart ? ' glossa-word-selected' : ''}`} data-start={start} data-word={token.text}>
                  {text}
                </span>
              );
            })}
          </span>
          {translation && (
            <span class={`glossa-row-translation${blurred ? ' glossa-blurred' : ''}`} lang={settings.nativeLanguage}>
              {marked(translation, 0, findText(translation, query))}
            </span>
          )}
        </span>
      </div>
    );
  }, [cue, tokens, index, place, count, query, current, ahead, tabStop, translation, selectedStart, savedKeys, knownKeys, settings]);
}

/**
 * All lines of the current track beside the video: a click on a line goes there, one on a word of the line
 * the video is at looks the word up. The arrow keys go from line to line (the keys come through the controller,
 * before the site gets them).
 */
export function LineList({
  state,
  controller,
  anchorFor,
  rowRef,
  style,
}: {
  state: OverlayState;
  controller: SubtitleController;
  anchorFor: (element: Element) => CardAnchor;
  /** The row `anchorFor` measures in. */
  rowRef: RefObject<Element>;
  style: Record<string, string>;
}) {
  const { settings, track, translationTrack, lineIndex, reachedIndex, card } = state;
  const { cues, lang } = track!;
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState('');
  const searching = query.trim() !== '';
  const translated = settings.translationDisplay !== 'hide' && baseLanguage(lang) !== baseLanguage(settings.nativeLanguage);
  const lines = useMemo(() => {
    const all = cues.map((_, i) => i);
    if (!searching) return all;
    const inTranslation = (i: number) => translated && findText(controller.translations.of(i) ?? '', query).length > 0;
    return all.filter((i) => findText(cues[i]!.text, query).length > 0 || inTranslation(i));
  }, [cues, query, searching, translated, translationTrack, searching && state.lineTranslations]);
  const blocks = useMemo(() => Array.from({ length: Math.ceil(lines.length / BLOCK) }, (_, i) => lines.slice(i * BLOCK, (i + 1) * BLOCK)), [lines]);
  const blockOf = (line: number | undefined) => (line === undefined ? -1 : Math.floor(lines.indexOf(line) / BLOCK));

  // ---------------------------------------------------------------- drawing

  const [inView, setInView] = useState<ReadonlySet<number>>(new Set());
  /** Heights of blocks that were drawn, for the empty space that stands in for them. */
  const heights = useRef(new Map<number, number>());
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) =>
        setInView((before) => {
          const next = new Set(before);
          for (const { target, isIntersecting, boundingClientRect } of entries) {
            const block = Number((target as HTMLElement).dataset.block);
            if (isIntersecting) next.add(block);
            else if (next.delete(block)) heights.current.set(block, boundingClientRect.height);
          }
          return next;
        }),
      { root: scrollRef.current, rootMargin: DRAW_AHEAD },
    );
    for (const block of scrollRef.current!.querySelectorAll('.glossa-block')) observer.observe(block);
    return () => observer.disconnect();
  }, [blocks.length, query]);
  /** A guess for a line that was never drawn. It stays the same, as a new one would move everything. */
  const lineHeight = useRef(48);

  // ----------------------------------------------- following the current line

  const [following, setFollowing] = useState(true);
  const pointerMovedAt = useRef(-Infinity);
  const rowOf = (line: number) => scrollRef.current?.querySelector<HTMLElement>(`[data-line="${line}"]`);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const row = following && !searching && !card && rowOf(lineIndex);
    if (!scroller || !row || performance.now() - pointerMovedAt.current < POINTER_HOLD_MS) return;
    scroller.scrollTop = row.offsetTop - (scroller.clientHeight - row.offsetHeight) / 2;
  }, [lineIndex, following, searching, !card, inView, state.playerHeight]);
  const search = (text: string) => {
    const row = scrollRef.current?.querySelector<HTMLElement>('.glossa-row');
    if (row) lineHeight.current = row.offsetHeight;
    // The blocks have other lines now.
    heights.current.clear();
    pointerMovedAt.current = -Infinity;
    setQuery(text);
  };
  // Search results start at the first one.
  useLayoutEffect(() => {
    if (searching && scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [query]);
  const stopFollowing = () => !searching && setFollowing(false);
  const follow = () => {
    pointerMovedAt.current = -Infinity;
    setFollowing(true);
  };

  // --------------------------------------------------------------- keyboard

  /** The line the keyboard is at. */
  const [at, setAt] = useState<number>();
  const takeFocus = useRef(false);
  const stop = at !== undefined && lines.includes(at) ? at : lines.includes(lineIndex) ? lineIndex : lines[0];
  const goTo = (line: number | undefined) => {
    if (line === undefined) return;
    takeFocus.current = true;
    if (line !== lineIndex) stopFollowing();
    setAt(line);
  };
  useLayoutEffect(() => {
    if (!takeFocus.current || at === undefined) return;
    const row = rowOf(at);
    takeFocus.current = false;
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  });
  useEffect(() => {
    if (controller.takeListFocus()) goTo(stop);
  }, []);

  const jump = (line: number) => {
    controller.jumpToLine(line);
    follow();
  };
  const onKey = (event: KeyboardEvent, target: Element): boolean => {
    if (event.isComposing) return false;
    const { key } = event;
    const inSearch = target === searchRef.current;
    if (key === 'Escape') {
      if (card) controller.closeCard();
      else if (inSearch && query) search('');
      else controller.toggleList();
      return true;
    }
    if (inSearch) {
      if (key !== 'ArrowDown' && key !== 'Enter') return false;
      goTo(searching ? lines[0] : stop);
      return true;
    }
    const line = target.closest<HTMLElement>('.glossa-row')?.dataset.line;
    if (line === undefined) return false;
    const place = lines.indexOf(Number(line));
    const last = lines.length - 1;
    switch (key) {
      case 'Enter':
        if (!event.repeat) jump(Number(line));
        return true;
      case ' ':
        if (!event.repeat) controller.togglePlaying();
        return true;
      case 'ArrowUp':
        if (place === 0) searchRef.current?.focus();
        else goTo(lines[place - 1]);
        return true;
      case 'ArrowDown':
        goTo(lines[Math.min(last, place + 1)]);
        return true;
      case 'PageUp':
        goTo(lines[Math.max(0, place - PAGE)]);
        return true;
      case 'PageDown':
        goTo(lines[Math.min(last, place + PAGE)]);
        return true;
      case 'Home':
        goTo(lines[0]);
        return true;
      case 'End':
        goTo(lines[last]);
        return true;
      default:
        return false;
    }
  };
  // Always the newest, as it uses what's drawn now.
  useLayoutEffect(() => {
    controller.onListKey = onKey;
  });
  useEffect(() => () => void (controller.onListKey = undefined), []);

  // ------------------------------------------------------------------ mouse

  const onClick = (event: MouseEvent) => {
    const target = event.target as Element;
    const row = target.closest<HTMLElement>('.glossa-row');
    // The second click of a double click: the first one has done it.
    if (!row || event.detail > 1) return;
    const line = Number(row.dataset.line);
    const word = target.closest<HTMLElement>('.glossa-row-word');
    // Lines are nearly all words, so in any other line a click on one goes there too.
    if (word && line === lineIndex) {
      (rowRef as { current: Element }).current = row;
      const root = row.closest('.glossa-root')!.getBoundingClientRect();
      const { left, top, width, height } = row.getBoundingClientRect();
      const listRow = { left: left - root.left, top: top - root.top, width, height };
      controller.openWordCard(word.dataset.word!, line, { ...anchorFor(word), listRow }, Number(word.dataset.start));
    } else if (card && line === lineIndex) controller.closeCard(); // a click beside the word is meant for closing it
    else {
      controller.leaveList();
      controller.jumpToLine(line);
      // The line stays under the mouse for a moment, to click a word in it.
      pointerMovedAt.current = performance.now();
      setFollowing(true);
    }
  };

  const drawn = new Set([...inView, blockOf(stop), blockOf(lineIndex)]);
  const watched = Math.max(reachedIndex, lineIndex);
  const { hideUpcoming } = settings;

  return (
    <div class="glossa-list" role="region" aria-label="All lines" style={style} onWheel={keepInside} onDblClick={keepInside}>
      <div class="glossa-list-header">
        <input
          ref={searchRef}
          class="glossa-list-search"
          type="text"
          placeholder="Search the lines"
          aria-label="Search the lines"
          autocomplete="off"
          spellcheck={false}
          value={query}
          onInput={(event) => search(event.currentTarget.value)}
        />
        <button
          class="glossa-list-button"
          title={hideUpcoming ? 'Lines still to come are blurred. Click to show them.' : 'Blur the lines still to come'}
          aria-label="Blur the lines still to come"
          aria-pressed={hideUpcoming}
          onMouseDown={keepFocus}
          onClick={() => controller.toggleHideUpcoming()}
        >
          {hideUpcoming ? <HideIcon /> : <ShowIcon />}
        </button>
        <button class="glossa-list-button" title="Close (H)" aria-label="Close the list" onMouseDown={keepFocus} onClick={() => controller.toggleList()}>
          <CloseIcon />
        </button>
      </div>
      <div class="glossa-list-count" aria-live="polite">
        {searching && (lines.length === 0 ? 'No line has that.' : lines.length === 1 ? '1 line' : `${lines.length} lines`)}
      </div>
      <div
        ref={scrollRef}
        class={`glossa-list-lines${hideUpcoming ? ' glossa-hide-upcoming' : ''}`}
        role="listbox"
        aria-label="Lines"
        onWheel={stopFollowing}
        onTouchMove={stopFollowing}
        // On the list itself, not a line: the scroll bar.
        onPointerDown={(event) => event.target === event.currentTarget && stopFollowing()}
        onPointerMove={() => (pointerMovedAt.current = performance.now())}
        onPointerLeave={() => (pointerMovedAt.current = -Infinity)}
        onMouseDown={(event) => (event.target as Element).closest('.glossa-row') && keepFocus(event)}
        onClick={onClick}
      >
        {blocks.map((block, i) => (
          <div key={i} class="glossa-block" role="presentation" data-block={i} style={drawn.has(i) ? undefined : { height: `${heights.current.get(i) ?? lineHeight.current * block.length}px` }}>
            {drawn.has(i) &&
              block.map((line, j) => (
                <Row
                  key={line}
                  cue={cues[line]!}
                  index={line}
                  place={i * BLOCK + j + 1}
                  count={lines.length}
                  query={query}
                  current={line === lineIndex}
                  ahead={hideUpcoming && line > watched}
                  tabStop={line === stop}
                  translation={translated ? controller.translations.of(line) : undefined}
                  selectedStart={card?.anchor.listRow && card.cueIndex === line ? card.wordStart : undefined}
                  state={state}
                />
              ))}
          </div>
        ))}
      </div>
      {!following && !searching && lineIndex >= 0 && (
        <button class="glossa-button glossa-list-follow" onMouseDown={keepFocus} onClick={follow}>
          Back to the current line
        </button>
      )}
    </div>
  );
}
