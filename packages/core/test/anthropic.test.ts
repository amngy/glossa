import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { AnthropicChatModel } from '../src';

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
const answer = (...content: unknown[]) => reply(200, { stop_reason: 'end_turn', content });
const failure = (status: number, message: string) => reply(status, { type: 'error', error: { type: 'x', message } });
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock.mockReset());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ask = async (model?: string, signal?: AbortSignal) => {
  const result = new AnthropicChatModel({ apiKey: 'key', model }).complete('system', 'prompt', { signal });
  result.catch(() => {});
  await vi.runAllTimersAsync();
  return result;
};
const sent = () => {
  const [url, init] = fetchMock.mock.calls[0]!;
  return { url, headers: init!.headers, body: JSON.parse(init!.body as string) as unknown };
};

test('sends the same request as Anthropic’s SDK 0.133, without its details about the computer', async () => {
  fetchMock.mockResolvedValue(answer({ type: 'thinking', thinking: 'hm' }, { type: 'text', text: ' hi ' }));
  expect(await ask('claude-opus-5-6')).toBe('hi');
  expect(sent()).toEqual({
    url: 'https://api.anthropic.com/v1/messages?beta=true',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
      'anthropic-dangerous-direct-browser-access': 'true',
      'x-api-key': 'key',
    },
    body: {
      model: 'claude-opus-5-6',
      max_tokens: 8000,
      system: 'system',
      messages: [{ role: 'user', content: 'prompt' }],
      output_config: { effort: 'low' },
      fallbacks: 'default',
    },
  });
});

test('leaves out what an older model doesn’t take', async () => {
  fetchMock.mockResolvedValue(answer({ type: 'text', text: 'hi' }));
  await ask('claude-3-5-haiku-latest');
  expect(sent().headers).not.toHaveProperty('anthropic-beta');
  expect(Object.keys(sent().body as object)).toEqual(['model', 'max_tokens', 'system', 'messages']);
});

test('tries once more after an overload, a rate limit or a lost connection', async () => {
  for (const first of [() => failure(529, 'Overloaded'), () => reply(429, {}, { 'retry-after': '2' }), () => Promise.reject(new TypeError('Failed to fetch'))]) {
    fetchMock.mockReset().mockImplementationOnce(async () => first()).mockResolvedValueOnce(answer({ type: 'text', text: 'ok' }));
    expect(await ask()).toBe('ok');
  }
});

test('says what went wrong', async () => {
  const cases: [() => Response | Promise<Response>, number, string, number?][] = [
    [() => failure(401, 'invalid x-api-key'), 1, 'Claude: the API key was rejected.', 401],
    [() => failure(400, 'Your credit balance is too low.'), 1, 'Claude: Your credit balance is too low.', 400],
    [() => failure(429, 'slow down'), 2, 'Claude: rate limited, try again in a moment.', 429],
    [() => reply(429, {}, { 'retry-after': '3600' }), 1, 'Claude: rate limited, try again in a moment.', 429],
    [() => reply(500, '<html>'), 2, 'Claude: request failed (500)', 500],
    [() => Promise.reject(new TypeError('Failed to fetch')), 2, 'Claude: Connection error.'],
    [() => reply(200, { stop_reason: 'refusal', content: [] }), 1, 'Claude declined to answer this request.'],
    [() => answer(), 1, 'Claude returned an empty response.'],
  ];
  for (const [response, calls, message, status] of cases) {
    fetchMock.mockReset().mockImplementation(async () => response());
    await expect(ask()).rejects.toMatchObject({ name: 'ProviderError', message, status });
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  }
});

test('stops when the lookup is cancelled', async () => {
  const stop = new AbortController();
  stop.abort();
  fetchMock.mockImplementation(async (_url, init) => init!.signal!.throwIfAborted() as never);
  await expect(ask(undefined, stop.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
