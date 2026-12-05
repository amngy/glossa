/**
 * The HLS master playlist in a parsed Disney+ playback response, or null if `value` isn't one.
 * The field names follow asbplayer (MIT, github.com/killergerbah/asbplayer).
 */
export function disneyPlaylistUrl(value: unknown): string | null {
  const sources = (value as { stream?: { sources?: unknown } } | null)?.stream?.sources;
  const url: unknown = Array.isArray(sources) ? sources[0]?.complete?.url : undefined;
  return typeof url === 'string' ? url : null;
}

/**
 * The segments of the title itself. A Disney+ playlist also lists a studio bumper before it and a card
 * with the dubbing credits after it, each with its own times; their folder names say which is which.
 */
export function disneyMainSegments(urls: string[]): string[] {
  const main = urls.filter((url) => /MAIN/.test(url));
  return main.length > 0 ? main : urls.filter((url) => !/DUB_CARD|BUMPER/i.test(url));
}
