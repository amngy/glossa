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
  const key = `pack:${pack.id}`;
  const { download, error } = useDownload(key);
  const percent = Math.round((download?.done ?? 0) * 100);

  const install = () => {
    const permissions = pack.permission && !import.meta.env.FIREFOX ? [pack.permission] : [];
    const download = () =>
      startDownload(key, async (onProgress) => {
        await installPack(pack, (fraction) => onProgress(fraction, 1));
        if (pack.origins && isLastDownload()) await releaseOrigins(pack.origins);
      });
    setRefused(false);
    // Asked from the click: browsers need the user gesture, and only one request fits into it.
    const asked = permissions.length || pack.origins ? browser.permissions.request({ permissions, origins: [...(pack.origins ?? [])] }) : undefined;
    // Without access to the site there's nothing to download. Without the other permission, the popup asks again later.
    if (pack.origins) void asked!.then((granted) => (granted ? download() : setRefused(true)), () => setRefused(true));
    else {
      void asked?.catch(() => {});
      download();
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

/** Opt-in switch for the desktop companion (apps/companion), with a connection check. */
export function CompanionSetup({ enabled, onToggle }: { enabled: boolean; onToggle: (on: boolean) => void }) {
  const [status, setStatus] = useState<{ ok: boolean; text: string; needsPermission?: boolean } | null>(null);
  const check = () => {
    setStatus({ ok: true, text: 'Connecting…' });
    // The first answer waits for the companion to load its model, a few seconds.
    sendMessage('companionPing', null).then(
      ({ engine, live }) => setStatus({ ok: true, text: `Connected: ${engine}${live ? `, live: ${live}` : ''}.` }),
      async (error: unknown) => {
        // Reloading or rebuilding an unpacked extension drops its optional permissions, which looks like a missing companion.
        const granted = await browser.permissions.contains({ permissions: ['nativeMessaging'] }).catch(() => true);
        const detail = error instanceof Error && error.message ? ` ${error.message}` : '';
        setStatus(
          granted
            ? { ok: false, text: `Not found.${detail}` }
            : { ok: false, needsPermission: true, text: 'Glossa lost the permission to talk to the companion (this happens when the extension is reloaded).' },
        );
      },
    );
  };
  useEffect(() => {
    if (enabled) check();
  }, [enabled]);

  // Asked from the click itself: browsers need the user gesture.
  const grant = () => void browser.permissions.request({ permissions: ['nativeMessaging'] }).then((granted) => granted && check());

  const toggle = (on: boolean) => {
    if (!on) return onToggle(false);
    // Asked from the click itself: browsers need the user gesture.
    void browser.permissions.request({ permissions: ['nativeMessaging'] }).then((granted) => granted && onToggle(true));
  };

  return (
    <div class="pack">
      <label class="switch">
        <input type="checkbox" checked={enabled} onChange={(event) => toggle(event.currentTarget.checked)} />
        <span>Use the desktop companion for speech recognition</span>
      </label>
      <span class="muted small block">
        Recognises speech on your own graphics card with a program you install. The audio goes to that program over the browser, never
        over the network. If it can’t be reached, the speech pack is used.
      </span>
      {enabled && status && (
        <p class={status.ok ? 'ok' : 'error'}>
          {status.text}
          {status.needsPermission && (
            <>
              {' '}
              <button class="button" onClick={grant}>
                Allow it again
              </button>
            </>
          )}
          {!status.ok && !status.needsPermission && (
            <>
              {' '}
              See{' '}
              <a href="https://github.com/amngy/glossa/blob/main/docs/sound-and-packs.md#desktop-companion-optional-windows" target="_blank" rel="noreferrer noopener">
                how to install it
              </a>
              .
            </>
          )}
        </p>
      )}
    </div>
  );
}
