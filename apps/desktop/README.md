# Glossa desktop (Windows)

Subtitles for anything that plays on your PC: a browser, a video player, a call. Glossa listens to the PC's
sound, recognises the speech on your computer and shows each line at the bottom of the screen while it's
spoken. It's the same overlay as the extension's: click a word for its card, translations under each line.
Everywhere else, clicks go through to the app below.

Nothing else has to be installed or set up. It's a [Tauri](https://tauri.app) app that reuses the extension's
overlay and `packages/core` unchanged.

## Get it

1. From the [latest release](https://github.com/amngy/glossa/releases/latest), download the file ending in
   `-windows.exe`. It's the whole app, and you can keep it anywhere.
2. Start it. The app isn't signed, so Windows may warn about it: **More info → Run anyway**.

For a build of the newest change instead, open the newest green run of
[Desktop app](https://github.com/amngy/glossa/actions/workflows/desktop.yml) while signed in to GitHub, and download
**glossa-desktop-windows** at the bottom. Or [build it yourself](#build).

## Use

1. On the first start, Settings open. Choose the language you listen to and press **Download**: about 745 MB,
   765 MB with AMD or Intel graphics, or 845 MB with an NVIDIA graphics card, once.
2. Under **Translation**, press **Download** for the built-in translator: 11 to 50 MB for English and one other
   language, up to twice that between two others. Or choose LibreTranslate, DeepL or an AI model.
3. Play something. Words show up grey while they're spoken and turn white once they're settled.

Glossa has no window of its own. Its icon by the clock has a menu: **Start** or **Stop listening**, **History**,
**Move to the next screen**, **Settings** and **Quit**.

- **Hovering over a line pauses what plays**, and it goes on when the mouse leaves or the card closes. This
  uses Windows' media controls, the same as the play key on a keyboard, so it works for apps that take part,
  such as browsers. For the others (a call, some players), Glossa keeps the line where it is while you read
  and catches up afterwards.
- **Previous line** shows what was said before; the sound can't be rewound. It returns to now when the mouse
  leaves or you press Next.
- **History:** the clock button in the toolbar opens a window with every finished line since you started Glossa
  and its translation. [More below](#history).
- **Without the mouse,** press **Windows + Alt + E**, in any app. Glossa pauses what plays and frames a word, in the
  last line if none is on screen. The arrow keys move, Enter opens the word's card, and A and D go to earlier and later
  lines, all [as in the browser](../../docs/features.md#keyboard-shortcuts-while-watching). Esc or the shortcut ends it,
  and your app has the keyboard back. Until you press it, Glossa takes no key but this one, and that only while it
  has lines to show. Choose another shortcut, or none, in Settings. A game in exclusive full screen may minimise when
  Glossa takes the keyboard; borderless full screen doesn't.
- **Subtitle styles, your own colors, text size, background and high contrast** are in Settings, under **Look**.
  The history window keeps its page colors.
- **The toolbar** shows when the mouse is near the subtitles, and only within half a minute of the last line.
  Drag "Glossa" to move the subtitles up or down.
- **An app stays silent for Glossa?** Set **Listen to** in Settings to the output device. Microsoft Teams is
  [reported](https://github.com/microsoft/Windows-classic-samples/issues/414) to need this.
- **When the sound pauses,** the last line stays on screen, and the sentence goes on where it stopped. The line
  hides when you switch to another window.

### History

Scroll back to something you missed. Words work as they do in the subtitles: click one for its card, and save it with
the star, together with its line. Point at a line for buttons that translate it, if it isn't yet, or explain it with AI.
By keyboard, press **Windows + Alt + E** and then <kbd>H</kbd> to open it. In it, <kbd>E</kbd> picks a word of the newest
line, the arrow keys go to other words and lines, <kbd>Enter</kbd> opens the card and <kbd>Esc</kbd> closes it.

Subtitles go on while the window is open. **Clear** forgets the lines, and so does quitting Glossa.

### The built-in translator

It uses the [models Mozilla trains for Firefox](https://github.com/mozilla/translations), on your processor: no key,
no other program, and no internet once a language is downloaded. It knows about 55 languages, and translates between
two others by way of English. A line takes 10 to 50 ms, and each model about 50 to 100 MB of memory while it's used.
In a word card, the word's meaning is taken from the translation of its sentence, so "right" in "I'll be right back"
isn't the opposite of "left".

It translates each sentence by itself. DeepL and AI models see the lines before it, and do better with slang and
with who "he" is. On the [translation check](../../docs/translation-and-ai.md)'s Japanese cases it passes 30 of 40 (23 of
30 lines, 7 of 10 words). It needs a processor with AVX2 (most since 2013).

### Better lines

These models can be added in Settings. They run on your computer.

- **More accurate lines** (714 MB): a second model hears the last seconds again and corrects the words and
  punctuation of the line while it's spoken. A finished line doesn't change any more. It knows 25
  European languages and needs about 1 GB more memory, on an NVIDIA graphics card if
  you have one. In a talk show and in read English it brought the wrong words from about 11 % to 6 %.
- **More accurate lines in Japanese** (705 MB): the same with a model made for Japanese, Haas. You're offered it once
  you listen to Japanese. It needs about 2 GB more memory, on the graphics card if Glossa uses it. If an NVIDIA card has less than 3 GB
  free, or the card gets full or busy later, this model runs on the processor instead, which leaves the card to the video. In 32
  minutes of recordings it brought the wrong characters from 28 % to 4 % when people read aloud, and from 25 % to 17 %
  when they talked freely. The first time, it can take ten seconds or more until it starts correcting. Chinese and Korean have
  no second model yet.
- **Speech over music** (15 MB): a small model turns music down before the speech is recognised. It's off until you
  add it. It helps most when the music is as loud as the speech or louder, needs about half of one processor core, and doesn't stop lyrics from showing up while nobody talks.

## The browser extension

On YouTube and other video sites, the [extension](../../README.md) does more than listening can: it uses the
video's own subtitles. The app carries it and helps you add it to Chrome, Edge or Brave, under **Settings →
Browser extension → Set up**. You need three steps in the browser, once: open its extensions page, turn on
**Developer mode**, and choose the folder with **Load unpacked**. Glossa copies the address and the folder for
you. It can't do these steps itself: browsers only let programs add extensions from their stores.

- **Leave Developer mode on.** The browser switches the extension off without it.
- **Updates:** a newer app replaces the extension's files when it starts. The extension uses them the next
  time the browser starts, or right away with **Use the new version** in its popup. Nothing is downloaded: the
  files come with the app.
- **While the extension shows subtitles, stop listening** in the app, or you'll see them twice.
- **To remove it,** remove Glossa on the browser's extensions page, quit the app and delete the folder
  `%LOCALAPPDATA%\org.glossa.desktop\browser-extension`.
- **Firefox** only keeps extensions that Mozilla has signed. Glossa's releases are signed without a page in
  Mozilla's store, and an app built after its version's release carries that file. **Add to Firefox** then opens it in
  Firefox, where you press **Add**. Do the same after an update of the app. Other builds don't show the button.

## Saved words

The app and the extension share one list of saved and known words, and removing the extension doesn't lose them.
This is on by itself for an extension that the app set up; otherwise turn on **Share words with Glossa's desktop
app** in the extension's settings, under **Saved words**. **Back up** and **Restore a backup** are in the app's
settings too; backups go to your Downloads folder.

The list is the file `words.json` in `%LOCALAPPDATA%\org.glossa.desktop`. When it starts, the app tells Chrome, Edge,
Brave and Firefox where it is, for your user only, under `HKCU\Software\…\NativeMessagingHosts\com.glossa.words`. The browser
starts `glossa-desktop.exe` for a moment, without a window, when the extension saves a word or you come back to the
browser. If you move the app, open it once from its new place.

## What it needs

- **Windows 11.** On Windows 10, leaving Glossa's own Listen voice out of the sound isn't officially
  supported; if it fails, Glossa listens to the output device instead and hears that voice too.
- **A fairly fast processor (4 cores or more), or an NVIDIA graphics card** (about 1 GB of its memory, 2 GB with
  the second model, 3 GB with the one for Japanese) with a recent driver. Glossa uses the graphics card if there is one, and the processor if that
  fails or if you choose it.
- **AMD and Intel graphics** may work too, but nobody has tried them yet. The first time you listen, Glossa has the
  graphics card and the processor recognise the same short recording, which can take a minute. It uses the
  graphics card only if it gets the words right and is faster. If it fails later, Glossa goes on with the processor.
  Settings say when that happened and let you try again, and a new driver is tried by itself.

Linux and macOS: the app builds and opens, but can't listen there yet.

## What's been tried

On a real PC with Windows 11 and an NVIDIA RTX 3070:

- Live subtitles for real sound in English and Hungarian, with and without the second model.
- Hovering over a line to pause a video in the browser, subtitles over a full-screen video, and words shared with
  the extension in Chrome.
- Recordings of read and free Japanese, with the second model for it, on the graphics card and on the processor.
- Recordings of a talk show, also mixed with songs, and of read English, German and Hungarian. With a song as loud as
  the speech, turning music down brought the wrong words from 12 % to 10 %; with a much louder song, from 36 % to 24 %.

On GitHub's Windows machines, with every change to the app:

- The app runs over another window with scripted lines: they show, hovering holds a line, a click opens the
  word's card with its Wiktionary entry, the window below keeps the keyboard, and the taskbar stays. Windows + Alt + E brings
  the keyboard to Glossa, a word is looked up, and the window below gets the keyboard back. H opens the history, which
  then has the keyboard.
- The engine and the model download, and a recording made with Windows' own (English) voice is recognised with
  every word right, 1.2 to 2.2 times faster than real time on 4 processor cores. A much slower PC can't keep
  up; Glossa then says that it skipped some speech.
- Windows lets Glossa capture the sound of all other apps. These machines have no sound, so only silence was
  captured.
- The app is started as each browser would, and saves and returns the list of words.

The extension was added to Chromium on Linux with the steps above, and picked up new files from its folder, both
at a restart and from the popup. There it also shared words with the app
both ways, with the app open and closed. Edge, Brave and Firefox on Windows haven't been tried.

Not tried yet: the history window on a real PC, AMD and Intel graphics cards, live sound in other languages than
English and Hungarian, Japanese included, the second model without an NVIDIA graphics card, video players other than a browser, more than
one screen, and calls.

## Not here yet

- Starting and stopping listening from the keyboard.
- Japanese readings, the offline voice, and the browser's built-in AI models. The settings page
  offers only what works here.
- A page that lists and exports saved words. The extension's does it for both once they share their words.
- Subtitle files. The earlier version followed mpv and could read them; it needed mpv set up first, so
  listening replaced it.

## Privacy

The PC's sound goes from Windows to the speech engine inside the app. It's never saved and never leaves your
computer. The recognised lines are kept only in memory, until you quit Glossa or press **Clear** in the history, unless you save
them with the download button or save a word, which keeps its sentence.

What goes out is the same as with the extension: requests to the translator, AI model and dictionary
(Wiktionary) you use. Pressing **Download** fetches the speech engine
([NeMo-Speech.cpp](https://github.com/NVIDIA/NeMo-Speech.cpp), from GitHub) and the model
([Nemotron 3.5](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b), from Hugging Face) once. Adding
the model for more accurate lines fetches NVIDIA's
[Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) (licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) once, from Hugging Face. The one for
Japanese is [Haas-ja v1.5](https://huggingface.co/third-intelligence/Haas-ja-v1.5) by Third Intelligence
([Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0)), [converted by sakasegawa](https://huggingface.co/sakasegawa/Haas-ja-v1.5-GGUF) for the program that runs it,
[speech.cpp](https://github.com/nyosegawa/speech.cpp) (MIT); they're fetched once, from Hugging Face and GitHub. Adding
the model for speech over music fetches [DPDFNet](https://github.com/ceva-ip/DPDFNet) once, from the
[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speech-enhancement-models) project on GitHub; it cleans the
sound inside the app. Downloading a language for the built-in translator fetches Mozilla's model
([MPL 2.0](https://www.mozilla.org/MPL/2.0/)) once, from the copies on
[Glossa's GitHub page](https://github.com/amngy/glossa/releases/tag/translation-models), or from Mozilla's storage at Google
(`storage.googleapis.com`) if that fails; what's
translated stays on your computer. All of them are pinned and checked by SHA-256. API keys are kept in Windows Credential Manager, not in a file.

## Build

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

## How it fits together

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
src-tauri/src/speech/ Rust: capturing the sound, the speech engine, its download, AMD and Intel graphics
src-tauri/src/translate/ Rust: the built-in translator's files and their download. The translator itself is packages/translator
src-tauri/translate-kernel/ What its engine, fxtranslate, needs to build its fast part on Windows
src-tauri/src/extension.rs Rust: the browser extension's files; apps/extension/lib/app-update.ts notices new ones
src-tauri/src/keyboard.rs Rust: the shortcut, and which window has the keyboard
src-tauri/src/words.rs Rust: the shared words' file, and the browser's way to it
src-tauri/src/        Rust: the media controls, the overlay's place on the screen, the credential store
```
