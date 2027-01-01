import { baseLanguage, normalizeOpenAIBaseUrl } from '@glossa/core';
import { OPENAI_PRESETS } from './ai-presets';
import { DEFAULT_SETTINGS, keyFor, type Secrets, type Settings, typedKey } from './settings';

/** The choices of the guided setup that stand for several settings, and what it suggests for this computer. */

/** Whether the address is one of the known online services, not a server of the viewer's own. */
export const isHostedService = (baseUrl: string): boolean =>
  OPENAI_PRESETS.some((preset) => preset.needsKey && normalizeOpenAIBaseUrl(preset.baseUrl) === normalizeOpenAIBaseUrl(baseUrl));

const online = ({ provider, baseUrl }: Settings['ai']): boolean => provider === 'anthropic' || (provider === 'openai-compatible' && isHostedService(baseUrl));

/**
 * - `private`: the built-in translator, and no online AI
 * - `gemma`: Gemma in Glossa's Windows app translates and explains, on this computer too
 * - `online`: an online AI translates and explains
 * - `own`: anything else, such as DeepL or the built-in translator with explanations from an online AI
 */
export type Quality = 'private' | 'gemma' | 'online' | 'own';

export function qualityOf({ translator, ai }: Settings): Quality {
  if (translator === 'browser' && !online(ai)) return 'private';
  if (translator === 'ai' && ai.provider === 'app') return 'gemma';
  if (translator === 'ai' && online(ai)) return 'online';
  return 'own';
}

/** Whether the built-in translator is in use. Beside Gemma it does the lines that can't wait for it. */
export const usesBuiltInTranslator = ({ translator, ai }: Settings): boolean => translator === 'browser' || (translator === 'ai' && ai.provider === 'app');

/** Whether Glossa's app, and so its Gemma, runs on this computer. */
export const onWindows = (): boolean => /\bWindows NT\b/.test(navigator.userAgent);

/** The settings for a choice. Keys stay stored, so switching back finds them. */
export function chooseQuality(settings: Settings, secrets: Secrets, quality: Exclude<Quality, 'own'>): Pick<Settings, 'translator' | 'ai'> {
  const { ai } = settings;
  if (quality === 'gemma') return { translator: 'ai', ai: { ...ai, provider: 'app' } };
  if (quality === 'private') {
    if (!online(ai)) return { translator: 'browser', ai };
    // Claude has no address of its own: one left over from another service would bring that one back instead.
    const baseUrl = ai.provider === 'anthropic' ? DEFAULT_SETTINGS.ai.baseUrl : ai.baseUrl;
    return { translator: 'browser', ai: { ...ai, provider: 'none', baseUrl } };
  }
  if (online(ai)) return { translator: 'ai', ai };
  // The service there's a key for, else the one used before, else the first.
  const services = OPENAI_PRESETS.filter((preset) => preset.needsKey);
  const before = services.find((preset) => isHostedService(ai.baseUrl) && normalizeOpenAIBaseUrl(preset.baseUrl) === normalizeOpenAIBaseUrl(ai.baseUrl));
  const usable = before && keyFor('openaiCompatible', secrets, ai.baseUrl);
  if (!usable && secrets.anthropicApiKey) return { translator: 'ai', ai: { ...ai, provider: 'anthropic', model: ai.model.startsWith('claude') ? ai.model : '' } };
  const service = before ?? services[0]!;
  // A model name left over from another service would fail there.
  const model = before && ai.model && !ai.model.startsWith('claude') ? ai.model : service.model;
  return { translator: 'ai', ai: { ...ai, provider: 'openai-compatible', baseUrl: service.baseUrl, model } };
}

/** What a web page can learn about the computer. Read and used here only; never stored or sent. */
export interface Computer {
  cores?: number;
  /** In GB, rounded down by the browser. Chrome and Edge only. */
  memoryGB?: number;
  /** Whether there's a graphics card, as opposed to the processor standing in for one. */
  graphicsCard?: boolean;
}

/** Too little for the large speech packs, which use up to 1.8 GB. Not measured on real slow computers yet. */
export const isSlow = ({ cores, memoryGB }: Computer): boolean => (cores !== undefined && cores <= 2) || (memoryGB !== undefined && memoryGB <= 4);

export function describeComputer({ cores, memoryGB, graphicsCard }: Computer): string {
  const parts = [
    cores && `${cores} processor ${cores === 1 ? 'core' : 'cores'}`,
    memoryGB && (memoryGB >= 8 ? '8 GB of memory or more' : `about ${memoryGB} GB of memory`),
    graphicsCard !== undefined && (graphicsCard ? 'a graphics card' : 'no usable graphics card'),
  ].filter((part): part is string => !!part);
  return parts.join(', ');
}

/** The drawing engines that run on the processor. */
const SOFTWARE_RENDERERS = /llvmpipe|swiftshader|software|basic render/i;

export function readComputer(): Computer {
  const { hardwareConcurrency, deviceMemory } = navigator as Navigator & { deviceMemory?: number };
  const gl = document.createElement('canvas').getContext('webgl');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const renderer = gl ? String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return {
    cores: hardwareConcurrency || undefined,
    memoryGB: deviceMemory,
    // Without WebGL nothing is known: it may be switched off.
    graphicsCard: renderer ? !SOFTWARE_RENDERERS.test(renderer) : undefined,
  };
}

/** The language a download is about: none while it's the viewer's own, which needs no translator. */
export const needsTranslation = (language: string, native: string): boolean => !!language && baseLanguage(language) !== baseLanguage(native);

/**
 * The keys typed in a setup that are worth storing: only those for the service it ended up with. A key typed for
 * another one would replace the key that works, or be sent to a server it wasn't typed for.
 */
export function keysToStore(typed: Secrets, stored: Secrets, draft: Settings): Partial<Secrets> {
  if (qualityOf(draft) !== 'online') return {};
  const { provider, baseUrl } = draft.ai;
  if (provider === 'anthropic') {
    return typed.anthropicApiKey && typed.anthropicApiKey !== stored.anthropicApiKey ? { anthropicApiKey: typed.anthropicApiKey } : {};
  }
  // Empty unless it was typed for this server, so an emptied field never removes a stored key either.
  const key = keyFor('openaiCompatible', typed, baseUrl);
  return key && key !== keyFor('openaiCompatible', stored, baseUrl) ? typedKey('openaiCompatible', key, baseUrl) : {};
}
