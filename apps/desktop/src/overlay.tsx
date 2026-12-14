import { render } from 'preact';
import { Overlay } from '@/components/overlay/Overlay';
import '@/components/overlay/style.css';
import { initialState } from '@/components/overlay/state';
import { getSettings } from '@/lib/settings';
import { createStore } from '@/lib/store';
import { ContentScriptContext } from '#imports';
import { startBackground } from './background';
import { startClickThrough } from './click-through';
import { DesktopController } from './controller';
import { MpvClient } from './mpv';
import { connectMpv, followProcess, mpvPath, onMpvClosed, onMpvLine, routeFetchThroughApp, sendToMpv } from './native';
import './overlay.css';

/** How often Glossa looks for mpv while it isn't connected. */
const RETRY_MS = 1500;

async function main(): Promise<void> {
  routeFetchThroughApp();
  startBackground();

  const ctx = new ContentScriptContext();
  const store = createStore(initialState(await getSettings()));
  const controller = new DesktopController(ctx, store);
  render(<Overlay store={store} controller={controller} />, document.getElementById('root')!);
  controller.start();

  startClickThrough({
    onMove: () => controller.pointerMoved(),
    onLeave: () => {
      if (store.get().hovering) controller.hoverEnd();
    },
  });

  let client: MpvClient | null = null;
  await onMpvLine((line) => client?.receive(line));
  await onMpvClosed(() => {
    client?.close();
    client = null;
    controller.detach(waitingMessage());
    void followProcess(null);
    setTimeout(() => void connect(), RETRY_MS);
  });

  const waitingMessage = () => `Waiting for mpv at ${mpvPath()}. Start it with --input-ipc-server=${mpvPath()}`;

  const connect = async () => {
    if (client) return;
    try {
      await connectMpv(mpvPath());
    } catch {
      store.set({ status: 'error', error: waitingMessage() });
      setTimeout(() => void connect(), RETRY_MS);
      return;
    }
    client = new MpvClient({ send: sendToMpv });
    controller.attach(client);
    const pid = await client.get('pid').catch(() => null);
    if (typeof pid === 'number') void followProcess(pid);
  };
  void connect();

  // The settings window changed mpv's address.
  window.addEventListener('storage', (event) => {
    if (event.key === 'glossa-desktop:mpvPath' && !client) void connect();
  });
}

void main();
