/** Whether the page's own code runs right now because another site sent it a message. What it reads then isn't its player's. */
export function inForeignMessage(): boolean {
  const { event } = window;
  return event instanceof MessageEvent && !!event.origin && event.origin !== location.origin;
}
