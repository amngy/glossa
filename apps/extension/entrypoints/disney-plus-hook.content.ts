import { disneyPlaylistUrl } from '@glossa/core';
import { defineContentScript } from '#imports';
import { inForeignMessage } from '@/lib/foreign-message';
import { markLateHook } from '@/lib/late-hook';
import { DISNEY_FROM_PAGE, DISNEY_TO_PAGE, type DisneyFromPageMessage, type DisneyToPageMessage } from '@/lib/disney-plus-bridge';

interface DisneyPlayer {
  seek(ms: number): unknown;
  on(event: string, listener: () => void): void;
  timeline?: { info?: { playheadPositionMs?: unknown } };
}

/** The player's events after which its position is fresh. */
const TIME_EVENTS = ['TIMECODE', 'PLAYBACK/MEDIA_SEEK_COMPLETE', 'PLAYBACK/MEDIA_PAUSED', 'PLAYBACK/MEDIA_RESUMED', 'PLAYBACK/MEDIA_STARTED'];

function isPlayer(value: any): value is DisneyPlayer {
  return !!value && typeof value === 'object' && ['seek', 'scrub', 'play', 'pause', 'on'].every((name) => typeof value[name] === 'function');
}

/** A player among the values of an object (a React component's props or state). */
function playerIn(value: any): DisneyPlayer | undefined {
  if (!value || typeof value !== 'object') return undefined;
  try {
    return Object.values(value).slice(0, 60).find(isPlayer);
  } catch {
    return undefined;
  }
}

/** Disney+'s player object: on its <disney-web-player> element, or in the React tree above the <video> in older layouts. */
function findPlayer(): DisneyPlayer | undefined {
  const direct = (document.querySelector('disney-web-player') as { mediaPlayer?: unknown } | null)?.mediaPlayer;
  if (isPlayer(direct)) return direct;
  for (const video of document.querySelectorAll('video')) {
    for (let element: Element | null = video; element; element = element.parentElement) {
      const key = Object.keys(element).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
      if (!key) continue;
      let fiber = (element as any)[key];
      for (let steps = 0; fiber && steps < 400; steps++, fiber = fiber.return) {
        let found = playerIn(fiber.memoizedProps) ?? playerIn(fiber.stateNode);
        for (let hook = fiber.memoizedState, i = 0; !found && hook && i < 20; hook = hook.next, i++) found = playerIn(hook.memoizedState);
        if (found) return found;
      }
      break;
    }
  }
  return undefined;
}

/**
 * Runs in Disney+'s own JavaScript context (MAIN world). It passes three things to Glossa's content script
 * (entrypoints/video.content/disney-plus.ts): the address of the title's HLS playlist, read from the
 * playback response; the player's position in the title, since `video.currentTime` counts from somewhere
 * else; and seeks, which only the player's own API does. It follows asbplayer (MIT,
 * github.com/killergerbah/asbplayer). Experimental: nobody has checked it on a live account yet (#83).
 */
export default defineContentScript({
  // No `matches`: WXT would add disneyplus.com to the install-time permissions. lib/video-sites.ts registers it.
  registration: 'runtime',
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    const installed = Symbol.for('glossa.disney-plus-hook');
    const page = window as unknown as Record<symbol, boolean>;
    if (page[installed]) return;
    page[installed] = true;
    markLateHook();

    const send = (message: DisneyFromPageMessage) => window.postMessage(message, location.origin);
    let playlist: string | null = null;
    const see = (value: unknown): void => {
      try {
        const url = disneyPlaylistUrl(value);
        if (!url || inForeignMessage() || url === playlist) return;
        playlist = url;
        send({ source: DISNEY_FROM_PAGE, type: 'playlist', url });
      } catch {
        // Never break Disney+ because of Glossa.
      }
    };

    const originalParse = JSON.parse;
    JSON.parse = function (this: unknown, ...args: Parameters<typeof JSON.parse>) {
      const value = originalParse.apply(this, args);
      see(value);
      return value;
    } as typeof JSON.parse;
    // `response.json()` doesn't go through JSON.parse.
    const originalJson = Response.prototype.json;
    Response.prototype.json = function (this: Response) {
      return originalJson.call(this).then((value: unknown) => {
        see(value);
        return value;
      });
    };

    let player: DisneyPlayer | undefined;
    let lastTime = 0;
    const sendTime = (): void => {
      const ms = player?.timeline?.info?.playheadPositionMs;
      if (typeof ms !== 'number' || !Number.isFinite(ms)) return;
      lastTime = performance.now();
      send({ source: DISNEY_FROM_PAGE, type: 'time', seconds: ms / 1000 });
    };
    const currentPlayer = (): DisneyPlayer | undefined => {
      try {
        const direct = (document.querySelector('disney-web-player') as { mediaPlayer?: unknown } | null)?.mediaPlayer;
        // A new episode can bring a new player.
        const found = isPlayer(direct) ? direct : (player ?? findPlayer());
        if (found && found !== player) {
          player = found;
          for (const name of TIME_EVENTS) found.on(`@EVENT/PLAYER/${name}`, () => found === player && sendTime());
          sendTime();
        }
      } catch {
        // Looked for again on the next round.
      }
      return player;
    };
    // Finds the player once it exists. If its events stop coming (renamed, say), the position is polled instead.
    setInterval(() => {
      if (currentPlayer() && performance.now() - lastTime > 2000) sendTime();
    }, 1000);

    window.addEventListener('message', (event: MessageEvent<DisneyToPageMessage>) => {
      if (event.source !== window || event.data?.source !== DISNEY_TO_PAGE) return;
      if (event.data.type === 'replay') {
        if (playlist) send({ source: DISNEY_FROM_PAGE, type: 'playlist', url: playlist });
        sendTime();
      }
      if (event.data.type === 'seek') {
        try {
          void Promise.resolve(currentPlayer()?.seek(Math.round(event.data.seconds * 1000))).catch(() => {});
        } catch {
          // The player is gone; nothing to seek.
        }
      }
    });
  },
});
