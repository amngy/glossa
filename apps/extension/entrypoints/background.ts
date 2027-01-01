import { browser, defineBackground } from '#imports';
import { baseLanguage, BrowserLanguageModel, chineseReadings, COMMON_LANGUAGES, DeepLTranslator, errorMessage, LlmTranslator, packVoiceInput, toBase64 } from '@glossa/core';
import { createAi } from '@/lib/ai';
import { AppGemma } from '@/lib/app-gemma';
import { spend } from '@/lib/budget';
import { applyUpdate, updateWaiting } from '@/lib/app-update';
import { isAsrEnvelope, type AsrEnvelope } from '@/lib/asr';
import { getConsent, watchConsent } from '@/lib/consent';
import { fromWebPage, handleMessages, withoutFolders, type MessageMap } from '@/lib/messages';
import { hearTab } from '@/lib/on-device-host';
import { askOffscreen, OnDeviceChatModel, onSpeech } from '@/lib/on-device-client';
import { installedSpeechPack, isPackInstalled, PICTURE_READER, VOICE_PACK } from '@/lib/packs';
import { translateLocally } from '@/lib/local-translator-host';
import { sharingStatus, startSharingWords, syncSharedWords } from '@/lib/shared-words';
import { speak } from '@/lib/speech';
import { syncServerRules } from '@/lib/server-rules';
import { setupPending } from '@/lib/setup-state';
import { getSecrets, getSettings, hasStoredSettings, sealStoredSecrets, updateSecrets, updateSettings, watchSettings } from '@/lib/settings';
import { appProgram } from '@/lib/native-app';
import { originPattern } from '@/lib/permissions';
import { likelySpokenLanguage, spokenLanguageFor } from '@/lib/spoken-language';
import { captionLanguage, findDirectVideo, findsLanguage, isYouTube, startByItself, startTranscribing, TAB_CAPTURE, usesLookAhead, WHICH_VIDEO, youTubeVideo } from '@/lib/transcribe';
import { syncVideoSites, watchVideoSites } from '@/lib/video-sites';
import { translatorStatus } from '@/lib/translation-models';
import { changeWords } from '@/lib/vocab-store';

