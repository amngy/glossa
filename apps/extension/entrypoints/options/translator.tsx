import { apiLanguage, languageName } from '@glossa/core';
import { useEffect, useState } from 'preact/hooks';
import { languageOptions } from '@/lib/languages';
import { requestOrigins } from '@/lib/permissions';
import { downloadedModels, downloadTranslator, removeModel, TRANSLATION_MODEL_ORIGINS, translationModelsFor, translatorStatus, type TranslatorStatus } from '@/lib/translation-models';

const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** "ja-en" → "Japanese → English" */
function modelName(model: string): string {
  const name = (part: string) => (part === 'hbs' ? 'Serbian, Croatian, Bosnian' : languageName(part.replace('_', '-')));
  const [from = '', to = ''] = model.split('-');
  return `${name(from)} → ${name(to)}`;
}

/** Firefox: downloads languages for Glossa's own translator, and removes them. */
export function LocalTranslatorSetup({ from: initial, to }: { from: string; to: string }) {
  const [from, setFrom] = useState(initial);
  const [status, setStatus] = useState<TranslatorStatus | null>(null);
  const [models, setModels] = useState<{ model: string; bytes: number }[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [stop, setStop] = useState<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setFrom(initial), [initial]);

  const pair = [apiLanguage(from), apiLanguage(to)] as const;
  const refresh = () => {
    void downloadedModels().then(setModels);
    if (from) void translatorStatus(...pair).then(setStatus);
  };
  useEffect(() => {
    setStatus(null);
    setError(null);
    refresh();
  }, [from, to]);

  const options = languageOptions(from || undefined).filter(({ code }) => apiLanguage(code) !== pair[1] && translationModelsFor(apiLanguage(code), pair[1]));
  if (options.length === 0) return <p class="error">The built-in translator doesn’t know {languageName(to)}. Choose another option.</p>;

  const download = () => {
    setError(null);
    const abort = new AbortController();
    setStop(abort);
    // Asked from the click itself: browsers need the user gesture.
    requestOrigins(TRANSLATION_MODEL_ORIGINS)
      .then(async (granted) => {
        if (!granted) throw new Error('Glossa needs access to GitHub for this download. Press Download again and choose Allow.');
        await downloadTranslator(...pair, abort.signal, (done, total) => setProgress({ done, total }));
      })
      .catch((reason: unknown) => {
        if (!abort.signal.aborted) setError(reason instanceof TypeError ? 'Couldn’t reach GitHub. Check your internet connection and try again.' : errorText(reason));
      })
      .finally(() => {
        setStop(null);
        setProgress(null);
        refresh();
      });
  };
  const remove = (model: string) => void removeModel(model).then(refresh, (reason: unknown) => setError(errorText(reason)));

  const languages = `${languageName(from)} to ${languageName(to)}`;
  return (
    <>
      <label class="field">
        <span class="field-label">Language of the videos</span>
        <select value={from} disabled={!!stop} onChange={(event) => setFrom(event.currentTarget.value)}>
          {!options.some(({ code }) => code === from) && <option value={from}>Choose a language…</option>}
          {options.map((option) => (
            <option key={option.code} value={option.code}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {stop ? (
        <div class="row">
          <progress value={progress?.done ?? 0} max={progress?.total || 1} />
          <span class="muted">{progress ? `${megabytes(progress.done)} of ${megabytes(progress.total)}. Keep this page open.` : 'Starting…'}</span>
          <button class="button small-button" onClick={() => stop.abort()}>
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
      {error && (
        <p class="error" role="alert">
          {error}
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
              <button class="button danger small-button" disabled={!!stop} aria-label={`Remove ${modelName(model)}`} onClick={() => remove(model)}>
                Remove
              </button>
            </div>
          ))}
        </details>
      )}
    </>
  );
}
