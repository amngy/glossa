/**
 * Vite plugin: takes out two libraries' default addresses for code on the internet. Glossa never uses them
 * (lib/pack-env.ts and lib/on-device-models.ts point both at files inside the extension), but the browser
 * stores refuse packages that look as if they load remote code.
 */
const ADDRESSES = [
  'https://cdn.jsdelivr.net/npm/onnxruntime-web@', // transformers.js
  'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/', // WebLLM
];

export function noRemoteCode() {
  return {
    name: 'no-remote-code',
    apply: 'build',
    transform(code) {
      if (!ADDRESSES.some((address) => code.includes(address))) return;
      return { code: ADDRESSES.reduce((out, address) => out.replaceAll(address, '/not-included/'), code), map: null };
    },
  };
}
