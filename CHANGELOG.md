# Changelog

What changed in each version of Glossa: the browser extension and the Windows app share one number. New features raise the
middle number (0.9.0), fixes and small changes the last one (0.8.1).

## 0.9.0 (2027-01-01)

- **New:** **Gemma in the browser.** If you have Glossa's Windows app, the browser extension can use its Gemma for much better translations and for explanations. Free, no key, and nothing leaves your PC.
- **New:** **Guided setup in the Windows app.** On the first start, a few questions set it up and download what you need in one go. It can check your PC and suggest what fits.
- **New:** **Glossa hears which language is spoken.** You no longer have to pick it before transcribing a video. It takes a 23 MB download and a few seconds of speech, and offers the download for that language if you don't have it yet. If it's wrong, correct it next to the subtitles. A language you picked before stays picked.
- **New:** **Guided setup.** After adding Glossa, a few questions set it up and show what it will download. Run it again from the settings.
- **Better:** **Fewer options.** Chrome's own speech recognition, the tiny speech pack and the exact size slider are gone. If you used Chrome's recognition, add your language under **Your downloads**. A tiny pack you installed keeps working.
- **Better:** The browser extension's settings are three pages instead of six, with everything few people need under Advanced.
- **Better:** Each language is one download button: speech, translator and readings together.

## 0.8.1 (2027-01-01)

- **Changed: where Japanese lines end.** In the browser extension, a small model that is part of Glossa now looks at the
  words as well as the pauses to decide where a line made from sound ends. Lines may break in other places than before.
- **Removed: the old desktop companion**, the one set up with PowerShell. The Windows app and the extension's own speech
  downloads do its job. If you had installed it, you can delete its folder (about 6 GB).
- **Fixed:** after you choose another Claude model, explanations come from that model, not from the old one's saved answers.
- **Fixed:** when the Windows app can't reach Wiktionary, it says so instead of sending you to the settings.
- **Tidied up:** much of the code behind the subtitles, downloads and AI answers is simpler now. Nothing should look different.

## 0.8.0 (2027-01-01)

- **New: text in the picture.** Subtitles burned into the video, large titles and text on a paused frame become clickable
  words. It needs the Subtitle reader download (31 MB).
- **New: ask the video.** "What did I miss?" or your own question, answered with the lines that may help. Claude or your
  own server also writes a short answer.
- **New: agree first.** The browser extension asks you to agree before it does anything. API keys are now encrypted.
- **Better Listen:** it shows when the voice is getting ready, reads more slowly and has a **Slow** button.
- **Better lines:** Japanese lines end where the sentence ends. The Windows app can start a new line when someone else
  speaks (optional 107 MB download).
- **Better European speech recognition:** about 13% fewer wrong words in our test.
- **Fixed:** lines no longer vanish and come back, jumping back on YouTube writes lines again, and written subtitles stay
  under transcribed lines.

## 0.7.0 (2026-12-29)

- **New: Gemma in the Windows app.** Much better translations, plus explanations, all on your PC. Glossa downloads and
  runs it itself (4.2 GB).
- **New: Always on YouTube** in the browser extension. Videos without subtitles start by themselves.
- **Better: simpler settings** in the app and the extension.

## 0.6.0 (2026-12-29)

- **New: all lines in a list** in the browser extension. Press **H**, search, and click a line to jump back to it.
- **New: Firefox and LibreWolf** get translation, subtitles from sound and voices.
- **New: five subtitle styles**, and dictionary meanings in your own language.
- **New in the Windows app:** a history of lines, picking words with the keyboard, and local AI through Ollama.
- **Better subtitles from sound:** words show while they're being spoken, lines stay short and YouTube's ads are left
  out. New speech downloads make far fewer mistakes.
- **Better live translations** in the Windows app: they come sooner and are easier to follow.

## 0.5.0 (2026-12-27)

- **New: a built-in translator** in the Windows app, for about 55 languages, on your own PC.
- **New: look up words with the keyboard** in the browser extension. Press **E**.
- **Better word meanings** in the Windows app, taken from the whole line.
- **Fixed:** Japanese from Chrome's own speech recognition has no spaces between the words anymore.

## 0.4.0 (2026-12-25)

- **New: the Marble look**, with the picked word's meaning right under it.
- **New: shared saved words.** The app and the extension keep one list, with backups.
- **New in the Windows app:** an optional second model for more accurate lines, speech over music, and AMD and Intel
  graphics.
- **Better:** lines stay still while they grow, and AI explanations are shorter.

## 0.3.0 (2026-12-22)

- **New: Glossa for Windows.** Subtitles for anything playing on your PC.
- **New:** the app can set up the browser extension in Chrome, Edge and Brave.

## 0.2.0 (2026-12-14)

- **New:** Disney+ subtitles, an offline voice for Listen, a web player for your own videos, and a word-order line for
  Japanese, Korean and Hindi.
- **Fixed:** Netflix and Prime Video work with their current players, and transcribed lines no longer show twice.

## 0.1.0 (2026-12-05)

- The first version: clickable subtitles in the browser.
