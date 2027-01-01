import { describe, expect, it } from 'vitest';
import { speechPackFor } from '@/lib/bundles';
import { WHISPER_BASE } from '@/lib/packs';
import { DEFAULT_SETTINGS, EMPTY_SECRETS, typedKey } from '@/lib/settings';
import { chooseQuality, isSlow, keysToStore, qualityOf } from '@/lib/setup';

/** The guided setup's choices (the extension's lib/setup.ts, tested here because the extension has no test runner). */
describe('the setup', () => {
  const ollama = { ...DEFAULT_SETTINGS.ai, provider: 'openai-compatible' as const, baseUrl: 'http://localhost:11434/v1' };

  it('names what is set up', () => {
    expect(qualityOf(DEFAULT_SETTINGS)).toBe('private');
    expect(qualityOf({ ...DEFAULT_SETTINGS, ai: ollama })).toBe('private');
    expect(qualityOf({ ...DEFAULT_SETTINGS, translator: 'deepl' })).toBe('own');
    expect(qualityOf({ ...DEFAULT_SETTINGS, ai: { ...ollama, provider: 'anthropic' } })).toBe('own');
    expect(qualityOf({ ...DEFAULT_SETTINGS, translator: 'ai', ai: { ...ollama, provider: 'anthropic' } })).toBe('online');
  });

  it('switches to an online service and back without losing a local model', () => {
    const online = chooseQuality({ ...DEFAULT_SETTINGS, ai: ollama }, EMPTY_SECRETS, 'online');
    expect(qualityOf({ ...DEFAULT_SETTINGS, ...online })).toBe('online');
    expect(chooseQuality({ ...DEFAULT_SETTINGS, ai: ollama }, EMPTY_SECRETS, 'private').ai).toBe(ollama);
    const back = chooseQuality({ ...DEFAULT_SETTINGS, ...online }, EMPTY_SECRETS, 'private');
    expect(back).toMatchObject({ translator: 'browser', ai: { provider: 'none' } });
    // The service chosen before comes back.
    expect(chooseQuality({ ...DEFAULT_SETTINGS, ...back }, EMPTY_SECRETS, 'online').ai.baseUrl).toBe(online.ai.baseUrl);
    expect(chooseQuality(DEFAULT_SETTINGS, { ...EMPTY_SECRETS, anthropicApiKey: 'k' }, 'online').ai.provider).toBe('anthropic');
    // Claude chosen after ChatGPT leaves ChatGPT's address behind: Claude still comes back.
    const claude = { ...DEFAULT_SETTINGS, translator: 'ai' as const, ai: { ...online.ai, provider: 'anthropic' as const, model: '' } };
    const both = { ...EMPTY_SECRETS, anthropicApiKey: 'k', openaiCompatibleApiKey: 'o', openaiCompatibleServer: 'https://api.openai.com' };
    const off = { ...claude, ...chooseQuality(claude, both, 'private') };
    expect(chooseQuality(off, both, 'online').ai.provider).toBe('anthropic');
    const afterClaude = { ...DEFAULT_SETTINGS, ai: { ...online.ai, provider: 'none' as const, model: '' } };
    expect(chooseQuality(afterClaude, { ...EMPTY_SECRETS, anthropicApiKey: 'k' }, 'online').ai.provider).toBe('anthropic');
    expect(chooseQuality(afterClaude, EMPTY_SECRETS, 'online').ai.model).toBe(online.ai.model);
  });

  it('suggests the small speech pack only to a slow computer', () => {
    expect(isSlow({ cores: 2 })).toBe(true);
    expect(isSlow({ cores: 8, memoryGB: 4 })).toBe(true);
    expect(isSlow({ cores: 4 })).toBe(false);
    expect(speechPackFor('ja', true)).toBe(WHISPER_BASE);
    expect(speechPackFor('ja').id).toBe('parakeet-japanese');
    expect(speechPackFor('ko')).toBe(WHISPER_BASE);
  });
});

it('stores a typed key only for the service the setup ended with', () => {
  const at = (provider: 'anthropic' | 'openai-compatible', baseUrl: string) => ({
    ...DEFAULT_SETTINGS,
    translator: 'ai' as const,
    ai: { ...DEFAULT_SETTINGS.ai, provider, baseUrl },
  });
  const openai = at('openai-compatible', 'https://api.openai.com/v1');
  const router = at('openai-compatible', 'https://openrouter.ai/api/v1');
  const stored = { ...EMPTY_SECRETS, ...typedKey('openaiCompatible', 'old', openai.ai.baseUrl) };
  const typed = { ...EMPTY_SECRETS, anthropicApiKey: 'claude', ...typedKey('openaiCompatible', 'new', router.ai.baseUrl) };
  expect(keysToStore(typed, stored, router)).toEqual(typedKey('openaiCompatible', 'new', router.ai.baseUrl));
  // Skipped back to the service before: the new key neither replaces its key nor goes to it.
  expect(keysToStore(typed, stored, openai)).toEqual({});
  expect(keysToStore(typed, stored, at('anthropic', ''))).toEqual({ anthropicApiKey: 'claude' });
  expect(keysToStore(typed, stored, DEFAULT_SETTINGS)).toEqual({});
  expect(keysToStore(typed, stored, { ...openai, ai: { ...openai.ai, provider: 'app' } })).toEqual({});
  // Left as it was, or emptied.
  expect(keysToStore(stored, stored, openai)).toEqual({});
  expect(keysToStore({ ...stored, openaiCompatibleApiKey: '' }, stored, openai)).toEqual({});
});
