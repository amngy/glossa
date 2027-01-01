import { errorMessage } from '@glossa/core';
import { render } from 'preact';
import { Overlay } from '@/components/overlay/Overlay';
import '@/components/overlay/style.css';
import { initialState } from '@/components/overlay/state';
import type { AsrEnvelope, AsrEvent } from '@/lib/asr';
import { getSettings, updateSettings } from '@/lib/settings';
import { createStore } from '@/lib/store';
import { browser, ContentScriptContext } from '#imports';
import { startBackground } from './background';
import { startClickThrough } from './click-through';
import { DesktopController } from './controller';
import { prepareGemma } from './gemma';
import { LineHistory } from './history';
import { startKeyboardLookup } from './keyboard';
import {
  followMedia,
  getPrefs,
  onAsr,
  onHistoryAsked,
  onHistoryClear,
  onScreen,
  onToggleListening,
  routeFetchThroughApp,
  sendHistory,
  speechStatus,
  startListening,
  stopListening,
  updatePrefs,
  useScreen,
} from './native';
import './overlay.css';
import { followSharedWords } from './shared-words';
import { provideTranslator } from './translator';
import { openSettingsWindow } from './windows';

async function main(): Promise<void> {
  routeFetchThroughApp();
  provideTranslator();
  startBackground();
  followSharedWords();
  await useScreen(getPrefs().screen);
  await onScreen((screen) => updatePrefs({ screen }));

  const ctx = new ContentScriptContext();
  const store = createStore(initialState(await getSettings()));
  // The same message the extension's background worker sends a tab.
  const show = (event: AsrEvent) => void browser.runtime.sendMessage({ glossaAsr: true, tabId: 0, event } satisfies AsrEnvelope);
  const media = await followMedia(() => controller.mediaChanged());
  const controller: DesktopController = new DesktopController(ctx, store, { media, show });
  render(<Overlay store={store} controller={controller} />, document.getElementById('root')!);
  controller.start();

  const history = new LineHistory();
  store.subscribe(() => {
    const { track, lineTranslations } = store.get();
    const change = history.update(track, lineTranslations);
    if (change) void sendHistory(change);
  });
  await onHistoryAsked(() => void sendHistory(history.snapshot()));
  await onHistoryClear(() => {
    controller.clearLines();
    history.clear();
    void sendHistory(history.snapshot());
  });

  await startClickThrough({
    onChange: (listener) => void store.subscribe(listener),
    onMove: (x, y) => controller.pointerMoved(x, y),
    onLeave: () => {
      if (store.get().hovering) controller.hoverEnd();
    },
  });

  await startKeyboardLookup(store, controller);

  await onAsr((event) => {
    controller.receive(event);
    // After the speech models, so that those get the graphics card first.
    if (event.kind === 'listening') {
      void getSettings()
        .then(prepareGemma)
        .then(async (message) => message && (await speechStatus()).listening && controller.receive({ kind: 'loading', message }));
    }
  });
  /** Starts listening, or opens Settings if something is still missing for it. */
  const start = async () => {
    const [{ ready }, { spokenLanguage }] = await Promise.all([speechStatus(), getSettings()]);
    if (!ready || !spokenLanguage) return openSettingsWindow();
    await startListening();
  };
  const failed = (error: unknown) => controller.receive({ kind: 'error', message: errorMessage(error) });
  await onToggleListening(async () => {
    try {
      if ((await speechStatus()).listening) await stopListening();
      else await start();
    } catch (error) {
      failed(error);
    }
  });

  const [{ ready, demo }, settings] = await Promise.all([speechStatus(), getSettings()]);
  let { spokenLanguage } = settings;
  if (demo && !spokenLanguage) ({ spokenLanguage } = await updateSettings({ spokenLanguage: 'ja' }));
  if (getPrefs().autoStart || !ready || !spokenLanguage) await start().catch(failed);
}

void main();
