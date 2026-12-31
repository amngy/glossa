import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { lazyPinyin } from '../extension/scripts/lazy-pinyin.mjs';

const extension = fileURLToPath(new URL('../extension/', import.meta.url));

export default defineConfig({
  // Relative asset paths, so the built files work from any folder you serve them in.
  base: './',
  plugins: [lazyPinyin()],
  esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
  resolve: {
    alias: [
      // The overlay and its settings code come from the extension unchanged. Their extension APIs
      // (`#imports`: storage, messaging, the content script context) are replaced by src/platform.ts.
      { find: /^#imports$/, replacement: fileURLToPath(new URL('./src/platform.ts', import.meta.url)) },
      { find: /^@\//, replacement: extension },
    ],
  },
  define: {
    // The overlay checks this for what Firefox's extension lacks: an offscreen document for the offline
    // voice pack. The player lacks it too, so it shouldn't suggest installing that pack.
    'import.meta.env.FIREFOX': 'true',
  },
  // Not Vite's usual 4173: whatever is served at the same address can read the player's words and API keys, and
  // every other Vite project is previewed there. Fails rather than move, as words stay with the address.
  preview: { port: 47173, strictPort: true },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    // One bundle of about 690 kB (260 kB gzipped), mostly core's word segmenter, pinyin dictionary and
    // AI clients. It's served from your own machine and cached by the service worker.
    chunkSizeWarningLimit: 1000,
  },
});
