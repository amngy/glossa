import { keyFor, typedKey, type Secrets, type ServerKey } from '@/lib/settings';

interface KeyNoteProps {
  which: ServerKey;
  secrets: Secrets;
  /** The address that's set now. */
  url: string;
  change: (patch: Partial<Secrets>) => void;
}

/** Says why a key isn't used once another address is typed, and offers to use it there too. */
export function KeyNote({ which, secrets, url, change }: KeyNoteProps) {
  const key = secrets[`${which}ApiKey`];
  const patch = typedKey(which, key, url);
  if (!key || !patch[`${which}Server`] || keyFor(which, secrets, url)) return null;
  const server = secrets[`${which}Server`];
  return (
    <p class="muted small">
      {server ? `You entered this key for ${new URL(server).host}, so it isn’t sent to this address.` : 'This key isn’t sent to this address yet.'}{' '}
      <button class="button" type="button" onClick={() => change(patch)}>
        Use it here
      </button>
    </p>
  );
}
