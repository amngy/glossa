/**
 * Closed, so that the page's scripts can't look into the overlay or press its buttons: it shows which words are
 * saved. They can still select the text that Glossa shows on their page, and notice keys that the viewer presses in it.
 */
export const OVERLAY_MODE = import.meta.env.WXT_OPEN_OVERLAY ? 'open' : 'closed';

/**
 * Never a name of Glossa's own, like "glossa-overlay": a page can define an element by such a name before Glossa
 * creates it, and its `attachInternals()` then gives the page the closed root.
 */
export const OVERLAY_NAME = 'div';

let pressing = false;

/** Clicks something in the overlay for the viewer, e.g. at a key. */
export function press(element: HTMLElement | null | undefined): void {
  pressing = true;
  try {
    element?.click();
  } finally {
    pressing = false;
  }
}

/** A second lock, should a page get at the overlay after all: what its scripts click and type there does nothing. */
export function onlyFromViewer(root: ShadowRoot): ShadowRoot {
  if (root.mode === 'open') return root;
  for (const type of ['click', 'pointerdown', 'keydown', 'input', 'change', 'submit']) {
    root.addEventListener(
      type,
      (event) => {
        if (event.isTrusted || pressing) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
  }
  return root;
}
