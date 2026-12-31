import { browser, defineBackground } from '#imports';
import { baseLanguage, chineseReadings, COMPANION_HOST, decodePcm, listOpenAIModels, LlmDictionary, LlmExplainer, LlmGlosser, LlmTranslator, LruCache, packVoiceInput, ProviderError, WiktionaryDictionary, answerRoom, askVideo } from '@glossa/core';
import { COMPANION_STREAM, CompanionSpeechModel, type CompanionStreamMessage } from '@/lib/companion';
import { spend } from '@/lib/budget';
import { applyUpdate, updateWaiting } from '@/lib/app-update';
import { isAsrEnvelope, type AsrEnvelope } from '@/lib/asr';
import { getConsent, watchConsent } from '@/lib/consent';
import { fromWebPage, handleMessages, withoutFolders, type MessageMap } from '@/lib/messages';
import { hearTab } from '@/lib/on-device-host';
import { askOffscreen, onSpeech } from '@/lib/on-device-client';
import { installedSpeechPack, isPackInstalled, PICTURE_READER, VOICE_PACK } from '@/lib/packs';
import { translateLocally } from '@/lib/local-translator-host';
import { createChatModel, createTranslator, describeNetworkError } from '@/lib/providers';
import { sharingStatus, startSharingWords, syncSharedWords } from '@/lib/shared-words';
import { speak } from '@/lib/speech';
import { syncServerRules } from '@/lib/server-rules';
import { getSecrets, getSettings, sealStoredSecrets, updateSecrets, updateSettings, watchSettings } from '@/lib/settings';
import { originPattern } from '@/lib/permissions';
import { spokenLanguageFor } from '@/lib/spoken-language';
import { findDirectVideo, isYouTube, startByItself, startTranscribing, TAB_CAPTURE, usesLookAhead, WHICH_VIDEO, youTubeVideo } from '@/lib/transcribe';
import { syncVideoSites, watchVideoSites } from '@/lib/video-sites';
import { translatorStatus } from '@/lib/translation-models';
import { changeWords } from '@/lib/vocab-store';

