import { baseLanguage, disneyMainSegments, hlsSegments, hlsSubtitles, languageName, mergeOverlappingCues, parseTextSubtitles, type Cue } from '@glossa/core';
import type { ContentScriptContext } from '#imports';
import { lateHookHint } from '@/lib/late-hook';
import { likelySpokenLanguage, missingLanguagesHint, watchSpokenLanguage } from '@/lib/spoken-language';
import type { Store } from '@/lib/store';
import type { OverlayState } from '@/components/overlay/state';
import { DISNEY_FROM_PAGE, DISNEY_TO_PAGE, type DisneyFromPageMessage, type DisneyToPageMessage } from '@/lib/disney-plus-bridge';
import type { VideoController } from './controller';

/** Subtitle segments downloaded at a time. */
const PARALLEL = 6;

/**
 * Disney+ sends its subtitles as HLS: a master playlist lists the tracks, each track's playlist lists
 * WebVTT segments. entrypoints/disney-plus-hook.content.ts passes on the master playlist's address and
 * the player's position. Glossa downloads the track in the viewer's own language (the line translation)
 * and the one in the spoken language last picked in the popup (the study line): the playlist doesn't say
 * which audio plays. Experimental: tried on one episode of a live account (#9).
 */
export function startDisneyPlus(ctx: ContentScriptContext, controller: VideoController, store: Store<OverlayState>): void {
  let loaded = '';
  let playlist = '';
  /** Counts loads, so an older one still running for the same title doesn't add its tracks. */
  let run = 0;
  store.set({ noSubtitlesHint: lateHookHint() });
  const toPage = (message: DisneyToPageMessage) => window.postMessage(message, location.origin);

  // `video.currentTime` counts from where the player last attached its media, not from the title's start,
  // so the player's position sets how far apart the two are; between its reports the video's own clock runs on.
  let offset = 0;
  let reported: number | null = null;
  controller.time = (video) => {
    if (reported !== null) {
      offset = reported - video.currentTime;
      reported = null;
    }
    return video.currentTime + offset;
  };
  // Disney+'s player puts back a `currentTime` that is set; its own API seeks.
  controller.seek = (_video, seconds) => toPage({ source: DISNEY_TO_PAGE, type: 'seek', seconds });

  // No cached copy: one stored without CORS headers (as asbplayer notes) would fail here.
  const text = async (url: string): Promise<string> => {
    const response = await fetch(url, { credentials: 'omit', cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.text();
  };

  async function cuesOf(playlistUrl: string): Promise<Cue[]> {
    const segments = disneyMainSegments(hlsSegments(await text(playlistUrl), playlistUrl));
    const cues = new Map<string, Cue>();
    for (let i = 0; i < segments.length; i += PARALLEL) {
      const bodies = await Promise.all(segments.slice(i, i + PARALLEL).map(text));
      // A line on screen across two segments is in both.
      for (const body of bodies) for (const cue of parseTextSubtitles(body)) cues.set(`${cue.start}|${cue.end}|${cue.text}`, cue);
    }
    return mergeOverlappingCues([...cues.values()].sort((a, b) => a.start - b.start));
  }

  async function load(url: string): Promise<void> {
    if (url === loaded) return;
    loaded = url;
    const mine = ++run;
    store.set({ noSubtitlesHint: undefined });
    controller.clearSiteFiles();
    try {
      const tracks = hlsSubtitles(await text(url), url).filter((track) => !track.forced);
      // Plain subtitles before the ones that describe sounds too.
      const pick = (lang: string) =>
        tracks.find((t) => baseLanguage(t.lang) === lang && !t.sdh) ?? tracks.find((t) => baseLanguage(t.lang) === lang);
      const { settings } = store.get();
      const native = baseLanguage(settings.nativeLanguage);
      const spoken = baseLanguage(await likelySpokenLanguage(location.href, settings));
      for (const track of [pick(native), spoken !== native ? pick(spoken) : undefined]) {
        if (!track) continue;
        const cues = await cuesOf(track.url);
        if (mine !== run) return;
        if (cues.length > 0) controller.addSiteFile(track.url, { lang: track.lang, label: languageName(track.lang), cues }, false);
      }
      if (mine === run && !pick(native) && !pick(spoken)) store.set({ noSubtitlesHint: missingLanguagesHint(spoken, native) });
    } catch (error) {
      // Not marked as loaded, so the next listing of this title tries again.
      if (mine === run) loaded = '';
      throw error;
    }
  }

  function show(url: string): void {
    playlist = url;
    load(url).catch((error: unknown) => console.warn('Glossa: couldn’t load Disney+’s subtitles', error));
  }

  ctx.addEventListener(window, 'message', (event: MessageEvent<DisneyFromPageMessage>) => {
    if (event.source !== window || event.data?.source !== DISNEY_FROM_PAGE) return;
    if (event.data.type === 'time') reported = event.data.seconds;
    if (event.data.type === 'playlist') show(event.data.url);
  });
  // Another language picked in the popup: load this title again.
  ctx.onInvalidated(
    watchSpokenLanguage(location.href, () => {
      loaded = '';
      if (playlist) show(playlist);
    }),
  );
  toPage({ source: DISNEY_TO_PAGE, type: 'replay' });

  // Disney+ draws its own subtitles over the video; hide them while Glossa shows a line.
  const style = document.createElement('style');
  style.textContent = '.dss-subtitle-renderer-wrapper, .hive-subtitle-renderer-wrapper { visibility: hidden !important; }';
  const hideOwnSubtitles = () => {
    const { settings, track } = store.get();
    if (settings.enabled && track) document.head.append(style);
    else style.remove();
  };
  ctx.onInvalidated(store.subscribe(hideOwnSubtitles));
  ctx.onInvalidated(() => style.remove());
}
