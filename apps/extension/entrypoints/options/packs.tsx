import { browser } from '#imports';
import { useEffect, useState } from 'preact/hooks';
import { chromeSpeechAvailability, installChromeSpeech } from '@/lib/chrome-speech';
import { sendMessage } from '@/lib/messages';
import { installPack, isPackInstalled, PACKS, removePack, type Pack } from '@/lib/packs';
import { releaseOrigins } from '@/lib/site-list';
import { DOWNLOAD_ENDED, isLastDownload, startDownload, useDownload } from './downloads';
import { readAhead, useKept } from './kept';

const CHANGED = 'glossa-packs';

const installedKey = (pack: Pack) => `installed:${pack.id}`;

export const readPacksAhead = () => Promise.all(PACKS.map((pack) => readAhead(installedKey(pack), isPackInstalled(pack))));

/** The key a pack's download runs under. */
export const packKey = (pack: Pack) => `pack:${pack.id}`;

/** What the browser has to allow before `pack` is fetched or used. */
export const packAccess = (pack: Pack) => ({
  permissions: pack.permission && !import.meta.env.FIREFOX ? [pack.permission] : [],
  origins: [...(pack.origins ?? [])],
});

/** Downloads `pack`, once the browser has allowed what `packAccess` names. */
export function startPackDownload(pack: Pack): void {
  startDownload(packKey(pack), async (onProgress) => {
    await installPack(pack, (fraction) => onProgress(fraction, 1));
    if (pack.origins && isLastDownload()) await releaseOrigins(pack.origins);
  });
}

/** Whether `pack` is installed; undefined while it's being checked. Follows installs and removals on the page. */
export function usePackInstalled(pack: Pack): boolean | undefined {
  const [installed, setInstalled] = useKept<boolean | undefined>(installedKey(pack), undefined);
  useEffect(() => {
    const check = () => void isPackInstalled(pack).then(setInstalled);
    check();
    window.addEventListener(CHANGED, check);
    window.addEventListener(DOWNLOAD_ENDED, check);
    return () => {
      window.removeEventListener(CHANGED, check);
      window.removeEventListener(DOWNLOAD_ENDED, check);
    };
  }, [pack.id]);
  return installed;
}

export function PackRow({ pack, title, description }: { pack: Pack; title?: string; description?: string }) {
  const installed = usePackInstalled(pack);
  const older = usePackInstalled(pack.replaces ?? pack) && !installed;
  const [refused, setRefused] = useState(false);
  const { download, error } = useDownload(packKey(pack));
  const percent = Math.round((download?.done ?? 0) * 100);

  const install = () => {
    const { permissions, origins } = packAccess(pack);
    setRefused(false);
    // Asked from the click: browsers need the user gesture, and only one request fits into it.
    const asked = permissions.length || origins.length ? browser.permissions.request({ permissions, origins }) : undefined;
    // Without access to the site there's nothing to download. Without the other permission, the popup asks again later.
    if (origins.length) void asked!.then((granted) => (granted ? startPackDownload(pack) : setRefused(true)), () => setRefused(true));
    else {
      void asked?.catch(() => {});
      startPackDownload(pack);
    }
  };
  const remove = (what: Pack) => {
    if (!confirm(`Remove ${what.name} from this computer? You can install it again later.`)) return;
    void removePack(what).then(() => window.dispatchEvent(new Event(CHANGED)));
  };

  return (
    <div class="pack">
      <div>
        <strong>{title ?? pack.name}</strong> <span class="muted">· {pack.sizeMB} MB</span>
        <span class="muted small block">
          {description ?? pack.description} Downloads once from {pack.host}, then works offline.
          {older && ' You have the older version, which keeps working until you update. The new one makes fewer mistakes.'}
          {pack.license && (
            <>
              {' '}
              Licence:{' '}
              <a href={pack.license.url} target="_blank" rel="noreferrer noopener">
                {pack.license.name}
              </a>
              .
            </>
          )}
        </span>
      </div>
      {download && (
        <div class="progress">
          <progress max={100} value={percent} />
          <span class="muted">Downloading… {percent}%. Keep the settings open.</span>
        </div>
      )}
      {!download && installed === true && (
        <div class="row">
          <span class="ok">Installed.</span>
          <button class="button danger small-button" onClick={() => remove(pack)}>
            Remove
          </button>
        </div>
      )}
      {!download && installed === false && (
        <div class="row">
          <button class="button" onClick={install}>
            {older ? 'Update' : 'Install'} ({pack.sizeMB} MB)
          </button>
          {older && (
            <button class="button danger small-button" onClick={() => remove(pack.replaces!)}>
              Remove
            </button>
          )}
        </div>
      )}
      {refused && <p class="error">Nothing was downloaded: Glossa needs your permission to fetch it from {pack.host}.</p>}
      {error && <p class="error">{error}</p>}
    </div>
  );
}

/** Opt-in switch for Chrome's on-device speech recognition, and the one-time language pack download. */
export function ChromeSpeechSetup({ enabled, language, onToggle }: { enabled: boolean; language: string; onToggle: (on: boolean) => void }) {
  const [status, setStatus] = useKept<string | undefined>(`chrome-speech:${language}`, undefined);
  const key = `chrome-speech:${language}`;
  const { download, error } = useDownload(key);
  const busy = !!download;
  useEffect(() => void chromeSpeechAvailability(language).then(setStatus), [language, busy]);

  const install = () => startDownload(key, () => installChromeSpeech(language));

  return (
    <div class="pack">
      <label class="switch">
        <input type="checkbox" checked={enabled} onChange={(event) => onToggle(event.currentTarget.checked)} />
        <span>
          Use Chrome’s built-in speech recognition <span class="muted">(Chrome 139 or newer)</span>
        </span>
      </label>
      <span class="muted small block">
        Recognises the video’s sound on your device with the engine behind Live Caption. Needs a language pack of about 60 MB, downloaded
        once from Google when you press the button. Glossa never uses Chrome’s cloud recognizer: if the pack is missing, it stops.
      </span>
      {enabled && !language && <p class="muted small">Choose the language spoken in the videos above first.</p>}
      {enabled && language && status === 'unavailable' && <p class="muted small">Not available for this language or browser.</p>}
      {enabled && language && status === 'available' && <span class="ok">Language pack installed.</span>}
      {enabled && language && (status === 'downloadable' || status === 'downloading') && (
        <div class="row">
          <button class="button" disabled={busy} onClick={install}>
            {busy ? 'Downloading…' : 'Download the language pack (about 60 MB, from Google)'}
          </button>
        </div>
      )}
      {error && <p class="error">{error}</p>}
    </div>
  );
}
