import type { ContentScriptContext } from '#imports';
import { press } from '@/lib/overlay-root';
import type { SubtitleController } from './controller';
import { findWord, focusInside, positionOf, wordForKey } from './word-focus';

/** Glossa's shortcuts, and the keys for moving through words, a card or the list of lines. */
export class Keyboard {
  /** Keys whose keydown the site didn't see, so it doesn't get their keyup either (YouTube plays and pauses on Space's). */
  private readonly heldKeys = new Set<string>();

  constructor(private readonly controller: SubtitleController) {}

  listen(ctx: ContentScriptContext): void {
    // On the window, to come before the site's own listeners: some of the keys for picking words are player shortcuts too.
    ctx.addEventListener(window, 'keydown', (event) => this.onKeyDown(event), { capture: true });
    ctx.addEventListener(window, 'keyup', (event) => this.onKeyUp(event), { capture: true });
    ctx.addEventListener(window, 'keypress', (event) => this.heldKeys.has(event.code) && event.stopPropagation(), { capture: true });
  }

  private onKeyUp(event: KeyboardEvent): void {
    if (this.heldKeys.delete(event.code)) event.stopPropagation();
  }

  private keepFromSite(event: KeyboardEvent): void {
    this.heldKeys.add(event.code);
    event.stopPropagation();
  }

  /** The key did something in Glossa, so neither the site nor the browser acts on it. */
  private take(event: KeyboardEvent): void {
    event.preventDefault();
    this.keepFromSite(event);
  }

  /**
   * Keys while something in the overlay has the focus. They stay in the overlay: arrows, Space, Home and End are
   * player shortcuts too. Says whether the key was one of these.
   */
  private onOverlayKey(event: KeyboardEvent, target: Element): boolean {
    const root = target.closest('.glossa-root');
    const { track, picking, card } = this.controller.store.get();
    if (!root || !track) return false;
    const { key } = event;
    const take = () => {
      event.preventDefault();
      return true;
    };
    const word = target.closest<HTMLElement>('.glossa-word');
    if (word) {
      if (key === 'Enter' || key === ' ') {
        if (!event.repeat) press(word);
        return take();
      }
      const next = wordForKey(root, word, key, track.lang);
      if (next) {
        this.controller.closeCard();
        this.controller.pickWord(positionOf(next));
        return take();
      }
    }
    const cardElement = target.closest('.glossa-card');
    if (cardElement && picking) {
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const from = findWord(root, picking);
        const next = card?.kind === 'word' && from && wordForKey(root, from, key, track.lang);
        this.controller.closeCard();
        if (next) this.controller.pickWord(positionOf(next));
        return take();
      }
      if (key === 'Tab') {
        // Tab goes round in the card, so that it can't be left open behind.
        const stops = [...cardElement.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')];
        const at = stops.indexOf(target as HTMLElement);
        const last = event.shiftKey ? at <= 0 : at === stops.length - 1;
        if (!last) return true;
        stops.at(event.shiftKey ? -1 : 0)?.focus();
        return take();
      }
    }
    return ['Enter', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(key);
  }

  private onKeyDown(event: KeyboardEvent): void {
    // Made up by the page's script.
    if (!event.isTrusted) return;
    this.heldKeys.delete(event.code);
    const { settings, track, active, card, picking } = this.controller.store.get();
    if (!settings.enabled || !track || !active) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // A key goes to what has the focus.
    const target = focusInside(this.controller.root, event.composedPath()[0] ?? null);
    if (target instanceof Element && target.closest('.glossa-list') && this.controller.onListKey?.(event, target)) {
      return this.take(event);
    }
    // Esc also leaves what's being typed with an input method, e.g. Japanese.
    if (event.key === 'Escape' && !event.isComposing && target instanceof Element && target.closest('.glossa-ask')) {
      this.controller.toggleAsk();
      return this.take(event);
    }
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
    ) {
      // The site only sees that something in the overlay has the focus, and would take typing for its shortcuts.
      if (target.closest('.glossa-root')) this.keepFromSite(event);
      return;
    }
    if (target instanceof Element && this.onOverlayKey(event, target)) {
      return this.keepFromSite(event);
    }

    switch (event.key.toLowerCase()) {
      case 'a':
        this.controller.previousLine();
        break;
      case 's':
        this.controller.replayLine();
        break;
      case 'd':
        this.controller.nextLine();
        break;
      case 'q':
        this.controller.cycleTranslationDisplay();
        break;
      case 'e':
        if (event.repeat) break;
        if (picking) this.controller.stopPicking();
        else this.controller.startPicking();
        break;
      case 'h':
        if (this.controller.openHistory) this.controller.openHistory();
        else if (this.controller.hasLineList) this.controller.toggleList(true);
        else return;
        break;
      case 'escape':
        if (card) this.controller.closeCard();
        else if (picking) this.controller.stopPicking();
        else if (this.controller.store.get().askOpen) this.controller.closeAsk();
        else return;
        break;
      default:
        return;
    }
    this.take(event);
  }
}
