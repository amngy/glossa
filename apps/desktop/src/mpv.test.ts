import { describe, expect, it } from 'vitest';
import { MpvClient, subtitlePath, subtitleTracks } from './mpv';

function client() {
  const sent: Record<string, unknown>[] = [];
  const mpv = new MpvClient({ send: async (line) => void sent.push(JSON.parse(line) as Record<string, unknown>) });
  return { mpv, sent };
}

describe('MpvClient', () => {
  it('matches replies to requests by request_id', async () => {
    const { mpv, sent } = client();
    const first = mpv.get('pid');
    const second = mpv.get('path');
    await Promise.resolve();
    expect(sent).toEqual([
      { command: ['get_property', 'pid'], request_id: 1 },
      { command: ['get_property', 'path'], request_id: 2 },
    ]);
    mpv.receive('{"request_id":2,"error":"success","data":"/films/a.mkv"}');
    mpv.receive('{"request_id":1,"error":"success","data":4242}');
    await expect(first).resolves.toBe(4242);
    await expect(second).resolves.toBe('/films/a.mkv');
  });

  it('rejects failed requests, and pending ones when the connection closes', async () => {
    const { mpv } = client();
    const failed = mpv.set('sid', 9);
    const pending = mpv.get('pause');
    mpv.receive('{"request_id":1,"error":"property unavailable"}');
    await expect(failed).rejects.toThrow('property unavailable');
    mpv.close();
    await expect(pending).rejects.toThrow('closed');
  });

  it('delivers property changes to their observer and events to listeners', () => {
    const { mpv, sent } = client();
    const times: unknown[] = [];
    const events: string[] = [];
    mpv.observe('time-pos', (value) => times.push(value));
    mpv.onEvent((event) => events.push(event));
    expect(sent[0]).toEqual({ command: ['observe_property', 1, 'time-pos'], request_id: 1 });
    mpv.receive('{"event":"property-change","id":1,"name":"time-pos","data":12.5}');
    mpv.receive('{"event":"seek"}');
    mpv.receive('not json');
    expect(times).toEqual([12.5]);
    expect(events).toEqual(['seek']);
  });
});

describe('subtitleTracks', () => {
  it('keeps only subtitle tracks', () => {
    const tracks = subtitleTracks([
      { id: 1, type: 'video' },
      { id: 1, type: 'sub', lang: 'jpn', selected: true },
      { id: 2, type: 'sub', external: true, 'external-filename': 'a.en.srt' },
    ]);
    expect(tracks.map((t) => t.id)).toEqual([1, 2]);
    expect(subtitleTracks(null)).toEqual([]);
  });
});

describe('subtitlePath', () => {
  it('keeps absolute paths', () => {
    expect(subtitlePath('/films/a.srt', '/home/me')).toBe('/films/a.srt');
    expect(subtitlePath('C:\\Films\\a.srt', 'D:\\')).toBe('C:\\Films\\a.srt');
  });

  it('resolves relative paths against mpv’s working directory', () => {
    expect(subtitlePath('a.srt', '/home/me/')).toBe('/home/me/a.srt');
    expect(subtitlePath('./subs/a.srt', '/home/me')).toBe('/home/me/subs/a.srt');
    expect(subtitlePath('a.srt', 'C:\\Users\\me')).toBe('C:\\Users\\me\\a.srt');
  });

  it('reads file URLs and skips other URLs', () => {
    expect(subtitlePath('file:///home/me/a%20b.srt', '')).toBe('/home/me/a b.srt');
    expect(subtitlePath('file:///C:/Films/a.srt', '')).toBe('C:/Films/a.srt');
    expect(subtitlePath('http://127.0.0.1:11470/sub.vtt', '/home/me')).toBeNull();
  });
});
