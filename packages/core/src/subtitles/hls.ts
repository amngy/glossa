/** A subtitle track listed in an HLS master playlist. */
export interface HlsSubtitles {
  lang: string;
  name: string;
  /** The track's own playlist, which lists its segments. */
  url: string;
  /** Only the lines for speech in another language than the audio's. */
  forced: boolean;
  /** Describes sounds and music too. */
  sdh: boolean;
}

/** The subtitle tracks (`#EXT-X-MEDIA:TYPE=SUBTITLES`) in an HLS master playlist loaded from `baseUrl`. */
export function hlsSubtitles(master: string, baseUrl: string): HlsSubtitles[] {
  const tracks: HlsSubtitles[] = [];
  for (const line of master.split(/\r?\n/)) {
    if (!line.startsWith('#EXT-X-MEDIA:')) continue;
    const attrs: Record<string, string> = {};
    for (const [, key, quoted, bare] of line.matchAll(/([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g)) attrs[key!] = quoted ?? bare ?? '';
    if (attrs.TYPE !== 'SUBTITLES' || !attrs.URI || !attrs.LANGUAGE) continue;
    tracks.push({
      lang: attrs.LANGUAGE,
      name: attrs.NAME ?? attrs.LANGUAGE,
      url: new URL(attrs.URI, baseUrl).href,
      // Disney+ marks them in the name as well.
      forced: attrs.FORCED === 'YES' || /--forced--/.test(attrs.NAME ?? ''),
      sdh: /describes-music-and-sound/.test(attrs.CHARACTERISTICS ?? ''),
    });
  }
  return tracks;
}

/** The segment addresses in an HLS media playlist loaded from `baseUrl`, in order. */
export function hlsSegments(playlist: string, baseUrl: string): string[] {
  return playlist
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => new URL(line, baseUrl).href);
}
