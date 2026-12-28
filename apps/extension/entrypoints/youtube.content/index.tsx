import '@/components/overlay/style.css';
import './host.css';
import { browser, createShadowRootUi, defineContentScript } from '#imports';
import { render } from 'preact';
import { Overlay } from '@/components/overlay/Overlay';
import { initialState } from '@/components/overlay/state';
import { provideTranslator } from '@/lib/local-translator';
import { loadOverlayFontFor, loadStyleFont } from '@/lib/overlay-font';
import { getSettings } from '@/lib/settings';
import { createStore } from '@/lib/store';
import { PING } from '@/lib/transcribe';
import { YouTubeController } from './controller';

export default defineContentScript({
  matches: ['*://www.youtube.com/*', '*://m.youtube.com/*'],
  cssInjectionMode: 'ui',
  async main(ctx) {
    browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
      if ((message as Partial<typeof PING> | null)?.glossaPing) sendResponse(true);
    });
    provideTranslator();
    const store = createStore(initialState(await getSettings()));
    loadOverlayFontFor(store);
    loadStyleFont(store);
    const controller = new YouTubeController(ctx, store);

    const ui = await createShadowRootUi(ctx, {
      name: 'glossa-overlay',
      position: 'inline',
      // Inside the player, so the overlay follows it into fullscreen and theater mode. On the mobile site a
      // layer that catches taps for YouTube's controls covers #movie_player, so the overlay goes into the
      // player's container there, above that layer (#7).
      anchor: () => (location.hostname === 'm.youtube.com' ? '#player-container-id' : '#movie_player'),
      append: 'last',
      // The host is positioned over the player by the `:host` rule in host.css.
      onMount(container) {
        render(<Overlay store={store} controller={controller} />, container);
        return container;
      },
      onRemove(container) {
        if (container) render(null, container);
      },
    });
    // The player element is created and replaced as YouTube navigates.
    ui.autoMount();

    controller.start();
  },
});
