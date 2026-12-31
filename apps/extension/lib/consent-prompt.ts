import { createShadowRootUi, type ContentScriptContext } from '#imports';
import { getConsent, watchConsent } from './consent';
import { sendMessage } from './messages';
import { OVERLAY_NAME } from './overlay-root';

const CSS = `
/* With the element's name, to go before the overlay's own rule for :host, which comes along with its stylesheet. */
:host(div) { position: absolute !important; inset: 12px 12px auto auto !important; z-index: 60 !important; pointer-events: auto !important; }
.bar { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 10px; background: #1b1b1f; color: #fff; font: 14px/1.4 system-ui, sans-serif; }
button { padding: 5px 12px; border: 0; border-radius: 7px; background: #fff; color: #1b1b1f; font: inherit; cursor: pointer; }
button.close { padding: 5px 8px; background: none; color: inherit; }`;

/**
 * Resolves once the viewer has agreed to what Glossa sends: at once, or when they do so in the settings. Until
 * then nothing is read from the page; if they were never asked, a small bar at `anchor` leads to the question.
 * When they take it back, `ctx` ends, which removes Glossa from the page; `again` runs if they then agree once more.
 */
export async function agreed(ctx: ContentScriptContext, anchor: () => string, again?: () => void): Promise<void> {
  const consent = await getConsent();
  if (consent !== 'agreed') {
    const ui = consent === 'unasked' ? await promptUi(ctx, anchor) : undefined;
    ui?.autoMount();
    // By itself, WXT would mount it again with the next player.
    ctx.onInvalidated(() => ui?.remove());
    await new Promise<void>((resolve) => {
      const unwatch = watchConsent((now) => {
        if (now === 'agreed') {
          unwatch();
          resolve();
        }
        ui?.remove();
      });
      ctx.onInvalidated(unwatch);
    });
  }
  let takenBack = false;
  const unwatch = watchConsent((now) => {
    if (now === 'agreed') return takenBack && again?.();
    takenBack = true;
    ctx.abort('The viewer took their consent back.');
  });
  ctx.onInvalidated(() => takenBack || unwatch());
}

function promptUi(ctx: ContentScriptContext, anchor: () => string) {
  return createShadowRootUi(ctx, {
    name: OVERLAY_NAME,
    mode: 'closed',
    position: 'inline',
    anchor,
    append: 'last',
    css: CSS,
    onMount(container, _shadow, host) {
      const bar = document.createElement('div');
      bar.className = 'bar';
      const button = (text: string, onClick: () => void) => {
        const element = document.createElement('button');
        element.textContent = text;
        // Only the viewer's own click counts.
        element.addEventListener('click', (event) => event.isTrusted && onClick());
        return element;
      };
      const close = button('×', () => host.remove());
      close.className = 'close';
      close.setAttribute('aria-label', 'Close');
      bar.append('Glossa hasn’t started yet.', button('Start Glossa', () => void sendMessage('openOptions', {})), close);
      container.append(bar);
    },
  });
}
