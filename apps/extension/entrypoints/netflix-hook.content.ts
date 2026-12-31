import { addNetflixWebVtt, mentionsNetflixProfiles, netflixLoadedUrls, netflixTextTracks, netflixTrack, type NetflixTextTrack } from '@glossa/core';
import { defineContentScript } from '#imports';
import { inForeignMessage } from '@/lib/foreign-message';
import { NETFLIX_FROM_PAGE, NETFLIX_TO_PAGE, type NetflixToPageMessage, type NetflixTracksMessage } from '@/lib/netflix-bridge';

/** How long Netflix's player may take to load a subtitle track Glossa asked it for. */
const TRACK_WAIT_MS = 10_000;

/**
 * Runs in Netflix's own JavaScript context (MAIN world). It asks the manifest for WebVTT subtitles
 * and forwards the track list for the title now playing to Glossa's content script
 * (entrypoints/video.content/netflix.ts), which downloads the ones it needs. A manifest has download
 * addresses for a few tracks only; for another one, the hook has Netflix's player load it for a moment.
 * The manifest part follows subadub (MIT, github.com/rsimmons/subadub), the player part asbplayer
 * (MIT, github.com/killergerbah/asbplayer); the logic is in packages/core/src/subtitles/netflix.ts.
 * Experimental: nobody has checked it on a live account yet (#9).
 */
