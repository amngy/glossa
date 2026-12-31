import { answerRoom, askDestination, linesForQuestion, type Cue } from '@glossa/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { sendMessage } from '@/lib/messages';
import type { Settings } from '@/lib/settings';
import { errorMessage } from './controller';
import { ReplayIcon } from './icons';

/** "What did I miss?" shows what was said in this long before where the viewer is. */
const MISSED_SECONDS = 120;

type Answer =
  | { state: 'idle' | 'loading' }
  | { state: 'error'; message: string }
  | {
      state: 'done';
      rows: AnswerRow[];
      missed: boolean;
      /** Not all lines so far fitted into the question. */
      partly?: boolean;
      written?: string;
      unwritten?: string;
    };

interface AnswerRow {
  cue: Cue;
  /** The model named this line; the others are there so that it can be understood. */
  picked: boolean;
  /** Lines were left out between this one and the one above. */
  gap: boolean;
}

/** Each named line with the one before and after it: "The summer after." alone says nothing. */
export function withNeighbours(cues: readonly Cue[], picked: readonly number[]): AnswerRow[] {
  const wanted = [...new Set(picked.flatMap((i) => [i - 1, i, i + 1]))].filter((i) => cues[i]).sort((a, b) => a - b);
  return wanted.map((index, n) => ({ cue: cues[index]!, picked: picked.includes(index), gap: n > 0 && wanted[n - 1] !== index - 1 }));
}

/** The places of the lines said in the last two minutes before `now`. */
export function missedLines(cues: readonly Cue[], now: number): number[] {
  return cues.flatMap((cue, i) => (cue.start <= now && cue.end > now - MISSED_SECONDS ? [i] : []));
}

/**
 * Ask the video (#240): a question, answered with the lines that may help and, from Claude or a server, a few written
 * sentences above them (#254). Only lines up to where the viewer is are looked at.
 */
export function AskPanel({
  cues,
  lang,
  title,
  writeFrom,
  now,
  settings,
  timeOf,
  translationOf,
  onPlay,
  onOpenSettings,
  autoFocus,
}: {
  cues: readonly Cue[];
  lang: string;
  /** The video's title, for written answers. */
  title?: string;
  /** Written answers start at this line, where the lines before are of something else (the app's history). */
  writeFrom?: number;
  /** Where the viewer is, in the cues' time. */
  now: () => number;
  settings: Settings;
  timeOf: (cue: Cue) => string;
  translationOf: (index: number) => string | undefined;
  /** Goes to a line, where that's possible. */
  onPlay?: (index: number) => void;
  onOpenSettings: () => void;
  /** Takes the keyboard when it appears. */
  autoFocus?: boolean;
}) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<Answer>({ state: 'idle' });
  /** Only the newest question is answered. */
  const asked = useRef(0);
  const { provider } = settings.ai;
  const destination = askDestination(settings.ai);
  const writes = answerRoom(settings.ai) > 0;
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (autoFocus) (form.current?.querySelector('input') ?? form.current?.querySelector('button'))?.focus({ preventScroll: true });
  }, []);

  const ask = (event: Event) => {
    event.preventDefault();
    if (!question.trim() || destination === null) return;
    const id = ++asked.current;
    setAnswer({ state: 'loading' });
    const until = now();
    const seen = cues.filter((cue) => cue.start <= until);
    // A question in the viewer's own language names things as the translations do.
    const also = seen.map((_, i) => translationOf(i) ?? '');
    const partly = linesForQuestion(question, seen.map((cue) => cue.text), lang, also).length < seen.length;
    sendMessage('askVideo', { question, cues: seen, now: until, lang, also, title, writeFrom }).then(
      ({ found, answer: written, unwritten }) =>
        id === asked.current && setAnswer({ state: 'done', rows: withNeighbours(seen, found), missed: false, partly, written, unwritten }),
      (error: unknown) => id === asked.current && setAnswer({ state: 'error', message: errorMessage(error) }),
    );
  };
  const showMissed = () => {
    asked.current++;
    const rows = missedLines(cues, now()).map((index) => ({ cue: cues[index]!, picked: true, gap: false }));
    setAnswer({ state: 'done', rows, missed: true });
  };

  return (
    <>
      <form ref={form} class="glossa-ask-form" onSubmit={ask}>
        <button type="button" class="glossa-ask-button glossa-ask-missed" onClick={showMissed}>
          What did I miss?
        </button>
        {destination !== null && (
          <>
            <input
              class="glossa-ask-input"
              type="text"
              placeholder="Who is she again?"
              aria-label="Your question about the video"
              autocomplete="off"
              value={question}
              onInput={(event) => setQuestion(event.currentTarget.value)}
            />
            <button type="submit" class="glossa-ask-button glossa-ask-go" disabled={!question.trim()}>
              Ask
            </button>
          </>
        )}
      </form>
      {destination === null && (
        <p class="glossa-ask-note">
          To ask your own questions,{' '}
          <button type="button" class="glossa-link" onClick={onOpenSettings}>
            {provider === 'none' ? 'choose an AI model' : 'finish setting up your AI model'}
          </button>
          .
        </p>
      )}
      <div aria-live="polite">
        {answer.state === 'loading' && <p class="glossa-ask-note">Looking through the lines…</p>}
        {answer.state === 'error' && <p class="glossa-ask-note">{answer.message}</p>}
        {answer.state === 'done' && (
          <>
            {answer.written && (
              <>
                <p class="glossa-ask-written" lang={settings.nativeLanguage}>
                  {answer.written}
                </p>
                <p class="glossa-ask-note">Written by AI, so it can be wrong.</p>
              </>
            )}
            {answer.unwritten && <p class="glossa-ask-note">{answer.unwritten}</p>}
            {answer.rows.length > 0 ? (
              <p class="glossa-ask-note">{answer.missed ? 'The last two minutes' : 'Lines that may help'}</p>
            ) : (
              !answer.written && (
                <p class="glossa-ask-note">
                  {answer.missed ? 'Nothing was said in the last two minutes.' : answer.partly ? 'Nothing found in the lines searched. A video this long can’t be searched whole.' : 'No line so far seems to say.'}
                </p>
              )
            )}
            <ol class="glossa-ask-lines">
              {answer.rows.map(({ cue, picked, gap }) => {
                // Lines can be added while the answer shows, so its place is looked up.
                const index = cues.findIndex((other) => other.start === cue.start && other.text === cue.text);
                const translation = index < 0 ? undefined : translationOf(index);
                return (
                  <li key={`${cue.start} ${cue.text}`} class={`${picked ? '' : 'glossa-ask-near'}${gap ? ' glossa-ask-gap' : ''}`}>
                    <span class="glossa-ask-time">{timeOf(cue)}</span>
                    <span class="glossa-ask-line">
                      <span lang={(cue as { lang?: string }).lang ?? lang}>{cue.text}</span>
                      {translation && <span lang={settings.nativeLanguage}>{translation}</span>}
                    </span>
                    {onPlay && index >= 0 && (
                      <button type="button" class="glossa-link glossa-ask-play" aria-label={`Play from ${timeOf(cue)}`} onClick={() => onPlay(index)}>
                        <ReplayIcon /> Play
                      </button>
                    )}
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </div>
      <p class="glossa-ask-foot">
        From the lines up to where you are.
        {destination && ` ${writes && title ? 'Your question, the lines and the video’s title' : 'Your question and lines'} go to ${destination}.`}
        {writes && !!writeFrom && ' A written answer uses only the lines since the last long pause.'}
        {destination === '' && ' Your question and lines stay on this computer.'}
      </p>
    </>
  );
}
