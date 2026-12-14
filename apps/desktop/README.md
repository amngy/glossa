# Glossa desktop (mpv)

Glossa's interactive subtitles over [mpv](https://mpv.io), outside the browser. A transparent window lies
over mpv's video and shows the same overlay as the extension: click a word for its card, hover to pause,
jump between lines, translations under each line. Everywhere else, clicks go through to mpv.

It's a [Tauri](https://tauri.app) app that you build yourself. It reuses the extension's overlay and
`packages/core` unchanged; this folder only adds the window, the link to mpv and a short settings page.

## Build

You need [Node.js](https://nodejs.org) 22.13 or newer, [pnpm](https://pnpm.io/installation) 11 and
[Rust](https://rustup.rs) 1.82 or newer, plus Tauri's
[system prerequisites](https://v2.tauri.app/start/prerequisites/):

- **Windows 10 or 11:** the Microsoft C++ Build Tools ("Desktop development with C++"). WebView2 is
  already part of Windows.
- **Linux:** `libwebkit2gtk-4.1-dev`, `build-essential`, `libssl-dev`, `libayatana-appindicator3-dev`,
  `librsvg2-dev` (Debian and Ubuntu names).
- **macOS:** Xcode's command line tools.

Then, from the repository's root:

```bash
pnpm install
pnpm --filter @glossa/desktop app
```

The first build takes a few minutes. The app is `apps/desktop/src-tauri/target/release/glossa-desktop`
(`glossa-desktop.exe` on Windows), a single file (8 MB on Linux) that you can move anywhere.

## Set up mpv

Glossa talks to mpv through mpv's IPC socket. Add this line to `mpv.conf`, so every mpv window has it:

| System | `mpv.conf` | Line |
| --- | --- | --- |
| Windows | `%APPDATA%\mpv\mpv.conf` | `input-ipc-server=\\.\pipe\mpv-glossa` |
| Linux, macOS | `~/.config/mpv/mpv.conf` | `input-ipc-server=/tmp/mpv-glossa` |

Or start mpv with `--input-ipc-server=…`. Another address can be set in Glossa's settings.

## Use

1. Start Glossa. It has no window of its own: it waits for mpv, and its icon in the tray (notification
   area) opens Settings or quits.
2. In Settings, choose a translator and, if you like, an AI model (Ollama, LM Studio, LibreTranslate, DeepL
   or Claude). Settings open from the tray icon or the gear in Glossa's toolbar.
3. Play a video with subtitles in mpv. Glossa follows mpv's window and shows the subtitle track mpv has
   selected; mpv's own subtitles are hidden meanwhile. Switch tracks in Glossa's toolbar or in mpv.

Where the lines come from:

- **A subtitle file** next to the video (or loaded with `--sub-file`): Glossa reads the whole file, so
  next/previous line and translating ahead work as in the browser.
- **A track inside the video** (most `.mkv` files): Glossa takes each line as mpv shows it. Lines that
  haven't played yet aren't known, so "next line" stops at the newest one.
- **A file you pick** with the file button in Glossa's toolbar (`.srt`, `.vtt`, `.ass`, `.ttml`).

The space bar pauses mpv while Glossa's window has the keyboard (after you click a word).

## Platforms

| | Windows | Linux (X11) | Linux (Wayland), macOS |
| --- | --- | --- | --- |
| Follows mpv's window | Yes | Yes | No: Glossa covers the main screen, which suits mpv in full screen |
| Over full-screen mpv | Expected (borderless full screen); not yet tried | Not in the openbox test (see below) | Not tried |
| API keys | Credential Manager | Secret Service (GNOME Keyring, KWallet) | Keychain on macOS |

Windows is the main target, and none of this has been run on Windows yet: the Windows code compiles, and
the app was tried on Linux (X11, openbox, mpv 0.37). There, Glossa followed mpv's window as it moved,
resized and minimized; lines from a file and from a track inside the video showed and translated; words
opened their card; hovering paused mpv; and clicks elsewhere reached mpv. With mpv in full screen, the
overlay was sized right but openbox drew mpv over it.

## Not here yet

- Stremio's desktop app, VLC and MPC-HC (#58).
- Subtitles from sound (the companion), Japanese readings, the offline voice and the browser's built-in
  translator and models. The settings page offers only what works here.
- Saved words are kept, but there's no export page yet; the extension's export doesn't see them.

## Privacy

The same as the extension: nothing goes anywhere except to the translator, AI model and dictionary
(Wiktionary) you use, and nothing else is sent to them. The app talks to mpv on your computer only.
API keys are kept in your system's credential store, not in a file. Building the app downloads Rust
crates and npm packages once.

## How it fits together

```
src/overlay.tsx      The overlay window: the extension's Overlay, a DesktopController, the link to mpv
src/controller.ts    DesktopController: mpv's tracks, files and clock for the shared SubtitleController
src/player.ts        MpvPlayer (what the controller expects of a <video>) and ShownLines (embedded tracks)
src/mpv.ts           mpv's JSON IPC protocol
src/click-through.ts Lets the mouse through to mpv except over Glossa's own parts
src/background.ts    The extension's background worker, in the page: translators, AI models, Wiktionary
src/shim/imports.ts  What the extension imports from WXT: storage, messaging, the page's lifetime
src/settings.tsx     The settings window
src-tauri/src/       Rust: mpv's socket or pipe, following mpv's window, subtitle files, the credential store
```
