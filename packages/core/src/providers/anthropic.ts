import { DEFAULT_ANTHROPIC_MODEL } from './defaults';
import { ProviderError, type ChatModel, type ChatOptions } from './types';

/** Models that accept server-side refusal fallbacks (`fallbacks: "default"`). */
const FALLBACK_MODELS = new Set([
  'claude-fable-5-2',
  'claude-fable-5-1',
  'claude-opus-5-6',
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-6',
  'claude-sonnet-5-5',
]);
/** Models that accept `output_config.effort`. */
const EFFORT_MODELS = /^claude-(?:(?:opus|sonnet|haiku|fable|mythos)-5|opus-4-[5-8])/;

export interface AnthropicConfig {
  apiKey: string;
  model?: string;
}

type MessageResponse = {
  stop_reason?: string;
  content?: { type: string; text?: string }[];
  error?: { message?: string };
} | null;

/** Answers that may be different a moment later: timeouts, rate limits and overload. */
const worthRetrying = (status: number) => status === 408 || status === 409 || status === 429 || status >= 500;
const RETRY_MS = 450;
const LONGEST_RETRY_MS = 60_000;

/**
 * Claude through its Messages API. It's one request, so Glossa makes it itself: Anthropic's SDK was a
 * quarter of the background worker, which Chrome loads again after every pause.
 */
export class AnthropicChatModel implements ChatModel {
  readonly name = 'Claude';
  private readonly model: string;

  constructor(private readonly config: AnthropicConfig) {
    this.model = config.model?.trim() || DEFAULT_ANTHROPIC_MODEL;
  }

  async complete(system: string, prompt: string, { signal, cacheUpTo }: ChatOptions = {}): Promise<string> {
    const fallback = FALLBACK_MODELS.has(this.model);
    const request: RequestInit = {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        ...(fallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
        // Glossa calls this from the extension's background worker, so the key is
        // never exposed to the web pages the extension runs on.
        'anthropic-dangerous-direct-browser-access': 'true',
        'x-api-key': this.config.apiKey,
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 8000,
        system,
        messages: [
          {
            role: 'user',
            content: cacheUpTo
              ? [
                  { type: 'text', text: prompt.slice(0, cacheUpTo), cache_control: { type: 'ephemeral' } },
                  { type: 'text', text: prompt.slice(cacheUpTo) },
                ]
              : prompt,
          },
        ],
        // Word lookups are simple; low effort keeps answers quick and cheap.
        ...(EFFORT_MODELS.test(this.model) ? { output_config: { effort: 'low' } } : {}),
        // On a safety decline, let the API retry on Anthropic's recommended fallback model.
        ...(fallback ? { fallbacks: 'default' } : {}),
      }),
      signal,
    };

    const response = await this.send(request);
    const data = (await response.json().catch(() => null)) as MessageResponse;
    if (response.status === 401) throw new ProviderError('Claude: the API key was rejected.', 401);
    if (response.status === 429) throw new ProviderError('Claude: rate limited, try again in a moment.', 429);
    if (!response.ok) throw new ProviderError(`Claude: ${data?.error?.message ?? `request failed (${response.status})`}`, response.status);
    if (data?.stop_reason === 'refusal') throw new ProviderError('Claude declined to answer this request.');
    const text = (data?.content ?? [])
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('')
      .trim();
    if (!text) throw new ProviderError('Claude returned an empty response.');
    return text;
  }

  /** Sends the request, once more if it failed in a way that may pass. */
  private async send(request: RequestInit): Promise<Response> {
    for (let last = false; ; last = true) {
      let wait = RETRY_MS;
      try {
        const response = await fetch('https://api.anthropic.com/v1/messages?beta=true', request);
        if (last || !worthRetrying(response.status)) return response;
        const asked = Number(response.headers.get('retry-after')) * 1000;
        if (asked > LONGEST_RETRY_MS) return response;
        if (asked > 0) wait = asked;
      } catch (error) {
        if (request.signal?.aborted) throw error;
        if (last) throw new ProviderError('Claude: Connection error.');
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}
