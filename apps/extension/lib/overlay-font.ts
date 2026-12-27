import type { OverlayState } from '@/components/overlay/state';
import commissioner from '@/assets/fonts/commissioner.woff2?inline';
import literata from '@/assets/fonts/literata.woff2?inline';
import type { Store } from './store';

/** Loads the overlay's typeface once there's a video: most pages of a site have none, and it takes some milliseconds. */
export function loadOverlayFontFor(store: Store<OverlayState>): void {
  loadWhen(store, () => true, 'Glossa Commissioner', commissioner);
}

/** The typeface of the Papyrus style, once there's a video and the viewer uses that style. */
export function loadStyleFont(store: Store<OverlayState>): void {
  loadWhen(store, ({ settings }) => settings.subtitleStyle === 'papyrus', 'Glossa Literata', literata);
}

function loadWhen(store: Store<OverlayState>, needed: (state: OverlayState) => boolean, family: string, font: string): void {
  const unsubscribe = store.subscribe(() => {
    const state = store.get();
    if (!state.active || !needed(state)) return;
    unsubscribe();
    addFont(family, font);
  });
}

/**
 * Gives the overlay its typeface on a web page. A shadow root can't declare fonts, so it goes to the document.
 * The bytes are part of the content script: a URL would need a web-accessible resource, which sites can use to
 * detect the extension, and would have to pass the page's own font policy. Without it the system font is used.
 */
function addFont(family: string, font: string): void {
  try {
    for (const face of document.fonts) if (face.family.replace(/["']/g, '') === family) return;
    const text = atob(font.slice(font.indexOf(',') + 1));
    // A loop, as Uint8Array.from takes five times as long.
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    const face = new FontFace(family, bytes.buffer, { weight: '400 700' });
    document.fonts.add(face);
    face.load().catch(() => document.fonts.delete(face));
  } catch {
    // Keep the system font.
  }
}
