import { describe, expect, it } from 'vitest';
import { disneyMainSegments, disneyPlaylistUrl, hlsSegments, hlsSubtitles } from '../src';

describe('hlsSubtitles', () => {
  it('lists the subtitle tracks of a master playlist', () => {
    const master = [
      '#EXTM3U',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="English",LANGUAGE="en",URI="r/audio.m3u8"',
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub-main",NAME="English [CC]",LANGUAGE="en",AUTOSELECT=YES,FORCED=NO,CHARACTERISTICS="public.accessibility.transcribes-spoken-dialog,public.accessibility.describes-music-and-sound",URI="r/en_cc.m3u8"',
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub-main",NAME="日本語, 字幕",LANGUAGE="ja",FORCED=NO,URI="https://other.example/ja.m3u8"',
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub-main",NAME="English--forced--",LANGUAGE="en",FORCED=YES,URI="r/en_forced.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=1000,SUBTITLES="sub-main"',
      'r/video.m3u8',
    ].join('\r\n');
    expect(hlsSubtitles(master, 'https://cdn.example/a/master.m3u8?token=1')).toEqual([
      { lang: 'en', name: 'English [CC]', url: 'https://cdn.example/a/r/en_cc.m3u8', forced: false, sdh: true },
      { lang: 'ja', name: '日本語, 字幕', url: 'https://other.example/ja.m3u8', forced: false, sdh: false },
      { lang: 'en', name: 'English--forced--', url: 'https://cdn.example/a/r/en_forced.m3u8', forced: true, sdh: false },
    ]);
    expect(hlsSubtitles('not a playlist', 'https://cdn.example/')).toEqual([]);
  });
});

describe('hlsSegments and disneyMainSegments', () => {
  it('lists a track’s segments, and keeps only the title’s own', () => {
    const playlist = [
      '#EXTM3U',
      '#EXTINF:6.0,',
      'subs_BUMPER_x/seg_00000.vtt',
      '#EXT-X-DISCONTINUITY',
      '#EXTINF:60.0,',
      'subs_MAIN_x/seg_00000.vtt',
      '#EXTINF:60.0,',
      'subs_MAIN_x/seg_00001.vtt',
      '#EXT-X-DISCONTINUITY',
      'subs_DUB_CARD_x/seg_00000.vtt',
      '#EXT-X-ENDLIST',
      '',
    ].join('\n');
    const urls = hlsSegments(playlist, 'https://cdn.example/a/r/ja.m3u8');
    expect(urls).toHaveLength(4);
    expect(disneyMainSegments(urls)).toEqual([
      'https://cdn.example/a/r/subs_MAIN_x/seg_00000.vtt',
      'https://cdn.example/a/r/subs_MAIN_x/seg_00001.vtt',
    ]);
    // A playlist that doesn't name its parts: everything but what is clearly not the title.
    expect(disneyMainSegments(['https://c/1.vtt', 'https://c/DUB_CARD/1.vtt'])).toEqual(['https://c/1.vtt']);
  });
});

describe('disneyPlaylistUrl', () => {
  it('reads the master playlist from a playback response', () => {
    expect(disneyPlaylistUrl({ stream: { sources: [{ complete: { url: 'https://cdn.example/master.m3u8' } }] } })).toBe('https://cdn.example/master.m3u8');
    expect(disneyPlaylistUrl({ stream: { sources: [] } })).toBeNull();
    expect(disneyPlaylistUrl('text')).toBeNull();
  });
});
