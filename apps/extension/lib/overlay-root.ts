/**
 * Closed, so that the page's scripts can't look into the overlay or press its buttons: it shows which words are
 * saved and what the AI answered. They can still notice keys that the viewer presses in it, as anywhere on their page.
 */
export const OVERLAY_MODE = import.meta.env.WXT_OPEN_OVERLAY ? 'open' : 'closed';
