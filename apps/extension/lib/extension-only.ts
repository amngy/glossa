import type { MessageHandlers } from './messages';

type ExtensionOnly =
  | 'font' | 'translatorStatus' | 'translatorTranslate'
  | 'onDeviceStatus' | 'onDeviceDownload' | 'onDeviceDelete' | 'appGemma'
  | 'pictureReady' | 'readPicture' | 'keepVoice'
  | 'asrStart' | 'asrAuto' | 'asrHold' | 'asrLanguage' | 'asrStop' | 'asrStatus' | 'reopenTab';

/**
 * The desktop app's and the web player's answers to requests that only make sense in a browser extension: those about
 * tabs, its packs and its offscreen page. `message` is for the ones that have no harmless answer.
 */
export function extensionOnly(message: string): Pick<MessageHandlers, ExtensionOnly> {
  const unavailable = () => Promise.reject(new Error(message));
  return {
    font: unavailable,
    translatorStatus: unavailable,
    translatorTranslate: unavailable,
    onDeviceStatus: unavailable,
    onDeviceDownload: unavailable,
    onDeviceDelete: unavailable,
    appGemma: unavailable,
    // Reading the picture needs the video's frames; only the extension has them so far.
    pictureReady: async () => false,
    readPicture: async () => [],
    keepVoice: async () => null,
    asrStart: unavailable,
    asrAuto: async () => 'off',
    asrHold: async () => null,
    asrLanguage: async () => null,
    asrStop: async () => null,
    asrStatus: async () => ({ tabId: null }),
    reopenTab: async () => null,
  };
}
