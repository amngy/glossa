[← Glossa](../README.md)

# Other sites

YouTube works right away. Elsewhere, Glossa only looks at a page when you ask it to.

1. Open the page with the video and click Glossa's button in the toolbar.
2. Choose **Subtitles for the video on this page**.
3. No subtitles? Click the file button above the video and pick a `.srt`, `.vtt`, `.ass` or `.ttml` file, or
   [transcribe the sound](sound-and-packs.md#subtitles-from-sound).

Tick **Always on** in the popup to start there by itself. Remove sites under **Advanced → Other sites** in the settings.

| Site | What to know |
| --- | --- |
| **Stremio Web** | Tick **Always on web.stremio.com**, or pick the subtitle again in Stremio after starting Glossa. The Stremio desktop app can't use extensions. |
| **Crunchyroll** | There are no subtitles in the spoken language, so transcribe the audio (Alt+T). Crunchyroll's subtitles in your language become the translation. Tick **Always on**, and turn Crunchyroll's own subtitles off. |
| **Disney+** | Experimental: tried on one episode, in LibreWolf. Tick **Always on**, and reload if a title was already open. |
| **Netflix** | Experimental and **untested** on a real account ([#9](https://github.com/amngy/glossa/issues/9)). Tick **Always on**. Subtitles that are pictures can't be read; transcribe instead. |
| **Prime Video** | Experimental and **untested** ([#9](https://github.com/amngy/glossa/issues/9)). Tick **Always on**, and pick the spoken language in the popup. |

**When it doesn't work:** some sites draw subtitles in a way Glossa can't read, so load a file or transcribe
instead. If a site puts only the bare video into fullscreen, the words can't be clicked there.
