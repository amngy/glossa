import commissioner from '@/assets/fonts/commissioner.woff2?inline';
import literata from '@/assets/fonts/literata.woff2?inline';
import type { OverlayState } from '@/components/overlay/state';
import type { Store } from './store';

/**
 * Gives the overlay its typeface on a web page. A shadow root can't declare fonts, so it goes to the document.
 * The bytes are part of the content script: a URL would need a web-accessible resource, which sites can use to
 * detect the extension, and would have to pass the page's own font policy. Without it the system font is used.
 */
export function loadOverlayFont(): void {
  addFont('Glossa Commissioner', commissioner);
}

/** The typeface of the Papyrus style, once the viewer uses it. */
export function loadStyleFont(store: Store<OverlayState>): void {
  const load = () => {
    if (store.get().settings.subtitleStyle !== 'papyrus') return;
    stop();
    addFont('Glossa Literata', literata);
  };
  const stop = store.subscribe(load);
  load();
}

function addFont(family: string, font: string): void {
  try {
    for (const face of document.fonts) if (face.family.replace(/["']/g, '') === family) return;
    const bytes = Uint8Array.from(atob(font.slice(font.indexOf(',') + 1)), (char) => char.charCodeAt(0));
    const face = new FontFace(family, bytes.buffer, { weight: '400 700' });
    document.fonts.add(face);
    face.load().catch(() => document.fonts.delete(face));
  } catch {
    // Keep the system font.
  }
}
