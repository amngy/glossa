[← Glossa](../README.md)

# Subtitles from sound, and optional packs

## Subtitles from sound

For videos with no subtitles at all. In Settings → Videos without subtitles, choose the language and install the download it suggests. Then open the video,
click Glossa's toolbar button, pick the language being spoken and press **Transcribe this video's audio**.
Chrome and Edge ask once for permission to listen to tab audio. The video keeps playing as usual. That one button
also starts Glossa on the page, and Glossa remembers the spoken language for each site. After the first
time, <kbd>Alt</kbd>+<kbd>T</kbd> starts or stops it without the popup (change the key at
`chrome://extensions/shortcuts`; not in Firefox). The browser only lets Glossa listen after a click or a shortcut, so it
never starts listening by itself.

- **On your device.** The tab's audio goes to a speech model (NVIDIA's Parakeet or OpenAI's Whisper, whichever
  pack you installed) running as WebAssembly on your CPU. Nothing is sent
  anywhere, and the audio isn't saved. Only the lines of text are kept, for as long as the page is open;
  on YouTube they're also saved in the browser (see below).
- **Or Chrome's built-in recognition (Google Chrome only).** Instead of a speech pack, turn on "Use
  Chrome's built-in speech recognition" in Settings → Videos without subtitles → More options and download its language pack (about
  60 MB, from Google, once per language). It runs on your device, the engine behind Chrome's Live Caption;
  Glossa never uses Chrome's cloud recognizer. Brave and Chromium offer the download but never finish it.
  No Arabic.
