[← Glossa](../README.md)

# Other sites

Glossa doesn't run on other sites until you ask it to, so it needs no access to them at install time.

1. Open the page with the video and click Glossa's toolbar button.
2. Choose **Subtitles for the video on this page**. Glossa follows the largest video that's playing.
3. If the video has no subtitles of its own, click the file button in Glossa's toolbar (hover over the video)
   and pick a `.srt`, `.vtt`, `.ass` or `.ttml` file. Glossa guesses the language from the file name (`movie.es.srt`) or
   the text; correct it in the toolbar if needed.

Tick **Always on <site>** in the popup to start Glossa there by itself; the browser asks for access to that
site. Remove sites under **Sites and shortcuts** on the settings page.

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
**untested**, see [#9](https://github.com/amngy/glossa/issues/9)). Glossa reads the subtitle list Prime
Video's player loads and downloads the files in your own language and in the spoken language you last
picked in the popup (the list doesn't say which audio plays). Prime Video's own subtitles are hidden while
Glossa shows its own. Tick **Always on** for the site in the popup.

**Disney+** (`www.disneyplus.com`, experimental: tried on one episode, in LibreWolf, see
[#9](https://github.com/amngy/glossa/issues/9)). Glossa reads the address of the title's playlist from
Disney+'s player and downloads the subtitles in your own language and in the spoken language you last
picked in the popup, piece by piece as Disney+ stores them. It follows the player's own clock and seeks
through the player. Tick **Always on www.disneyplus.com** in the popup, and reload the page if a title
was already open.

Limits: subtitles a site draws itself (rather than as `<track>` elements) aren't read, so load a file
instead. Cross-site subtitle tracks only load if the site allows it. If a player puts the bare video
element into fullscreen, nothing can be drawn over it, so the browser shows the subtitles without clickable
words. Most players put their whole player into fullscreen, and Glossa works there.
