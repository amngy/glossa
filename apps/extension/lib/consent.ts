import { storage } from '#imports';

/**
 * Whether the viewer agreed to what Glossa reads and sends (components/Consent.tsx). Until they do, it does
 * nothing on any page and the background worker answers no page. The browser stores ask for this, separately
 * from what their own page says.
 *
 * `declined` keeps the question off video pages; the popup still shows it.
 */
export type Consent = 'unasked' | 'agreed' | 'declined';

/** Raise it when Glossa starts to send something else by itself, so that everyone is asked again. */
const VERSION = 1;

const consentItem = storage.defineItem<{ agreed: boolean; version: number } | null>('local:consent', { fallback: null });
/** Set by the "Got it" button that came before the question. Those people go on as they were. */
const oldNoticeItem = storage.defineItem<boolean>('local:privacyNoticeSeen', { fallback: false });

export async function getConsent(): Promise<Consent> {
  // Firefox asks this itself when Glossa is added (`data_collection_permissions` in wxt.config.ts).
  if (import.meta.env.FIREFOX) return 'agreed';
  const answer = await consentItem.getValue();
  if (answer) return !answer.agreed ? 'declined' : answer.version >= VERSION ? 'agreed' : 'unasked';
  return (await oldNoticeItem.getValue()) ? 'agreed' : 'unasked';
}

export async function setConsent(agreed: boolean): Promise<void> {
  await consentItem.setValue({ agreed, version: VERSION });
}

export function watchConsent(callback: (consent: Consent) => void): () => void {
  return consentItem.watch(() => void getConsent().then(callback));
}
