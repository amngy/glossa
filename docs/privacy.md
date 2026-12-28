[← Glossa](../README.md)

# Privacy

Glossa has no server, collects no analytics, and never sees your data. Only these requests leave your
browser:

- **Wiktionary**: words you click, and the base word of an inflected form, to look up definitions. They go to the Wiktionary in the language you translate
  into (such as `hu.wiktionary.org`) if Glossa can read it, and to the English one (`en.wiktionary.org`) if that has no
  entry or you translate into English.
- **The translator you chose**: words and lines you look at, the lines around them, the lines of about the next
  minute while a video plays, and, for transcribed Japanese, Korean or Hindi
  with an AI model and the word-order gloss on, the pieces of each line. The built-in translator runs on your
  device and sends nothing.
- **The AI model you chose**, if any: the word or line you ask about, with the lines around it, or the
  word when you press "Look up with AI". The two on-device options send nothing.
- **The AI service or server you chose**, for the names of its models, when you press "Find my models" in Settings, and
  from then on when you open that part of Settings; with your API key if the service needs one.
- **GitHub**, once per language, in Firefox only, when you press Download for a language of the built-in translator
  (about 25 to 50 MB). The files come from [Glossa's page there](https://github.com/amngy/glossa/releases/tag/translation-models).
  GitHub sees the download only; translating then happens on your device. Chrome and Edge download their own
  translator's languages from Google and Microsoft.
- **Hugging Face**, once, if you download Glossa's on-device model, and once per speech or voice pack you
  install. Hugging Face sees the download only; the audio and the words read aloud never leave your device.
- **Google**, once per language, if you turn on Chrome's built-in speech recognition in Settings and press the
  download button: a speech pack of about 60 MB. Google sees the download only. Recognition then runs on your
  device, and Glossa never uses Chrome's cloud recognizer: if the pack is missing or the browser can't keep
  recognition on the device, it stops instead. Only Google Chrome gets these packs: Brave, Chromium and Chrome for
  Testing offer the download but never finish it, so Glossa gives up after five minutes.
- **jsDelivr** (`cdn.jsdelivr.net`), once per pack, when you press Install on an [optional pack](sound-and-packs.md#optional-packs).
  Nothing is requested from it otherwise.
- **Desktop companion** (optional): the audio goes to a program on your computer, never over the
  network. Only the one-time installs reach out: PyPI (Python packages, CUDA libraries), Hugging Face
  (models) and GitHub (NVIDIA's NeMo-Speech.cpp release).
- **A video's sound**, if you transcribe it, is recognised on your device, never sent, and never saved. In Firefox,
  Glossa takes it from the video in the page; in Chrome and Edge, from the tab.
- **YouTube**: Glossa reads the caption files the YouTube player already downloads, and, with
  "Write lines before they're spoken" on, the audio it already downloaded. Neither is a new request.
- **The server of a video file**, only with "Write lines before they're spoken" on and only after you start transcribing a page
  that plays a plain MP4 file and allow access to that server: Glossa downloads the file's index and the
  audio ahead of the playhead from it (see [Subtitles from sound](sound-and-packs.md#subtitles-from-sound)). Nothing is sent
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
last 30 videos, until you delete them in Settings → Videos without subtitles → More options.

The [desktop app](install.md#desktop-app-windows) sends the same requests to the same services and keeps API keys in your
system's credential store. The PC's sound is recognised on your computer and is never saved or sent. The recognised lines, with the history of them, are kept
in memory until you quit the app or clear them, and are never written to a file unless you save them. Its speech
engine (GitHub) and speech model (Hugging Face) are downloaded once, when you press Download. So are the two models you can add in its settings, for more
accurate lines (Hugging Face) and for speech over music (GitHub). Its built-in translator runs on your
computer too; each language is downloaded once when you ask for it,
from Glossa's page on GitHub, or from Mozilla's storage at Google (`storage.googleapis.com`) if that fails.
The [web player](web-player.md#web-player-build-it-yourself) makes the same requests as the extension, and no others: the
dictionary, and the translator and AI model you chose. Your videos and subtitle files are opened from your
device and never uploaded. Its settings, keys and saved words are kept in the browser's storage for the
player's address, on that device only. A web page has no separate background script, so the player's own
page code reads the keys; nothing else runs on that address if you serve only the player there. If you'd
rather store no keys at all, use a server on your own network (Ollama, LM Studio, LibreTranslate).

Saved words that you [share with the desktop app](features.md#saved-words-and-anki) stay on this computer, in a file in the app's
folder. The browser itself starts the app's program to read and write it (native messaging), so there's no
network connection and no port that a website could reach. Only Glossa's extension is let in.

API keys stay in your browser's extension storage on this device. They aren't synced, and only Glossa's
background script and its settings page read them. Glossa asks for permission to reach a server only when you press
**Connect and try it** or another button that needs it.
