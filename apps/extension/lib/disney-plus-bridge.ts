/**
 * Protocol between the Disney+ page-context hook (MAIN world) and the video content script.
 * They share the page's `window`, so they talk with `window.postMessage`.
 */

export const DISNEY_FROM_PAGE = 'glossa:disney-page';
export const DISNEY_TO_PAGE = 'glossa:disney-extension';

export type DisneyFromPageMessage =
  /** The HLS master playlist of the title now playing; it lists the subtitle tracks. */
  | { source: typeof DISNEY_FROM_PAGE; type: 'playlist'; url: string }
  /** Where the player is in the title. The video element's own time counts from somewhere else. */
  | { source: typeof DISNEY_FROM_PAGE; type: 'time'; seconds: number };

/** Re-send the title now playing (`replay`), or seek Disney+'s player, which ignores a `video.currentTime` that is set. */
export type DisneyToPageMessage =
  | { source: typeof DISNEY_TO_PAGE; type: 'replay' }
  | { source: typeof DISNEY_TO_PAGE; type: 'seek'; seconds: number };
