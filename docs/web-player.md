[← Glossa](../README.md)

# Web player (build it yourself)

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
  network (see [one server for a household](translation-and-ai.md#translation-and-ai-options)). Because the player is a web page,
  the server has to allow its address: start Ollama with `OLLAMA_ORIGINS=<the player's address>`, for
  example `OLLAMA_ORIGINS=http://localhost:4173`. A player served over HTTPS can only reach servers over
  HTTPS or on `localhost`; browsers block plain HTTP from secure pages. Hosted services work only if they
  accept requests from web pages; the **Test** button tells you. DeepL doesn't, so it isn't offered.
- **Videos** play if the browser can play them: MP4 (H.264) and WebM everywhere, MKV often in Chrome.
  Subtitles inside the video file aren't read; extract them first, e.g. `ffmpeg -i movie.mkv movie.srt`.
- **Not in the player yet:** Japanese furigana and romaji (pinyin works), subtitles from sound, the offline
  voice, Glossa's downloadable on-device model, and Jellyfin or Plex libraries.

Keys: <kbd>Space</kbd> or <kbd>K</kbd> play and pause, <kbd>←</kbd> <kbd>→</kbd> jump 5 seconds,
<kbd>F</kbd> fullscreen, plus the [subtitle shortcuts](features.md#keyboard-shortcuts-while-watching).
