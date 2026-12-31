/** What all tabs together may have translated at once, in characters, and how much of it comes back each minute. */
const MOST = 30_000;
const PER_MINUTE = 12_000;
/** Each request counts for this many more, so thousands of tiny ones are too much as well. */
const PER_REQUEST = 50;

let left = MOST;
let countedAt = Date.now();

/**
 * Counts text a web page's overlay wants translated or explained, and throws once it's too much. A page chooses
 * its own subtitles, and they're translated without a click: a page made for it could use up a month of the viewer's
 * DeepL quota in seconds, or run up their AI bill. Quick talk at double speed takes about 3,000 characters a minute.
 */
export function spend(characters: number): void {
  const now = Date.now();
  left = Math.min(MOST, left + ((now - countedAt) / 60_000) * PER_MINUTE);
  countedAt = now;
  const cost = characters + PER_REQUEST;
  if (cost > left) throw new Error('That’s far more text than a video needs, so Glossa takes a short break from translating.');
  left -= cost;
}
