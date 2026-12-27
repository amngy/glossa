import { describe, expect, it } from 'vitest';
import { addNetflixWebVtt, mentionsNetflixProfiles, netflixLoadedUrls, netflixTextTracks, netflixTrack } from '../src/subtitles/netflix';

describe('addNetflixWebVtt', () => {
  it('adds WebVTT to the profile list, wherever it is', () => {
    const request = { params: { renamed: ['heaac-2-dash', 'imsc1.1'] } };
    expect(addNetflixWebVtt(request)).toBe(true);
    expect(request.params.renamed).toEqual(['webvtt-lssdh-ios8', 'heaac-2-dash', 'imsc1.1']);
    expect(addNetflixWebVtt(request)).toBe(false);
    expect(addNetflixWebVtt({ a: [1, 2], b: 'x' })).toBe(false);
    const account = { account: { profiles: [{ guid: 'x' }] } };
    expect(addNetflixWebVtt(account)).toBe(false);
    expect(account.account.profiles).toEqual([{ guid: 'x' }]);
  });
});

describe('mentionsNetflixProfiles', () => {
  it('finds a manifest request by its text', () => {
    expect(mentionsNetflixProfiles(JSON.stringify({ params: { renamed: ['x', 'imsc1.1'] } }))).toBe(true);
    expect(mentionsNetflixProfiles(JSON.stringify({ params: { renamed: ['x'] } }))).toBe(false);
  });
});

describe('netflixTextTracks', () => {
  const vtt = (urls: unknown) => ({ 'webvtt-lssdh-ios8': { urls } });

  it('lists text tracks, WebVTT first, without forced, image or "off" tracks', () => {
    const manifest = {
      result: {
        movieId: 81234,
        textTracks: [
          { id: 'T1', language: 'ja', rawTrackType: 'subtitles', downloadables: vtt([{ url: 'https://cdn/ja.vtt' }]) },
          { id: 'T2', language: 'en', rawTrackType: 'closedcaptions', downloadables: vtt({ cdn1: 'https://cdn/en.vtt' }) },
          { id: 'T3', language: 'ja', isForcedNarrative: true, downloadables: vtt([{ url: 'https://cdn/forced.vtt' }]) },
          { id: 'T4', language: 'zh', isImageBased: true },
          { id: 'T5', language: 'de', downloadables: {} },
          { id: 'T6', language: 'es', downloadables: { 'imsc1.1': { urls: [{ url: 'https://cdn/es.xml' }] } } },
          { isNoneTrack: true },
        ],
      },
    };
    expect(netflixTextTracks(manifest)).toEqual({
      movie: '81234',
      tracks: [
        { id: 'T1', lang: 'ja', url: 'https://cdn/ja.vtt', closedCaptions: false },
        { id: 'T2', lang: 'en', url: 'https://cdn/en.vtt', closedCaptions: true },
        // Netflix only gives addresses for a few tracks; the rest are listed, to ask its player for.
        { id: 'T5', lang: 'de', closedCaptions: false },
        { id: 'T6', lang: 'es', url: 'https://cdn/es.xml', closedCaptions: false },
      ],
    });
    expect(netflixTextTracks({ result: { id: 1 } })).toBeNull();
    expect(netflixTextTracks(null)).toBeNull();
  });

  it('keeps an address from an earlier response for the same track', () => {
    const first = netflixTextTracks({ result: { movieId: 1, textTracks: [{ id: 'T1', language: 'ja', downloadables: vtt([{ url: 'https://cdn/ja.vtt' }]) }] } })!;
    const second = { result: { movieId: 1, textTracks: [{ id: 'T1', language: 'ja', downloadables: {} }, { id: 'T2', language: 'en', downloadables: {} }] } };
    expect(netflixTextTracks(second, first.tracks)!.tracks).toEqual([
      { id: 'T1', lang: 'ja', url: 'https://cdn/ja.vtt', closedCaptions: false },
      { id: 'T2', lang: 'en', closedCaptions: false },
    ]);
  });
});

describe('netflixTrack', () => {
  it('reads the player’s own track list, which names the fields differently', () => {
    expect(netflixTrack({ trackId: 'T1', bcp47: 'ja', rawTrackType: 'CLOSEDCAPTIONS' })).toEqual({ id: 'T1', lang: 'ja', closedCaptions: true });
    expect(netflixTrack({ trackId: 'T0', bcp47: 'ja', isNoneTrack: true })).toBeNull();
  });
});

describe('netflixLoadedUrls', () => {
  it('finds loaded subtitle addresses anywhere in the player state, cycles included', () => {
    const state: Record<string, unknown> = {
      a: { b: [{ type: 'timedtext', trackId: 'T1', urls: [{ url: 'https://cdn/ja.xml' }] }] },
      audio: { type: 'audio', trackId: 'A1', urls: [{ url: 'https://cdn/a.mp4' }] },
      empty: { type: 'timedtext', trackId: 'T2', urls: [] },
      bytes: new Uint8Array(4),
    };
    state.self = state;
    expect([...netflixLoadedUrls(state)]).toEqual([['T1', 'https://cdn/ja.xml']]);
    expect(netflixLoadedUrls(undefined).size).toBe(0);
  });
});
