import { WebviewWindow } from '@tauri-apps/api/webviewWindow';

export async function openSettingsWindow(): Promise<void> {
  const existing = await WebviewWindow.getByLabel('settings');
  if (existing) {
    await existing.unminimize();
    await existing.show();
    await existing.setFocus();
    return;
  }
  new WebviewWindow('settings', { url: 'settings.html', title: 'Glossa settings', width: 620, height: 760, center: true, alwaysOnTop: true });
}
