import { baseLanguage, languageName, parseTtmlSubtitles, type PrimeVideoSubtitle } from '@glossa/core';
import type { ContentScriptContext } from '#imports';
import { lateHookHint } from '@/lib/late-hook';
import { likelySpokenLanguage, missingLanguagesHint, watchSpokenLanguage } from '@/lib/spoken-language';
import type { Store } from '@/lib/store';
import type { OverlayState } from '@/components/overlay/state';
import { PRIME_FROM_PAGE, PRIME_TO_PAGE, type PrimeReplayMessage, type PrimeSubtitlesMessage } from '@/lib/prime-video-bridge';
import type { VideoController } from './controller';

/**
 * Prime Video lists its subtitle files (TTML) in the player's playback-resources response, which
 * entrypoints/prime-video-hook.content.ts passes on. Glossa downloads the one in the viewer's own language
 * (the line translation) and the one in the spoken language last picked in the popup (the study line):
 * the listing doesn't say which audio plays. Experimental: not yet checked on a live account (#9).
 */
export function startPrimeVideo(ctx: ContentScriptContext, controller: VideoController, store: Store<OverlayState>): void {
  let loaded = '';
  let listing: PrimeSubtitlesMessage | null = null;
  /** Counts loads, so an older one still running for the same title doesn't add its tracks. */
  let run = 0;
  store.set({ noSubtitlesHint: lateHookHint() });
  // The trailer that plays on a title's page, behind the player (the class is from asbplayer, MIT).
  controller.ignoreVideo = (video) => video.classList.contains('tst-video-overlay-player-html5');
  const find = (subtitles: PrimeVideoSubtitle[], lang: string) => subtitles.find((file) => baseLanguage(file.lang) === lang);

  async function load({ title, subtitles }: PrimeSubtitlesMessage): Promise<void> {
    if (title === loaded) return;
    loaded = title;
    const mine = ++run;
    store.set({ noSubtitlesHint: undefined });
    controller.clearSiteFiles();
    const { settings } = store.get();
    const native = baseLanguage(settings.nativeLanguage);
    const spoken = baseLanguage(await likelySpokenLanguage(location.href, settings));
    if (mine !== run) return;
    // The translation first, so the study line (added last) is the one shown.
    let failed = false;
    for (const file of [find(subtitles, native), spoken !== native ? find(subtitles, spoken) : undefined]) {
      if (!file) continue;
      const response = await fetch(file.url, { credentials: 'omit' }).catch(() => null);
      if (!response?.ok) failed = true;
      if (!response?.ok || mine !== run) continue;
      const cues = parseTtmlSubtitles(await response.text());
      if (mine === run && cues.length > 0) controller.addSiteFile(file.url, { lang: file.lang, label: languageName(file.lang), cues }, false);
    }
    if (mine === run && !find(subtitles, native) && !find(subtitles, spoken)) store.set({ noSubtitlesHint: missingLanguagesHint(spoken, native) });
    // Not marked as loaded, so the next listing of this title tries again.
    if (failed && mine === run) loaded = '';
  }

  function show(message: PrimeSubtitlesMessage): void {
    listing = message;
    load(message).catch((error: unknown) => console.warn('Glossa: couldn’t load Prime Video’s subtitles', error));
  }

  ctx.addEventListener(window, 'message', (event: MessageEvent<PrimeSubtitlesMessage>) => {
    if (event.source !== window || event.data?.source !== PRIME_FROM_PAGE || event.data.type !== 'subtitles') return;
    show(event.data);
  });
  // Another language picked in the popup: load this title again.
  ctx.onInvalidated(
    watchSpokenLanguage(location.href, () => {
      loaded = '';
      if (listing) show(listing);
    }),
  );
  window.postMessage({ source: PRIME_TO_PAGE, type: 'replay' } satisfies PrimeReplayMessage, location.origin);

  // Prime Video draws its own subtitles over the video; hide them while Glossa shows a line.
  const style = document.createElement('style');
  style.textContent = '.atvwebplayersdk-captions-overlay { visibility: hidden !important; }';
  const hideOwnSubtitles = () => {
    const { settings, track } = store.get();
    if (settings.enabled && track) document.head.append(style);
    else style.remove();
  };
  ctx.onInvalidated(store.subscribe(hideOwnSubtitles));
  ctx.onInvalidated(() => style.remove());
}
