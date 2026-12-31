import { useEffect, useState } from 'preact/hooks';
import { getConsent, setConsent, watchConsent, type Consent as Answer } from '@/lib/consent';
import './consent.css';

const DETAILS = 'https://github.com/amngy/glossa/blob/main/docs/privacy.md';

export function useConsent(): Answer | null {
  const [consent, set] = useState<Answer | null>(null);
  useEffect(() => {
    void getConsent().then(set);
    return watchConsent(set);
  }, []);
  return consent;
}

/** What Glossa reads and what leaves the computer, and the question whether that's all right. */
export function ConsentQuestion({ onAnswer }: { onAnswer?: (agreed: boolean) => void }) {
  const answer = (agreed: boolean) => void setConsent(agreed).then(() => onAnswer?.(agreed));
  return (
    <section class="consent" aria-labelledby="consent-title">
      <h2 id="consent-title">Before Glossa starts</h2>
      <p>Glossa reads the subtitles of the videos you watch with it, so that you can click them. Some of that leaves your computer:</p>
      <ul>
        <li>
          <b>Wiktionary</b>, a free dictionary, gets each word you click.
        </li>
        <li>
          <b>YouTube</b> is asked for its own translation of a video’s subtitles while you watch there, with your YouTube sign-in.
        </li>
        <li>
          <b>A translator or AI model</b> gets subtitle lines (and, for a question about a video, its title), but only if you choose an online one. The built-in translator sends nothing.
        </li>
      </ul>
      <p>Glossa has no server and collects nothing itself. You can change your mind in the settings at any time.</p>
      <div class="consent-buttons">
        <button type="button" class="button primary" onClick={() => answer(true)}>
          Agree and start
        </button>
        <button type="button" class="button" onClick={() => answer(false)}>
          Not now
        </button>
        <a href={DETAILS} target="_blank" rel="noreferrer">
          Privacy details
        </a>
      </div>
    </section>
  );
}

/** For the settings: the question, or how to take the answer back. */
export function ConsentStatus() {
  const consent = useConsent();
  if (consent === null || import.meta.env.FIREFOX) return null;
  if (consent !== 'agreed') return <ConsentQuestion />;
  return (
    <p class="muted small">
      You agreed to what Glossa sends:{' '}
      <a href={DETAILS} target="_blank" rel="noreferrer">
        privacy details
      </a>
      .{' '}
      <button type="button" class="consent-link" onClick={() => void setConsent(false)}>
        Take it back and stop Glossa
      </button>
    </p>
  );
}
