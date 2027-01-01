import { errorMessage } from '@glossa/core';
import { browser } from '#imports';
import type { AsrEnvelope } from '@/lib/asr';
import { fromWebPage } from '@/lib/messages';
import { isOffscreenEnvelope, type OffscreenReply } from '@/lib/on-device';
import { hearTab, runOnDevice } from '@/lib/on-device-host';

/** Chrome's page for what the background's service worker can't run (lib/on-device-host.ts). */

const tellBackground = (message: AsrEnvelope) => void browser.runtime.sendMessage(message).catch(() => {});

browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (sender.id !== browser.runtime.id) return;
  hearTab(message, sender.tab?.id);
  if (!isOffscreenEnvelope(message) || fromWebPage(sender)) return;
  runOnDevice(message.request, tellBackground).then(
    (data) => sendResponse({ ok: true, data } satisfies OffscreenReply),
    (error: unknown) => sendResponse({ ok: false, error: errorMessage(error) } satisfies OffscreenReply),
  );
  return true;
});
