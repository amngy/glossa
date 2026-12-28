import { describe, expect, it } from 'vitest';
import { buildGlossPrompt, glossAfter, glossChunks, glossSystemPrompt, LlmGlosser, parseGlossReply, settledGlossChunks, wantsSourceOrderGloss, type ChatModel } from '../src';

describe('glossChunks', () => {
  it('splits Japanese into phrases, punctuation with the phrase before', () => {
    expect(glossChunks('昨日、駅で友達に会いました。', 'ja')).toEqual(['昨日、', '駅で', '友達に', '会いました。']);
  });

  it('splits Korean into words, which carry their particles', () => {
    expect(glossChunks('어제 역에서 친구를 만났어요.', 'ko')).toEqual(['어제', '역에서', '친구를', '만났어요.']);
  });

  it('keeps Hindi postpositions and auxiliaries with the word before', () => {
    expect(glossChunks('मैं कल स्टेशन पर अपने दोस्त से मिला था।', 'hi-IN')).toEqual(['मैं', 'कल', 'स्टेशन पर', 'अपने', 'दोस्त से', 'मिला था।']);
  });

  it('takes only settled pieces of a line still spoken, never its last one', () => {
    // Settled: 昨日、駅で友達に (8 characters); 会い is provisional.
    expect(settledGlossChunks('昨日、駅で友達に会い', 'ja', 8)).toEqual(['昨日、', '駅で', '友達に']);
    expect(settledGlossChunks('昨日、駅で友達に会い', 'ja', 6)).toEqual(['昨日、', '駅で']);
    // All of it settled, but the last piece may still grow.
    expect(settledGlossChunks('어제 역에서 친구를', 'ko', 10)).toEqual(['어제', '역에서']);
    expect(settledGlossChunks('어제 역에서 친구를', 'ko')).toEqual(['어제', '역에서', '친구를']);
  });
});

describe('glossAfter', () => {
  const pieces = (...sources: string[]) => sources.map((source) => ({ source }));

  it('leaves out the pieces that are translated already', () => {
    const line = pieces('今日も', '動画を', '見てくれて');
    expect(glossAfter(line, '')).toEqual(line);
    expect(glossAfter(line, '今日も')).toEqual(pieces('動画を', '見てくれて'));
    // Half a piece is translated: it still says something new.
    expect(glossAfter(line, '今日も動画を見')).toEqual(pieces('見てくれて'));
    expect(glossAfter(line, '今日も動画を見てくれて')).toEqual([]);
  });

  it('counts without the spaces between words', () => {
    expect(glossAfter(pieces('मैं', 'स्टेशन पर', 'दोस्त से'), 'मैं स्टेशन पर')).toEqual(pieces('दोस्त से'));
  });
});

describe('wantsSourceOrderGloss', () => {
  it('is for verb-final speech translated into another word order', () => {
    expect(wantsSourceOrderGloss('ja', 'en')).toBe(true);
    expect(wantsSourceOrderGloss('ko-KR', 'de')).toBe(true);
    expect(wantsSourceOrderGloss('hi', 'en')).toBe(true);
    expect(wantsSourceOrderGloss('ja', 'ko')).toBe(false);
    expect(wantsSourceOrderGloss('es', 'en')).toBe(false);
  });
});

describe('gloss prompt and reply', () => {
  it('numbers the pieces and gives the earlier part as context', () => {
    const prompt = buildGlossPrompt({ chunks: ['友達に', '会いました。'], from: 'ja', to: 'en', before: '昨日、駅で' });
    expect(prompt).toBe(
      'Earlier in the sentence, already glossed: "昨日、駅で"\n\nGloss these Japanese pieces into English, in this order:\n1. 友達に\n2. 会いました。',
    );
  });

  it('reads one gloss per numbered line, whatever the order or extra text', () => {
    const chunks = ['駅で', '友達に', '会いました'];
    expect(parseGlossReply('<think>hmm</think>\n1. at the station\n3) met\n2. 友達に → to a friend', chunks)).toEqual([
      'at the station',
      'to a friend',
      'met',
    ]);
    expect(parseGlossReply('1. "at the station"', chunks)).toEqual(['at the station', '', '']);
    expect(parseGlossReply('1. time: 3 o’clock', ['三時'])).toEqual(['time: 3 o’clock']);
    expect(parseGlossReply('1. das\n2. gloss: glücklich sein', ['これが', '幸せだっていう'])).toEqual(['das', 'glücklich sein']);
    expect(parseGlossReply('Gloss: met', ['会いました'])).toEqual(['met']);
    expect(parseGlossReply('1. Video (object)\n2. (at the station)', ['動画を', '駅で'])).toEqual(['Video', '(at the station)']);
  });

  it('insists on the language of the glosses unless it is English', () => {
    expect(glossSystemPrompt('en')).not.toContain('Every gloss is in');
    expect(glossSystemPrompt('de')).toContain('Every gloss is in German');
    expect(buildGlossPrompt({ chunks: ['友達に'], from: 'ja', to: 'de' })).toContain('Antworte auf Deutsch.');
    expect(buildGlossPrompt({ chunks: ['友達に'], from: 'ja', to: 'en' })).not.toContain('Write the');
  });

  it('takes an unnumbered reply for a single piece', () => {
    expect(parseGlossReply('met', ['会いました'])).toEqual(['met']);
    expect(parseGlossReply('met\nyesterday', ['会いました', '昨日'])).toEqual(['', '']);
  });

  it('asks the model once for all pieces', async () => {
    const calls: string[] = [];
    const model: ChatModel = {
      name: 'test',
      complete: async (_system, prompt) => {
        calls.push(prompt);
        return '1. yesterday\n2. at the station';
      },
    };
    expect(await new LlmGlosser(model).gloss({ chunks: ['昨日', '駅で'], from: 'ja', to: 'en' })).toEqual(['yesterday', 'at the station']);
    expect(calls).toHaveLength(1);
    expect(await new LlmGlosser(model).gloss({ chunks: [], from: 'ja', to: 'en' })).toEqual([]);
    expect(calls).toHaveLength(1);
  });
});
