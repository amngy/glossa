import { browser, storage } from '#imports';

/**
 * Sites where Glossa's subtitles for any HTML5 video start on their own, as match patterns
 * ("https://example.com/*"). Elsewhere they start only when the viewer asks from the toolbar popup.
 * Stored apart from Settings so the settings page, which saves its whole draft, can't overwrite them.
 */
export const videoSitesItem = storage.defineItem<string[]>('local:videoSites', { fallback: [] });

export const getVideoSites = (): Promise<string[]> => videoSitesItem.getValue();

/** Gives back access that was only needed for a download, except to a site where Glossa is on. */
export async function releaseOrigins(origins: readonly string[]): Promise<void> {
  const sites = await getVideoSites();
  const unused = origins.filter((origin) => !sites.includes(origin));
  if (unused.length > 0) await browser.permissions.remove({ origins: unused }).catch(() => false);
}
