import { storage } from '#imports';
import { useEffect, useState } from 'preact/hooks';

/** Whether the viewer has closed the notice. */
const seenItem = storage.defineItem<boolean>('local:privacyNoticeSeen', { fallback: false });

/**
 * What leaves the computer, said once inside the extension, as the browser stores ask. The settings page
 * opens when Glossa is installed, so it's the first thing a new viewer sees.
 */
export function PrivacyNotice() {
  const [seen, setSeen] = useState(true);
  useEffect(() => void seenItem.getValue().then(setSeen), []);
  if (seen) return null;

  const close = () => {
    setSeen(true);
    void seenItem.setValue(true);
  };

  return (
    <div class="privacy-notice" role="note">
      <p>
        <b>What leaves your computer.</b> A word you click is looked up on Wiktionary. Subtitle lines go to the translator or AI
        model you use, and on YouTube, YouTube is asked for its own translation. Glossa has no server and collects nothing.{' '}
        <a href="https://github.com/amngy/glossa/blob/main/docs/privacy.md" target="_blank" rel="noreferrer">
          Privacy details
        </a>
      </p>
      <button type="button" onClick={close}>
        Got it
      </button>
    </div>
  );
}
