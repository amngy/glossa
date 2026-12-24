import { browser, storage } from '#imports';

/**
 * Updates when the desktop app looks after the extension's folder (apps/desktop/src-tauri/src/extension.rs).
 * The app replaces the files; the browser goes on running the old ones until the extension is reloaded.
 * The app leaves a file naming its build, so nothing is asked over the network. Without that file (a folder
 * the viewer unpacked, Firefox), none of this does anything.
 */

/** The build the browser runs, as far as Glossa knows: the one there when it first looked, or last reloaded for. */
const runningBuild = storage.defineItem<string>('local:appBuild');

async function buildOnDisk(): Promise<string | null> {
  try {
    const url = `${browser.runtime.getURL('/')}glossa-app.txt`;
    return (await (await fetch(url, { cache: 'no-store' })).text()).trim() || null;
  } catch {
    return null;
  }
}

/** Whether the desktop app looks after this extension's files. */
export async function setUpByApp(): Promise<boolean> {
  return (await buildOnDisk()) !== null;
}

/** Whether the desktop app has put newer files in place than the ones running. */
export async function updateWaiting(): Promise<boolean> {
  const onDisk = await buildOnDisk();
  if (!onDisk) return false;
  const running = await runningBuild.getValue();
  if (!running) await runningBuild.setValue(onDisk);
  return !!running && running !== onDisk;
}

/** Reloads the extension with the files on disk. Pages that are open lose Glossa until they're reloaded. */
export async function applyUpdate(): Promise<void> {
  const onDisk = await buildOnDisk();
  // Noted first, so a reload that changes nothing is never repeated.
  if (onDisk) await runningBuild.setValue(onDisk);
  browser.runtime.reload();
}
