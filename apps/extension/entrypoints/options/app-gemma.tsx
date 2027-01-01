import { browser } from '#imports';
import { errorMessage } from '@glossa/core';
import { useEffect, useState } from 'preact/hooks';
import type { AppGemmaStatus } from '@/lib/app-gemma-status';
import { getConsent } from '@/lib/consent';
import { sendMessage } from '@/lib/messages';
import { askForApp } from '@/lib/native-app';
import { useKept } from './kept';

const seconds = (ms: number) => `${Math.max(0.1, ms / 1000).toFixed(1)} seconds`;

/** Gemma in Glossa's Windows app: whether it's there, and what to do if it isn't. Looks again when the viewer comes back from the app. */
export function AppGemmaSetup() {
  const [status, setStatus] = useKept<AppGemmaStatus | null>('app-gemma', null);
  const [error, setError] = useState<string | null>(null);
  const [looks, setLooks] = useState(0);
  const look = () => setLooks((count) => count + 1);

  useEffect(() => {
    let active = true;
    // Nothing is asked before the viewer agrees to what Glossa does.
    void getConsent()
      .then((consent) => (consent === 'agreed' ? sendMessage('appGemma', null) : null))
      .then(
        (now) => active && (setStatus(now), setError(null)),
        (reason: unknown) => active && setError(errorMessage(reason)),
      );
    return () => void (active = false);
  }, [looks]);
  useEffect(() => {
    window.addEventListener('focus', look);
    browser.permissions.onAdded.addListener(look);
    return () => {
      window.removeEventListener('focus', look);
      browser.permissions.onAdded.removeListener(look);
    };
  }, []);
  useEffect(() => {
    if (status?.state !== 'loading') return;
    const timer = setTimeout(look, 1500);
    return () => clearTimeout(timer);
  }, [status]);

  const again = (
    <div class="row">
      <button class="button" type="button" onClick={look}>
        Check again
      </button>
    </div>
  );
  const website = (
    <a href="https://amngy.github.io/glossa/" target="_blank" rel="noreferrer noopener">
      Glossa’s website
    </a>
  );
  if (error) {
    return (
      <>
        <p class="error">{error}</p>
        {again}
      </>
    );
  }
  switch (status?.state) {
    case undefined:
      return <p class="muted small">Gemma is run by Glossa’s Windows app. Nothing leaves this computer.</p>;
    case 'no-permission':
      return (
        <>
          <p class="muted small">Your browser wants a yes before Glossa may talk to its Windows app.</p>
          <div class="row">
            <button class="button" type="button" onClick={() => void askForApp().then(look)}>
              Allow it
            </button>
          </div>
        </>
      );
    case 'no-app':
      return (
        <>
          <p>
            Glossa’s Windows app isn’t on this PC yet. Get it from {website}, open it once and press <strong>Download Gemma</strong> in its settings. Then come back here.
          </p>
          {again}
        </>
      );
    case 'old-app':
      return (
        <>
          <p>Glossa’s Windows app is too old to share Gemma. Get the newest one from {website} and open it once. Then come back here.</p>
          {again}
        </>
      );
    case 'unsupported':
      return <p class="error">Gemma can’t run on this computer.</p>;
    case 'missing':
      return (
        <>
          <p>
            One step is left: open Glossa’s Windows app, go to its settings and press <strong>Download Gemma</strong>. Then come back here.
          </p>
          {again}
        </>
      );
    case 'loading':
      return (
        <p class="muted" role="status">
          Gemma is loading…
        </p>
      );
    default:
      return (
        <>
          {status!.slow ? (
            <p class="muted">
              Gemma {status!.ms ? `took about ${seconds(status!.ms)} for a line on this PC` : 'is slow on this PC'}, too long for subtitles. The built-in translator
              does those, and Gemma explains words.
            </p>
          ) : (
            <p class="ok">Ready.{status!.ms ? ` A line takes about ${seconds(status!.ms)}.` : ''}</p>
          )}
          {status!.problem && status!.state !== 'loaded' && <p class="error">{status!.problem}</p>}
          <p class="muted small">It loads by itself when you watch something, which takes a few seconds. Glossa’s Windows app needn’t be open. Until Gemma is there, the built-in translator steps in.</p>
        </>
      );
  }
}
