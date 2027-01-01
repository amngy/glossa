import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, EMPTY_SECRETS } from '@/lib/settings';
import { chooseQuality } from '@/lib/setup';
import { appQuality, choiceToStore, describePc, secondPart, suggest, withGemma, type Pc } from './pc';

const GIB = 1024 ** 3;
const pc = (cardGB: number, memoryGB: number): Pc => ({ cores: 12, memoryBytes: memoryGB * GIB, card: { name: 'Card', memoryBytes: cardGB * GIB } });

describe('what the setup suggests for a PC', () => {
  it('Gemma and the second check for a roomy card', () => {
    expect(suggest(pc(7.8, 15.9))).toEqual({ gemma: true, second: true, littleMemory: false });
    expect(suggest(pc(4, 32))).toEqual({ gemma: false, second: false, littleMemory: false });
    expect(suggest(pc(8, 8))).toEqual({ gemma: false, second: true, littleMemory: false });
    expect(suggest(pc(8, 6))).toEqual({ gemma: false, second: false, littleMemory: true });
    expect(suggest({ cores: 4, memoryBytes: 0, card: null })).toEqual({ gemma: false, second: false, littleMemory: false });
  });

  it('says what it found', () => {
    expect(describePc(pc(7.9, 15.9))).toBe('Card with 8 GB, 16 GB of memory, 12 processor threads');
    expect(describePc(pc(0.1, 8))).toBe('no graphics card with its own memory, 8 GB of memory, 12 processor threads');
    expect(describePc({ cores: 4, memoryBytes: 0, card: null })).toBe('4 processor threads');
  });
});

describe('Gemma as part of "Free and private"', () => {
  const gemma = { ...DEFAULT_SETTINGS, ...withGemma(DEFAULT_SETTINGS, true) };

  it('is stored as the translator and the model on this PC', () => {
    expect([gemma.translator, gemma.ai.provider]).toEqual(['ai', 'on-device']);
    expect(appQuality(gemma)).toBe('private');
    const without = { ...gemma, ...withGemma(gemma, false) };
    expect([without.translator, without.ai.provider]).toEqual(['browser', 'none']);
  });

  it('is only taken out by unticking it', () => {
    // Gemma that only explains, and a setup that was clicked through.
    const explains = { ...gemma, translator: 'browser' as const };
    expect(choiceToStore(explains, explains, false, false).ai.provider).toBe('on-device');
    expect(choiceToStore(gemma, gemma, false, false).translator).toBe('ai');
    expect(choiceToStore(gemma, gemma, false, true).ai.provider).toBe('none');
    expect(choiceToStore(explains, gemma, false, true).ai.provider).toBe('none');
    expect(choiceToStore(DEFAULT_SETTINGS, DEFAULT_SETTINGS, true, false).ai.provider).toBe('on-device');
  });

  it('goes with an online AI', () => {
    const online = { ...gemma, ...chooseQuality(gemma, EMPTY_SECRETS, 'online') };
    expect(appQuality(online)).toBe('online');
    expect(withGemma(online, true)).toEqual({ translator: online.translator, ai: online.ai });
  });

  it('leaves own choices alone', () => {
    const own = { ...DEFAULT_SETTINGS, translator: 'deepl' as const };
    expect(appQuality(own)).toBe('own');
    expect(withGemma(own, true).translator).toBe('deepl');
  });
});

it('picks the second model by language', () => {
  expect([secondPart('ja'), secondPart('de'), secondPart(''), secondPart('ko')]).toEqual(['japanese', 'second', 'second', null]);
});
