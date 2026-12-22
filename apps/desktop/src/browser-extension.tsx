import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { extensionStatus, openBrowser, openInFirefox, unpackExtension, type ExtensionStatus } from './native';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function CopyButton({ text, children }: { text: string; children: ComponentChildren }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      class="button small-button"
      type="button"
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          },
          // The text is on the page as well, to copy by hand.
          () => {},
        )
      }
    >
      {copied ? 'Copied' : children}
    </button>
  );
}

/** Firefox takes the signed file by itself: the viewer only presses Add. */
function Firefox() {
  const [file, setFile] = useState<{ path: string; opened: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <div class="row">
        <button
          class="button"
          type="button"
          onClick={() => {
            setError(null);
            openInFirefox().then(setFile, (e: unknown) => setError(message(e)));
          }}
        >
          Add to Firefox
        </button>
        <span class="muted">{file?.opened ? 'Press Add in Firefox.' : 'After an update of this app, press it again to update Firefox’s copy.'}</span>
      </div>
      {file && (
        <>
          <p class="muted">
            {file.opened ? 'If Firefox doesn’t ask' : 'Glossa didn’t find Firefox. Open it yourself'}: on its <strong>Add-ons and themes</strong>{' '}
            page, click the gear, choose <strong>Install Add-on From File</strong>, and pick this file:
          </p>
          <div class="row">
            <code class="folder">{file.path}</code>
            <CopyButton text={file.path}>Copy the file’s path</CopyButton>
          </div>
        </>
      )}
      {error && <p class="error">{error}</p>}
    </>
  );
}

/**
 * Sets up the browser extension. Browsers only add extensions by themselves from their stores, so the app
 * does what it may (the files, their updates) and shows the three steps left.
 */
export function BrowserExtension() {
  const [status, setStatus] = useState<ExtensionStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => extensionStatus().then(setStatus, (e: unknown) => setError(message(e)));
  useEffect(() => void refresh(), []);
  if (!status?.included) return error ? <p class="error">{error}</p> : null;

  const run = (action: Promise<unknown>) => {
    setError(null);
    return action.catch((e: unknown) => setError(message(e)));
  };
  const setUp = () =>
    run(
      unpackExtension().then(async () => {
        await refresh();
        setOpen(true);
      }),
    );

  return (
    <section class="section">
      <h2>Browser extension</h2>
      <p class="muted section-intro">
        Optional, for Chrome, Edge{status.firefox ? ', Brave and Firefox' : ' and Brave'}. On YouTube and other video sites it uses the video’s own subtitles, so lines are on time
        and you can go back to any of them.
      </p>
      {!open && (
        <div class="row">
          <button class={status.unpacked ? 'button' : 'button primary'} type="button" onClick={() => void setUp()}>
            {status.unpacked ? 'Show the steps again' : status.firefox ? 'Set up in Chrome, Edge or Brave' : 'Set up'}
          </button>
          {status.unpacked && <span class="muted">Glossa keeps the extension’s files up to date.</span>}
        </div>
      )}
      {open && (
        <>
          <p>The files are ready. Browsers want you to add them yourself, once:</p>
          <ol class="steps">
            <li>
              Open your browser’s extensions page: paste <code>chrome://extensions</code> into the address bar and press Enter.
              <div class="row">
                <CopyButton text="chrome://extensions">Copy the address</CopyButton>
                {status.browsers.map(({ id, name }) => (
                  <button key={id} class="button small-button" type="button" onClick={() => void run(openBrowser(id))}>
                    Open {name}
                  </button>
                ))}
              </div>
            </li>
            <li>
              Turn on <strong>Developer mode</strong> on that page, and leave it on. The browser switches the extension off without it.
            </li>
            <li>
              Click <strong>Load unpacked</strong>, paste this folder and confirm:
              <div class="row">
                <code class="folder">{status.folder}</code>
                <CopyButton text={status.folder}>Copy the folder</CopyButton>
              </div>
            </li>
          </ol>
          <p class="muted">
            Glossa’s settings open in the browser when it worked. While the extension shows subtitles, stop listening here, or you’ll see
            them twice.
          </p>
          <div class="row">
            <button class="button" type="button" onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
        </>
      )}
      {error && <p class="error">{error}</p>}
      {status.firefox && <Firefox />}
    </section>
  );
}
