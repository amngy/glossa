[← Glossa](../README.md)

# Web player (build it yourself)

Glossa as a web app for your own video files, for tablets, phones, TVs, or without an extension. There's no hosted
copy: you build it and serve it, which needs some technical know-how.

```bash
pnpm install
pnpm --filter @glossa/player build     # static files in apps/player/dist
pnpm --filter @glossa/player preview   # http://localhost:47173
```

Words and keys are kept by the browser for that address, and whatever else is served there can read them, so give
the player an address of its own. Until 0.7.0 it was `http://localhost:4173`, which other projects use too. Words
and keys saved there stay there: run `preview --port 4173` to get at them, export your words, and delete the API keys
in the settings.

Press **Open files** and pick a video together with its subtitle files. Name them like `movie.ja.srt` so Glossa
knows the language. A file in your own language becomes the translation.

- **As an installed app, or offline:** only from `localhost` or an HTTPS address.
- **Translator and AI:** built-in ones exist only in Chrome and Edge on computers. Elsewhere, use Ollama, LM Studio or
  LibreTranslate on your network. Start Ollama with `OLLAMA_ORIGINS=<the player's address>`. A player on HTTPS
  can't reach a plain HTTP server, except on `localhost`. DeepL isn't offered.
- **Videos:** whatever the browser plays (MP4 and WebM everywhere). Subtitles inside a video file aren't read:
  `ffmpeg -i movie.mkv movie.srt` extracts them.
- **Not there yet:** Japanese readings, subtitles from sound, the extra voice and the on-device model.

Keys: <kbd>Space</kbd> or <kbd>K</kbd> play and pause, <kbd>←</kbd> <kbd>→</kbd> jump 5 seconds, <kbd>F</kbd>
fullscreen, and the [subtitle shortcuts](features.md#keyboard-shortcuts-while-watching).