export default defineBackground(() => {
  // Asked where the listening is done, since the browser may restart this worker meanwhile.
  const listeningTab = () => askOffscreen<number | null>({ type: 'asr-status' });
  /** Any tab without `tabId`. Not one that is still on `video`. */
  const stopListening = (tabId?: number, video?: string | null) => void askOffscreen({ type: 'asr-stop', tabId, video }).catch(() => {});
  /** Kept for the worker's lifetime: it reuses sessions between requests. */
  const builtInModel = new BrowserLanguageModel();
  const appGemma = new AppGemma(appProgram);
  const ai = createAi({
    builtInModel: () => builtInModel,
    onDeviceModel: (id) => new OnDeviceChatModel(id),
    appModel: appGemma.model,
    quickAppModel: appGemma.quickForLines,
    translator: (settings, request) =>
      request.standIn && settings.translator === 'ai' && settings.ai.provider === 'app'
        ? appGemma.quick(!!request.sentence).then((model) => new LlmTranslator(model))
        : undefined,
    deepl: (apiKey) => new DeepLTranslator(apiKey),
    // The browser's own network errors say nothing about what to do.
    isUnreachable: (error) => error instanceof TypeError && /fetch|network/i.test(error.message),
    unreachableAdvice: 'Glossa couldn’t reach the server. Check the URL in settings and that the server is running, then save settings again to grant access.',
    spend,
  });

  void sealStoredSecrets();
  void getSettings().then(syncServerRules);
  watchSettings((settings) => {
    void syncServerRules(settings);
    if (!settings.enabled) stopListening();
    // Gives its memory back.
    if (!settings.enabled || settings.ai.provider !== 'app') appGemma.close();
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
    // Not where settings are there already: Firefox reports a temporary add-on as new each time it's loaded again.
    const fresh = !(await hasStoredSettings());
    // Persist defaults (e.g. the detected native language), then let the settings page lead through the setup.
    await updateSettings(await getSettings());
    if (fresh) await setupPending.setValue(true);
    await browser.runtime.openOptionsPage();
  });

  async function asrStart({ tabId, source, language, pack, unwanted }: MessageMap['asrStart']['request'], address?: string): Promise<null> {
    const tab = await browser.tabs.get(tabId).catch(() => undefined);
    if (source.from === 'file') {
      // These requests carry the normal windows' cookies, so never for a private window.
      source = { ...source, cookies: !!tab?.url && !tab.incognito && new URL(source.src).origin === new URL(tab.url).origin };
    }
    await askOffscreen({ type: 'asr-start', tabId, source, language, pack, unwanted, video: youTubeVideo(address ?? tab?.url) });
    return null;
  }

  handleMessages({
    ...ai.handlers,
    async aiModels(request) {
      // The address may not be saved yet.
      const settings = await getSettings();
      await syncServerRules({ ...settings, ai: { ...settings.ai, provider: 'openai-compatible', baseUrl: request.baseUrl } }).catch(() => {});
      return ai.handlers.aiModels(request);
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
      return ai.cached(`l|${request.from}>${request.to}|${JSON.stringify([request.text, request.sentence])}`, () => translateLocally(request), request.text.length);
    },

    async font({ name }) {
      // Only the names from the type: the message comes from a web page's process.
      if (name !== 'commissioner' && name !== 'literata') throw new Error('Unknown typeface.');
      return toBase64(new Uint8Array(await (await fetch(browser.runtime.getURL(`/fonts/${name}.woff2`))).arrayBuffer()));
    },

    async openOptions({ page }) {
      if (page) await browser.tabs.create({ url: `${browser.runtime.getURL('/options.html')}#${page}` });
      else await browser.runtime.openOptionsPage();
      return null;
    },

    onDeviceStatus: ({ model }) => askOffscreen({ type: 'status', model }),
    onDeviceDownload: ({ model }) => askOffscreen({ type: 'download', model }),
    onDeviceDelete: ({ model }) => askOffscreen({ type: 'delete', model }),

    appGemma: () => appGemma.status(),

    // Pinyin's dictionary is bundled and small enough for this worker; Japanese needs kuromoji in the offscreen document.
    pictureReady: () => isPackInstalled(PICTURE_READER),
    async readPicture({ image, all }) {
      // The reader opens what it's given like an address, so nothing but a picture.
      if (!image.startsWith('data:image/png;base64,')) throw new Error('Not a picture.');
      return askOffscreen({ type: 'read-picture', image, all });
    },
    readings: async ({ text, lang }) =>
      baseLanguage(lang) === 'zh' ? chineseReadings(text) : ai.cached(`r|${text}`, () => askOffscreen({ type: 'readings', text })),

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
    async asrAuto({ language, url }, tabId) {
      const settings = await getSettings();
      if (!settings.enabled || !settings.autoTranscribe || tabId === undefined) return 'off';
      // Not away from a video that's still playing in another tab.
      const other = await listeningTab();
      if (other !== null && other !== tabId && (await browser.tabs.get(other).catch(() => null))?.audible) return 'busy';
      const site = 'https://www.youtube.com/';
      const picked = language ?? (await spokenLanguageFor(site, settings));
      const spoken = picked || (await findsLanguage(settings)) ? picked : await likelySpokenLanguage(site, settings);
      // Without a click on Glossa in the tab, the browser doesn't tell `asrStart` its address.
      const start = (request: MessageMap['asrStart']['request']) => asrStart(request, url);
      return (await startByItself(tabId, settings, spoken, start)) ? 'started' : 'no-speech-pack';
    },
    async asrHold({ hold }, tabId) {
      await askOffscreen({ type: 'asr-hold', hold, tabId });
      return null;
    },
    async asrLanguage({ language }, tabId) {
      if (!(COMMON_LANGUAGES as readonly string[]).includes(language)) throw new Error('Unknown language.');
      await askOffscreen({ type: 'asr-language', tabId, language });
      return null;
    },
    async asrStop(_, tabId) {
      await askOffscreen({ type: 'asr-stop', tabId });
      return null;
    },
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
    const finds = await findsLanguage(settings);
    // The popup asks for the language, or offers the download that finds it.
    if (!language && !finds && !(await captionLanguage(tab))) return void browser.action.openPopup().catch(() => {});
    const ahead = usesLookAhead(tab, settings, directSrc) && (language ? !!(await installedSpeechPack(language)) : finds);
    if (!ahead && !isYouTube(tab.url) && !(await browser.permissions.contains(TAB_CAPTURE))) return void browser.action.openPopup().catch(() => {});
    const tabId = tab.id;
    startTranscribing(tab, settings, language, asrStart, directSrc).catch((error: unknown) => {
      const event = { kind: 'error', message: errorMessage(error) } as const;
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
    if (now === 'agreed') return;
    stopListening();
    appGemma.close();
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
