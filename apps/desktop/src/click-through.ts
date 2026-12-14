import { cursorPosition, getCurrentWindow } from '@tauri-apps/api/window';

/** How often the mouse is checked. Fast enough that the subtitles take the click the moment it's over them. */
const POLL_MS = 40;
/** Hiding and showing the window (while the player is minimized) resets it on Linux, so it's set again this often. */
const REAPPLY_MS = 1000;

/**
 * The overlay window lets the mouse through to the player, except over Glossa's own parts (the subtitles,
 * the toolbar, a word card). A window that ignores the mouse gets no mouse events, so the cursor's
 * position is polled and the window switches whenever the cursor crosses into or out of those parts.
 */
export function startClickThrough(handlers: { onMove(): void; onLeave(): void }): void {
  const window_ = getCurrentWindow();
  let interactive: boolean | null = null;
  let appliedAt = 0;
  let last = '';

  const set = (value: boolean) => {
    const changed = value !== interactive;
    if (!changed && performance.now() - appliedAt < REAPPLY_MS) return;
    interactive = value;
    appliedAt = performance.now();
    void window_.setIgnoreCursorEvents(!value);
    if (changed && !value) handlers.onLeave();
  };

  const poll = async () => {
    try {
      const [cursor, origin, scale] = await Promise.all([cursorPosition(), window_.innerPosition(), window_.scaleFactor()]);
      const x = (cursor.x - origin.x) / scale;
      const y = (cursor.y - origin.y) / scale;
      const inside = x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight;
      const at = `${Math.round(x)},${Math.round(y)}`;
      if (inside && at !== last) handlers.onMove();
      last = at;
      // html, body and the overlay's frame have `pointer-events: none`, so only Glossa's own parts are hit.
      const hit = inside ? document.elementFromPoint(x, y) : null;
      set(!!hit && hit !== document.documentElement && hit !== document.body);
    } catch {
      // The window is closing.
    }
    setTimeout(() => void poll(), POLL_MS);
  };
  set(false);
  void poll();
}
