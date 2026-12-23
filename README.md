<p align="center">
  <img src="docs/media/logo.svg" width="96" height="96" alt="Glossa's logo: a white Greek letter gamma and two red dots on blue">
</p>

<h1 align="center">Glossa</h1>

<p align="center">
  <b>Click any word in the subtitles. Understand it.</b><br>
  Free subtitles for people learning a language, for videos, shows, games and podcasts.
</p>

<p align="center">
  <a href="https://github.com/amngy/glossa/releases/latest"><img src="docs/media/button-windows.png" height="56" alt="Download for Windows"></a>
  <a href="#browser-extension"><img src="docs/media/button-browser.png" height="56" alt="Add it to your browser"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/glossa-loop-still.webp">
    <img src="docs/media/glossa-loop.webp" width="100%" alt="Animation: sound turns into a Japanese subtitle, a click on the word 海 shows that it means sea, and the same works for a show, a game and a podcast.">
  </picture>
</p>

<details>
<summary><b>▶ Watch it with music</b> (36 seconds; it starts muted, so turn the sound on)</summary>

https://github.com/user-attachments/assets/f43a1425-5b42-4905-9dba-58fb51ed62dc

</details>

## What it does

- **Click a word** to see what it means, with a dictionary entry. Connect an AI model if you'd like it explained in its
  sentence.
