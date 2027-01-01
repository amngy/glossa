[← Glossa](../README.md)

# Subtitles from sound, and optional packs

## Subtitles from sound

For videos without subtitles:

1. Under **Settings → Your downloads**, install the **Language finder** (23 MB), which detects the language, and add
   the language you watch most. The setup offers both.
2. Open the video, click Glossa's toolbar button and press **Transcribe this video's audio**. Outside YouTube, Chrome and Edge ask once for permission to listen to the tab.

After the first time, <kbd>Alt</kbd>+<kbd>T</kbd> starts and stops it (not in Firefox).

**Detecting the language.** With **Detect automatically**, the default, Glossa finds out which language is spoken:

- On YouTube it takes the language of the automatic captions, if there are any. Otherwise it listens, usually for three
  to five seconds of speech. Music and silence don't count. The first line comes one or two seconds later than with a
  language you picked.
- If you don't have the download for that language yet, Glossa offers it on the video, with its size.
- If it heard wrong, pick the right language in the list next to **Glossa** above the subtitles. That counts for this video.
- It keeps checking for the first two minutes of speech, so a video that starts with an English intro switches over
  about ten seconds after the other language begins. If it can't tell at all, it asks you.
- If you pick a language in the popup instead, Glossa stays with it on that site. What Glossa hears never changes your
  settings.
- In our test on 85 half-minute stretches of speech (70 from YouTube in 26 languages, 15 of acted Japanese), it was sure
  within 15 seconds in 80, and wrong in one: Spanish heard as Catalan. With music under the speech it was sure in 75 and
  wrong in two. Closely related languages are the likeliest to be mixed up.

**Always on YouTube.** Turn this on in the popup, and every YouTube video starts by itself as soon as it plays in the
tab you're looking at. It's off by default, since it uses your processor and battery.

- The spoken language is the one you picked for YouTube, or is detected as above. Without the download for detecting, a
  video without any captions uses the language you picked last.
- Left alone: videos in your own language, and videos with subtitles someone wrote in the spoken language or, without
  automatic captions, in any language. You can still start those yourself.
- If YouTube plays its AI dub, Glossa switches to the original sound.
- One video is transcribed at a time. A video still playing in another tab goes on first.
- If you stop it, it stays off until the next video.
- The browser may ask for one click in the page before Glossa can hear the video.

If Chrome refuses a tab you've already used, Glossa says so and offers to reopen it (on YouTube it isn't needed: Glossa
takes the sound from the video itself). A YouTube tab that was open
while Glossa was installed or updated is reloaded once before it starts.

**What to expect**

- Words show while they're spoken, and can still change until the line is finished. Slow computers show a line only
  once it's finished, a few seconds later. Press <kbd>A</kbd> to go back, or turn on
  **Pause after every line**.
- A line is about two rows at most. When someone talks on without a pause, it's cut at a full stop or comma, or else
  before a word such as "and" or "but".
- Japanese lines are shorter (40 characters at most). The Japanese model hears no commas and writes a full stop only
  where the sound pauses, so Glossa sets them itself. A small network (0.9 MB, part of the extension) tells from the
  words where a sentence ends, and the pause after them counts too, so 合格 and 君も from two speakers get two lines.
  Fixed rules add the clear cases, such as です and a breath, and a comma after から.
  In acted speech from three games, which neither training nor tuning used, 19 % of the changes of speaker are
  still inside a line, against 33 % with the fixed rules alone.
- It makes mistakes. Use the pack made for your language if there is one.
- On YouTube and other sites, subtitles someone wrote in your language stay under the transcribed lines as their
  translation, instead of a machine translation. Where they don't cover a line, your translator fills in.
- It runs on your computer. Nothing is sent anywhere and the sound isn't saved. A slow computer may fall behind
  and skip parts.
- On YouTube, the lines of your last 30 videos are kept in the browser, so they're there when you come back.
  **Delete saved transcripts** removes them, and the download button saves them as a subtitle file.
- Videos with copy protection may give silence.
- YouTube's ads are left out. Lines from an ad that an older Glossa saved go away once that part is transcribed again.

**Extras**

- **Chrome's built-in recognition** (Google Chrome only, not Arabic): use it instead of a speech pack. It downloads
  about 60 MB from Google per language and then runs on your computer.
