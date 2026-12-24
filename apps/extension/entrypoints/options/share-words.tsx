import { useEffect, useState } from 'preact/hooks';
import { sendMessage } from '@/lib/messages';
import { canShareWords, setSharing } from '@/lib/shared-words';
import type { SharingStatus } from '@/lib/word-sync';

/** One word list for this browser and the desktop app. */
export function ShareWords() {
  const [status, setStatus] = useState<SharingStatus | null>(null);
  const sync = () => void sendMessage('syncWords', null).then(setStatus, () => {});
  useEffect(sync, []);
  if (!canShareWords()) return null;
  return (
    <div class="pack">
      <label class="switch">
        <input
          type="checkbox"
          checked={status?.on ?? false}
          disabled={!status}
          onChange={(event) => {
            // The box follows the status, so a refused permission leaves it off.
            const on = event.currentTarget.checked;
            event.currentTarget.checked = status?.on ?? false;
            void setSharing(on).then(sync);
          }}
        />
        <span>Share words with Glossa’s desktop app</span>
      </label>
      <span class="muted small block">
        One list of saved and known words for both, on this computer. Deleting a word deletes it in both. If you remove the extension,
        the app still has your words.
      </span>
      {status?.on &&
        (status.error ? (
          <p class="error">
            {status.error}{' '}
            <button class="button small-button" type="button" onClick={sync}>
              Try again
            </button>
          </p>
        ) : (
          status.syncedAt && <p class="ok">Up to date.</p>
        ))}
    </div>
  );
}
