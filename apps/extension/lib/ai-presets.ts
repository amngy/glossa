/**
 * Ready-made settings for common OpenAI-compatible servers, so people don't have to look up URLs.
 * Services retire models; checked against their documentation on 2026-12-27. Settings can also list the current ones.
 */
export interface OpenAIPreset {
  id: string;
  label: string;
  baseUrl: string;
  /** Suggested model; people can choose another. */
  model: string;
  needsKey: boolean;
  /** Where a service hands out API keys. */
  keyUrl?: string;
  hint: string;
}

export const OPENAI_PRESETS: OpenAIPreset[] = [
  {
    id: 'ollama',
    label: 'Ollama',
    baseUrl: 'http://localhost:11434/v1',
    model: 'gemma4:e4b',
    needsKey: false,
    hint: 'Free, on your computer. Install a model first, e.g. `ollama pull gemma4:e4b`.',
  },
  {
    id: 'lm-studio',
    label: 'LM Studio',
    baseUrl: 'http://localhost:1234/v1',
    model: '',
    needsKey: false,
    hint: 'Free, on your computer. Start the server in LM Studio’s Developer tab.',
  },
  {
    id: 'openai',
    label: 'ChatGPT (OpenAI)',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-6-luna',
    needsKey: true,
    keyUrl: 'https://platform.openai.com/api-keys',
    hint: 'Pay per use. A ChatGPT subscription doesn’t include this: OpenAI bills API keys separately.',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-3.5-flash-lite',
    needsKey: true,
    keyUrl: 'https://aistudio.google.com/apikey',
    hint: 'Has a free tier.',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    needsKey: true,
    keyUrl: 'https://platform.deepseek.com/api_keys',
    hint: 'Pay per use, very cheap, strong at Chinese and Japanese.',
  },
  {
    id: 'mistral',
    label: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    model: 'mistral-small-latest',
    needsKey: true,
    keyUrl: 'https://console.mistral.ai/api-keys',
    hint: 'Pay per use, with a free tier. Good at European languages.',
  },
  {
    id: 'groq',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'openai/gpt-oss-20b',
    needsKey: true,
    keyUrl: 'https://console.groq.com/keys',
    hint: 'Very fast, with a free tier.',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: '',
    needsKey: true,
    keyUrl: 'https://openrouter.ai/keys',
    hint: 'One key for hundreds of models, including Qwen and DeepSeek.',
  },
];
