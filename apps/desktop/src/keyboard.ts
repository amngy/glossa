import type { OverlayState } from '@/components/overlay/state';
import type { Store } from '@/lib/store';
import type { DesktopController } from './controller';
import { getPrefs, giveKeyboardBack, onLookupKey, reserveShortcut } from './native';

/** The window can lose the keyboard for a moment while it gets it. */
const BLUR_MS = 150;

/**
 * Looking up words with the keyboard, which belongs to another app: a shortcut brings it to the overlay
 * (src-tauri/src/keyboard.rs), where picking a word works as in the browser, and it goes back when that ends.
 * The shortcut is only reserved while there are lines, so that other apps can use it the rest of the time.
 */
export async function startKeyboardLookup(store: Store<OverlayState>, controller: DesktopController): Promise<void> {
  let reserved: string | null = null;
  const reserve = () => {
    const { settings, active, track, live } = store.get();
    const lines = settings.enabled && active && (!!live || !!track?.cues.length);
    const wanted = (lines && getPrefs().lookupShortcut) || null;
    if (wanted === reserved) return;
    reserved = wanted;
    // Settings say so if another app has it.
    reserveShortcut(wanted).catch((error: unknown) => console.warn('Shortcut not available:', error));
  };

  let holding = false;
  const giveBack = () => {
    if (!holding) return;
    holding = false;
    void giveKeyboardBack();
  };
  await onLookupKey(async () => {
    holding = true;
    await controller.toggleLookup();
    if (!store.get().picking) giveBack();
  });

  let picking = false;
  store.subscribe(() => {
    reserve();
    const now = !!store.get().picking;
    if (picking && !now) giveBack();
    picking = now;
  });
  // The settings window changed the shortcut.
  window.addEventListener('storage', reserve);
  // The viewer went to another window.
  window.addEventListener('blur', () => {
    setTimeout(() => {
      if (!document.hasFocus()) controller.stopPicking();
    }, BLUR_MS);
  });
  reserve();
}
