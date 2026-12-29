import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { lazyPinyin } from '../extension/scripts/lazy-pinyin.mjs';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * The overlay and the extension's lib/ are imported from apps/extension unchanged. Their WXT imports
 * (`#imports`: browser, storage, ContentScriptContext) resolve to small stand-ins in src/shim.
 */
export default defineConfig({
  plugins: [lazyPinyin()],
  // Tells the pages shared with the extension that they're in the app.
  define: { 'import.meta.env.DESKTOP': 'true' },
  esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
  resolve: {
    alias: [
      { find: '#imports', replacement: here('./src/shim/imports.ts') },
      { find: /^@\//, replacement: `${here('../extension')}/` },
    ],
    // The extension's files must use this app's copy of Preact, or hooks break.
    dedupe: ['preact'],
  },
  // Tauri serves the build from disk and runs `vite` for `tauri dev`.
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: {
    target: 'es2022',
    // Mostly pinyin's dictionary; it loads from disk, so size matters little.
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: { overlay: here('./index.html'), settings: here('./settings.html'), history: here('./history.html') } },
  },
  test: { environment: 'node' },
});
