/** The subtitle format Netflix offers as plain WebVTT, when the manifest request asks for it. */
export const NETFLIX_WEBVTT = 'webvtt-lssdh-ios8';

// Profiles Netflix's manifest request asks for; the list that holds them is where WebVTT is added.
const PROFILES = ['heaac-2-dash', 'heaac-2hq-dash', 'dfxp-ls-sdh', 'simplesdh', 'nflx-cmisc', 'imsc1.1', 'BIF240', 'BIF320'];
const KNOWN_PROFILES = new Set(PROFILES);
const PROFILE_IN_JSON = new RegExp(`"(?:${PROFILES.join('|').replaceAll('.', '\\.')})"`);

/**
 * Whether this JSON may hold that list. Every `JSON.stringify` on Netflix comes through here, and
 * looking through the text takes a fraction of the time that walking the object does.
 */
export function mentionsNetflixProfiles(json: string): boolean {
  return PROFILE_IN_JSON.test(json);
}

export interface NetflixTextTrack {
  /** Netflix's ID for the track; its player takes it to load a track that has no address yet. */
  id: string;
  lang: string;
  /** WebVTT or TTML. Missing until Netflix's player has loaded the track: a manifest has addresses for a few tracks only. */
  url?: string;
  closedCaptions: boolean;
}

// The text formats Netflix offers, best first.
const FORMATS = [NETFLIX_WEBVTT, 'imsc1.1', 'dfxp-ls-sdh', 'simplesdh'];

/**
 * Adds WebVTT to the profiles in a manifest request about to be sent, and says whether it did.
 * Netflix renames these fields often, so the list is found by what's in it (as subadub does, MIT).
 */
export function addNetflixWebVtt(request: unknown): boolean {
  const find = (value: unknown, depth: number): unknown[] | null => {
    if (!value || typeof value !== 'object' || depth > 6) return null;
    for (const child of Object.values(value)) {
      if (Array.isArray(child) && child.some((item) => KNOWN_PROFILES.has(item))) return child;
      const found = find(child, depth + 1);
      if (found) return found;
    }
    return null;
  };
  const profiles = find(request, 0);
  if (!profiles || profiles.includes(NETFLIX_WEBVTT)) return false;
  profiles.unshift(NETFLIX_WEBVTT);
  return true;
}

/**
 * A text track from a manifest (`id`, `language`, `downloadables`) or from the player's own track list
 * (`trackId`, `bcp47`), or null for one with no text: "off", forced narrative, or drawn as images.
 */
export function netflixTrack(track: any): NetflixTextTrack | null {
  if (!track || track.isForcedNarrative || track.isNoneTrack || track.isImageBased) return null;
  const lang: unknown = track.language ?? track.bcp47;
  if (typeof lang !== 'string') return null;
  const id: unknown = track.id ?? track.trackId ?? track.new_track_id;
  const result: NetflixTextTrack = {
    id: typeof id === 'string' || typeof id === 'number' ? String(id) : '',
    lang,
    closedCaptions: /^closedcaptions$/i.test(String(track.rawTrackType)),
  };
  for (const profile of FORMATS) {
    // `urls` has been an array of { url } and an object of URLs by CDN.
    const first: unknown = Object.values(track.downloadables?.[profile]?.urls ?? {})[0];
    const url = typeof first === 'string' ? first : (first as { url?: unknown } | undefined)?.url;
    if (typeof url === 'string') return { ...result, url };
  }
  return result;
}

/**
 * The movie ID and text tracks in a parsed manifest response, or null if `value` isn't one. Which tracks
 * come with an address changes between responses for one title, so those in `known` are kept.
 */
export function netflixTextTracks(value: unknown, known: NetflixTextTrack[] = []): { movie: string; tracks: NetflixTextTrack[] } | null {
  const result = (value as { result?: { movieId?: unknown; textTracks?: unknown } } | null)?.result;
  if (!result?.movieId || !Array.isArray(result.textTracks)) return null;
  const tracks = result.textTracks.flatMap((item): NetflixTextTrack[] => {
    const track = netflixTrack(item);
    if (!track) return [];
    const url = track.url ?? (track.id ? known.find((before) => before.id === track.id)?.url : undefined);
    return [url ? { ...track, url } : track];
  });
  return { movie: String(result.movieId), tracks };
}

/**
 * The subtitle addresses in the state of Netflix's player, by track ID. They are found by shape
 * ({ type: 'timedtext', trackId, urls: [{ url }] }), since the path to them is minified and changes
 * (as asbplayer does, MIT).
 */
export function netflixLoadedUrls(state: unknown): Map<string, string> {
  const urls = new Map<string, string>();
  const seen = new WeakSet<object>();
  const stack: [unknown, number][] = [[state, 0]];
  while (stack.length > 0) {
    const [node, depth] = stack.pop()!;
    if (!node || typeof node !== 'object' || depth > 20 || seen.has(node) || ArrayBuffer.isView(node) || node instanceof ArrayBuffer) continue;
    seen.add(node);
    try {
      const { type, trackId, urls: list } = node as { type?: unknown; trackId?: unknown; urls?: unknown };
      const url: unknown = Array.isArray(list) ? list[0]?.url : undefined;
      if (type === 'timedtext' && typeof trackId === 'string' && typeof url === 'string' && !urls.has(trackId)) urls.set(trackId, url);
      for (const child of Object.values(node)) stack.push([child, depth + 1]);
    } catch {
      // Some properties throw when read.
    }
  }
  return urls;
}
