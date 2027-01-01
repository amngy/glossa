[← Glossa](../README.md)

# Building and developing Glossa

## Build from source

It takes about two minutes.

You need [Node.js](https://nodejs.org) 22.13 or newer, and [pnpm](https://pnpm.io/installation) 11
(`npm install -g pnpm`).

```bash
git clone https://github.com/amngy/glossa.git
cd glossa
pnpm install
pnpm build
```

**Chrome, Edge or Brave:** open `chrome://extensions` (or `edge://extensions`), turn on **Developer mode**,
click **Load unpacked**, and choose `apps/extension/.output/chrome-mv3`.

**Firefox and LibreWolf:** install [Rust](https://rustup.rs) (the Firefox version brings its own translator, which is
built from `packages/translator`), then run `pnpm --filter @glossa/extension build:firefox`. Then open `about:debugging#/runtime/this-firefox`,
click **Load Temporary Add-on**, and choose `apps/extension/.output/firefox-mv3/manifest.json`.
Firefox removes temporary add-ons when it closes, so load it again after a restart. Your settings, saved words and
downloads are still there then.

**Firefox for Android (experimental, tried only in an emulator):** Glossa isn't on addons.mozilla.org, so on a phone it runs
only as a temporary add-on loaded from a computer over USB.
1. On the phone: turn on **Developer options** and **USB debugging** in Android's settings, then in Firefox
   go to **Settings → Remote debugging via USB** and turn it on.
2. On the computer: install [Android platform tools](https://developer.android.com/tools/releases/platform-tools)
   so `adb` works, plug the phone in, accept the prompt on the phone, and run `adb devices` to get its ID.
3. Run `pnpm android --adb-device <ID> --firefox-apk org.mozilla.firefox` (use `org.mozilla.firefox_beta`
   for Beta, `org.mozilla.fenix` for Nightly). This builds for Firefox and starts it on the phone with Glossa
   loaded. Glossa stays until you stop the command.

If Firefox offers to open YouTube in the YouTube app, choose **Stay in Firefox**. On a phone, tap a word for
its card. The toolbar (previous, replay and next line, settings) shows while the video is paused. Glossa's
on-device AI model isn't available there. The built-in translator and transcribing are in the Firefox version, but
nobody has tried them on a phone.

## Development

```bash
pnpm dev            # Chrome with the extension and hot reload, opens YouTube
pnpm dev:firefox    # same, in Firefox
pnpm dev:player     # the web player with hot reload, at http://localhost:5173
pnpm android        # Firefox for Android over USB (see "Firefox for Android" above)
pnpm test           # unit tests (Vitest)
pnpm --filter @glossa/core eval qwen3:8b   # Japanese→English translation check against a local Ollama model
                                           # (EVAL_SUITE=es-en.json for Spanish→English)
pnpm --filter @glossa/core eval:gloss qwen3:8b   # word-order gloss check (Japanese, Korean, Hindi)
pnpm --filter @glossa/core eval:explain   # compares Claude models on explanations (uses your API key; about $1, stops before $1.50)
pnpm typecheck
pnpm build
pnpm --filter @glossa/extension zip   # a .zip of the build
pnpm --filter @glossa/extension zip:store   # Chrome Web Store and Edge: without the key that pins the ID
```

## Releases

Fixes and small changes go out together as 0.8.1, 0.8.2 and so on; new features raise the middle number. **Merging a pull
request that changes the version publishes it.** Nothing else does.

1. A pull request that changes something people notice adds a line to [`changes/`](../changes/README.md).
2. When a bundle is ready: `node scripts/release.mjs prepare`. It picks the next number from those lines, writes it into
   every file that has one, and moves the lines into [CHANGELOG.md](../CHANGELOG.md). It also lists what was merged, to see
   if anything is missing. Smooth the text, and add a picture from `docs/media/` if it helps.
3. Check that the README, `docs/`, the website and `store/firefox/` still fit, in the same pull request.
4. Merge it. `release.yml` tests and builds everything, makes the tag and the GitHub release with the changelog's text, and
   sends the extension to the stores. The website's download buttons follow by themselves.

If a build fails, nothing is published. Run the failed jobs again, or merge a fix and start **Release** by hand in the
Actions tab.

### The stores

| | By itself at each release | By hand |
| --- | --- | --- |
| Chrome Web Store | New version, title and short summary (from `wxt.config.ts`), sent for review | Description, pictures, privacy answers: Google's API can't change them |
| Firefox Add-ons | New version with its source code, what's new, notes for reviewers, all texts and pictures in `store/firefox/` | Categories, privacy policy |

`store/firefox/` is what counts: a text changed on addons.mozilla.org is overwritten at the next release. Both stores review
each version first, and it goes live once approved.

The keys are secrets of the GitHub environment `stores`, which only `main` may use. A store without keys is skipped.
**Store keys** in the Actions tab tries them and says which version each store has; it changes nothing.

- `CHROME_SERVICE_ACCOUNT`: the JSON key file of a Google Cloud service account that is
  [added to the developer dashboard](https://developer.chrome.com/docs/webstore/service-accounts). `CHROME_PUBLISHER_ID`:
  from the dashboard's settings.
- `AMO_JWT_ISSUER` and `AMO_JWT_SECRET`: from [Mozilla's page for API keys](https://addons.mozilla.org/developers/addon/api/key/).

### Building the store packages from source

Mozilla reviewers rebuild the Firefox package. They need the whole repository (`git archive --format=zip HEAD`), not
the zip of `apps/extension` alone. Built on Linux with Node 24, pnpm 11.7.0 and Rust 1.89 or newer through rustup:

```bash
pnpm install --frozen-lockfile
pnpm --filter @glossa/extension build:firefox   # output: apps/extension/.output/firefox-mv3
```

The build adds Rust's WebAssembly target and downloads a few files from raw.githubusercontent.com, checked by SHA-256.
Third-party libraries are unmodified npm releases, pinned in `pnpm-lock.yaml`.

The overlay is a `<div data-glossa>` with a closed shadow root, so that web pages can't press anything in it (an element
with a name of its own could be defined by the page, which then gets the root). Test scripts can't either,
unless the extension was built with `WXT_OPEN_OVERLAY=1`; never publish such a build. Nothing starts until
`chrome.storage.local` holds `consent: { agreed: true, version: 1 }`, which the settings page's **Agree and start** sets.

The **Android check** workflow (Actions tab, run by hand) loads the Firefox build into Firefox for Android
on an emulator, plays a YouTube video and taps words and toolbar buttons; screenshots and a report are in
its `android-check` artifact. YouTube sends an automated browser empty captions, so it loads a subtitle file
with Glossa's file button instead.

`pnpm dev` uses a fresh browser profile. To use a different browser binary or a profile of your own,
create `apps/extension/web-ext.config.ts`; it's ignored by git. See
[WXT's docs](https://wxt.dev/guide/essentials/config/browser-startup.html).

What the model recommendations are based on: [model tests](model-tests.md).

## Layout

```
packages/core        Platform-independent logic, no browser APIs
  src/subtitles      Parsing YouTube json3, WebVTT, SRT, ASS and TTML/DFXP; finding the active cue
  src/text           Word segmentation (Intl.Segmenter), language names, guessing a file's language from its name or add-on code
  src/providers      Translators, Wiktionary, AI models (Claude, OpenAI-compatible, the browser's built-in model), prompts
  src/asr            Speech: finding voices, cutting audio at pauses, WebM demuxing, live lines,
                     and the network that finds where Japanese sentences end (trained with scripts/japanese-ends)
  src/vocab.ts       CSV and Anki export
  src/word-list.ts   Merging two copies of the saved words, and the file format of backups
packages/translator  The built-in translator (Rust): Mozilla's Firefox models, in the desktop app and, as WebAssembly, in the
                     extension for Firefox. scripts/translation-models.py updates the list of models
apps/desktop         Desktop app (Tauri, Windows): the extension's overlay over anything that plays, from the PC's sound; see its README
apps/extension       Browser extension (WXT + Preact, Manifest V3)
  entrypoints/youtube-hook.content.ts   Runs in YouTube's page; sees caption requests, drives the player API
  entrypoints/youtube.content/          YouTube's controller: loads captions, sizes the overlay to the player
  entrypoints/video.content/            Any page's HTML5 video: <track>s or a subtitle file. Started from the popup
  entrypoints/stremio-hook.content.ts   Runs in Stremio Web's page; copies the subtitle files its player downloads
  entrypoints/netflix-hook.content.ts      Runs in Netflix's page; asks for WebVTT subtitles and lists them
  entrypoints/prime-video-hook.content.ts  Runs in Prime Video's page; reads the subtitle list its player loads
  entrypoints/disney-plus-hook.content.ts  Runs in Disney+'s page; reads the playlist address and the player's clock
  entrypoints/crunchyroll-hook.content.ts  Runs in Crunchyroll's page; reads each episode's subtitle list
  components/overlay/                   The overlay shared by both: subtitles, toolbar, word card, base controller
                                        controller.ts follows the video and keeps the recognised lines; its parts are
                                        beside it (cards, translations, glosses, the line being spoken, picture, keys)
  entrypoints/background.ts             Answers the other parts' requests: provider calls, cache, API keys
  lib/ai.ts                             Those for translations, dictionaries and AI, shared with the desktop app and the player
  entrypoints/offscreen, llm-worker.ts  Glossa's on-device model: a hidden page running WebLLM in a worker
  entrypoints/*-worker.ts               Speech recognition, the extra voice and Firefox's translator, each in a worker. In
                                        Firefox they're started by the background page, which has no offscreen document
  entrypoints/popup, options            Toolbar popup and settings page
  lib/                                  Settings, messaging, vocabulary storage, the on-device model list, video sites
  scripts/fetch-model-libs.mjs          Downloads the on-device models' GPU code and the voice detector (pinned, checked by SHA-256)
  scripts/build-translator.mjs          Builds packages/translator for the Firefox version
apps/player          Web player (PWA, Vite + Preact): your own video files with the extension's overlay.
                     src/platform.ts stands in for the extension APIs that overlay code imports
```

**How it reads YouTube captions.** YouTube signs its caption requests, so Glossa doesn't request captions
itself. A small script in the page watches the requests the player makes. It asks the player (through its
own API) to load the track you picked. Then it reuses that signed URL to download the track as json3, and
YouTube's machine translation of it with `&tlang=<your language>`. YouTube's own caption window is
hidden while Glossa is on.

`packages/core` doesn't depend on the extension. The web player reuses the extension's overlay files where
they are: its build points their `#imports` (WXT's storage, messaging and content-script context) at
`apps/player/src/platform.ts`, and answers the messages the background worker would in
`apps/player/src/handlers.ts`.

## Roadmap

Open work is tracked in [GitHub Issues](https://github.com/amngy/glossa/issues): more sites,
testing the experimental ones, trying the Windows app on more PCs, Jellyfin and Plex in the web player, mobile,
learning tools and better local models. Every feature keeps a local-first path; remote servers are
opt-in. Glossa won't be published to the extension stores.

Ideas and help are welcome. See [CONTRIBUTING.md](../CONTRIBUTING.md).
