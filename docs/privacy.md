[← Glossa](../README.md)

# Privacy

Glossa has no server, no analytics and no tracking. We never see your data.

Glossa's use of information complies with the
[Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq),
including the Limited Use requirements: what's listed below is used only to make Glossa's subtitles, translations and
explanations work, and is never sold or used for ads or credit decisions.

## What is sent, and when

In Chrome, Edge and Brave, Glossa asks you first. Until you press **Agree and start**, it sends nothing and uses
nothing from the pages you visit. To take it back, open the settings and press **Take it back and stop Glossa** at the top. Firefox asks you itself
when you add Glossa.

| To | What | When |
| --- | --- | --- |
| **Wiktionary** (the one in your language, or `en.wiktionary.org`) | The word, and its base form | You click a word |
| **YouTube** | A request for the video's subtitles, and for YouTube's own translation of them into your language, with your YouTube cookies | While you watch YouTube |
| **The translator you chose** | Words and lines, the lines around them, and about the next minute's lines. With the word-order gloss, pieces of each line | While you watch. The built-in translator sends nothing |
| **The AI model you chose**, if any | The word or line and the lines around it; for a question about the video, the question, lines up to where you are and, for a written answer, the video's title (the page's title; the web player and the desktop app send none; in the app's history, only the lines since the last pause of over 3 minutes) | You ask for an explanation, press "Look up with AI" or ask the video a question. The on-device options and the desktop app's Gemma, also used by the extension, send nothing off your computer |
| The same AI service or server | A request for its list of models, with your key if needed | You press **Find my models**, and later when you open that part of the settings |

## One-time downloads

Only when you press the button. These servers see the download and nothing else.

| From | What |
| --- | --- |
| GitHub | The speech pack for European languages; built-in translator languages (Firefox; desktop app, with `storage.googleapis.com` as a fallback) |
| Google or Microsoft | Chrome's and Edge's own translator languages |
| Hugging Face | Glossa's on-device AI model, the other speech packs, the language detection, the extra voice |
| jsDelivr | Japanese readings pack, subtitle reader |
| GitHub, Hugging Face | Desktop app: speech engine, speech model and the optional models (for Japanese also the program that runs it); Gemma and the engine it runs in |

## Sound, subtitles and video sites

- **Transcribed sound** is recognised on your computer. It's never sent or saved, also with **Always on YouTube**, which
  is off until you turn it on. Chrome's cloud recognition is never used. The lines written from it are translated like
  other subtitles. Glossa stops listening when you leave the page or switch it off.
- **Subtitles in the picture** (optional) are read on your computer. The video's frames aren't saved or sent.
- **Reading words aloud** happens on your computer. Voices that send text to an online service are never used.
- **YouTube:** Glossa reads what the player downloaded, and asks YouTube for the translated subtitles (see above).
- **Stremio:** Glossa reads what the player already downloaded. No new requests.
- **Netflix, Prime Video, Disney+, Crunchyroll:** Glossa downloads that title's subtitle files (and on Disney+ its
  playlist) from the site you're watching. On Prime Video it may ask Amazon once more, with the player's own
  request.
- **Other sites:** Glossa reads the subtitles the page already loaded, or your file, and sends nothing to the site.
- **Writing lines ahead on an MP4 video:** after you allow it, Glossa downloads the file's index and the coming audio
  from the video's server. It sends your cookies only if the file is on the site you're on and needs your login, and
  never from a private window.

## What the website can see

A website can't read your saved words, API keys or settings, and can't press Glossa's buttons by itself. It can notice that Glossa
is running, and read what Glossa shows on its page while it's there: the subtitles, also from your own file or written
from the sound, their translation, an open word card, and what you type into Glossa on that page.

## What is kept on your device

- **API keys** are stored encrypted in the browser (desktop app: Windows Credential Manager) and never synced. Only
  Glossa's background script and settings page can decrypt them. That keeps them from websites, but not from a program
  on your computer that can read your whole browser profile. Where the browser offers no place for the encryption key,
  such as some privacy settings of Firefox, they're stored as they are. A key is only sent to the server you typed it for.
- **Transcripts** of your last 30 YouTube videos, until you delete them in **Settings → Advanced → Videos without subtitles**.
  Those from private windows aren't kept.
- **Saved words** keep the sentence they came from, with the page's address, title and the time in the video. [Shared with the desktop app](features.md#saved-words-and-anki), they're a file on your
  computer, with no network connection.
- **Gemma from the desktop app**, if you choose it in the extension: the browser passes your lines and questions straight to
  Glossa's own program on your computer. The browser lets no website and no other extension use that connection. Gemma listens
  on your computer only, and answers only with a random key that changes each time it's loaded.
- **Settings, downloaded models**, the sites where you ticked **Always on**, and the language you chose for a site.
- **Checking the computer**, if you ask the setup to: processor cores, memory and graphics card, as far as the browser
  tells. Read on the spot; only whether to suggest the small speech pack is kept. The Windows app reads the same
  three from Windows and keeps nothing of them. Nothing about your computer is sent.
- Glossa asks for permission to reach a server only when you press a button that needs it,
  such as **Connect and try it**.

## Desktop app and web player

The [desktop app](install.md#desktop-app-windows) sends the same things to the same services. Recognised lines stay
in memory until you quit or clear them, and are written to a file only if you save them or a word from them.

The [web player](web-player.md#web-player-build-it-yourself) makes the same requests as the extension. Your videos
are never uploaded. Keys and words stay in the browser for the player's address, where the player's own page reads
them, so serve nothing else there. To store no keys at all, use a server on your own network.
