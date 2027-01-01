import { errorMessage } from '@glossa/core';
import { connectGemma, downloadGemma, onGemmaProgress } from './gemma';
import type { Progress } from './download';
import { downloadSpeech, onSpeechProgress, speechStatus, startListening, updatePrefs, type SpeechPart } from './native';
import { downloadTranslator, onTranslatorProgress } from './translator';

/**
 * What the setup downloads. It runs beside the page's parts, not inside one of them, so that it goes on when the
 * setup is left for the settings.
 */

export interface Wanted {
  /** The language listened to; empty if none was chosen. */
  language: string;
  speech: boolean;
  second: Extract<SpeechPart, 'second' | 'japanese'> | null;
  translator: { sourceLanguage: string; targetLanguage: string } | null;
  gemma: boolean;
}

export type Part = 'speech' | 'second' | 'translator' | 'gemma';

export interface State {
  /** Waiting for the one before it, downloading, trying it out (Gemma), there, or failed with `error`. */
  step: 'waiting' | 'downloading' | 'trying' | 'done' | 'failed';
  progress: Progress | null;
  error?: string;
}

export type Downloads = Partial<Record<Part, State>>;

export const finished = (downloads: Downloads): boolean => Object.values(downloads).every((state) => state.step === 'done' || state.step === 'failed');

/** Starts all of it. `changed` hears every change; `settingsStored` is the choices being saved, which listening reads. */
export function download(wanted: Wanted, settingsStored: Promise<unknown>, changed: (downloads: Downloads) => void): void {
  let downloads: Downloads = {};
  const set = (part: Part, patch: Partial<State>) => {
    downloads = { ...downloads, [part]: { ...(downloads[part] ?? { step: 'waiting', progress: null }), ...patch } };
    changed(downloads);
  };
  const parts: Part[] = (['speech', 'second', 'translator', 'gemma'] as const).filter((part) => wanted[part]);
  for (const part of parts) set(part, {});

  /** One download, with its progress and its failure. True if it arrived. */
  const run = async (part: Part, listen: (listener: (progress: Progress) => void) => Promise<() => void>, work: () => Promise<unknown>) => {
    const stop = await listen((progress) => set(part, { progress }));
    try {
      // Asked for before it's told, so that a page that looks then finds it running.
      const doing = work();
      set(part, { step: 'downloading' });
      await doing;
      set(part, { step: 'done' });
      return true;
    } catch (error) {
      set(part, { step: 'failed', error: errorMessage(error) });
      return false;
    } finally {
      stop();
    }
  };
  /** Listening takes over the new choices, but isn't started for someone who had stopped it. */
  const restart = async () => {
    await settingsStored;
    if ((await speechStatus()).listening) await startListening();
  };

  // The speech parts come one after the other: the app downloads only one of them at a time.
  void (async () => {
    if (wanted.speech) {
      // The viewer asked for subtitles: they start as soon as they can.
      const arrived = await run('speech', onSpeechProgress, () =>
        downloadSpeech('speech').then(async () => {
          await settingsStored;
          if (wanted.language) await startListening().catch(() => {});
        }),
      );
      // Stopped or failed: nothing more of speech is fetched, and the second model is of no use without the first.
      if (!arrived) {
        if (wanted.second) set('second', { step: 'failed', error: 'Not started, because speech recognition didn’t download.' });
        return;
      }
    } else {
      // Nothing of speech to fetch first, but the language may be new.
      await restart().catch(() => {});
    }
    if (wanted.second) {
      await run('second', onSpeechProgress, async () => {
        await downloadSpeech(wanted.second!);
        updatePrefs({ second: true });
        await restart().catch(() => {});
      });
    }
  })();
  if (wanted.translator) void run('translator', onTranslatorProgress, () => downloadTranslator(wanted.translator!));
  if (wanted.gemma) {
    void run('gemma', onGemmaProgress, async () => {
      await downloadGemma();
      set('gemma', { step: 'trying', progress: null });
      await connectGemma();
    });
  }
}
