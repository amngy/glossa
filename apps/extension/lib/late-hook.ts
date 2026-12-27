/**
 * Some sites list their subtitles only once, while the page loads. A page hook that starts later (from the
 * popup, on a page that was already open) has missed that, so it leaves a mark for the content script.
 */
const MARK = 'glossaLate';

/** Called by the page hook when it's installed. */
export function markLateHook(): void {
  if (document.readyState !== 'loading') document.documentElement.dataset[MARK] = '';
}

/** What to tell the viewer while no subtitles are known, or undefined if the hook was there from the start. */
export function lateHookHint(): string | undefined {
  return MARK in document.documentElement.dataset ? 'To see subtitles, tick “Always on” in Glossa’s popup, then reload the page. Or load a file:' : undefined;
}
