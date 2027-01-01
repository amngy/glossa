import { browser } from '#imports';
import { useEffect, useState } from 'preact/hooks';
import { sendMessage } from '@/lib/messages';
import { installPack, isPackInstalled, PACKS, removePack, type Pack } from '@/lib/packs';
import { giveBackAccess } from './access';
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
    try {
      await installPack(pack, (fraction) => onProgress(fraction, 1));
    } finally {
      await giveBackAccess();
    }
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
  // Nothing to offer: only where it's installed already.
  const hidden = pack.retired && !installed;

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
    if (!confirm(`Remove ${what.name} from this computer? ${what.retired ? 'Glossa no longer offers it for download.' : 'You can install it again later.'}`)) return;
    void removePack(what).then(() => window.dispatchEvent(new Event(CHANGED)));
  };

  if (hidden) return null;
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