export default defineBackground(() => {
  // Asked where the listening is done, since the browser may restart this worker meanwhile.
  const listeningTab = () => askOffscreen<number | null>({ type: 'asr-status' });
  /** Any tab without `tabId`. Not one that is still on `video`. */
  const stopListening = (tabId?: number, video?: string | null) => void askOffscreen({ type: 'asr-stop', tabId, video }).catch(() => {});
  const companion = new CompanionSpeechModel();
  const dictionary = new WiktionaryDictionary();
  // Best effort: the browser may stop this worker when idle, which clears the cache.
  const cache = new LruCache<string, Promise<unknown>>(1000);

  /** `characters`: how much text the answer costs, where a page's own subtitles are sent without a click. */
  function cached<T>(key: string, load: () => Promise<T>, characters?: number): Promise<T> {
    const hit = cache.get(key) as Promise<T> | undefined;
    if (hit) return hit;
    if (characters !== undefined) spend(characters);
    const pending = load().catch((error: unknown) => {
      cache.delete(key); // don't cache failures
      throw describeNetworkError(error);
    });
    cache.set(key, pending);
    return pending;
  }

  void sealStoredSecrets();
  void getSettings().then(syncServerRules);
  watchSettings((settings) => {
    void syncServerRules(settings);
    if (!settings.enabled) stopListening();
  });

  // Sites where subtitles for any video start on their own. Also re-checked when the
  // browser starts, and when the viewer grants or revokes a site in the browser's own settings.
  void syncVideoSites();
  watchVideoSites(() => void syncVideoSites());
  browser.runtime.onStartup.addListener(() => void syncVideoSites());
  browser.permissions.onAdded.addListener(() => void syncVideoSites());
  browser.permissions.onRemoved.addListener(() => void syncVideoSites());

  startSharingWords();

  // New files from the desktop app. Only when the browser starts, since a reload takes Glossa off open
  // pages; during the day the popup offers it. The first call notes which files are running.
  void updateWaiting();
  browser.runtime.onStartup.addListener(async () => {
    if (await updateWaiting()) await applyUpdate();
  });

  browser.runtime.onInstalled.addListener(async ({ reason }) => {
    if (reason !== 'install') return;
    // Persist defaults (e.g. the detected native language), then let the user review them.
    await updateSettings(await getSettings());
    await browser.runtime.openOptionsPage();
  });

  async function asrStart({ tabId, streamId, src, fromTab, language, pack, phrases }: MessageMap['asrStart']['request'], address?: string): Promise<null> {
    let notice: string | undefined;
    // Audio goes to the companion if it answers (tab audio only if it has a live engine); otherwise to the pack.
    if ((await getSettings()).companion) {
      try {
        const { live } = await companion.ping();
        if (streamId && !live) throw new Error('No live engine.');
        pack = COMPANION_HOST;
      } catch {
        if (!pack) throw new Error('The desktop companion can’t take this audio and no speech pack is installed. Install one in Settings → Videos without subtitles.');
        notice = 'The desktop companion can’t take this audio, so the speech pack is used. Loading it…';
      }
    }
    const tab = await browser.tabs.get(tabId).catch(() => undefined);
    // These requests carry the normal windows' cookies, so never for a private window.
    const cookies = !!src && !!tab?.url && !tab.incognito && new URL(src).origin === new URL(tab.url).origin;
    await askOffscreen({ type: 'asr-start', tabId, streamId, src, cookies, fromTab, language, pack, notice, phrases, video: youTubeVideo(address ?? tab?.url) });
    return null;
  }

  handleMessages({
    async translate(request) {
      const settings = await getSettings();
      // AI models and DeepL also read the surrounding lines, so the same word can translate differently.
      const usesContext = settings.translator === 'ai' || settings.translator === 'deepl';
      const context = usesContext ? `|${JSON.stringify([request.sentence ?? '', request.context ?? null])}` : '';
      const aiModel = settings.ai.provider === 'on-device' ? settings.ai.onDeviceModel : settings.ai.model;
      const key = `t|${settings.translator}|${settings.ai.provider}:${aiModel}|${request.from}>${request.to}|${request.text}${context}`;
      return cached(key, async () => (await createTranslator()).translate(request), request.text.length);
    },

    async translateLines(request) {
      const [model, settings] = await Promise.all([createChatModel(), getSettings()]);
      if (!model) throw new Error('Choose an AI provider in Glossa’s settings to translate with AI.');
      const aiModel = settings.ai.provider === 'on-device' ? settings.ai.onDeviceModel : settings.ai.model;
      return cached(`tl|${settings.ai.provider}:${aiModel}|${JSON.stringify(request)}`, () => new LlmTranslator(model).translateLines(request), request.lines.join('').length);
    },

    lookup({ word, lang, to }) {
      // A failed fetch is a TypeError; Wiktionary has no URL in settings, so the generic advice doesn't fit.
      const load = () =>
        dictionary.lookup(word, lang, to).catch((error: unknown) => {
          throw error instanceof TypeError ? new Error('Glossa couldn’t reach Wiktionary. Check your connection.') : error;
        });
      return cached(`d|${lang}>${to}|${word}`, load);
    },

    // On request only: it sends the word to the viewer's AI model, for what Wiktionary lacks.
    async lookupAi({ word, lang }) {
      const [model, settings] = await Promise.all([createChatModel(), getSettings()]);
      if (!model) throw new Error('Choose an AI provider in Glossa’s settings.');
      const key = `da|${model.name}|${settings.nativeLanguage}|${lang}|${word}`;
      return cached(key, () => new LlmDictionary(model).lookup(word, lang, settings.nativeLanguage), word.length);
    },

    async askVideo(request) {
      const [model, settings] = await Promise.all([createChatModel(), getSettings()]);
      if (!model) throw new Error('Choose an AI model in Glossa’s settings to ask questions.');
      const asked = { ...request, answerIn: settings.nativeLanguage };
      return askVideo(model, asked, answerRoom(settings.ai)).catch((error: unknown) => Promise.reject(describeNetworkError(error)));
    },
    async explain(request) {
      const model = await createChatModel();
      if (!model) throw new Error('Choose an AI provider in Glossa’s settings to get explanations.');
      const key = `e|${model.name}|${JSON.stringify(request)}`;
      return cached(key, () => new LlmExplainer(model).explain(request), JSON.stringify(request).length);
    },

    async gloss(request) {
      const [model, settings] = await Promise.all([createChatModel(), getSettings()]);
      if (!model) throw new Error('Choose an AI provider in Glossa’s settings.');
      const aiModel = settings.ai.provider === 'on-device' ? settings.ai.onDeviceModel : settings.ai.model;
      const key = `g|${settings.ai.provider}:${aiModel}|${request.from}>${request.to}|${JSON.stringify([request.before ?? '', request.chunks])}`;
      return cached(key, () => new LlmGlosser(model).gloss(request), request.chunks.join('').length);
    },

    async testAi() {
      const [model, settings] = await Promise.all([createChatModel(), getSettings()]);
      if (!model) throw new Error('No AI provider selected.');
      return new LlmExplainer(model)
        .explain({
          kind: 'word',
          word: 'amigos',
          sentence: '¡Hola, amigos!',
          lang: 'es',
          explainIn: settings.nativeLanguage,
        })
        .catch((error: unknown) => Promise.reject(describeNetworkError(error)));
    },

    async aiModels({ baseUrl, apiKey }) {
      try {
        // The address may not be saved yet.
        const settings = await getSettings();
        await syncServerRules({ ...settings, ai: { ...settings.ai, provider: 'openai-compatible', baseUrl } });
        return { state: 'found', names: await listOpenAIModels({ baseUrl, apiKey }) };
      } catch (error) {
        return { state: 'failed', status: error instanceof ProviderError ? error.status : undefined };
      }
    },

    async testTranslator() {
      const settings = await getSettings();
      const translator = await createTranslator();
      return translator
        .translate({ text: 'Where is the library?', from: 'en', to: settings.nativeLanguage })
        .catch((error: unknown) => Promise.reject(describeNetworkError(error)));
    },

    async changeWords(change) {
      await changeWords(change);
      void syncSharedWords();
      return null;
    },
    getSecrets,
    updateSecrets: async (patch) => (await updateSecrets(patch), null),
    async syncWords() {
      await syncSharedWords();
      return sharingStatus();
    },

    // Firefox only. The check lets the build leave the list of models out of Chrome's worker.
    translatorStatus: async ({ from, to }) =>
      import.meta.env.FIREFOX ? translatorStatus(from, to) : { availability: 'unavailable', missingBytes: 0 },
    async translatorTranslate(request) {
      if (!import.meta.env.FIREFOX) throw new Error('Glossa’s own translator needs Firefox.');
      return cached(`l|${request.from}>${request.to}|${JSON.stringify([request.text, request.sentence])}`, () => translateLocally(request), request.text.length);
    },

    async font({ name }) {
      // Only the names from the type: the message comes from a web page's process.
      if (name !== 'commissioner' && name !== 'literata') throw new Error('Unknown typeface.');
      const bytes = new Uint8Array(await (await fetch(browser.runtime.getURL(`/fonts/${name}.woff2`))).arrayBuffer());
      let text = '';
      for (const byte of bytes) text += String.fromCharCode(byte);
      return btoa(text);
    },

    async openOptions({ page }) {
      if (page) await browser.tabs.create({ url: `${browser.runtime.getURL('/options.html')}#${page}` });
      else await browser.runtime.openOptionsPage();
      return null;
    },

    onDeviceStatus: ({ model }) => askOffscreen({ type: 'status', model }),
    onDeviceDownload: ({ model }) => askOffscreen({ type: 'download', model }),
    onDeviceDelete: ({ model }) => askOffscreen({ type: 'delete', model }),

    // Pinyin's dictionary is bundled and small enough for this worker; Japanese needs kuromoji in the offscreen document.
    pictureReady: () => isPackInstalled(PICTURE_READER),
    async readPicture({ image, all }) {
      // The reader opens what it's given like an address, so nothing but a picture.
      if (!image.startsWith('data:image/png;base64,')) throw new Error('Not a picture.');
      return askOffscreen({ type: 'read-picture', image, all });
    },
    readings: async ({ text, lang }) =>
      baseLanguage(lang) === 'zh' ? chineseReadings(text) : cached(`r|${text}`, () => askOffscreen({ type: 'readings', text })),

    keepVoice: async () => null,

    async speak({ text: whole, lang, slow }) {
      // A line is far shorter; more would go on talking after its tab is closed.
      const text = whole.slice(0, 1000);
      // Firefox: this is a page, with the system's voices.
      if (import.meta.env.FIREFOX && (await speak(text, lang, slow))) return { spoken: true, pack: false };
      const pieces = packVoiceInput(text, lang);
      if (!pieces?.length) return { spoken: false, pack: false };
      if (!(await isPackInstalled(VOICE_PACK))) return { spoken: false, pack: true };
      await askOffscreen({ type: 'speak', pieces, slow });
      return { spoken: true, pack: false, offline: true };
    },

    asrStart: (request) => asrStart(request),
    async asrAuto({ language, title, url }, tabId) {
      const settings = await getSettings();
      if (!settings.enabled || !settings.autoTranscribe || tabId === undefined) return 'off';
      // Not away from a video that's still playing in another tab.
      const other = await listeningTab();
      if (other !== null && other !== tabId && (await browser.tabs.get(other).catch(() => null))?.audible) return 'busy';
      const spoken = language ?? (await spokenLanguageFor('https://www.youtube.com/', settings));
      // Without a click on Glossa in the tab, the browser doesn't tell `asrStart` its address.
      const start = (request: MessageMap['asrStart']['request']) => asrStart(request, url);
      return (await startByItself({ tabId, title }, settings, spoken, start)) ? 'started' : 'no-speech-pack';
    },
    async asrHold({ hold }, tabId) {
      await askOffscreen({ type: 'asr-hold', hold, tabId });
      return null;
    },
    async asrStop(_, tabId) {
      await askOffscreen({ type: 'asr-stop', tabId });
      return null;
    },
    companionPing: () => companion.ping(),
    // Native messaging is only open to extension pages and this worker, not the offscreen document.
    companionTranscribe: ({ pcm, language }) => companion.transcribe(decodePcm(pcm), { language }),
    asrStatus: async () => ({ tabId: await listeningTab() }),
    async reopenTab({ tabId }) {
      // A copy first, so that closing the only tab doesn't close the window.
      await browser.tabs.duplicate(tabId);
      await browser.tabs.remove(tabId);
      return null;
    },
  }, async () => (await getConsent()) === 'agreed');

  // The shortcut starts or stops transcribing the current tab, like the popup's button.
  browser.commands?.onCommand.addListener(async (command, tab) => {
    if (command !== 'transcribe' || tab?.id === undefined) return;
    if ((await getConsent()) !== 'agreed') return void browser.runtime.openOptionsPage();
    if ((await listeningTab()) === tab.id) return stopListening();
    const settings = await getSettings();
    // A video file is read ahead only if its server was granted before (from the popup); a shortcut can't ask.
    let directSrc = settings.lookAhead ? await findDirectVideo(tab) : null;
    const server = directSrc && originPattern(directSrc);
    if (server && !(await browser.permissions.contains({ origins: [server] }))) directSrc = null;
    // Without the audio permission, which YouTube doesn't need, the popup asks for it (a shortcut can't).
    const language = await spokenLanguageFor(tab.url, settings);
    const ahead = usesLookAhead(tab, settings, directSrc) && (settings.companion || !!(await installedSpeechPack(language)));
    if (!ahead && !isYouTube(tab.url) && !(await browser.permissions.contains(TAB_CAPTURE))) return void browser.action.openPopup().catch(() => {});
    const tabId = tab.id;
    startTranscribing(tab, settings, language, asrStart, directSrc).catch((error: unknown) => {
      const event = { kind: 'error', message: error instanceof Error ? error.message : String(error) } as const;
      void browser.tabs.sendMessage(tabId, { glossaAsr: true, tabId, event } satisfies AsrEnvelope).catch(() => {});
    });
  });

  // The stream follows the tab to its next page, so stop listening when the tab leaves the video.
  // YouTube rewrites a video's address while it plays, e.g. just after a click on it.
  browser.tabs.onUpdated.addListener(async (tabId, change, tab) => {
    if (change.url) return stopListening(tabId, youTubeVideo(change.url));
    // The browser names no address where Glossa wasn't clicked and has no access. Glossa answers only on YouTube then.
    if (!change.status || tab.url || (await listeningTab()) !== tabId) return;
    stopListening(tabId, await browser.tabs.sendMessage(tabId, WHICH_VIDEO, { frameId: 0 }).catch(() => null));
  });
  browser.tabs.onRemoved.addListener((tabId) => stopListening(tabId));
  watchConsent((now) => {
    if (now !== 'agreed') stopListening();
  });

  // Live tab audio from the offscreen document, which can't use native messaging: the first message
  // names the language, the rest carry audio. Closing the port ends the stream.
  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== COMPANION_STREAM || port.sender?.id !== browser.runtime.id || fromWebPage(port.sender)) return;
    let stream: ReturnType<CompanionSpeechModel['stream']> | null = null;
    port.onMessage.addListener((message: CompanionStreamMessage) => {
      if ('language' in message) stream ??= companion.stream(message.language, (reply) => port.postMessage(reply));
      else stream?.push(message.pcm);
    });
    port.onDisconnect.addListener(() => stream?.stop());
  });

  // Recognised lines belong to the tab that was listened to.
  const passToTab = (message: AsrEnvelope) => {
    const { event } = message;
    const safe = event.kind === 'error' ? { ...message, event: { ...event, message: withoutFolders(event.message) } } : message;
    void browser.tabs.sendMessage(message.tabId, safe).catch(() => {});
  };
  if (import.meta.env.FIREFOX) onSpeech(passToTab);
  browser.runtime.onMessage.addListener((message: unknown, sender) => {
    if (sender.id !== browser.runtime.id) return;
    // Chrome's offscreen document hears the tab itself, and sends the lines here.
    if (import.meta.env.FIREFOX) hearTab(message, sender.tab?.id);
    else if (isAsrEnvelope(message) && !fromWebPage(sender)) passToTab(message);
  });
});
