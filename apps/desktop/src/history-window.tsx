import { render } from 'preact';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import '@/assets/page.css';
import '@/components/overlay/style.css';
import { AskPanel } from '@/components/overlay/AskPanel';
import { useLook } from '@/components/overlay/look';
import { SparkleIcon, TranslateIcon } from '@/components/overlay/icons';
import { Line, pickingFocusOut, translates, Translation, useAnchor, usePickingFocus } from '@/components/overlay/Overlay';
import { initialState, type OverlayState } from '@/components/overlay/state';
import { WordCard } from '@/components/overlay/WordCard';
import { getSettings } from '@/lib/settings';
import { createStore, useStore, type Store } from '@/lib/store';
import { ContentScriptContext } from '#imports';
import { startBackground } from './background';
import type { HistoryLine } from './history';
import { HistoryController } from './history-controller';
import './history.css';
import { askForHistory, clearHistory, onHistory, routeFetchThroughApp } from './native';
import { provideTranslator } from './translator';

/** The window with every line since Glossa started. The overlay window has them (LineHistory) and sends them here. */

/** Lines drawn at first, and how many more "Show earlier lines" adds. A film has over a thousand. */
const PAGE = 200;
/** This close to the end counts as being there, so new lines scroll into view. */
const END_PX = 40;

const clockTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function Row({
  line,
  index,
  time,
  newest,
  state,
  controller,
  listRef,
}: {
  line: HistoryLine;
  index: number;
  /** When it was said, unless that's the same minute as the line before. */
  time: string | undefined;
  newest: boolean;
  state: OverlayState;
  controller: HistoryController;
  listRef: RefObject<HTMLDivElement>;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const anchorFor = useAnchor(rowRef, listRef);
  const { settings, savedKeys, knownKeys } = state;
  const card = state.card?.cueIndex === index ? state.card : undefined;
  const translation = state.lineTranslations.get(index);
  // Whether the keyboard is in this line, in another one or in none.
  const picking = state.picking?.cueIndex === index ? state.picking : undefined;
  const pickingElsewhere = !!state.picking && !picking;

  // There can be hundreds of rows, and most changes are about one of them.
  return useMemo(() => {
    const own: OverlayState = { ...state, track: { lang: line.lang, label: '', cues: controller.store.get().track!.cues } };
    const tabIndex = picking || (newest && !pickingElsewhere) ? 0 : -1;
    return (
      <div ref={rowRef} class="history-row">
        <time class="history-time">{time}</time>
        <div class={`history-text ${newest ? 'glossa-current' : 'glossa-previous'}`}>
          <Line cue={line} index={index} state={own} controller={controller} anchorFor={anchorFor} tabStop={newest} />
          <Translation index={index} state={own} controller={controller} />
        </div>
        <div class="history-tools">
          {translates(own) && !translation && (
            <button class="glossa-tool" tabIndex={tabIndex} title="Translate this line" aria-label="Translate this line" onClick={() => controller.translateLineNow(index)}>
              <TranslateIcon />
            </button>
          )}
          {settings.ai.provider !== 'none' && (
            <button
              class="glossa-tool"
              tabIndex={tabIndex}
              title="Explain this line with AI"
              aria-label="Explain this line with AI"
              onClick={(event) => controller.openLineCard(index, anchorFor(event.currentTarget))}
            >
              <SparkleIcon />
            </button>
          )}
        </div>
        {card && <WordCard card={card} state={own} controller={controller} />}
      </div>
    );
  }, [line, index, time, newest, settings, savedKeys, knownKeys, card, translation, picking, pickingElsewhere]);
}

function ClearButton({ disabled }: { disabled: boolean }) {
  const [asked, setAsked] = useState(false);
  const click = () => {
    setAsked(!asked);
    if (asked) void clearHistory();
  };
  return (
    <button class={`button${asked ? ' danger' : ''}`} type="button" disabled={disabled} onClick={click} onBlur={() => setAsked(false)}>
      {asked ? 'Clear all lines?' : 'Clear'}
    </button>
  );
}

/** A pause this long means that something else was played since. */
const PAUSE_MS = 3 * 60_000;

/** The place of the first line after the last long pause. */
function lastStretch(lines: readonly HistoryLine[]): number {
  for (let i = lines.length - 1; i > 0; i--) if (lines[i]!.heardAt - lines[i - 1]!.heardAt > PAUSE_MS) return i;
  return 0;
}

function History({ store, controller }: { store: Store<OverlayState>; controller: HistoryController }) {
  const state = useStore(store);
  const listRef = useRef<HTMLDivElement>(null);
  const lines = (state.track?.cues ?? []) as HistoryLine[];
  /** The first line drawn; unset while that follows from `PAGE`. */
  const [first, setFirst] = useState<number>();
  const start = Math.min(first ?? Infinity, Math.max(0, lines.length - PAGE));
  const [atEnd, setAtEnd] = useState(true);
  /** The list's height before earlier lines were added above, to stay at the same line. */
  const heightBefore = useRef<number>();

  usePickingFocus(listRef, state, controller);
  const look = useLook(state.settings);

  const isAtEnd = (list: HTMLElement) => list.scrollHeight - list.scrollTop - list.clientHeight < END_PX;
  const busy = !!state.card || !!state.picking;
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (heightBefore.current !== undefined) {
      list.scrollTop += list.scrollHeight - heightBefore.current;
      heightBefore.current = undefined;
    } else if (atEnd && !busy) list.scrollTop = list.scrollHeight;
    setAtEnd(isAtEnd(list));
  }, [lines, start, busy, state.lineTranslations]);

  // The focus itself doesn't scroll (the overlay never needs to).
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (state.picking && focused?.matches('.glossa-word')) focused.scrollIntoView({ block: 'nearest' });
  }, [state.picking]);

  const showEarlier = () => {
    heightBefore.current = listRef.current!.scrollHeight;
    setFirst(Math.max(0, start - PAGE));
  };
  const toEnd = () => {
    listRef.current!.scrollTop = listRef.current!.scrollHeight;
    setFirst(undefined);
  };
  /** A click beside the words closes the card. */
  const onClick = (event: MouseEvent) => {
    if (!(event.target as Element).closest('.glossa-card, .glossa-word, button')) controller.closeCard();
  };

  let minute = '';
  return (
    <>
      <header class="history-header">
        <div>
          <h1>History</h1>
          <p class="muted">Kept on this PC until you quit Glossa, and never saved to a file.</p>
        </div>
        <ClearButton disabled={lines.length === 0} />
      </header>
      {lines.length > 0 && (
        <div class={`glossa-root history-ask${look.classes}`}>
          <div class="glossa-ask">
            <AskPanel
              cues={lines}
              writeFrom={lastStretch(lines)}
              lang={lines.at(-1)!.lang}
              // Every line here was heard already.
              now={() => lines.at(-1)!.start}
              settings={state.settings}
              timeOf={(cue) => clockTime.format((cue as HistoryLine).heardAt)}
              translationOf={(index) => controller.translations.of(index)}
              onOpenSettings={() => controller.openSettings()}
            />
          </div>
        </div>
      )}
      {lines.length === 0 ? (
        <p class="history-empty muted">No lines yet. Each one shows up here when it’s finished.</p>
      ) : (
        <div
          ref={listRef}
          class={`glossa-root history-list${look.classes}`}
          style={{ '--glossa-font-size': `${Math.round(19 * state.settings.fontScale)}px`, ...look.style }}
          onScroll={(event) => setAtEnd(isAtEnd(event.currentTarget))}
          onClick={onClick}
          onFocusOut={(event) => pickingFocusOut(event, controller)}
        >
          {start > 0 && (
            <button class="button history-earlier" type="button" onClick={showEarlier}>
              Show earlier lines
            </button>
          )}
          {lines.slice(start).map((line, i) => {
            const time = clockTime.format(line.heardAt);
            const shown = time === minute ? undefined : time;
            minute = time;
            const index = start + i;
            return (
              <Row key={index} line={line} index={index} time={shown} newest={index === lines.length - 1} state={state} controller={controller} listRef={listRef} />
            );
          })}
        </div>
      )}
      {lines.length > 0 && !atEnd && !busy && (
        <button class="button primary history-newest" type="button" onClick={toEnd}>
          Newest line
        </button>
      )}
    </>
  );
}

async function main(): Promise<void> {
  routeFetchThroughApp();
  provideTranslator();
  startBackground();
  const store = createStore(initialState(await getSettings()));
  const controller = new HistoryController(new ContentScriptContext(), store);
  controller.start();
  render(<History store={store} controller={controller} />, document.getElementById('root')!);
  await onHistory((change) => controller.receive(change));
  await askForHistory();
}

void main();
