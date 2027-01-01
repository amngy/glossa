import { baseLanguage, languageName, type DictionaryEntry } from '@glossa/core';
import { vocabKey } from '@/lib/vocab-store';
import type { SubtitleController } from './controller';
import { controlScale } from './look';
import { CheckIcon, CloseIcon, SpeakIcon, StarIcon } from './icons';
import type { Async, CardState, OverlayState } from './state';

const CARD_WIDTH = 340;
/** The card opens above the subtitles unless they were moved up so far that it fits better below. */
const MIN_SPACE_ABOVE = 260;
const keepFocus = (event: MouseEvent) => event.preventDefault();

function Definitions({
  card,
  controller,
  aiEnabled,
  nativeLanguage,
}: {
  card: CardState;
  controller: SubtitleController;
  aiEnabled: boolean;
  nativeLanguage: string;
}) {
  const { entries, word } = card;
  const lookUpWithAi = aiEnabled && !card.aiLookup && (
    <>
      {' '}
      <button class="glossa-link" onMouseDown={keepFocus} onClick={() => controller.cards.lookupWithAi()}>
        Look up with AI
      </button>
    </>
  );
  switch (entries.state) {
    case 'loading':
      return <p class="glossa-muted">Looking up…</p>;
    case 'error':
      // Offline or Wiktionary down: the AI model (maybe a local one) can still define the word.
      return (
        <p class="glossa-muted">
          Dictionary unavailable: {entries.message}
          {lookUpWithAi}
        </p>
      );
    case 'done':
      if (entries.value.length === 0) {
        return (
          <p class="glossa-muted">
            No dictionary entry for “{word}”.
            {lookUpWithAi}
          </p>
        );
      }
      const { source, definitionLanguage } = entries.value[0]!;
      const foreign = baseLanguage(definitionLanguage) !== baseLanguage(nativeLanguage);
      return (
        <div class="glossa-definitions" lang={definitionLanguage}>
          {entries.value.slice(0, 2).map((entry, i) => (
            <div key={i}>
              {entry.partOfSpeech && <div class="glossa-pos">{entry.partOfSpeech}</div>}
              <ol>
                {entry.senses.slice(0, 3).map((sense, j) => (
                  <li key={j}>
                    {sense.definition}
                    {sense.examples[0] && <div class="glossa-example">{sense.examples[0]}</div>}
                  </li>
                ))}
              </ol>
            </div>
          ))}
          {source.url ? (
            <a class="glossa-source" href={source.url} target="_blank" rel="noreferrer noopener">
              {source.name}
            </a>
          ) : (
            <span class="glossa-source">{source.name}</span>
          )}
          {foreign && (
            <div class="glossa-note" lang="en">
              Only found in {languageName(definitionLanguage)}.
              {aiEnabled && !card.aiLookup && (
                <>
                  {' '}
                  <button class="glossa-link" onMouseDown={keepFocus} onClick={() => controller.cards.lookupWithAi()}>
                    Define in {languageName(nativeLanguage)} with AI
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      );
    default:
      return null;
  }
}

function Explanation({ card, controller, aiEnabled }: { card: CardState; controller: SubtitleController; aiEnabled: boolean }) {
  if (!aiEnabled) {
    return (
      <p class="glossa-muted">
        Want grammar explanations?{' '}
        <button class="glossa-link" onMouseDown={keepFocus} onClick={() => controller.openSettings()}>
          Connect an AI model
        </button>
      </p>
    );
  }
  const { explanation } = card;
  switch (explanation.state) {
    case 'idle':
      return (
        <button class="glossa-button" onMouseDown={keepFocus} onClick={() => controller.cards.explain()}>
          Explain with AI
        </button>
      );
    case 'loading':
      return <p class="glossa-muted">Thinking…</p>;
    case 'done':
      return <p class="glossa-explanation">{explanation.value}</p>;
    case 'error':
      return (
        <p class="glossa-error">
          {explanation.message}{' '}
          <button class="glossa-link" onMouseDown={keepFocus} onClick={() => controller.cards.explain()}>
            Retry
          </button>
        </p>
      );
  }
}

/** What went wrong, with a way to the settings that solve it. */
function CardError({ message, page, label = 'Open settings', controller }: { message: string; page?: string; label?: string; controller: SubtitleController }) {
  return (
    <span class="glossa-error">
      {message}{' '}
      {page && (
        <button class="glossa-link" onMouseDown={keepFocus} onClick={() => controller.openSettings(page)}>
          {label}
        </button>
      )}
    </span>
  );
}

export function WordCard({ card, state, controller }: { card: CardState; state: OverlayState; controller: SubtitleController }) {
  const { anchor } = card;
  const scale = controlScale(state.settings);
  const width = Math.min(CARD_WIDTH * scale, anchor.maxX - anchor.minX);
  const left = Math.min(Math.max(anchor.x - width / 2, anchor.minX), anchor.maxX - width);
  const below = anchor.spaceAbove < MIN_SPACE_ABOVE * scale && anchor.spaceBelow > anchor.spaceAbove;
  // The card is zoomed by `scale` (style.css), its own lengths included.
  const px = (length: number) => `${length / scale}px`;
  const style = {
    left: px(left),
    width: px(width),
    ...(below
      ? // Below the whole subtitles, so the card doesn't cover the line's translation.
        { top: 'calc(100% + 10px)', maxHeight: px(Math.max(anchor.spaceBelow - (anchor.boxHeight - anchor.bottom) - 45, 120)) }
      : // From the box's top, which stays put when the meaning makes the box grow downwards.
        { bottom: `calc(100% - ${px(anchor.top - 10)})`, maxHeight: px(Math.max(anchor.spaceAbove - 20, 120)) }),
  };

  const isWord = card.kind === 'word';
  const spoken = isWord ? card.word : card.sentence;
  const saved = isWord && state.savedKeys.has(vocabKey(card.word, card.lang));
  const known = isWord && state.knownKeys.has(vocabKey(card.word, card.lang));
  const sameLanguage = baseLanguage(card.lang) === baseLanguage(state.settings.nativeLanguage);
  const aiEnabled = state.settings.ai.provider !== 'none';
  const { translation } = card;

  return (
    <div class="glossa-card" style={style} role="dialog" tabIndex={-1} aria-label={isWord ? `Word: ${card.word}` : 'Line explanation'}>
      <header class="glossa-card-header">
        {isWord ? (
          <span class="glossa-card-word" lang={card.lang}>
            {card.word}
          </span>
        ) : (
          <span class="glossa-card-title">Explain this line</span>
        )}
        <span class="glossa-card-lang">{languageName(card.lang)}</span>
        {/* One group, so that beside a long word the buttons move to a line of their own instead of squeezing it. */}
        <div class="glossa-card-actions">
          <button
            class={`glossa-icon-button${card.speaking === 'normal' ? ' glossa-busy' : ''}`}
            title="Listen"
            aria-label="Listen"
            onMouseDown={keepFocus}
            onClick={() => void controller.cards.speak(spoken, card.lang)}
          >
            <SpeakIcon />
          </button>
          <button
            class={`glossa-icon-button glossa-slow${card.speaking === 'slow' ? ' glossa-busy' : ''}`}
            title="Listen slowly"
            aria-label="Listen slowly"
            onMouseDown={keepFocus}
            onClick={() => void controller.cards.speak(spoken, card.lang, true)}
          >
            Slow
          </button>
          {isWord && (
            <button
              class={`glossa-icon-button${known ? ' glossa-saved' : ''}`}
              title={known ? 'Known — click to unmark' : 'Mark as known'}
              aria-label={known ? 'Known' : 'Mark as known'}
              aria-pressed={known}
              onMouseDown={keepFocus}
              onClick={() => void controller.cards.toggleKnown()}
            >
              <CheckIcon />
            </button>
          )}
          {isWord && (
            <button
              class={`glossa-icon-button${saved ? ' glossa-saved' : ''}`}
              title={saved ? 'Saved — click to update' : 'Save word'}
              aria-label={saved ? 'Saved' : 'Save word'}
              aria-pressed={saved}
              onMouseDown={keepFocus}
              onClick={() => void controller.cards.save()}
            >
              <StarIcon filled={saved} />
            </button>
          )}
          <button
            class="glossa-icon-button"
            title="Close (Esc)"
            aria-label="Close"
            onMouseDown={keepFocus}
            onClick={() => controller.closeCard()}
          >
            <CloseIcon />
          </button>
        </div>
      </header>

      {/* Fades in after a moment, so that a voice that starts at once doesn't make it flash. */}
      <div role="status">
        {card.speaking && <p class="glossa-muted glossa-preparing">Getting the voice ready… The first time can take a while.</p>}
      </div>

      {card.speechError && (
        <p role="alert">
          <CardError {...card.speechError} label="Get the extra voice" controller={controller} />
        </p>
      )}

      {!isWord && (
        <p class="glossa-card-sentence" lang={card.lang}>
          {card.sentence}
        </p>
      )}

      {!sameLanguage && translation.state !== 'idle' && (
        <div class="glossa-card-translation" aria-live="polite">
          {translation.state === 'loading' && <span class="glossa-muted">{translation.message ?? 'Translating…'}</span>}
          {translation.state === 'done' && translation.value}
          {translation.state === 'error' && <CardError {...translation} controller={controller} />}
        </div>
      )}

      {/* What arrives in the open card is read out: "Looking up…", then the result. */}
      {isWord && (
        <div aria-live="polite">
          <Definitions card={card} controller={controller} aiEnabled={aiEnabled} nativeLanguage={state.settings.nativeLanguage} />
        </div>
      )}

      <div class="glossa-card-ai" aria-live="polite">
        <Explanation card={card} controller={controller} aiEnabled={aiEnabled} />
      </div>
    </div>
  );
}
