import { fileURLToPath } from 'node:url';
import { defineConfig } from 'wxt';
import { lazyPinyin } from './scripts/lazy-pinyin.mjs';
import { noRemoteCode } from './scripts/no-remote-code.mjs';

const OVERLAY_FONTS = ['fonts/commissioner.woff2', 'fonts/literata.woff2'];

export default defineConfig({
  manifestVersion: 3,
  manifest: ({ browser, mode }) => ({
    // Chrome and Edge take the store title from here (`zip:store`); short_name is what stays where room is tight.
    // Firefox's store title is typed in on addons.mozilla.org.
    ...(mode === 'store' ? { name: 'Glossa: click any subtitle word', short_name: 'Glossa' } : { name: 'Glossa' }),
    // Also the short summary in the browser stores (132 characters at most).
    description: 'Follow videos in another language: two subtitles at once, and click any word to see what it means.',
    // declarativeNetRequestWithHostAccess: lets Glossa's own requests reach
    // self-hosted servers like Ollama (see lib/server-rules.ts). It only works
    // on hosts Glossa has permission for, so it adds no install warning.
    // offscreen (Chrome): runs the on-device models. unlimitedStorage: keeps what the viewer
    // downloaded for them and for the translator. Neither adds an install warning.
    // activeTab + scripting: start subtitles for any page's video from the popup,
    // only on the tab where the viewer asks. Neither adds an install warning.
    permissions: [
      'storage',
      'declarativeNetRequestWithHostAccess',
      'activeTab',
      'scripting',
      'unlimitedStorage',
      // nativeMessaging: to share saved words with the desktop app, and for the companion. Not optional in Chrome:
      // it drops an unpacked extension's optional permissions at each reload, so at each update by the app.
      ...(browser === 'firefox' ? [] : ['offscreen', 'nativeMessaging']),
    ],
    // tabCapture is requested when the viewer first transcribes a tab's audio (see entrypoints/popup).
    // Firefox keeps optional permissions, so there the viewer is asked when they share words with the desktop app.
    optional_permissions: browser === 'firefox' ? ['nativeMessaging'] : ['tabCapture'],
    // Pins the extension ID, which the companion's native messaging manifest names. Public key, not a secret.
    // The Chrome Web Store refuses a new upload that has a key and gives the item its own ID (`zip:store`).
    ...(browser === 'firefox' || mode === 'store' ? {} : { key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwHSIT9F2buxoRSXiy3Hzs1FKeBsdoXTT1/pK94rWaGQC1XCpSO0HpVVWB5SaFSR/wERPp725dv/ZWNYHPXGjCQZs4zENHdnPCSInRaQGsJ/5n2K5o2+j6YA+bJoybgnWmONsUmWTUbp8yn9QC6+CqI6DEDXaF0EL9IMMYgM6H9b6Ral564pOjwZZvfYgQPlHveIDQWpll9FMc1HJkSGTfYkvN4vmVQHeI0RhWq+lugUTfzKRv+rnDK4I1TAWhI+u5jUY2U9gbnBZkQIT+tbbgrHhV69c6aXQBFW/xGhdsVLpw5TqCvPh3wHNZGpFPpu+biNvbnAUpMdm7K5Gysy2SwIDAQAB' }),
    // A keyboard shortcut counts as the viewer's request, which tab capture needs (see entrypoints/background.ts).
    ...(browser === 'firefox'
      ? {}
      : { commands: { transcribe: { suggested_key: { default: 'Alt+T' }, description: 'Transcribe this tab’s audio, or stop' } } }),
    // The on-device models run as WebAssembly.
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
    // Lets speech recognition use several processor threads (lib/pack-env.ts).
    ...(browser === 'firefox'
      ? {}
      : { cross_origin_embedder_policy: { value: 'require-corp' }, cross_origin_opener_policy: { value: 'same-origin' } }),
    // Free dictionary lookups. The Wiktionaries in other languages answer any page, so they need no
    // permission (a new one here would switch Glossa off until it's accepted). Everything else (translation/AI servers you
    // configure) is requested at runtime for just that server.
    host_permissions: ['https://en.wiktionary.org/*'],
    optional_host_permissions: ['https://*/*', 'http://*/*'],
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: '{4f6f1c2e-8a7b-4c39-9d0e-6b2f3a1c5e77}',
              // The first version that shows what's declared below when Glossa is added.
              strict_min_version: '140.0',
              // Words and lines from the page go to Wiktionary and the translator or AI model the viewer chose.
              data_collection_permissions: { required: ['websiteContent'] },
            },
            // Firefox for Android (#7). Naming it makes `web-ext lint` flag APIs Android lacks.
            gecko_android: { strict_min_version: '142.0' },
          },
        }
      : {}),
  }),
  // `pnpm dev` opens a fresh browser profile with the extension loaded. Put
  // personal overrides (browser binary, profile) in web-ext.config.ts.
  webExt: {
    startUrls: ['https://www.youtube.com/'],
  },
  vite: () => ({
    plugins: [lazyPinyin(), noRemoteCode()],
    build: {
      rollupOptions: {
        treeshake: {
          // kuromoji and what it uses don't say that importing them does nothing, so they'd stay in Chrome's
          // background worker, where only Firefox's background uses them.
          moduleSideEffects: (id) => !/[\\/]node_modules[\\/](@sglkc[\\/]kuromoji|async|doublearray|fflate)[\\/]/.test(id),
        },
      },
    },
    esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
    resolve: {
      // transformers.js asks for the WebGPU build of ONNX Runtime. Speech recognition runs on the CPU, and
      // this smaller build avoids shipping a 28 MB WebGPU runtime.
      alias: { 'onnxruntime-web/webgpu': 'onnxruntime-web/wasm' },
    },
  }),
  hooks: {
    'prepare:publicPaths': (_wxt, paths) => void paths.push(...OVERLAY_FONTS),
    // The on-device model needs WebGPU, which Firefox lacks or has turned off, so Firefox builds skip its GPU code.
    // Glossa's own translator stands in for the one that Chrome has built in.
    'build:publicAssets': (wxt, files) => {
      const unused = wxt.config.browser === 'firefox' ? /^webllm[\\/]/ : /^translator[\\/]/;
      for (let i = files.length - 1; i >= 0; i--) {
        // Paths use the OS separator.
        if (unused.test(files[i]!.relativeDest)) files.splice(i, 1);
      }
      // For the background worker, which hands them to the overlay (lib/overlay-font.ts).
      for (const path of OVERLAY_FONTS) files.push({ absoluteSrc: fileURLToPath(new URL(`./assets/${path}`, import.meta.url)), relativeDest: path });
    },
  },
});
