import { WebviewWindow } from '@tauri-apps/api/webviewWindow';

/** Opens one of Glossa's own windows, or brings it to the front. As open_window in src-tauri/src/lib.rs, for the tray's menu. */
async function openWindow(label: string, title: string, width: number, height: number): Promise<void> {
  const existing = await WebviewWindow.getByLabel(label);
  if (existing) {
    await existing.unminimize();
    await existing.show();
    await existing.setFocus();
    return;
  }
  new WebviewWindow(label, { url: `${label}.html`, title, width, height, center: true, alwaysOnTop: true });
}

export const openSettingsWindow = () => openWindow('settings', 'Glossa settings', 620, 760);
export const openHistoryWindow = () => openWindow('history', 'Glossa history', 620, 760);
