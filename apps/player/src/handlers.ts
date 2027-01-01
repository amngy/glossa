import { baseLanguage, BrowserLanguageModel, chineseReadings } from '@glossa/core';
import { createAi } from '@/lib/ai';
import { extensionOnly } from '@/lib/extension-only';
import { handleMessages } from '@/lib/messages';
import { getSecrets, sealStoredSecrets, updateSecrets } from '@/lib/settings';
import { speak } from '@/lib/speech';
import { changeWords } from '@/lib/vocab-store';

/** Fired when the overlay's settings button is pressed; the app opens its settings. */
export const OPEN_SETTINGS_EVENT = 'glossa:open-settings';

const NOT_IN_PLAYER = 'This isn’t in the web player yet. The browser extension has it.';

const builtInModel = new BrowserLanguageModel();

/** Answers the overlay's requests in this page, where the extension asks its background worker. */
export function startHandlers(): void {
  void sealStoredSecrets();
  const ai = createAi({
    builtInModel: () => builtInModel,
    onDeviceModel: () => {
      throw new Error(`Glossa’s downloadable model: ${NOT_IN_PLAYER} Choose another AI model in settings.`);
    },
    translator(settings) {
      // DeepL's API doesn't allow requests from web pages (no CORS); the extension isn't a web page.
      if (settings.translator === 'deepl') return Promise.reject(new Error('DeepL doesn’t accept requests from web pages. Choose another translator in settings.'));
    },
    isUnreachable: (error) => error instanceof TypeError && /fetch|network|load failed/i.test(error.message),
    // Usually the server refuses the player's address (CORS), or it isn't running.
    unreachableAdvice:
      `Couldn’t reach the server. Check that it’s running and that it allows requests from ${location.origin}` +
      ' (for Ollama, set OLLAMA_ORIGINS). See the player’s README.',
  });

  handleMessages({
    ...extensionOnly(NOT_IN_PLAYER),
    ...ai.handlers,
    changeWords,
    // The player's words aren't shared with the desktop app.
    syncWords: async () => ({ on: false }),
    getSecrets,
    updateSecrets: async (patch) => (await updateSecrets(patch), null),

    async openOptions() {
      window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT));
      return null;
    },

    // Pinyin is bundled with core. Japanese readings need the extension's optional pack (kuromoji).
    readings: async ({ text, lang }) => (baseLanguage(lang) === 'zh' ? chineseReadings(text) : []),

    // Only the system's voices: the extension's offline voice pack isn't here. The overlay leaves them to this
    // handler, as in Firefox's extension (see vite.config.ts).
    speak: async ({ text, lang, slow }) => ({ spoken: await speak(text, lang, slow), pack: false }),
  });
}
