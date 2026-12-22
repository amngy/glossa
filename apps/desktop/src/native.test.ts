import { describe, expect, it } from 'vitest';
import { isExternal } from './native';

describe('isExternal', () => {
  it('sends other servers through the app, but never the app’s own calls', () => {
    const origin = 'http://tauri.localhost';
    expect(isExternal('https://en.wiktionary.org/api', origin)).toBe(true);
    expect(isExternal('http://localhost:11434/v1/chat/completions', origin)).toBe(true);
    expect(isExternal('http://ipc.localhost/speech_status', origin)).toBe(false);
    expect(isExternal('http://tauri.localhost/assets/a.js', origin)).toBe(false);
    expect(isExternal('/assets/a.js', origin)).toBe(false);
  });
});
