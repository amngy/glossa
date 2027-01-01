/** Bytes as text: the extension's messages and its storage are JSON. */
export function toBase64(bytes: Uint8Array): string {
  let text = '';
  // Chunked so String.fromCharCode never gets too many arguments.
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