- **A few seconds behind.** Glossa cuts the audio at pauses in the speech and recognises each piece, so a
  line shows up after it was spoken. A small voice detector
  ([Silero VAD](https://github.com/snakers4/silero-vad), MIT, part of Glossa) finds the speech, also in quiet
  videos, and leaves out music and noise. Use the previous-line key (<kbd>A</kbd>) or rewind to read it, or turn on "Pause
  after every line", which then pauses as each line arrives. Pieces of one sentence cut by short pauses
  are joined, so the sentence is translated as a whole. Rewinding shows the lines already heard; that
  part isn't recognised or translated again.
- **Watching again on YouTube.** The recognised lines of the last 30 YouTube videos are saved in the
  extension's storage on this device, so opening the video again shows them at once, before its captions
  (unless the player already has captions on; the transcript is then in the track menu). Transcribing it
  again recognises the whole video again and fills in what's missing. A new line whose time the saved
  lines mostly cover is dropped, even when the second pass cuts the speech at other points. Live streams
  aren't saved. Settings → Videos without subtitles → More options → "Delete saved transcripts" removes them. While the transcript
  is shown, the download button in Glossa's toolbar saves its lines as a `.vtt` subtitle file, which Glossa
  (or any player) can load again.
- **Accuracy.** Install the pack for your language if there is one: with several installed, Glossa uses the best one that
  knows the language. Wrong, missed and made-up words in our test recordings (one each, two
  in Japanese, where it's characters):

  | | Whisper base | Parakeet |
  | --- | --- | --- |
  | English talk show | 18 % | 6 % |
  | The same with music as loud as the voices | 31 % | 10 % |
  | German, read | 21 % | 5 % |
  | Hungarian, read | 70 % | 12 % |
  | Japanese talks | 37–40 % | 16–23 % |

  Whisper can also repeat itself in a loop; Glossa then stops it and tries the piece again in two halves.
- **Speed.** Eight seconds of speech take Parakeet about 0.8 seconds on four processor threads and Whisper base 2.5.
  Glossa uses half of the processor's threads, four at most; Firefox only allows one, which is about a third as fast.
  On a slow computer it falls behind and skips what it can't process. Parakeet takes about 4 seconds to start and
  up to 1.8 GB of memory while it listens.
- **Ahead of time on YouTube (experimental).** Turn on "Write lines before they're spoken" in Settings → Videos without subtitles → More options.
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
  "Write lines before they're spoken" in Settings. It never waits on a live stream. If a video's audio is protected (DRM,
  as on films YouTube sells or rents), Glossa can't read it ahead: it stops listening, says so, and shows
  YouTube's subtitles instead.
- **Ahead of time on other sites (experimental).** With "Write lines before they're spoken" on, a page that plays a plain
  MP4 file (`<video src="….mp4">`, not a stream the site feeds in pieces as most streaming sites do) is read
  the same way: Glossa reads the file's index, then fetches the audio of the next minute in pieces with
  Range requests, from the server the video comes from. The popup asks once for access to that server.
  Only MP4 files with AAC audio; WebM files, streams (HLS, DASH) and protected files use tab audio as before
  (turn "Write lines before they're spoken" off) or say why they can't be read. Servers that answer multi-range requests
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
  is spoken and until its translation is there; Settings → Videos without subtitles → More options can show it always or turn it off. It needs an
  AI model as your translator, which sees the whole sentence so far. The others got each piece alone and made
  things up ("me too, too, too, too"), so with them there's no gloss.
- **Translation while a line is spoken.** An AI model gets everything that has settled but the last two words.
  Other translators make up the rest of a scrap (早く, "quickly", came out as "Come on."), so for them it goes up to
  the last comma or full stop: one or two words wait for more, and speech without punctuation is translated from ten
  words on (in Japanese and Hindi only when the line ends). Korean is translated as with an AI model, because the
  recogniser writes hardly any commas in it.
- **In Firefox and LibreWolf**, extensions can't listen to a tab, so Glossa takes the sound from the video itself. That
  means only the video's sound, not the rest of the page. A video whose sound comes from another server that doesn't
  allow it, or is protected (DRM), gives silence there, and Glossa says so. Transcribing ahead on YouTube works the same way as in
  Chrome; for plain MP4 files on other sites it hasn't been tried. The desktop companion and Chrome's recognition don't work there. All this has been
  tried in Firefox 162 with LibreWolf's settings on test pages, one of them a stand-in for YouTube, not on the real site.
- Pages with protected video (DRM) may give silence. That isn't verified here.

## Optional packs

Some features need data Glossa doesn't ship. Each is offered in Settings where it's
used, with its size and where it comes from: speech recognition under **Videos without subtitles**, Japanese readings and
the extra voice under **Watching**. Nothing is downloaded until you press Install. Each file is checked against a
checksum pinned in Glossa, stored in the extension's own storage, and used offline from then on. Remove a
pack in the same place to free the space. Packs are data only; the extension never runs downloaded code.

| Pack | Size | From | Used for |
| --- | --- | --- | --- |
| Japanese readings | 17 MB | jsDelivr (npm `@sglkc/kuromoji`, IPAdic) | Furigana over kanji, or romaji |
| Speech recognition (European languages) | 672 MB | Hugging Face (`csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8`) | Subtitles from sound: Bulgarian, Croatian, Czech, Danish, Dutch, English, Estonian, Finnish, French, German, Greek, Hungarian, Italian, Latvian, Lithuanian, Maltese, Polish, Portuguese, Romanian, Russian, Slovak, Slovenian, Spanish, Swedish, Ukrainian |
| Speech recognition (Japanese) | 656 MB | Hugging Face (`csukuangfj/sherpa-onnx-nemo-parakeet-tdt_ctc-0.6b-ja-35000-int8`) | Subtitles from sound in Japanese |
| Speech recognition (tiny) | 44 MB | Hugging Face (`onnx-community/whisper-tiny`) | Subtitles from sound, nearly all languages |
| Speech recognition (base) | 80 MB | Hugging Face (`onnx-community/whisper-base`) | The same, more accurate |
| Extra voice | 207 MB | Hugging Face (`open-world-group/Supertonic-3-ONNX`) | Listen, when your system has no voice for the language |

The European and Japanese speech packs are NVIDIA's [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3)
and [Parakeet TDT-CTC 0.6B Japanese](https://huggingface.co/nvidia/parakeet-tdt_ctc-0.6b-ja), both under CC BY 4.0,
converted to 8-bit ONNX files by the sherpa-onnx project.

The extra voice is [Supertonic 3](https://huggingface.co/open-world-group/Supertonic-3-ONNX) by Supertone, in a
third-party repackaging. Its weights are under the OpenRAIL-M licence, which restricts what they may be used for;
it isn't an open-source licence like Glossa's. It speaks 31 languages, not Chinese.

**Voices your system already has** are used first, and Settings only suggests the pack when there is none. On Windows, add one
under **Settings → Time & language → Speech → Add voices**, then restart the browser. LibreWolf hides installed voices
from websites; Glossa asks for them from its own page, so they work there too.

## Desktop companion (optional, Windows)

A small program that recognises speech on your own graphics card, for features that turn audio into
subtitles (see [Subtitles from sound](#subtitles-from-sound)): "Write lines before they're spoken" on YouTube uses `large-v3`,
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
3. In Settings → Videos without subtitles → More options, turn on **Use the desktop companion for speech recognition**. The
   switch shows whether the companion answers and which models it runs (the first answer takes a few seconds
   while it loads the model).

The companion only runs while the browser has it open, has no window, and reads audio only from Glossa
over the browser's native messaging. After step 1 it never goes online.
