import { baseLanguage, languageName, parseTextSubtitles, parseTtmlSubtitles } from '@glossa/core';
import type { ContentScriptContext } from '#imports';
import type { Store } from '@/lib/store';
import type { OverlayState } from '@/components/overlay/state';
import { NETFLIX_FROM_PAGE, NETFLIX_TO_PAGE, type NetflixToPageMessage, type NetflixTracksMessage } from '@/lib/netflix-bridge';
import type { VideoController } from './controller';

/**
 * Netflix lists every subtitle file in the title's manifest, which entrypoints/netflix-hook.content.ts
 * passes on. Glossa downloads the one in the viewer's own language (the line translation) and the one
 * in the audio's language (the study line). A track listed without an address is first loaded by Netflix's
 * own player, on the hook's request. Experimental: not yet checked on a live account (#9).
 */
export function startNetflix(ctx: ContentScriptContext, controller: VideoController, store: Store<OverlayState>): void {
  let loaded = '';
  /** IDs of the tracks downloaded for `loaded`. */
  const done = new Set<string>();
  const toPage = (message: NetflixToPageMessage) => window.postMessage(message, location.origin);

  // Netflix's player stops with an error when `video.currentTime` is set; its own API seeks.
  controller.seek = (_video, seconds) => toPage({ source: NETFLIX_TO_PAGE, type: 'seek', seconds });

  // Plain subtitles before closed captions, which add sound descriptions.
  const pick = (tracks: NetflixTracksMessage['tracks'], lang: string) =>
    tracks.find((t) => baseLanguage(t.lang) === lang && !t.closedCaptions) ?? tracks.find((t) => baseLanguage(t.lang) === lang);

  async function load({ movie, audio, tracks }: NetflixTracksMessage): Promise<void> {
    const key = `${movie}|${audio ?? ''}`;
    if (key !== loaded) {
      loaded = key;
      done.clear();
      controller.clearSiteFiles();
    }
    const native = baseLanguage(store.get().settings.nativeLanguage);
    const spoken = audio ? baseLanguage(audio) : '';
    for (const track of [pick(tracks, native), spoken && spoken !== native ? pick(tracks, spoken) : undefined]) {
      if (!track) continue;
      const id = track.id || track.url || '';
      if (done.has(id)) continue;
      if (!track.url) {
        // Netflix lists it without an address; the hook sends the tracks again once its player has loaded it.
        toPage({ source: NETFLIX_TO_PAGE, type: 'load', id: track.id });
        continue;
      }
      done.add(id);
      const response = await fetch(track.url, { credentials: 'omit' }).catch(() => null);
      if (loaded !== key) return;
      if (!response?.ok) {
        // Not marked as done, so the next listing of this title tries again.
        done.delete(id);
        continue;
      }
      const body = await response.text();
      if (loaded !== key) return;
      // Netflix sends WebVTT when it honoured the hook's request for it, else TTML.
      const cues = /^\uFEFF?\s*WEBVTT/.test(body) ? parseTextSubtitles(body) : parseTtmlSubtitles(body);
      if (cues.length > 0) controller.addSiteFile(track.url, { lang: track.lang, label: languageName(track.lang), cues }, false);
    }
  }

  ctx.addEventListener(window, 'message', (event: MessageEvent<NetflixTracksMessage>) => {
    if (event.source !== window || event.data?.source !== NETFLIX_FROM_PAGE || event.data.type !== 'tracks') return;
    load(event.data).catch((error: unknown) => console.warn('Glossa: couldn’t load Netflix’s subtitles', error));
  });
  toPage({ source: NETFLIX_TO_PAGE, type: 'replay' });

  // Netflix draws its own subtitles over the video; hide them while Glossa shows a line.
  const style = document.createElement('style');
  style.textContent = '.player-timedtext { visibility: hidden !important; }';
  const hideOwnSubtitles = () => {
    const { settings, track } = store.get();
    if (settings.enabled && track) document.head.append(style);
    else style.remove();
  };
  ctx.onInvalidated(store.subscribe(hideOwnSubtitles));
  ctx.onInvalidated(() => style.remove());
}
