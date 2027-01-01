import '@/components/overlay/style.css';
import './host.css';
import { browser, createShadowRootUi, defineContentScript } from '#imports';
import { render } from 'preact';
import { Overlay } from '@/components/overlay/Overlay';
import { initialState } from '@/components/overlay/state';
import { agreed } from '@/lib/consent-prompt';
import { provideTranslator } from '@/lib/local-translator';
import { loadOverlayFontFor, loadStyleFont } from '@/lib/overlay-font';
import { onlyFromViewer, OVERLAY_MODE, OVERLAY_NAME } from '@/lib/overlay-root';
import { getSettings } from '@/lib/settings';
import { createStore } from '@/lib/store';
import { PING, WHICH_LANGUAGE, WHICH_VIDEO, youTubeVideo } from '@/lib/transcribe';
import { YouTubeController } from './controller';

export default defineContentScript({
  matches: ['*://www.youtube.com/*', '*://m.youtube.com/*'],
  cssInjectionMode: 'ui',
  async main(ctx) {
    let controller: YouTubeController | undefined;
    const onPing = (message: unknown, _sender: unknown, sendResponse: (answer: boolean | string | null) => void) => {
      if ((message as Partial<typeof PING> | null)?.glossaPing) sendResponse(true);
      if ((message as Partial<typeof WHICH_VIDEO> | null)?.glossaVideo) sendResponse(youTubeVideo(location.href));
      if ((message as Partial<typeof WHICH_LANGUAGE> | null)?.glossaLanguage) sendResponse(controller?.captionLanguage() ?? null);
    };
    browser.runtime.onMessage.addListener(onPing);
    ctx.onInvalidated(() => browser.runtime.onMessage.removeListener(onPing));
    // Inside the player, so the overlay follows it into fullscreen and theater mode. On the mobile site a
    // layer that catches taps for YouTube's controls covers #movie_player, so the overlay goes into the
    // player's container there, above that layer (#7).
    const anchor = () => (location.hostname === 'm.youtube.com' ? '#player-container-id' : '#movie_player');
    await agreed(ctx, anchor, () => location.reload());
    if (ctx.isInvalid) return;
    provideTranslator();
    const store = createStore(initialState(await getSettings()));
    loadOverlayFontFor(store);
    loadStyleFont(store);
    const shown = (controller = new YouTubeController(ctx, store));

    const ui = await createShadowRootUi(ctx, {
      name: OVERLAY_NAME,
      position: 'inline',
      mode: OVERLAY_MODE,
      anchor,
      append: 'last',
      // The host is positioned over the player by the `:host` rule in host.css.
      onMount(container) {
        render(<Overlay store={store} controller={shown} />, container);
        return container;
      },
      onRemove(container) {
        if (container) render(null, container);
      },
    });
    shown.root = onlyFromViewer(ui.shadow);
    ui.shadowHost.dataset.glossa = 'overlay';
    // By itself, WXT would mount it again with the next player.
    ctx.onInvalidated(() => ui.remove());
    // The player element is created and replaced as YouTube navigates.
    ui.autoMount();

    shown.start();
  },
});
