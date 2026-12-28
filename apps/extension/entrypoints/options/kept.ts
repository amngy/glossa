import { useState } from 'preact/hooks';

/** What the settings page has read so far. Each part shows it at once when it opens, and reads it again meanwhile. */
const values = new Map<string, unknown>();

/** Like `useState`, but the value stays when the viewer looks at another part of the settings. */
export function useKept<T>(key: string, initial: T): [T, (value: T) => void] {
  const [, update] = useState({});
  const set = (value: T) => {
    values.set(key, value);
    update({});
  };
  return [values.has(key) ? (values.get(key) as T) : initial, set];
}

/** Reads a value before its part of the settings opens for the first time. */
export async function readAhead<T>(key: string, read: Promise<T>): Promise<void> {
  try {
    values.set(key, await read);
  } catch {
    // The part reads it itself and says what's wrong.
  }
}
