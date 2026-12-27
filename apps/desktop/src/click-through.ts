import { getCurrentWindow } from '@tauri-apps/api/window';
import { onMouse } from './native';

/** Hiding and showing the window resets it on Linux, so it's set again this often. */
const REAPPLY_MS = 1000;
/** After the subtitles changed under a mouse that stands still, they're looked at again after this many ms: once drawn, and once faded in. */
const LOOK_AGAIN_MS = [40, 250];

/**
 * The overlay window lets the mouse through to what's below, except over Glossa's own parts (the subtitles,
 * the toolbar, a word card). A window that ignores the mouse gets no mouse events, so the Rust side says where
 * the mouse is (screen.rs) and the window switches whenever it crosses into or out of those parts.
 * `onChange` registers what to call when the overlay's parts may have changed.
 */
export async function startClickThrough(handlers: { onMove(x: number, y: number): void; onLeave(): void; onChange(listener: () => void): void }): Promise<void> {
  const window_ = getCurrentWindow();
  let interactive: boolean | null = null;
  let appliedAt = 0;
  let mouse = { x: -1, y: -1 };

  const set = (value: boolean) => {
    const changed = value !== interactive;
    if (!changed && performance.now() - appliedAt < REAPPLY_MS) return;
    interactive = value;
    appliedAt = performance.now();
    window_.setIgnoreCursorEvents(!value).catch(() => {}); // The window is closing.
    if (changed && !value) handlers.onLeave();
  };

  const look = () => {
    const { x, y } = mouse;
    const inside = x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight;
    // html, body and the overlay's frame have `pointer-events: none`, so only Glossa's own parts are hit.
    const hit = inside ? document.elementFromPoint(x, y) : null;
    set(!!hit && hit !== document.documentElement && hit !== document.body);
    return inside;
  };

  let scale = await window_.scaleFactor();
  await window_.onScaleChanged(({ payload }) => {
    scale = payload.scaleFactor;
  });
  await onMouse(([x, y]) => {
    mouse = { x: x / scale, y: y / scale };
    if (look()) handlers.onMove(mouse.x, mouse.y);
  });

  let timers: number[] = [];
  handlers.onChange(() => {
    // Already going to look, after this change too.
    if (timers.length === LOOK_AGAIN_MS.length) return;
    timers.forEach(clearTimeout);
    timers = LOOK_AGAIN_MS.map((ms) =>
      window.setTimeout(() => {
        timers.shift();
        look();
      }, ms),
    );
  });
  setInterval(look, REAPPLY_MS);
  look();
}
