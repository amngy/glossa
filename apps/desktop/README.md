# Glossa desktop (Windows)

Subtitles for anything that plays on your PC: a browser, a video player, a call. Glossa recognises the speech on
your computer and shows each line at the bottom of the screen, with the same word cards and translations as the
[extension](../../README.md). Clicks everywhere else go to the app below.

## Get it

1. From the [latest release](https://github.com/amngy/glossa/releases/latest), download the file ending in
   `-windows.exe`. It's the whole app, so keep it anywhere.
2. Start it. The app isn't signed, so Windows may warn you: **More info → Run anyway**.

## Use

1. On the first start, a setup asks which language you want to read, which you listen to, and whether you'd rather
   stay private or get better translations from an online AI. If you let it, it also checks your PC's graphics card,
   memory and processor, and suggests what fits.
2. Change the suggestions if you like, then press **Download and finish**. Speech recognition is 745 to 845 MB, and
   the [built-in translator](#the-built-in-translator) 11 to 100 MB, once each. A PC with a good graphics card is also
   offered [Gemma](#gemma-on-your-pc) and a second check of each sentence. **Run setup again** is under **Watching**.
3. Play something. Words show up grey while they're spoken and turn white once they're settled.

Glossa has no window of its own. Its icon by the clock has **Start** or **Stop listening**, **History**,
**Move to the next screen**, **Settings** and **Quit**.

- **Point at a line** to pause what plays; it goes on when you move away. Apps that don't support Windows' media
  keys, such as calls, can't be paused, so Glossa holds the line while you read.
- **Previous line** shows what was said before. The sound itself can't be rewound.
- **Without the mouse:** press **Windows + Alt + E** in any app, then use the
  [same keys as in the browser](../../docs/features.md#keyboard-shortcuts-while-watching). You can change the
  shortcut in Settings. A game in exclusive full screen may minimise; borderless full screen doesn't.
- **Look:** style, colors, size, background and high contrast are in Settings.
- **Move the subtitles** by dragging "Glossa" in the toolbar, which appears when your mouse is near.
  They go as far down as the very bottom of the screen.
- **Nothing shows for one app?** Set **Listen to** in Settings to your output device. Microsoft Teams may need
  this.

### History

Every line since you started Glossa, with its translation (clock button, or <kbd>H</kbd> after
**Windows + Alt + E**). Click a word to look it up and save it. **Clear** forgets the lines, and so does quitting.

### The built-in translator

Mozilla's [Firefox models](https://github.com/mozilla/translations), running on your processor: free, about 55
languages, no internet after the download. It translates sentence by sentence, so DeepL or an AI model handle slang
and context better. It needs a processor with AVX2 (most since 2013).

### Gemma on your PC

Google's free AI model, which Glossa runs by itself. It takes the lines before into account, is much better than the
built-in translator for Japanese, and explains words. In Settings, under **Translation and AI → On this computer**, press **Download
Gemma** (4.2 GB, once). Your lines stay on your PC.

Glossa loads it when you start listening, and times a line. The built-in translator does the subtitles while Gemma
loads, when it takes more than a second for a line, and when Windows is short of memory; Glossa then says so. A graphics card with
about 3 GB free (NVIDIA, AMD or Intel) is quick enough. Without one, Gemma mostly just explains words.

Glossa's browser extension can use the same Gemma: [Gemma in the browser](../../docs/translation-and-ai.md#gemma-in-the-browser).

**Delete Gemma from this PC** frees the space again. If you already use Ollama or LM Studio, you can choose those instead.

### Better lines

Optional extras under **Watching → More options**, all on your computer:

- **Check each sentence a second time** (714 MB): corrects words and punctuation while a line is spoken. European languages only,
  about 1 GB more memory.
- The same switch for **Japanese** (705 MB) uses a model made for it. About 2 GB more memory. With
  less than 3 GB free on the graphics card, or once the card gets full or busy, it runs on the processor. On 32 minutes
  of recordings, wrong characters went from 28 % to 4 % for read speech and from 25 % to 16 % for free talk.
- **Turn down music** (15 MB): turns music down before recognising speech. It helps when the music is as loud as
  the voices.
- **New line for each speaker** (107 MB, about 1 GB of graphics memory): when someone else starts to speak, their words start a new line with a dash,
  as in subtitles. NVIDIA graphics only. Keep **Check each sentence a second time** on: without it the break is
  often a word off. It works best where people take turns: on YouTube debates and news it found
  87 % of the changes, about a second after they happened, with less than one wrong one a minute; in four-person
  meetings, under half. It's NVIDIA's [Nemotron 3 Diarization](https://huggingface.co/nvidia/Nemotron-3-Diarization)
  (OpenMDW-1.1).

**Delete downloads**, in the same place, removes speech recognition from your PC.

## The browser extension

On YouTube and other video sites the extension does more, since it uses the video's own subtitles. Under
**Settings → Browser and keyboard**, press **Set up** (Chrome, Edge or Brave). You do three steps in the browser, once:
open its extensions page, turn on **Developer mode**, and choose the folder with **Load unpacked**. Glossa copies the
address and the folder for you.

- Leave **Developer mode** on, or the browser switches the extension off.
- A newer app brings a newer extension. Restart the browser, or press **Use the new version** in its popup.
- Stop listening in the app while the extension shows subtitles, or you'll see them twice.
- **Firefox:** if **Add to Firefox** is there, press it, then **Add** in Firefox.
- **To remove it:** remove Glossa on the extensions page, quit the app and delete
  `%LOCALAPPDATA%\org.glossa.desktop\browser-extension`.

## Removing the app

The app has no installer, so there is no uninstaller. Deleting only the `.exe` leaves the browsers still pointing at
the place where it was.
To remove it, **Back up** your words first if you want to keep them. Then quit the app and delete:

- the `.exe`
- the folder `%LOCALAPPDATA%\org.glossa.desktop`. It also holds the extension that the app set up, so if you're keeping
  the extension, install it [from a release](../../docs/install.md#browser-extension) instead.
- your API keys, if you added any: in Windows **Credential Manager → Windows Credentials**, the entry for Glossa.

## Saved words

The app and the extension share one list of words. If the app didn't set up your extension, turn on **Share words
with Glossa's desktop app** in the extension's settings. **Back up** and **Restore a backup** are in the settings;
backups go to your Downloads folder.

## What it needs

- **Windows 11.** Windows 10 isn't supported officially.
- **A fairly fast processor (4 cores or more) or an NVIDIA graphics card.** AMD and Intel graphics may work but
  haven't been tried; Glossa only uses them if they beat the processor.

It has been tried on one real PC (NVIDIA RTX 3070), in English and Hungarian. Not yet: other languages live, AMD or
Intel cards, several screens, calls, other players than a browser, and the history window. Not there yet: a
keyboard shortcut to start and stop, Japanese readings, the extra voice, subtitle files, and Linux or macOS.

## Privacy

Your PC's sound never leaves your computer and isn't saved. Lines are kept in memory until you quit, unless you save
them or a word from them. Downloads happen when you press the button. [What is sent, and where](../../docs/privacy.md)

The speech engine is [NVIDIA's NeMo-Speech.cpp](https://github.com/NVIDIA/NeMo-Speech.cpp) with
[Nemotron 3.5](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b). The extra models are NVIDIA's
[Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3)
([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) and
[DPDFNet](https://github.com/ceva-ip/DPDFNet). The one for Japanese is
[Haas-ja v1.5](https://huggingface.co/third-intelligence/Haas-ja-v1.5) by Third Intelligence
([Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0)),
[converted by sakasegawa](https://huggingface.co/sakasegawa/Haas-ja-v1.5-GGUF) for
[speech.cpp](https://github.com/nyosegawa/speech.cpp) (MIT, Copyright (c) 2026 Sakasegawa), which includes
[ggml](https://github.com/ggml-org/ggml) (MIT, Copyright (c) 2023-2026 The ggml authors). The translation models are Mozilla's
([MPL 2.0](https://www.mozilla.org/MPL/2.0/)). All downloads are checked by SHA-256.

## For developers

A [Tauri](https://tauri.app) app that reuses the extension's overlay and `packages/core`. The newest build is on the
latest green run of [Desktop app](https://github.com/amngy/glossa/actions/workflows/desktop.yml) (signed in to
GitHub). That workflow also runs the app on Windows with scripted lines, recognises a recording with the real engine
and checks the shared words.

### Build

You need [Node.js](https://nodejs.org) 22.13 or newer, [pnpm](https://pnpm.io/installation) 11,
[Rust](https://rustup.rs) 1.89 or newer and the Microsoft C++ Build Tools ("Desktop development with C++").
From the repository's root:

```bash
pnpm install
pnpm --filter @glossa/desktop app
```

The app is `apps/desktop/src-tauri/target/release/glossa-desktop.exe`. The command builds the browser extension
first and puts it into the app; `pnpm tauri build` alone uses the last one built with
`pnpm --filter @glossa/extension zip`, or leaves it out if there is none. For Firefox, put the release's
`glossa-<version>-firefox.xpi` in `apps/extension/.output` first.

To work on the overlay without Windows or the model, start the app with
`GLOSSA_DEMO=<file>`: it plays scripted events instead of listening. Each line of the file
is `[milliseconds after the start, event]`, with the events of `apps/extension/lib/asr.ts` and a line's times
counted back from now:

```
[1500, {"kind":"partial","text":"昨日駅で"}]
[2500, {"kind":"lines","lines":[{"startWall":-1500,"endWall":-500,"text":"昨日駅で会いました。"}]}]
```

With `GLOSSA_GRAPHICS=vulkan`, the app uses the AMD and Intel engine on any graphics card, NVIDIA's too.

On Linux that needs `libwebkit2gtk-4.1-dev`, `build-essential`, `libssl-dev`, `libayatana-appindicator3-dev` and
`librsvg2-dev`.

### How it fits together

```
src/overlay.tsx       The overlay window: the extension's Overlay, a DesktopController, the lines heard
src/controller.ts     DesktopController: shows the lines, goes back to earlier ones, holds them while you read
src/keyboard.ts       Looking up words with the keyboard: when its shortcut is reserved, and giving the keyboard back
src/player.ts         PcPlayer: what the controller expects of a <video>, on the clock and the media controls
src/held.ts           What's said while a line is held
src/history.ts        LineHistory: every finished line, kept by the overlay window
src/history-window.tsx The history window, which gets them from there; history-controller.ts looks up its words
src/click-through.ts  Lets the mouse through except over Glossa's own parts
src/background.ts     The extension's background worker, in the page: translators, AI models, Wiktionary
src/shim/imports.ts   What the extension imports from WXT: storage, messaging, the page's lifetime
src/translator.ts     The built-in translator, put where Chrome has its own (`Translator`)
src/settings.tsx      The settings window
src/words.tsx         Its part about saved words
src/shared-words.ts   Sharing them with the extension; the merging is apps/extension/lib/word-sync.ts
src/browser-extension.tsx  Its part about the browser extension
src-tauri/src/speech/ Rust: capturing the sound, the speech engine, its download. Each speech model runs in a process of
                      its own (Glossa again), which gives its memory back when it ends
src-tauri/src/translate/ Rust: the built-in translator's files and their download. The translator itself is packages/translator
src-tauri/translate-kernel/ What its engine, fxtranslate, needs to build its fast part on Windows
src-tauri/src/extension.rs Rust: the browser extension's files; apps/extension/lib/app-update.ts notices new ones
src-tauri/src/keyboard.rs Rust: the shortcut, and which window has the keyboard
src-tauri/src/words.rs Rust: the shared words' file, and the browser's way to it
src-tauri/src/gemma.rs Rust: Gemma's download and its engine. gemma/share.rs decides whose Gemma runs, the app's or the
                      browser's; gemma/browser.rs answers the extension
src-tauri/src/        Rust: the media controls, the overlay's place on the screen, the credential store
```

The shared words are in `words.json` in `%LOCALAPPDATA%\org.glossa.desktop`. On start the app registers itself as the
browsers' native messaging host `com.glossa.words`, for your user only.

Gemma goes the same way: the browser starts the app's program for Glossa's extension, and for no one else. Only one Gemma runs
per PC. Whoever runs it holds a lock file beside `words.json` and writes down where it answers and its key; the other one asks there.
The app goes first: when it wants Gemma, the browser's program ends its own within a quarter of a second.
