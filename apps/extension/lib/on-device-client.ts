import { browser, type Browser } from '#imports';
import type { ChatModel } from '@glossa/core';
import type { AsrEnvelope } from './asr';
import type { OffscreenEnvelope, OffscreenMessage, OffscreenReply } from './on-device';
import { runOnDevice } from './on-device-host';
import { findOnDeviceModel } from './on-device-models';

/** Background side of what runs in Chrome's offscreen document (lib/on-device-host.ts), or right here in Firefox. */

const OFFSCREEN_PATH = '/offscreen.html';
let creating: Promise<void> | undefined;

async function isOpen(): Promise<boolean> {
  const contexts = await browser.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT' as Browser.runtime.ContextType],
    documentUrls: [browser.runtime.getURL(OFFSCREEN_PATH)],
  });
  return contexts.length > 0;
}

async function ensureOffscreen(): Promise<void> {
  if (!browser.offscreen) throw new Error('Glossa’s on-device model needs Chrome or Edge for now.');
  if (await isOpen()) return;
  creating ??= browser.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      // USER_MEDIA: listens to a tab's audio for speech recognition, only when the viewer starts it.
      reasons: ['WORKERS', 'USER_MEDIA', 'AUDIO_PLAYBACK'] as Browser.offscreen.Reason[],
      justification: 'Runs Glossa’s on-device models in workers, and listens to a tab’s audio for speech recognition when asked. Reads words aloud with the offline voice.',
    })
    .finally(() => {
      creating = undefined;
    });
  await creating;
}

async function send(request: OffscreenMessage): Promise<OffscreenReply | undefined> {
  // Right after it's created, the document may still be loading its script and not listening yet.
  for (let attempt = 0; ; attempt++) {
    try {
      return (await browser.runtime.sendMessage({ glossaOffscreen: true, request } satisfies OffscreenEnvelope)) as
        | OffscreenReply
        | undefined;
    } catch (error) {
      if (attempt >= 20 || !String(error).includes('Receiving end does not exist')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

/** Firefox: what speech recognition has to say goes here, as a message of the background's own wouldn't reach it. */
let tell: (message: AsrEnvelope) => void = () => {};
export const onSpeech = (listener: typeof tell): void => void (tell = listener);

/** If the document isn't open, nothing is listening. */
const NOTHING_TO_DO: ReadonlySet<OffscreenMessage['type']> = new Set<OffscreenMessage['type']>(['asr-stop', 'asr-hold', 'asr-status']);

export async function askOffscreen<T>(request: OffscreenMessage): Promise<T> {
  // Firefox's background is a page already.
  if (import.meta.env.FIREFOX) return (await runOnDevice(request, tell)) as T;
  if (NOTHING_TO_DO.has(request.type) && !creating && !(await isOpen())) return null as T;
  await ensureOffscreen();
  const reply = await send(request);
  if (!reply) throw new Error('Glossa’s on-device model didn’t respond. Try again.');
  if (!reply.ok) throw new Error(reply.error);
  return reply.data as T;
}

export class OnDeviceChatModel implements ChatModel {
  readonly name: string;

  constructor(private readonly model: string) {
    this.name = `${findOnDeviceModel(model).name} on this device`;
  }

  complete(system: string, prompt: string): Promise<string> {
    return askOffscreen<string>({ type: 'complete', model: this.model, system, prompt });
  }
}
