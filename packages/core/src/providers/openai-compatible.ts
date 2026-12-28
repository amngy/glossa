import { ProviderError, type ChatModel, type ChatOptions } from './types';

export interface OpenAICompatibleConfig {
  /**
   * API root that serves `/chat/completions`, e.g. "http://localhost:11434/v1"
   * for Ollama, "http://localhost:1234/v1" for LM Studio, or any hosted
   * OpenAI-compatible service.
   */
  baseUrl: string;
  apiKey?: string;
  model: string;
}

/**
 * Cleans up a server URL as people tend to type it. OpenAI-compatible APIs live under `/v1`
 * (Ollama, LM Studio, vLLM, OpenAI), so a bare address like "http://localhost:11434/" gets `/v1`.
 * URLs with a path, like "https://openrouter.ai/api/v1", are kept as they are.
 */
export function normalizeOpenAIBaseUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(trimmed);
    return parsed.pathname === '/' && !parsed.search ? `${trimmed}/v1` : trimmed;
  } catch {
    return trimmed;
  }
}

/** Ollama's own API root (without `/v1`) when `baseUrl` points at Ollama's default port, else null. */
export function ollamaApiRoot(baseUrl: string): string | null {
  try {
    const url = new URL(normalizeOpenAIBaseUrl(baseUrl));
    if (url.port !== '11434') return null;
    return `${url.origin}${url.pathname.replace(/\/v1$/, '')}`;
  } catch {
    return null;
  }
}

/**
 * Context window asked of Ollama. Subtitle prompts are short, and Ollama otherwise uses its own
 * setting, which can be so large (up to 256k) that the model no longer fits in GPU memory and runs
 * many times slower on the CPU.
 */
const OLLAMA_CONTEXT = 4096;
/** Stops a model that rambles (some small ones loop) long before a subtitle answer would end. */
const MAX_REPLY_TOKENS = 1024;

/** Ollama's own words for a model it couldn't start or keep running: mostly a full graphics card or too little memory. */
const MODEL_CRASHED = /(llama-server|llama runner|runner) process|CUDA|out of memory|requires more (system )?memory|unable to load model/i;

/** What to do about Ollama's errors, which by themselves don't say. Null for the rest. */
function ollamaAdvice(model: string, status: number, detail: string): string | null {
  if (status === 404 && /not found/i.test(detail)) {
    return `Ollama has no model called “${model}”. Choose one it has in Settings, or download it with: ollama pull ${model}`;
  }
  if (!MODEL_CRASHED.test(detail)) return null;
  return (
    `Ollama couldn’t run ${model}, often because the graphics card is full. Quit Ollama and start it again. ` +
    'If that doesn’t help, close other programs that use the graphics card (in the desktop app, set “Recognise speech on” to the processor) ' +
    `or choose a smaller model. Ollama said: ${detail}`
  );
}

type ChatResponse = {
  choices?: { message?: { content?: string } }[];
  message?: { content?: string };
  error?: { message?: string } | string;
} | null;

/** What each server's model refused before, so that it isn't sent with every line. */
const refusals = new Map<string, Set<string>>();

function refusedOptions(model: string): Set<string> {
  let refused = refusals.get(model);
  if (!refused) refusals.set(model, (refused = new Set()));
  return refused;
}

/** How to ask the services whose models think first by default for a quick reply. */
function quickReply(baseUrl: string): Record<string, unknown> {
  let host = '';
  try {
    host = new URL(baseUrl).hostname;
  } catch {
    // The request will fail with a better message.
  }
  if (host === 'api.openai.com') return { reasoning_effort: 'none' };
  if (host === 'api.groq.com') return { reasoning_effort: 'low' };
  if (host === 'api.deepseek.com') return { thinking: { type: 'disabled' } };
  return {};
}

/** The models a server offers, or this key may use, sorted by name. */
export async function listOpenAIModels({ baseUrl, apiKey }: Pick<OpenAICompatibleConfig, 'baseUrl' | 'apiKey'>): Promise<string[]> {
  const response = await fetch(`${normalizeOpenAIBaseUrl(baseUrl)}/models`, { headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {} });
  if (!response.ok) throw new ProviderError(`The server answered with an error (${response.status}).`, response.status);
  const { data } = (await response.json()) as { data?: { id: string }[] | null };
  // Gemini's names start with "models/", which it doesn't need back.
  return (data ?? []).map(({ id }) => id.replace(/^models\//, '')).sort((a, b) => a.localeCompare(b));
}

/** Generic chat-completions client, mainly for local/self-hosted models. */
export class OpenAICompatibleChatModel implements ChatModel {
  readonly name: string;

  constructor(private readonly config: OpenAICompatibleConfig) {
    this.name = config.model;
  }

  async complete(system: string, prompt: string, options: ChatOptions = {}): Promise<string> {
    const messages = [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }];
    const ollama = ollamaApiRoot(this.config.baseUrl);
    // Ollama's own API can turn off "thinking" and set the context size; its OpenAI one can't.
    if (ollama) {
      return this.request(`${ollama}/api/chat`, {
        model: this.config.model,
        messages,
        stream: false,
        think: false,
        options: { num_ctx: OLLAMA_CONTEXT, num_predict: MAX_REPLY_TOKENS, ...(options.temperature !== undefined ? { temperature: options.temperature } : {}) },
      }, options.signal);
    }

    const url = `${normalizeOpenAIBaseUrl(this.config.baseUrl)}/chat/completions`;
    const body = { model: this.config.model, messages, stream: false };
    const refused = refusedOptions(`${url} ${this.config.model}`);
    // A subtitle is over before a model has thought about it.
    const wishes: Record<string, unknown> = { ...quickReply(this.config.baseUrl), ...(options.temperature !== undefined ? { temperature: options.temperature } : {}) };
    for (;;) {
      const wished = Object.fromEntries(Object.entries(wishes).filter(([name]) => !refused.has(name)));
      try {
        return await this.request(url, { ...body, ...wished }, options.signal);
      } catch (error) {
        const reason = error instanceof ProviderError && error.status === 400 ? error.message : '';
        // Models differ in what they accept: some reasoning models only take their default temperature.
        const name = Object.keys(wished).find((option) => new RegExp(option, 'i').test(reason));
        if (!name) throw error;
        refused.add(name);
      }
    }
  }

  private async request(url: string, body: object, signal: AbortSignal | undefined): Promise<string> {
    const { apiKey, model } = this.config;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(body),
      signal,
    });

    const data = (await response.json().catch(() => null)) as ChatResponse;

    if (!response.ok) {
      const detail = typeof data?.error === 'string' ? data.error : data?.error?.message;
      if (response.status === 403 && !detail) {
        // Ollama answers 403 with an empty body when the request's Origin isn't on its OLLAMA_ORIGINS list.
        throw new ProviderError(
          `${model}: the server refused the request (403). If this is Ollama, allow this app in its OLLAMA_ORIGINS setting.`,
          403,
        );
      }
      const advice = detail && ollamaApiRoot(this.config.baseUrl) ? ollamaAdvice(model, response.status, detail) : null;
      throw new ProviderError(advice ?? `${model}: ${detail ?? `request failed (${response.status})`}`, response.status);
    }
    const text = (data?.choices?.[0]?.message?.content ?? data?.message?.content)?.trim();
    if (!text) throw new ProviderError(`${model} returned an empty response.`);
    return text;
  }
}