- **Read the whole line** in your own language, right below the original.
- **Save words** as you watch. The browser extension can turn them into flashcards for [Anki](https://apps.ankiweb.net).

<p align="center">
  <img src="docs/media/word-card.webp" width="720" alt="A Japanese subtitle with the word 海 picked. Its meaning, sea, is under the word, and a card above shows the dictionary entry and a short explanation.">
</p>

There are two ways to use it, and you can have both:

| | Works with | Where the subtitles come from |
| --- | --- | --- |
| [**Windows app**](#windows-app) | Anything that plays on your PC | Glossa listens and writes them, on your PC |
| [**Browser extension**](#browser-extension) | YouTube and many other video sites | The video's own subtitles, so they're more exact |

## Get it

Both are free and [open source](#license), with no account and no ads.

### Windows app

1. Open the [latest release](https://github.com/amngy/glossa/releases/latest) and download the file ending in
   `-windows.exe`. That file is the whole app. There's nothing to install, and you can keep it anywhere.
2. Open it. Windows may say **"Windows protected your PC"**, because Glossa has no paid certificate that tells Windows who
   made it. Click **More info**, then **Run anyway**. The code is public, so anyone can check what it does.
3. Glossa's settings open. Choose the language you listen to and press **Download**. This gets the speech model, once
   (745 to 845 MB, depending on your graphics card).
4. Under **Translation**, choose a translator. Without one, you still get dictionary entries.
   [Which one should I pick?](#translation-and-ai-options)
5. Play something.

It's made for Windows 11, with a fairly fast processor or an NVIDIA graphics card. AMD and Intel graphics are
used if they turn out faster than the processor, which hasn't been tried on a real one yet. More about the app: [Desktop app](#desktop-app-windows).

### Browser extension

Glossa isn't in the browsers' extension stores, so adding it takes a few more clicks than usual.

**The easy way, with the Windows app (Chrome, Edge or Brave):** open Glossa's settings, go to **Browser extension** and
press **Set up**. It shows you three short steps and keeps the extension up to date afterwards.

**By hand, or on a Mac or Linux:**

1. From the [latest release](https://github.com/amngy/glossa/releases/latest), download the file ending in
   `-chrome.zip` (Chrome, Edge, Brave), or the one for Firefox (see step 3).
2. **Chrome, Edge or Brave:** unzip it into a folder you will keep. Open `chrome://extensions` (or
   `edge://extensions`), turn on **Developer mode**, click **Load unpacked**, and choose that folder.
3. **Firefox** (140 or newer): if the release has a file ending in `-firefox.xpi`, it's signed by Mozilla.
   Download it, then on Firefox's **Add-ons and themes** page click the gear, choose **Install Add-on From
   File** and pick it. Do the same for a new version. With only the `-firefox.zip`, open
   `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and choose the zip. Firefox removes
   temporary add-ons when it closes, so load it again after a restart.

The settings page opens when you install Glossa. Pick your native language, then open any YouTube video
that has subtitles.

Unless the desktop app set it up, Glossa doesn't update itself. To update in Chrome, Edge or Brave, replace the
folder's contents with the new zip's and click the reload button on the extensions page.

## Set it up your way

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/media/settings-dark-still.webp">
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/settings-light-still.webp">
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/settings-dark.webp">
    <img src="docs/media/settings-light.webp" width="100%" alt="Animation of Glossa's settings: choosing Japanese as the language to listen to, downloading the speech model once, choosing a translator, making the subtitles bigger, and blurring the translation until the mouse is over it.">
  </picture>
</p>

In the Windows app you choose the language, the translator and, if you like, an AI model. The browser extension also lets
you change the size and position of the subtitles, or blur the translation until you point at it, so you can guess first.

## Your data stays yours

- Glossa has no server, no account, no ads and no tracking.
- What your PC plays is turned into text on your PC. The sound is never saved or sent anywhere.
- Words you click are looked up in Wiktionary. Lines and words go to the translator or AI model **you** choose, and some
  of those run on your own computer.

The full list of what is sent where is under [Privacy](#privacy).

## Good to know

- **Glossa is young.** The Windows app is new and has been tried on very few PCs. If something doesn't work, please
  [tell us](https://github.com/amngy/glossa/issues).
- **Subtitles made from sound contain mistakes**, more so with music, noise or several people talking at once. Translations
  and AI explanations can be wrong too.
- **The extension** works on YouTube and on most pages with a normal web video, in Chrome, Edge, Brave and Firefox on a
  computer. Netflix, Prime Video, Disney+ and Firefox for Android are experimental and untested.

---

# All the details

[Features](#features) · [Keyboard shortcuts](#keyboard-shortcuts-while-watching) ·
[Translation and AI](#translation-and-ai-options) · [Desktop app](#desktop-app-windows) · [Other sites](#other-sites) ·
[Web player](#web-player-build-it-yourself) · [Privacy](#privacy) · [Optional packs](#optional-packs) ·
[Subtitles from sound](#subtitles-from-sound) · [Saved words and Anki](#saved-words-and-anki) ·
[Build from source](#build-from-source) · [Development](#development) · [License](#license)

## Features

Glossa is an open-source alternative to tools like LingoPie and Language Reactor. You choose which translation and AI
services it talks to, and you can run every one of them yourself.

- **Interactive subtitles.** Glossa replaces YouTube's captions with its own, made of words you can click.
  It uses the video's own subtitles, including auto-generated ones. If a video has none, load a `.srt` or
  `.vtt` file with the file button in Glossa's toolbar.
- **Any video on the web.** On other sites, click Glossa's toolbar button and choose **Subtitles for the
  video on this page**. Glossa uses the video's own subtitle tracks, or a `.srt` or `.vtt` file you load.
  If the page also has subtitles in your language, they become the line translation.
  See [Other sites](#other-sites).
- **Word cards.** Click a word to see its translation, dictionary definitions from Wiktionary (with an
  AI model, a "Look up with AI" button covers words Wiktionary lacks, or all words when it can't be reached), and, with an AI model, an explanation of what it means
  *in this sentence*: grammar, conjugation, idioms. The model can run on your own computer, free and
  private. The Listen button reads the word aloud with an on-device voice for its language, if you have
  one, or with the opt-in offline voice pack. Voices that send the text to an online service are never used.
- **Line translation.** Each line's translation is shown below it. You can show it, blur it until you hover,
  or hide it (<kbd>Q</kbd>). Transcribed speech keeps the line before above the current one; its translation
  is off unless you turn it on in Settings → General.
- **Made for studying.** The video pauses while your mouse is over the subtitles. It can also pause
  automatically after every line. Both are toggles in the overlay's toolbar (the mouse and the
  "line" pause buttons). Jump to the previous or next line, or replay the current one.
- **Explain a line.** Ask the AI to break down a whole sentence.
- **Saved words.** Star words as you watch. They stay highlighted in later videos. Export them as CSV or
  as an Anki deck, along with the sentence they appeared in, or [back them up](#saved-words-and-anki) and restore them. The
  desktop app can share the same list. Mark words you already know with the check on
  the word card: they're never highlighted. In Settings you can also underline every word you haven't
  saved or marked, so the new ones stand out.
- **Readings (optional).** Chinese lines can show pinyin over each character, with the tone marks the word
  needs (银行 yínháng); it's built in and works offline. Japanese lines can show furigana over each kanji,
  or romaji over each word instead (は as "wa", 東京 as "tōkyō"). Both need the "Japanese readings" pack
  from Settings; see [Optional packs](#optional-packs), and work in Chrome and Edge only for now.
- **Subtitles from sound (optional).** For a video with no subtitles at all, Glossa can listen to the tab's
  audio and write them on your device, with a Whisper speech pack or Chrome's built-in recognition. Lines
  show up a few seconds after they're spoken, so rewind to read one. On YouTube, an experimental mode
  transcribes ahead from the audio the player has already loaded. Chrome and Edge; see
  [Subtitles from sound](#subtitles-from-sound).
- **Zero setup by default.** It works out of the box with YouTube's own translations, Chrome's on-device
  translator and Wiktionary. Add DeepL, LibreTranslate or an AI model only if you want them.
- **Private.** No Glossa account, server, analytics or tracking. See [Privacy](#privacy).

### Keyboard shortcuts (while watching)

| Key | Action |
| --- | --- |
| <kbd>A</kbd> | Previous line |
| <kbd>S</kbd> | Replay the current line |
| <kbd>D</kbd> | Next line |
| <kbd>Q</kbd> | Translation: show → blur → hide |
| <kbd>Esc</kbd> | Close the word card |

## Translation and AI options

Everything is set up on the settings page. You can open it from the toolbar popup or from the gear icon
under the subtitles.

**Translation** is used for word cards, and for lines when YouTube has no translation of its own. If you pick
DeepL or an AI model, lines are translated with it even when YouTube has a translation, since YouTube's machine
translation often misses the point (Japanese especially); YouTube's version shows while yours loads.

| Option | Cost | Notes |
| --- | --- | --- |
| Built-in browser translator (default) | Free | Runs on your device. Chrome or Edge 138+. Downloads a language pack the first time you use a language pair. |
| [LibreTranslate](https://libretranslate.com) | Free if you host it | Open source. Run it with `docker run -p 5000:5000 libretranslate/libretranslate`, or use any instance. |
| [DeepL](https://www.deepl.com/pro-api) | Free tier: 500k characters per month | High quality. Needs an API key. |
| AI model | Depends on the model | Uses the model you set up below. Good with slang and context. |

**AI explanations** are optional. They explain a word or line in context. The model also sees the few
subtitle lines before and after (within the same scene), so it can tell who "he" is or which meaning of a
word fits. AI translation uses them the same way, and DeepL gets them as context.

| Option | Cost | Notes |
| --- | --- | --- |
| Built into the browser | Free, on your device | Chrome's own model (Gemini Nano). Chrome 138+ on a computer with 22 GB free disk space and a GPU with more than 4 GB of memory or 16 GB of RAM. Writes English, Spanish, Japanese, German and French. |
| Glossa's on-device model | Free, on your device | Downloads [Qwen3.5](https://huggingface.co/Qwen) once and runs it on your graphics card with [WebLLM](https://github.com/mlc-ai/web-llm), even offline. Pick Standard (1.1 GB, recommended), Large (2.4 GB, needs about 4 GB of GPU memory) or Best (5.1 GB, needs about 8 GB). Chrome and Edge only for now. |
| Claude (Anthropic) | Pay per use | Paste an API key from [console.anthropic.com](https://console.anthropic.com). Defaults to Claude Sonnet 5.6. The best explanations, at about $0.002 each. |
| Ollama, LM Studio or another server | Free if you run it | Any OpenAI-compatible server: [Ollama](https://ollama.com) (`http://localhost:11434`), [LM Studio](https://lmstudio.ai) (`http://localhost:1234/v1`), OpenRouter, a vLLM server, and so on. Good models: `gemma4:e4b` (best in our Japanese test), `qwen3.5:9b` or `qwen3.5:4b`. |

How local models compare on Japanese → English (40 lines and words from
`packages/core/eval/ja-en.json`, through Ollama on an RTX 3070 with 8 GB, October 2026):

| Model | Passed | Median per call |
| --- | --- | --- |
| `gemma4:e4b` | 36 / 40 | 0.2 s |
| `gemma4:12b-it-qat` | 37 / 40 | 0.8–1.7 s (7.2 GB: a quarter runs on the CPU) |
| `gemma4:26b-a4b-it-qat` | 35 / 40 | 0.75 s (15 GB, two thirds on the CPU; only 4B active, so still fast) |
| `qwen3.5:9b` | 34 / 40 | 0.3 s |
| `qwen2.5:7b` | 29 / 40 | 0.1 s |
| `qwen3.5:4b` | 28 / 40 | 0.2 s |
| `translategemma:4b` | 28 / 40 | 0.2 s (a translation-only model: fine for lines, weaker on single words) |
| `demonbyron/HY-MT1.5-7B` | 28 / 40 | 0.15 s (December, with its own prompt format. Translation only: explanations and "Look up with AI" use the same model, so pick a general model if you want those) |
| `aya-expanse:8b` | 27 / 40 | 0.2 s |
| `demonbyron/HY-MT1.5-1.8B` | 27 / 40 | 0.1 s (December, like the 7B; still translates the nearby lines now and then) |
| `deepseek-r1:8b` | 26 / 40 | 5.6 s (it thinks first, and sometimes returns nothing) |

The pass check is rough (it looks for phrases a good translation contains), and some misses are fair
translations, so read the outputs too: `pnpm --filter @glossa/core eval <model>` runs it on your machine.
A smaller Spanish → English set (18 cases, `es-en.json`; run it with `EVAL_SUITE=es-en.json`) gave
`gemma4:e4b` 18, `qwen3.5:9b` 17, `translategemma:4b` 16, HY-MT 7B 14 and `qwen3.5:4b` 14. A Turkish → English
set (14 cases, mostly lines with nearby lines that must not be translated, `tr-en.json`) gave `gemma4:e4b` 12,
HY-MT 7B 10, `translategemma:4b` 9, `aya-expanse:8b` 9 and HY-MT 1.8B 5. Only models served by Ollama have been measured;
Glossa's packaged on-device models are not in these tables yet.

A harder Japanese set (25 idioms, grammar patterns, Kansai dialect, sarcasm and subjects only the context
gives; `EVAL_SUITE=ja-en-hard.json`) separates the small models: `gemma4:12b-it-qat` 25, `gemma4:26b-a4b-it-qat`
25, `gemma4:e4b` 24, `qwen3.5:9b` 24, `translategemma:4b` 15, `qwen3.5:4b` 13. On both sets the bigger Gemma 4
models are not clearly better than `gemma4:e4b`, only slower on an 8 GB card, so `gemma4:e4b` stays the
recommendation. With 16 GB or more of video memory, `gemma4:26b-a4b` or `gemma4:31b` fit entirely and are
worth trying; nobody has measured them on such a card yet.

How Claude models compare on explanations (77 words and lines in 27 languages from `explain.json`, December 2026).
Two Claude models judged the answers without seeing which model wrote them, so the counts are a guide:

| Model | No flaw (reviewer 1 / 2) | Median per call | Cost each |
| --- | --- | --- | --- |
| `claude-sonnet-5-6` (default) | 74 / 71 of 77 | 1.3 s | $0.0019 |
| `claude-opus-5-5` | 75 / 72 of 77 | 2.6 s | $0.0054 |
| `claude-haiku-5-5` at medium effort (Glossa sends low) | 62 / 47 of 77 | 2.7 s | $0.0003 |

Both sections have a **Test** button. Ollama normally refuses requests from browser extensions; Glossa
handles that for you in Chrome and Edge. If you still get a 403 (for example in Firefox), set the environment
variable `OLLAMA_ORIGINS=chrome-extension://*,moz-extension://*` and restart Ollama.

The on-device models aren't part of the extension download, which stays small for people who don't use
them; only their compiled GPU code (about 6 MB per size) ships with Glossa. Small models make more
mistakes than Claude or a bigger model on your own server, so treat their explanations as hints.

**One server for a household or classroom.** Run Ollama or LibreTranslate on one computer and point
everyone's Glossa at it; nothing leaves your network, and there is nothing to build.

- *Ollama:* start it with the environment variable `OLLAMA_HOST=0.0.0.0` so other devices can reach it. In
  each person's Glossa, choose **Ollama, LM Studio or another server** and enter
  `http://<that computer's address>:11434`.
- *LibreTranslate:* `docker run -p 5000:5000 libretranslate/libretranslate`, then pick LibreTranslate and
  enter `http://<that computer's address>:5000`.

Each browser asks for permission to reach that address when you save. Traffic inside a home network is
plain HTTP, so don't expose these ports to the internet.

## Desktop companion (optional, Windows)

A small program that recognises speech on your own graphics card, for features that turn audio into
subtitles (see [Subtitles from sound](#subtitles-from-sound)): "transcribe ahead" on YouTube uses `large-v3`,
and live tab audio on any site uses Nemotron 3.5 streaming, which shows each line word by word while it's
spoken. It needs an NVIDIA GPU (about 4 GB of video memory for `large-v3` and 1 GB more for Nemotron once live
mode is used; without one it falls back to the CPU), a recent NVIDIA driver (Nemotron's runtime is built for
CUDA 13), [uv](https://docs.astral.sh/uv/) and Chrome, Edge or Brave.

1. In `apps/companion`, run `powershell -ExecutionPolicy Bypass -File install-windows.ps1 -Download`.
   It registers the companion for your user (no admin rights) and, with `-Download`, fetches the Python
   packages and CUDA libraries (about 1-2 GB, PyPI), the `large-v3` model (about 3 GB, Hugging Face),
   NVIDIA's NeMo-Speech.cpp runtime (about 100 MB, GitHub) and the Nemotron 3.5 streaming model (about
   740 MB, Hugging Face) into `apps/companion/nemotron`. Both Nemotron files are pinned and checked by SHA-256.
2. Restart the browser and reload Glossa. The extension ID is fixed by the `key` in `wxt.config.ts`.
3. In Settings → Optional packs, turn on **Use the desktop companion for speech recognition**. The
   switch shows whether the companion answers and which models it runs (the first answer takes a few seconds
   while it loads the model).

The companion only runs while the browser has it open, has no window, and reads audio only from Glossa
over the browser's native messaging. After step 1 it never goes online.

## Desktop app (Windows)

An early app that shows Glossa's subtitles over anything that plays on your PC: a browser, a video player, a
call. It listens to the PC's sound, recognises the speech on your own computer and shows each line on the
screen while it's spoken, with the same word cards and translations as the extension. No other program is
needed; the app downloads its speech model (745 to 845 MB, depending on your graphics card) when you ask
it to. It can also set up the browser extension. It's only been tested on
GitHub's Windows machines so far, which have no sound. [Get it here](#windows-app), and see
[apps/desktop/README.md](apps/desktop/README.md) for how to use it and what has been tried.

## Other sites

Glossa doesn't run on other sites until you ask it to, so it needs no access to them at install time.

1. Open the page with the video and click Glossa's toolbar button.
2. Choose **Subtitles for the video on this page**. Glossa follows the largest video that's playing.
3. If the video has no subtitles of its own, click the file button in Glossa's toolbar (hover over the video)
   and pick a `.srt`, `.vtt`, `.ass` or `.ttml` file. Glossa guesses the language from the file name (`movie.es.srt`) or
   the text; correct it in the toolbar if needed.

Tick **Always on <site>** in the popup to start Glossa there by itself; the browser asks for access to that
site. Remove sites under **Other sites** on the settings page.

**Stremio Web** (`web.stremio.com`) draws subtitles from files it downloads itself. Glossa reads those files
and lists each one in its toolbar by language. The subtitle you pick in Stremio becomes Glossa's; one in your
own language becomes the line translation, and Stremio's own subtitles are hidden while Glossa shows its
own. Tick **Always on web.stremio.com** in the popup: started from the button instead, Glossa only sees the
subtitles Stremio downloads after that, so pick the subtitle again in Stremio, and it has to guess their
language from the text. The Stremio desktop app can't load extensions.

**Crunchyroll** (`www.crunchyroll.com`) has no subtitles in the spoken language (no Japanese subtitles for
Japanese audio), so the study line comes from the sound: transcribe the audio (Alt+T). Glossa downloads
Crunchyroll's official subtitles in your own language and uses them as the line translation. Tick
**Always on www.crunchyroll.com** in the popup, so Glossa sees the episode's subtitle list as it loads, and
turn Crunchyroll's own subtitles off: with them on, it plays a video with the text burned into the picture.

**Netflix** (`www.netflix.com`, experimental and **untested**: nobody has tried it on a live account yet, see
[#9](https://github.com/amngy/glossa/issues/9)). Glossa asks Netflix's player for WebVTT subtitles (or reads
its usual TTML ones) and downloads the ones in the spoken language and in your own language; Netflix's own subtitles are hidden while
Glossa shows its own. Netflix only gives out the addresses of a few subtitle tracks; for another one, Glossa
has Netflix's player switch to it for a moment, so its subtitles may change briefly when a title starts.
Tick **Always on www.netflix.com** in the popup. Titles whose subtitles are images have
no text to read; transcribe the audio instead.

**Prime Video** (`www.primevideo.com`, and `www.amazon.com`, `.co.uk`, `.de`, `.co.jp`; experimental and
**untested**, see [#80](https://github.com/amngy/glossa/issues/80)). Glossa reads the subtitle list Prime
Video's player loads and downloads the files in your own language and in the spoken language you last
picked in the popup (the list doesn't say which audio plays). Prime Video's own subtitles are hidden while
Glossa shows its own. Tick **Always on** for the site in the popup.

**Disney+** (`www.disneyplus.com`, experimental and **untested**, see
[#83](https://github.com/amngy/glossa/issues/83)). Glossa reads the address of the title's playlist from
Disney+'s player and downloads the subtitles in your own language and in the spoken language you last
picked in the popup, piece by piece as Disney+ stores them. It follows the player's own clock and seeks
through the player. Tick **Always on www.disneyplus.com** in the popup, and reload the page if a title
was already open.

Limits: subtitles a site draws itself (rather than as `<track>` elements) aren't read, so load a file
instead. Cross-site subtitle tracks only load if the site allows it. If a player puts the bare video
element into fullscreen, nothing can be drawn over it, so the browser shows the subtitles without clickable
words. Most players put their whole player into fullscreen, and Glossa works there.

## Web player (build it yourself)

`apps/player` is Glossa as a web app (PWA) for your own video files, with the same subtitles, word cards
and saved words. It's for devices that can't run the extension: tablets, phones, TVs, or a browser you
don't want an extension in. There's no hosted copy; you build it and serve it yourself.

```bash
pnpm install
pnpm --filter @glossa/player build     # static files in apps/player/dist
pnpm --filter @glossa/player preview   # serves them at http://localhost:4173
```

Any static file server works too, for example `python3 -m http.server -d apps/player/dist`. Open the page,
press **Open files** and pick a video together with its subtitle files (.srt, .vtt, .ass or .ttml), or drop
them on the page. A subtitle file in your own language becomes the translation. Name files like
`movie.ja.srt` so Glossa knows their language; otherwise it guesses and lets you correct it in the toolbar.

- **Install it as an app** from the browser's menu. Browsers only allow that, and offline use, from
  `localhost` or an HTTPS address. To use it on a phone or TV, serve `dist` over HTTPS on your network (for
  example behind a reverse proxy with a certificate). Over plain HTTP the player still works, just not
  installed or offline.
- **Translator and AI.** The browser's built-in translator and AI only exist in Chrome and Edge on
  computers. Elsewhere, point the player at Ollama, LM Studio or LibreTranslate on a computer in your
  network (see [one server for a household](#translation-and-ai-options)). Because the player is a web page,
  the server has to allow its address: start Ollama with `OLLAMA_ORIGINS=<the player's address>`, for
  example `OLLAMA_ORIGINS=http://localhost:4173`. A player served over HTTPS can only reach servers over
  HTTPS or on `localhost`; browsers block plain HTTP from secure pages. Hosted services work only if they
  accept requests from web pages; the **Test** button tells you. DeepL doesn't, so it isn't offered.
- **Videos** play if the browser can play them: MP4 (H.264) and WebM everywhere, MKV often in Chrome.
  Subtitles inside the video file aren't read; extract them first, e.g. `ffmpeg -i movie.mkv movie.srt`.
- **Not in the player yet:** Japanese furigana and romaji (pinyin works), subtitles from sound, the offline
  voice, Glossa's downloadable on-device model, and Jellyfin or Plex libraries.

Keys: <kbd>Space</kbd> or <kbd>K</kbd> play and pause, <kbd>←</kbd> <kbd>→</kbd> jump 5 seconds,
<kbd>F</kbd> fullscreen, plus the [subtitle shortcuts](#keyboard-shortcuts-while-watching).

## Privacy

Glossa has no server, collects no analytics, and never sees your data. Only these requests leave your
browser:

- **Wiktionary** (`en.wiktionary.org`): words you click, to look up definitions.
- **The translator you chose**: words and lines you look at, and, for transcribed Japanese, Korean or Hindi
  with the word-order gloss on, the pieces of each line. The built-in browser translator runs on your
  device and sends nothing.
- **The AI model you chose**, if any: the word or line you ask about, with the lines around it, or the
  word when you press "Look up with AI". The two on-device options send nothing.
- **Hugging Face**, once, if you download Glossa's on-device model, and once per speech or voice pack you
  install. Hugging Face sees the download only; the audio and the words read aloud never leave your device.
- **Google**, once per language, if you turn on Chrome's built-in speech recognition in Settings and press the
  download button: a speech pack of about 60 MB. Google sees the download only. Recognition then runs on your
  device, and Glossa never uses Chrome's cloud recognizer: if the pack is missing or the browser can't keep
  recognition on the device, it stops instead. Only Google Chrome gets these packs: Brave, Chromium and Chrome for
  Testing offer the download but never finish it, so Glossa gives up after five minutes.
- **jsDelivr** (`cdn.jsdelivr.net`), once per pack, when you press Install on an [optional pack](#optional-packs).
  Nothing is requested from it otherwise.
- **Desktop companion** (optional): the audio goes to a program on your computer, never over the
  network. Only the one-time installs reach out: PyPI (Python packages, CUDA libraries), Hugging Face
  (models) and GitHub (NVIDIA's NeMo-Speech.cpp release).
- **YouTube**: Glossa reads the caption files the YouTube player already downloads, and, with
  "transcribe ahead" on, the audio it already downloaded. Neither is a new request.
- **The server of a video file**, only with "transcribe ahead" on and only after you start transcribing a page
  that plays a plain MP4 file and allow access to that server: Glossa downloads the file's index and the
  audio ahead of the playhead from it (see [Subtitles from sound](#subtitles-from-sound)). Nothing is sent
  to it but the requests for those parts of the file.

On other sites Glossa only reads the subtitle tracks the page already loaded, or the file you pick. It
sends nothing to those sites. On Stremio Web it reads the subtitle files and list Stremio already downloaded;
that's no new request either. On Crunchyroll it downloads one subtitle file per episode (two if there's
one in the spoken language) from Crunchyroll's own servers, the site you're watching. On Netflix it
downloads up to two subtitle files per title, from the addresses Netflix's own player lists. On Prime
Video it does the same with the files Prime Video's player lists; if the player's own listing has no
subtitles, Glossa asks Amazon once more with the player's own request. On Disney+ it downloads the
title's playlist and the subtitle pieces of up to two languages, from the addresses Disney+'s own player
was given.

Transcripts of YouTube videos you transcribed (the video ID and the lines) stay in the same storage, for the
last 30 videos, until you delete them in Settings → Optional packs.

The [desktop app](#desktop-app-windows) sends the same requests to the same services and keeps API keys in your
system's credential store. The PC's sound is recognised on your computer and is never saved or sent. Its speech
engine (GitHub) and speech model (Hugging Face) are downloaded once, when you press Download.
The [web player](#web-player-build-it-yourself) makes the same requests as the extension, and no others: the
dictionary, and the translator and AI model you chose. Your videos and subtitle files are opened from your
device and never uploaded. Its settings, keys and saved words are kept in the browser's storage for the
player's address, on that device only. A web page has no separate background script, so the player's own
page code reads the keys; nothing else runs on that address if you serve only the player there. If you'd
rather store no keys at all, use a server on your own network (Ollama, LM Studio, LibreTranslate).

Saved words that you [share with the desktop app](#saved-words-and-anki) stay on this computer, in a file in the app's
folder. The browser itself starts the app's program to read and write it (native messaging), so there's no
network connection and no port that a website could reach. Only Glossa's extension is let in.

API keys stay in your browser's extension storage on this device. They aren't synced, and only Glossa's
background script and its settings page read them. Glossa asks for permission to reach a server only when you save a setting
that uses it.

## Optional packs

Some features need data Glossa doesn't ship. Settings → **Optional packs** lists them with their size and
where they come from. Nothing is downloaded until you press Install. Each file is checked against a
checksum pinned in Glossa, stored in the extension's own storage, and used offline from then on. Remove a
pack in the same place to free the space. Packs are data only; the extension never runs downloaded code.

| Pack | Size | From | Used for |
| --- | --- | --- | --- |
| Japanese readings | 17 MB | jsDelivr (npm `@sglkc/kuromoji`, IPAdic) | Furigana over kanji, or romaji |
| Speech recognition (tiny) | 44 MB | Hugging Face (`onnx-community/whisper-tiny`) | Subtitles from sound |
| Speech recognition (base) | 80 MB | Hugging Face (`onnx-community/whisper-base`) | Subtitles from sound, more accurate |
| Offline voice | 207 MB | Hugging Face (`open-world-group/Supertonic-3-ONNX`) | Listen, when your system has no voice for the language |

The offline voice is [Supertonic 3](https://huggingface.co/open-world-group/Supertonic-3-ONNX) by Supertone, in a
third-party repackaging. Its weights are under the OpenRAIL-M licence, which restricts what they may be used for;
it isn't an open-source licence like Glossa's. It speaks 31 languages, not Chinese. Chrome and Edge only.

## Subtitles from sound

For videos with no subtitles at all. Install a speech pack in Settings → Optional packs, open the video,
click Glossa's toolbar button, pick the language being spoken and press **Transcribe this video's audio**.
Glossa asks once for permission to listen to tab audio. The video keeps playing as usual. That one button
also starts Glossa on the page, and Glossa remembers the spoken language for each site. After the first
time, <kbd>Alt</kbd>+<kbd>T</kbd> starts or stops it without the popup (change the key at
`chrome://extensions/shortcuts`). The browser only lets Glossa listen after a click or a shortcut, so it
never starts listening by itself.

- **On your device.** The tab's audio goes to Whisper running as WebAssembly on your CPU. Nothing is sent
  anywhere, and the audio isn't saved. Only the lines of text are kept, for as long as the page is open;
  on YouTube they're also saved in the browser (see below).
- **Or Chrome's built-in recognition (Google Chrome only).** Instead of a Whisper pack, turn on "Use
  Chrome's built-in speech recognition" in Settings → Optional packs and download its language pack (about
  60 MB, from Google, once per language). It runs on your device, the engine behind Chrome's Live Caption;
  Glossa never uses Chrome's cloud recognizer. Brave and Chromium offer the download but never finish it.
  No Arabic.
- **A few seconds behind.** Glossa cuts the audio at pauses and recognises each piece, so a line shows up
  after it was spoken. Use the previous-line key (<kbd>A</kbd>) or rewind to read it, or turn on "Pause
  after every line", which then pauses as each line arrives. Pieces of one sentence cut by short pauses
  are joined, so the sentence is translated as a whole. Rewinding shows the lines already heard; that
  part isn't recognised or translated again.
- **Watching again on YouTube.** The recognised lines of the last 30 YouTube videos are saved in the
  extension's storage on this device, so opening the video again shows them at once, before its captions
  (unless the player already has captions on; the transcript is then in the track menu). Transcribing it
  again recognises the whole video again and fills in what's missing. A new line whose time the saved
  lines mostly cover is dropped, even when the second pass cuts the speech at other points. Live streams
  aren't saved. Settings → Optional packs → "Delete saved transcripts" removes them. While the transcript
  is shown, the download button in Glossa's toolbar saves its lines as a `.vtt` subtitle file, which Glossa
  (or any player) can load again.
- **Accuracy.** Small models make mistakes. Eight short Japanese sentences played through a tab: the base
  model got three exactly right and tiny one or two; the rest sounded right but had the wrong kanji or
  words. Expect more from clear speech without music. Whisper can also invent text for music or noise.
- **Speed.** About 5× faster than real time with the base model and 9× with tiny on one desktop CPU
  thread, so it keeps up with a video. On a slow computer it falls behind and skips what it can't process.
- **Ahead of time on YouTube (experimental).** Turn on "transcribe ahead" in Settings → Optional packs.
  Glossa then reads the audio YouTube's player has already downloaded, usually seconds to half a minute
  before it plays, so lines can be ready before they're spoken. No tab capture and no extra download:
  Glossa reads bytes the player already has. It switches YouTube's AI-dubbed audio back to the original
  track and skips ads. On a live stream, "stay behind the live edge" (10–30 s, off by default) steps back from
  the live edge when listening starts, so there is audio to read ahead. It reads both audio formats YouTube
  serves (WebM/Opus, and MP4/AAC as in branded Chrome). With the [desktop companion](#desktop-companion-optional-windows)
  turned on, this audio is recognised by `large-v3` on your GPU instead, which is more accurate, and no
  speech pack is needed. If the companion doesn't answer, Glossa says so and uses the speech pack.
  When the next line isn't ready (just after you start or skip, or when recognition falls behind), the
  video pauses for up to 1.5 seconds and shows "Waiting for the next line…", then plays on; after a wait
  that ran out, it doesn't wait again for 10 seconds unless the lines catch up. Turn this off under
  "transcribe ahead" in Settings. It never waits on a live stream. If a video's audio is protected (DRM,
  as on films YouTube sells or rents), Glossa can't read it ahead: it stops listening, says so, and shows
  YouTube's subtitles instead.
- **Ahead of time on other sites (experimental).** With "transcribe ahead" on, a page that plays a plain
  MP4 file (`<video src="….mp4">`, not a stream the site feeds in pieces as most streaming sites do) is read
  the same way: Glossa reads the file's index, then fetches the audio of the next minute in pieces with
  Range requests, from the server the video comes from. The popup asks once for access to that server.
  Only MP4 files with AAC audio; WebM files, streams (HLS, DASH) and protected files use tab audio as before
  (turn "transcribe ahead" off) or say why they can't be read. Servers that answer multi-range requests
  (nginx, Apache) send just the audio, about a tenth of the file; others (most CDNs) send the stretch whole,
  so that part of the file is downloaded a second time. Some servers refuse requests that don't come from
  their own page; Glossa then says what the server answered.
- **Live with the desktop companion.** With the companion on, tab audio streams to Nemotron 3.5 on your
  GPU: words show up grey about a second after they're spoken and settle about half a second after the
  sentence ends (eight Japanese sentences played through a tab: five to seven exactly right). Lines land on
  the video's timeline up to a second late. If the companion doesn't answer or has no Nemotron, Glossa says
  so and uses the speech pack.
- **Word-order gloss for Japanese, Korean and Hindi.** These languages put the verb last, so a translation of
  a sentence still being spoken can't be right until it ends. Glossa adds a gloss between the line and its
  translation that follows the speaker piece by piece, the way an interpreter works ("yesterday · at the
  station · to a friend · met"); hover a piece to see the words it glosses. By default it shows while the line
  is spoken and until its translation is there; Settings → General can show it always or turn it off. It uses
  your translator: an AI model glosses the pieces in one request, other translators translate each piece on
  its own (with DeepL that uses more of your quota).
- **Chrome and Edge only** for now. Firefox has no tab audio capture for extensions.
- Pages with protected video (DRM) may give silence. That isn't verified here.

## Saved words and Anki

Saved words are on the settings page under **Saved words**:

- **Export CSV**: a spreadsheet with each word, its translation, definition, sentence, the sentence's
  translation, and a link to the video at that moment.
- **Export for Anki**: a text file. In Anki, choose **File → Import** and pick it. The fields, HTML and tags
  are set up automatically. Each card shows the word and its sentence on the front, and the translation,
  definition and translated sentence on the back.
- **Back up** and **Restore a backup**: one file with your saved and known words, without settings or API keys.
  Restoring only adds words. It works in the extension and in the desktop app, in either direction.
- **Share words with Glossa's desktop app**: one list for the extension and the [desktop app](#desktop-app-windows)
  on this computer. It's on by itself if the app set the extension up. Each keeps a full copy, so both work
  alone, and removing the extension or changing browsers doesn't lose words: a newly added extension gets them from
  the app. A word deleted in one is deleted in the other. It works while the app is closed, as long as the app has
  been opened once. Firefox asks for permission to exchange messages with the app.

Without the desktop app, removing the extension deletes its words, so make a backup first.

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

**Firefox:** run `pnpm --filter @glossa/extension build:firefox`. Then open `about:debugging#/runtime/this-firefox`,
click **Load Temporary Add-on**, and choose `apps/extension/.output/firefox-mv3/manifest.json`.
Firefox removes temporary add-ons when it closes, so load it again after a restart.

**Firefox for Android (experimental, untested):** Glossa isn't on addons.mozilla.org, so on a phone it runs
only as a temporary add-on loaded from a computer over USB.
1. On the phone: turn on **Developer options** and **USB debugging** in Android's settings, then in Firefox
   go to **Settings → Remote debugging via USB** and turn it on.
2. On the computer: install [Android platform tools](https://developer.android.com/tools/releases/platform-tools)
   so `adb` works, plug the phone in, accept the prompt on the phone, and run `adb devices` to get its ID.
3. Run `pnpm android --adb-device <ID> --firefox-apk org.mozilla.firefox` (use `org.mozilla.firefox_beta`
   for Beta, `org.mozilla.fenix` for Nightly). This builds for Firefox and starts it on the phone with Glossa
   loaded. Glossa stays until you stop the command.

On a phone the on-device model and tab transcription aren't available, and the keyboard shortcuts have no
touch equivalent; use the toolbar buttons instead. The built-in translator is Chrome-only too, so choose
LibreTranslate, DeepL or an AI model (for example Ollama on a computer on your network) on the settings page.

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
# Release: set the version in every package.json and in apps/desktop/src-tauri (tauri.conf.json, Cargo.toml,
# Cargo.lock), merge, then push the tag v<version>
```

`pnpm dev` uses a fresh browser profile. To use a different browser binary or a profile of your own,
create `apps/extension/web-ext.config.ts`; it's ignored by git. See
[WXT's docs](https://wxt.dev/guide/essentials/config/browser-startup.html).

### Layout

```
packages/core        Platform-independent logic, no browser APIs
  src/subtitles      Parsing YouTube json3, WebVTT, SRT, ASS and TTML/DFXP; finding the active cue
  src/text           Word segmentation (Intl.Segmenter), language names, guessing a file's language from its name or add-on code
  src/providers      Translators, Wiktionary, AI models (Claude, OpenAI-compatible, the browser's built-in model), prompts
  src/asr            Speech: cutting audio at pauses, WebM demuxing, live lines, the companion protocol
  src/vocab.ts       CSV and Anki export
  src/word-list.ts   Merging two copies of the saved words, and the file format of backups
apps/companion       Desktop companion: GPU speech recognition over native messaging (Python, Windows installer)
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
  entrypoints/background.ts             Provider calls, cache, API keys
  entrypoints/offscreen, llm-worker.ts  Glossa's on-device model: a hidden page running WebLLM in a worker
  entrypoints/popup, options            Toolbar popup and settings page
  lib/                                  Settings, messaging, vocabulary storage, the on-device model list, video sites
  scripts/fetch-model-libs.mjs          Downloads the on-device models' GPU code (pinned, checked by SHA-256)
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

Ideas and help are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Glossa is free software, licensed under the [GNU Affero General Public License v3.0 or later](LICENSE).
If you run a modified version as a service for others, you must share its source.

Dictionary definitions come from [Wiktionary](https://en.wiktionary.org) under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Each word card names and links its source.
