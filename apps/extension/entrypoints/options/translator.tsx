import { apiLanguage, errorMessage, languageName } from '@glossa/core';
import { useEffect, useState } from 'preact/hooks';
import { languageOptions } from '@/lib/languages';
import { requestOrigins } from '@/lib/permissions';
import { downloadedModels, downloadTranslator, removeModel, TRANSLATION_MODEL_ORIGINS, translationModelsFor, translatorStatus, type TranslatorStatus } from '@/lib/translation-models';
import { DOWNLOAD_ENDED, forgetError, startDownload, stopDownload, useDownload } from './downloads';
import { readAhead, useKept } from './kept';
import { giveBackAccess } from './access';

const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;
/** One at a time. */
export const TRANSLATOR_DOWNLOAD = 'translator';
const DOWNLOAD = TRANSLATOR_DOWNLOAD;
/** "ja-en" → "Japanese → English" */
function modelName(model: string): string {
  const name = (part: string) => (part === 'hbs' ? 'Serbian, Croatian, Bosnian' : languageName(part.replace('_', '-')));
  const [from = '', to = ''] = model.split('-');
  return `${name(from)} → ${name(to)}`;
}

const statusKey = (from: string, to: string) => `translator:${from}>${to}`;

export const readTranslatorAhead = (from: string, to: string) =>
  Promise.all([
    readAhead('translator-models', downloadedModels()),
    ...(from ? [readAhead(statusKey(from, to), translatorStatus(apiLanguage(from), apiLanguage(to)))] : []),
  ]);

/** The language of the last translator download, which its error is about. */
let lastLanguage = '';
export const translatorLanguage = (): string => lastLanguage;

/** Downloads what's missing for `from` → `to`. `ask` is the request for GitHub, already made from the click. */
export function startTranslatorDownload(from: string, to: string, ask: Promise<boolean>): void {
  lastLanguage = from;
  startDownload(
    DOWNLOAD,
    async (onProgress, signal) => {
      if (!(await ask)) throw new Error('Glossa needs access to GitHub for this download. Press Download again and choose Allow.');
      try {
        await downloadTranslator(apiLanguage(from), apiLanguage(to), signal, onProgress);
      } finally {
        await giveBackAccess();
      }
    },
    { what: from, describe: (reason) => (reason instanceof TypeError ? 'Couldn’t reach GitHub. Check your internet connection and try again.' : errorMessage(reason)) },
  );
}

/** Firefox: downloads languages for Glossa's own translator, and removes them. */
export function LocalTranslatorSetup({ from: initial, to }: { from: string; to: string }) {
  const [from, setFrom] = useState(initial);
  const [status, setStatus] = useKept<TranslatorStatus | null>(statusKey(from, to), null);
  const [models, setModels] = useKept<{ model: string; bytes: number }[]>('translator-models', []);
  const { download: loading, error } = useDownload(DOWNLOAD);
  const [removeError, setRemoveError] = useState<string | null>(null);

  useEffect(() => setFrom(initial), [initial]);
  // Back here while a language is downloading: that one is shown.
  useEffect(() => void (loading?.what && setFrom(loading.what)), [loading?.what]);

  const pair = [apiLanguage(from), apiLanguage(to)] as const;
  const refresh = () => {
    void downloadedModels().then(setModels);
    if (from) void translatorStatus(...pair).then(setStatus);
  };
  useEffect(() => {
    setRemoveError(null);
    refresh();
  }, [from, to, !!loading]);

  const options = languageOptions(from || undefined).filter(({ code }) => apiLanguage(code) !== pair[1] && translationModelsFor(apiLanguage(code), pair[1]));
  if (options.length === 0) return <p class="error">The built-in translator doesn’t know {languageName(to)}. Choose another option.</p>;

  const download = () => {
    setRemoveError(null);
    // Asked from the click itself: browsers need the user gesture.
    startTranslatorDownload(from, to, requestOrigins(TRANSLATION_MODEL_ORIGINS));
  };
  const remove = (model: string) =>
    void removeModel(model).then(() => {
      refresh();
      // The languages listed above check again.
      window.dispatchEvent(new Event(DOWNLOAD_ENDED));
    }, (reason: unknown) => setRemoveError(errorMessage(reason)));

  const languages = `${languageName(from)} to ${languageName(to)}`;
  return (
    <>
      <label class="field">
        <span class="field-label">Language of the videos</span>
        <select value={from} disabled={!!loading} onChange={(event) => {
            forgetError(DOWNLOAD);
            setFrom(event.currentTarget.value);
          }}>
          {!options.some(({ code }) => code === from) && <option value={from}>Choose a language…</option>}
          {options.map((option) => (
            <option key={option.code} value={option.code}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {loading ? (
        <div class="row">
          <progress value={loading.done} max={loading.total || 1} />
          <span class="muted">{loading.total ? `${megabytes(loading.done)} of ${megabytes(loading.total)}. Keep the settings open.` : 'Starting…'}</span>
          <button class="button small-button" onClick={() => stopDownload(DOWNLOAD)}>
            Stop
          </button>
        </div>
      ) : (
        <>
          {status?.availability === 'available' && <p class="ok">Ready: {languages}.</p>}
          {status?.availability === 'downloadable' && (
            <div class="row">
              <button class="button primary" onClick={download}>
                Download {languages} ({megabytes(status.missingBytes)})
              </button>
              <span class="muted small">Once, from GitHub. Then it works offline.</span>
            </div>
          )}
        </>
      )}
      {(error ?? removeError) && (
        <p class="error" role="alert">
          {error ?? removeError}
        </p>
      )}
      {models.length > 0 && (
        <details>
          <summary>Downloaded ({megabytes(models.reduce((sum, { bytes }) => sum + bytes, 0))})</summary>
          {models.map(({ model, bytes }) => (
            <div key={model} class="row downloaded">
              <span>
                {modelName(model)} <span class="muted">· {megabytes(bytes)}</span>
              </span>
              <button class="button danger small-button" disabled={!!loading} aria-label={`Remove ${modelName(model)}`} onClick={() => remove(model)}>
                Remove
              </button>
            </div>
          ))}
        </details>
      )}
    </>
  );
}
