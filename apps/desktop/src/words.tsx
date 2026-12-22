import { useEffect, useState } from 'preact/hooks';
import { BackupWords } from '@/components/BackupWords';
import { sendMessage } from '@/lib/messages';
import { getKnown, getVocab, watchKnown, watchVocab } from '@/lib/vocab-store';
import { saveToDownloads } from './shared-words';

/** The words saved here and, once it shares them, in the browser extension. */
export function Words() {
  const [saved, setSaved] = useState(0);
  const [known, setKnown] = useState(0);
  const [error, setError] = useState<string>();
  useEffect(() => {
    void getVocab().then((words) => setSaved(words.length));
    void getKnown().then((keys) => setKnown(keys.length));
    void sendMessage('syncWords', null).then((status) => setError(status.error));
    const stops = [watchVocab((words) => setSaved(words.length)), watchKnown((keys) => setKnown(keys.length))];
    return () => stops.forEach((stop) => stop());
  }, []);
  return (
    <section class="section">
      <h2>Saved words ({saved})</h2>
      <p class="muted section-intro">
        {known > 0 && `You also marked ${known} as known. `}The browser extension uses the same list if you set it up from here. If you added it another way, turn on
        “Share words with Glossa’s desktop app” in its settings, under Saved words. That page also lists the words and exports them to Anki.
      </p>
      <BackupWords empty={saved + known === 0} save={saveToDownloads} />
      {error && <p class="error">{error}</p>}
    </section>
  );
}