export default defineContentScript({
  // No `matches`: WXT would add netflix.com to the install-time permissions. lib/video-sites.ts registers it.
  registration: 'runtime',
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    const installed = Symbol.for('glossa.netflix-hook');
    const page = window as unknown as Record<symbol, boolean> & { netflix?: any };
    if (page[installed]) return;
    page[installed] = true;

    // By movie ID: Netflix loads the next episode's manifest before it starts.
    const tracksByMovie = new Map<string, NetflixTextTrack[]>();
    let sent = '';
    let last: NetflixTracksMessage | null = null;

    const app = (): any => page.netflix?.appContext?.state?.playerApp;
    const sessionId = (): string | undefined => {
      const ids: unknown[] = app()?.getAPI?.().videoPlayer?.getAllPlayerSessionIds?.() ?? [];
      // A session for a preview or the next episode can be open beside the one being watched.
      return (ids.findLast((id) => String(id).startsWith('watch')) ?? ids.at(-1)) as string | undefined;
    };
    // Every call into Netflix's player is guarded: its API is private and changes without notice.
    const player = (): any => {
      try {
        const id = sessionId();
        return id === undefined ? undefined : app().getAPI().videoPlayer.getVideoPlayerBySessionId(id);
      } catch {
        return undefined;
      }
    };
    // The two names are the same call; which one a build has varies.
    const call = (target: any, names: string[], ...args: unknown[]): any => {
      const name = names.find((n) => typeof target?.[n] === 'function');
      return name ? target[name](...args) : undefined;
    };
    const playerTracks = (target: any): any[] => {
      const list: unknown = call(target, ['getTimedTextTrackList', 'getTextTrackList']);
      return Array.isArray(list) ? list : [];
    };

    /** The title being watched and its tracks. */
    function current(): { movie: string; tracks: NetflixTextTrack[] } | null {
      if (!location.pathname.startsWith('/watch')) return null;
      try {
        const target = player();
        // The address bar can lag behind the player (the next episode starts before it changes).
        const ids = [
          target?.getMovieId?.(),
          document.querySelector<HTMLElement>('[data-videoid]')?.dataset.videoid,
          /\/watch\/(\d+)/.exec(location.pathname)?.[1],
        ].flatMap((id) => (id ? [String(id)] : []));
        const movie = ids.find((id) => tracksByMovie.has(id));
        if (movie) return { movie, tracks: tracksByMovie.get(movie)! };
        // Started after the manifest loaded: the player's own list, which has no addresses.
        const tracks = playerTracks(target).flatMap((track) => netflixTrack(track) ?? []);
        if (!ids[0] || tracks.length === 0) return null;
        tracksByMovie.set(ids[0], tracks);
        return { movie: ids[0], tracks };
      } catch {
        return null;
      }
    }

    const originalStringify = JSON.stringify;
    JSON.stringify = function (this: unknown, ...args: Parameters<typeof JSON.stringify>) {
      const json = originalStringify.apply(this, args);
      try {
        if (typeof json === 'string' && mentionsNetflixProfiles(json) && addNetflixWebVtt(args[0])) return originalStringify.apply(this, args);
      } catch {
        // Never break Netflix because of Glossa.
      }
      return json;
    } as typeof JSON.stringify;

    const originalParse = JSON.parse;
    JSON.parse = function (this: unknown, ...args: Parameters<typeof JSON.parse>) {
      const value = originalParse.apply(this, args);
      try {
        const movieId: unknown = value?.result?.movieId;
        const manifest = movieId && !inForeignMessage() ? netflixTextTracks(value, tracksByMovie.get(String(movieId))) : null;
        if (manifest) {
          tracksByMovie.set(manifest.movie, manifest.tracks);
          check();
        }
      } catch {
        // Never break Netflix because of Glossa.
      }
      return value;
    } as typeof JSON.parse;

    const send = (message: NetflixTracksMessage) => window.postMessage(message, location.origin);

    // Sends the tracks for the title being watched, again when the audio language or an address becomes known.
    function check(): void {
      const now = current();
      if (!now) return;
      let audio: string | undefined;
      try {
        audio = player()?.getAudioTrack?.()?.bcp47;
      } catch {
        // Sent without it.
      }
      const key = `${now.movie}|${audio ?? ''}|${now.tracks.map((track) => track.url ?? '').join('|')}`;
      if (key === sent) return;
      sent = key;
      last = { source: NETFLIX_FROM_PAGE, type: 'tracks', movie: now.movie, audio, tracks: now.tracks };
      send(last);
    }
    setInterval(check, 1000);

    /** Whether the track has an address now, from a new manifest (the JSON.parse hook) or the player's state. */
    function hasUrl(movie: string, id: string): boolean {
      const track = tracksByMovie.get(movie)?.find((t) => t.id === id);
      if (!track || track.url) return true;
      const session = sessionId();
      const state = session === undefined ? undefined : app()?.getState?.()?.videoPlayer?.cadmiumPlayerRepository?.playersById?.[session];
      track.url = netflixLoadedUrls(state).get(id);
      return !!track.url;
    }

    // Netflix gives a track's address once its player has loaded the track, so the player switches to it
    // until the address shows up, then back to the viewer's own choice.
    const asked = new Set<string>();
    let asking: Promise<void> = Promise.resolve();
    async function loadTrack(movie: string, id: string): Promise<void> {
      const target = player();
      const wanted = playerTracks(target).find((track) => String(track?.trackId) === id);
      if (!wanted || hasUrl(movie, id)) return;
      const before: unknown = call(target, ['getTimedTextTrack', 'getTextTrack']);
      await call(target, ['setTimedTextTrack', 'setTextTrack'], wanted);
      try {
        const start = performance.now();
        while (!hasUrl(movie, id) && performance.now() - start < TRACK_WAIT_MS) await new Promise((resolve) => setTimeout(resolve, 250));
      } finally {
        if (before) await call(target, ['setTimedTextTrack', 'setTextTrack'], before);
      }
    }

    window.addEventListener('message', (event: MessageEvent<NetflixToPageMessage>) => {
      if (event.source !== window || event.data?.source !== NETFLIX_TO_PAGE) return;
      const message = event.data;
      if (message.type === 'replay' && last) send(last);
      if (message.type === 'seek') {
        try {
          player()?.seek(Math.round(message.seconds * 1000));
        } catch {
          // The player is gone; nothing to seek.
        }
      }
      if (message.type === 'load') {
        const movie = current()?.movie;
        // Once per track, so a track Netflix won't load can't make its subtitles flip back and forth.
        if (!movie || !message.id || asked.has(`${movie}/${message.id}`)) return;
        asked.add(`${movie}/${message.id}`);
        // One at a time: each switches the player's subtitles and puts them back.
        asking = asking.then(() => loadTrack(movie, message.id)).then(check, check);
      }
    });
  },
});
