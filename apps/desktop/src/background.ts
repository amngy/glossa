import { baseLanguage, BrowserTranslator, chineseReadings, DeepLTranslator, LlmTranslator } from '@glossa/core';
import { createAi } from '@/lib/ai';
import { extensionOnly } from '@/lib/extension-only';
import { handleMessages } from '@/lib/messages';
import { getSecrets, sealStoredSecrets, updateSecrets } from '@/lib/settings';
import { changeWords } from '@/lib/vocab-store';
import { gemma, gemmaOrBuiltIn, quickGemma } from './gemma';
import { sharingError, syncSharedWords } from './shared-words';
import { openSettingsWindow } from './windows';

/**
 * The extension's background worker, for the desktop app: answers the overlay's and the settings
 * window's requests in the page itself. Each window runs its own copy.
 */

const NOT_HERE = 'This isn’t in the desktop app yet.';

export function startBackground(): void {
  // Without a credential store there's nothing to do.
  void sealStoredSecrets().catch(() => {});
  const ai = createAi({
    builtInModel: () => {
      throw new Error('The desktop app can’t run the browser’s model. Choose another in Settings.');
    },
    onDeviceModel: gemma,
    quickOnDeviceModel: quickGemma,
    deepl: (apiKey) => new DeepLTranslator(apiKey),
    translator(settings, request) {
      // The app's own, which stands where the browser's would (translator.ts).
      if (settings.translator === 'browser') return Promise.resolve(new BrowserTranslator());
      if (settings.translator === 'ai' && settings.ai.provider === 'on-device') return gemmaOrBuiltIn(request, (model) => new LlmTranslator(model));
    },
    // Without a credential store (no Secret Service on some Linux desktops) there are no keys, but servers that need
    // none (Ollama, LibreTranslate) still work. The settings window shows the store's error.
    secrets: () => getSecrets().catch(() => ({ anthropicApiKey: '', openaiCompatibleApiKey: '', deeplApiKey: '', libreTranslateApiKey: '' })),
    isUnreachable: (error) => error instanceof TypeError || /error sending request|connection refused/i.test(String(error)),
    unreachableAdvice: 'Glossa couldn’t reach the server. Check the URL in Settings and that the server is running.',
  });

  handleMessages({
    ...extensionOnly(NOT_HERE),
    ...ai.handlers,
    async changeWords(change) {
      await changeWords(change);
      void syncSharedWords();
      return null;
    },
    getSecrets,
    updateSecrets: async (patch) => (await updateSecrets(patch), null),
    async syncWords() {
      await syncSharedWords();
      return { on: true, error: sharingError };
    },
    async openOptions() {
      await openSettingsWindow();
      return null;
    },
    // Pinyin is built in; Japanese readings need the extension's pack, which isn't here yet.
    readings: ({ text, lang }) => (baseLanguage(lang) === 'zh' ? Promise.resolve(chineseReadings(text)) : Promise.reject(new Error(NOT_HERE))),
    // The offline voice pack isn't here: Listen uses the system's own voices.
    speak: async () => ({ spoken: false, pack: false }),
  });
}
