import { storage } from '#imports';

/** Set when Glossa is added, until the guided setup is finished or closed. Nobody who updates gets it. */
export const setupPending = storage.defineItem<boolean>('local:setupPending', { fallback: false });

/** Languages downloaded for in the setup or the settings, so that "Your downloads" goes on listing them. */
export const downloadLanguages = storage.defineItem<string[]>('local:downloadLanguages', { fallback: [] });

export async function rememberDownload(language: string): Promise<void> {
  const known = await downloadLanguages.getValue();
  if (language && !known.includes(language)) await downloadLanguages.setValue([...known, language]);
}