- **Write lines before they're spoken (experimental, under Advanced):** on YouTube, and for plain MP4 videos on other sites. On other sites it asks for access to the video's server.
  On YouTube, Glossa keeps the sound the player has loaded for the video you're on, in memory only (about an hour and
  a half at most), so a part you jump back to gets its lines while you watch it, also one from before you started.
- **Japanese, Korean and Hindi:** with an AI model as translator, a word-by-word gloss follows the sentence while
  it's still being spoken.
- **Firefox and LibreWolf** take the sound from the video itself, so only the video is heard. Chrome's recognition
  doesn't work there. Tried on test pages, not yet on real sites.

## Optional packs

**Your downloads** in the settings shows what each of your languages needs, with one button, and the extra voice and
subtitle reader below it. **One by one** there lists every speech pack. Nothing is downloaded until you press a button.
Packs are data only, checked against a fixed checksum, and work offline afterwards. Remove them in the same place.

The setup can check the computer first, if you say yes: processor cores, memory and graphics card as far as the browser
tells. A slow computer is offered the small speech pack. What it finds isn't sent anywhere.

| Pack | Size | From | For |
| --- | --- | --- | --- |
| Japanese readings | 17 MB | jsDelivr | Furigana and romaji |
| Language detection | 23 MB | Hugging Face | Hearing which language is spoken |
| Speech recognition (European languages) | 630 MB | GitHub | Most European languages |
| Speech recognition (Japanese) | 656 MB | Hugging Face | Japanese |
| Speech recognition (base) | 80 MB | Hugging Face | Nearly all languages |
| Extra voice | 207 MB | Hugging Face | Hearing words, if your system has no voice for the language (not Chinese) |

Your system's own voices are used first. On Windows, add one under **Settings → Time & language → Speech → Add
voices**, then restart the browser.

**The European pack** is [Parakeet Ultra](https://huggingface.co/moondream/parakeet-ultra): NVIDIA's Parakeet v3,
trained further by Moondream. Glossa makes its files 8 bit ([how](../scripts/build-ultra-model.py)) and offers them
from its own [release page](https://github.com/amngy/glossa/releases/tag/parakeet-ultra), so the browser asks once for
access to GitHub, which Glossa gives back once the download is done. If you installed the pack with Glossa 0.7 or older, it keeps working, and the settings offer the
update.

**Licences.** The European pack is Parakeet Ultra by [Moondream](https://huggingface.co/moondream/parakeet-ultra),
based on NVIDIA's [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), from
[Olicorne's ONNX export](https://huggingface.co/Olicorne/parakeet-tdt-0.6b-v3-ultra-onnx)
([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); Glossa's change: split and quantized to 8 bit; the
export already suppresses the unknown-word mark, rounds the weights and leaves out the voice detection). The
Japanese pack is NVIDIA's [Parakeet TDT-CTC 0.6B Japanese](https://huggingface.co/nvidia/parakeet-tdt_ctc-0.6b-ja)
(CC BY 4.0), converted by the [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) project. The base pack is OpenAI's Whisper, and so is the tiny pack that
Glossa up to 0.8 offered, which keeps working where it's installed.
Language detection is [SpeechBrain's model](https://huggingface.co/speechbrain/lang-id-voxlingua107-ecapa) for 107
languages (Apache 2.0), in an
[8-bit ONNX copy](https://huggingface.co/jiangzhuo9357/lang-id-voxlingua107-ecapa-onnx-int8).
The extra voice is Supertone's [Supertonic 3](https://huggingface.co/open-world-group/Supertonic-3-ONNX), in a
third-party repackaging, under OpenRAIL-M: it restricts some uses and isn't an open-source licence. Speech is
found with [Silero VAD](https://github.com/snakers4/silero-vad) (MIT).

The network that finds the ends of Japanese sentences is Glossa's own. It learned from subtitles of Japanese YouTube
videos ([YODAS 2.1](https://huggingface.co/datasets/espnet/yodas2.1), CC BY), old novels
([Aozora Bunko](https://huggingface.co/datasets/globis-university/aozorabunko-clean), CC BY 4.0),
[Tatoeba](https://tatoeba.org)'s sentences (CC BY 2.0) and written conversations (MIT and CC0), with Tohoku
University's [Japanese BERT](https://huggingface.co/tohoku-nlp/bert-base-japanese-char-v3) (Apache 2.0) as its
teacher. The list and the scripts are in [`scripts/japanese-ends`](../scripts/japanese-ends/README.md).
