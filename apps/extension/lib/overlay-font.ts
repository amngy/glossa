import font from '@/assets/fonts/commissioner.woff2?inline';

const FAMILY = 'Glossa Commissioner';

/**
 * Gives the overlay its typeface on a web page. A shadow root can't declare fonts, so it goes to the document.
 * The bytes are part of the content script: a URL would need a web-accessible resource, which sites can use to
 * detect the extension, and would have to pass the page's own font policy. Without it the system font is used.
 */
export function loadOverlayFont(): void {
  try {
    for (const face of document.fonts) if (face.family.replace(/["']/g, '') === FAMILY) return;
    const bytes = Uint8Array.from(atob(font.slice(font.indexOf(',') + 1)), (char) => char.charCodeAt(0));
    const face = new FontFace(FAMILY, bytes.buffer, { weight: '400 700' });
    document.fonts.add(face);
    face.load().catch(() => document.fonts.delete(face));
  } catch {
    // Keep the system font.
  }
}
