import { errorMessage } from '@glossa/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { DownloadProgress, gigabytes, type Progress } from './download';
import { cancelGemmaDownload, connectGemma, deleteGemma, downloadGemma, gemmaStatus, onGemmaProgress, type GemmaStatus } from './gemma';

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} seconds`;

/**
 * Gemma in the settings: what it is, the download, and how it does on this PC. `translate` makes it the translator
 * for the lines, which a download does too; `children` is the built-in translator's download, which steps in for it.
 */
export function GemmaSetup({ status: first, changed, translates, translate, children }: {
  status: GemmaStatus;
  /** Changes when a download of the setup starts or ends. */
  changed: string;
  translates: boolean;
  translate: () => void;
  children: ComponentChildren;
}) {
  const [status, setStatus] = useState(first);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => gemmaStatus().then(setStatus);

  useEffect(() => {
    void refresh();
    const unlisten = onGemmaProgress(setProgress);
    return () => void unlisten.then((stop) => stop());
  }, []);
  useEffect(() => void refresh(), [changed]);

  const run = (label: string, work: () => Promise<unknown>) => {
    setError(null);
    setBusy(label);
    work()
      .catch((e: unknown) => setError(errorMessage(e)))
      .finally(() => void refresh().finally(() => setBusy(null)));
  };
  const check = () => run('Trying how fast it is on this PC…', connectGemma);
  const download = () => {
    translate();
    setError(null);
    setProgress(null);
    setStatus({ ...status, downloading: true });
    downloadGemma().then(check, (e: unknown) => {
      setError(errorMessage(e));
      void refresh();
    });
  };

  if (status.downloading) {
    return (
      <>
        <DownloadProgress progress={progress} size={gigabytes} stop={cancelGemmaDownload} />
        <p class="muted small">You can go on using Glossa meanwhile, but keep it running.</p>
      </>
    );
  }
  if (status.missingBytes > 0) {
    return (
      <>
        <p class="muted small">
          Google’s free AI model. It translates with the lines before in mind, much better than the built-in translator for Japanese, and explains
          words. Your lines stay on this PC.
        </p>
        <div class="row">
          <button class="button primary" type="button" onClick={download}>
            Download Gemma ({gigabytes(status.missingBytes)})
          </button>
        </div>
        <p class="muted small">Downloaded once, from Hugging Face and GitHub. Then Gemma translates the lines too.</p>
        {error && <p class="error">{error}</p>}
      </>
    );
  }
  const { speed, problem } = status;
  return (
    <>
      {busy ? (
        <p class="muted" role="status">
          {busy}
        </p>
      ) : (
        <>
          {!speed && !problem && <p class="muted">Gemma is here.</p>}
          {speed && !speed.slow && <p class="ok">Ready. A line takes about {seconds(speed.ms)}.</p>}
          {speed?.slow && (
            <p class="muted">
              Gemma took about {seconds(speed.ms)} for a line on this PC, too long for live subtitles. The built-in translator does those, and Gemma
              explains words.
            </p>
          )}
          {(error ?? problem) && <p class="error">{error ?? problem}</p>}
        </>
      )}
      {translates && (
        <>
          <p class="muted small">The built-in translator steps in when Gemma can’t run:</p>
          {children}
        </>
      )}
      <div class="row">
        {!translates && (
          <button class="button primary" type="button" onClick={translate}>
            Translate the lines with Gemma
          </button>
        )}
        {(!speed || speed.slow || problem) && (
          <button class="button" type="button" disabled={!!busy} onClick={check}>
            Try its speed
          </button>
        )}
        <button class="button" type="button" disabled={!!busy} onClick={() => run('Deleting…', deleteGemma)}>
          Delete Gemma from this PC
        </button>
      </div>
    </>
  );
}
