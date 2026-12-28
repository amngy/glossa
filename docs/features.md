[← Glossa](../README.md)

# What Glossa can do

## Features

- **Interactive subtitles.** Glossa replaces YouTube's captions with its own, made of words you can click.
  It uses the video's own subtitles, including auto-generated ones. If a video has none, load a `.srt` or
  `.vtt` file with the file button in Glossa's toolbar.
- **Any video on the web.** On other sites, click Glossa's toolbar button and choose **Subtitles for the
  video on this page**. Glossa uses the video's own subtitle tracks, or a `.srt` or `.vtt` file you load.
  If the page also has subtitles in your language, they become the line translation.
  See [Other sites](sites.md#other-sites).
- **Word cards.** Click a word to see its translation, dictionary definitions from Wiktionary (with an
  AI model, a "Look up with AI" button covers words Wiktionary lacks, or all words when it can't be reached), and, with an AI model, an explanation of what it means
  *in this sentence*: grammar, conjugation, idioms. Definitions are in the language you translate into when its
  Wiktionary has the word: Bulgarian, Catalan, Chinese, Czech, Danish, Dutch, Finnish, French, German, Hungarian,
  Italian, Japanese, Korean, Norwegian, Persian, Polish, Portuguese, Romanian, Russian, Spanish, Swedish, Turkish,
  Ukrainian or Vietnamese. Otherwise they're in English and say so; with an AI model, a
  link writes them in your language. The model can run on your own computer, free and
  private. The Listen button reads the word aloud with an on-device voice for its language, if you have
  one, or with the opt-in extra voice. Voices that send the text to an online service are never used.
  The translation also shows right under the word, between the lines. You can turn that off in Settings.
- **Choosing a language.** The language lists start with the ones you're likely to want: the current one, the last
  few you picked and your browser's own. Type to find any other by its English or its own name.
- **Line translation.** Each line's translation is shown below it. You can show it, blur it until you hover,
  or hide it (<kbd>Q</kbd>). Transcribed speech keeps the line before above the current one; its translation
  is off unless you turn it on in Settings → Watching.
- **Made for studying.** The video pauses while your mouse is over the subtitles. It can also pause
  automatically after every line. Both are toggles in the overlay's toolbar (the mouse and the
  "line" pause buttons). Jump to the previous or next line, or replay the current one.
- **List of all lines.** The list button in the overlay's toolbar (or <kbd>H</kbd>) opens every line of the video at its
  side. Search it, in the original or in the translations it has, and click a line to go there.
  In the line the video is at, click a word to look it up.
  The list follows the video until you scroll. Lines still to come are blurred, so they don't give the story away;
  hover over one to read it, or turn that off with the eye button. For a video Glossa is
  [listening to](sound-and-packs.md#subtitles-from-sound), the list fills up as lines are recognised.
- **History (desktop app).** Scroll back through every line since you started the app, and look up and save words
  from it. See [its README](../apps/desktop/README.md#history).
- **Explain a line.** Ask the AI to break down a whole sentence.
- **Saved words.** Star words as you watch. They stay highlighted in later videos. Export them as CSV or
  as an Anki deck, along with the sentence they appeared in, or [back them up](#saved-words-and-anki) and restore them. The
  desktop app can share the same list. Mark words you already know with the check on
  the word card: they're never highlighted. In Settings you can also underline every word you haven't
  saved or marked, so the new ones stand out.
- **Readings (optional).** Chinese lines can show pinyin over each character, with the tone marks the word
  needs (银行 yínháng); it's built in and works offline. Japanese lines can show furigana over each kanji,
  or romaji over each word instead (は as "wa", 東京 as "tōkyō"). Both need the "Japanese readings" pack
  from Settings; see [Optional packs](sound-and-packs.md#optional-packs).
- **Subtitles from sound (optional).** For a video with no subtitles at all, Glossa can listen to the video's
  sound and write them on your device, with a speech pack or Chrome's built-in recognition. Lines
  show up a few seconds after they're spoken, so rewind to read one. On YouTube, an experimental mode
  transcribes ahead from the audio the player has already loaded. See
  [Subtitles from sound](sound-and-packs.md#subtitles-from-sound).
- **Zero setup by default.** It works out of the box with YouTube's own translations, a translator on
  your device (in Firefox you download your languages for it once) and Wiktionary. Add DeepL, LibreTranslate or an AI model only if you want them.
- **Private.** No Glossa account, server, analytics or tracking. See [Privacy](privacy.md#privacy).

## Keyboard shortcuts (while watching)

| Key | Action |
| --- | --- |
| <kbd>A</kbd> | Previous line |
| <kbd>S</kbd> | Replay the current line |
| <kbd>D</kbd> | Next line |
| <kbd>Q</kbd> | Translation: show → blur → hide |
| <kbd>E</kbd> | Pick a word with the keyboard; again to go back to the video |
| <kbd>H</kbd> | Open or close the list of all lines (in the desktop app: the history) |
| <kbd>Esc</kbd> | Close the word card, or stop picking words |

**Looking up a word without the mouse.** <kbd>E</kbd> pauses the video and puts a frame around the first word of
the line. Then:

- <kbd>←</kbd> <kbd>→</kbd> go from word to word, <kbd>↑</kbd> <kbd>↓</kbd> to the row above or below, and
  <kbd>Home</kbd> <kbd>End</kbd> to the first and last word.
- <kbd>Enter</kbd> or <kbd>Space</kbd> opens the word's card. In it, <kbd>Tab</kbd> goes through its buttons
  (listen, known, save, explain), and <kbd>←</kbd> <kbd>→</kbd> close it and go to the next word.
- <kbd>E</kbd> plays on, if the video was playing before. So does <kbd>Esc</kbd>, but in fullscreen the browser
  uses that key to leave fullscreen.

The video player's own shortcuts on these keys, such as jumping with the arrows, are back as soon as you're done.
<kbd>Tab</kbd> reaches the words too. In the [desktop app](../apps/desktop/README.md#use),
<kbd>Windows</kbd> + <kbd>Alt</kbd> + <kbd>E</kbd> starts it from any app.

**The list of all lines.** Opened with <kbd>H</kbd>, it starts at the current line. <kbd>↑</kbd> <kbd>↓</kbd>,
<kbd>Page Up</kbd> <kbd>Page Down</kbd>, <kbd>Home</kbd> and <kbd>End</kbd> move through it, <kbd>Enter</kbd> goes to
that place in the video and <kbd>Space</kbd> plays or pauses. <kbd>↑</kbd> on the first line gets
to the search. To look up a word, go to its line and press <kbd>E</kbd>.

## Easier to see and hear

All of these are in the settings, under **Look**:

- **Style**: how the lines look. **Marble** (white on navy) is the default. **Glass** is a rounded, see-through panel,
  **Cinema** has no panel, **Papyrus** is dark ink on a pale page in a book typeface, and **Vase** is clay on black.
  Under **More options** (in the desktop app, **Your own colors**) you can change the text and the panel; a color that couldn't be read is made lighter or
  darker. The word card and the toolbar keep their colors.
- **Size**: small, normal, large or very large, or any size from 60 % to 180 % under **More options**. Above 100 %, the word card and the toolbar grow too.
- **Background** (under **More options**): how solid the panel behind the subtitles is. With little or none, the text gets an
  edge. Each style starts with its own.
- **High contrast**: black and white instead of the style, with a yellow frame around the picked word. It's on by itself if your system
  asks for more contrast. Windows' contrast themes work too.
- **Screen reader**: reads each new line, or its translation, by itself. It's off at first, because it talks over
  the video; **Pause after every line** helps. The desktop app doesn't have it, because screen readers only follow
  the window in front.

Looking up a word [with the keyboard](#keyboard-shortcuts-while-watching) works with a screen reader: it says the line,
each word you move to, and what the card finds. While it reads the page itself, single letters belong to the
screen reader, so get to the words with <kbd>Tab</kbd> instead of <kbd>E</kbd>. Glossa has no moving effects if
your system asks for less motion.

## Saved words and Anki

Saved words are on the settings page under **Saved words**:

- **Export CSV**: a spreadsheet with each word, its translation, definition, sentence, the sentence's
  translation, and a link to the video at that moment.
- **Export for Anki**: a text file. In Anki, choose **File → Import** and pick it. The fields, HTML and tags
  are set up automatically. Each card shows the word and its sentence on the front, and the translation,
  definition and translated sentence on the back.
- **Back up** and **Restore a backup**: one file with your saved and known words, without settings or API keys.
  Restoring only adds words. It works in the extension and in the desktop app, in either direction.
- **Share words with Glossa's desktop app**: one list for the extension and the [desktop app](../apps/desktop/README.md)
  on this computer. It's on by itself if the app set the extension up. Each keeps a full copy, so both work
  alone, and removing the extension or changing browsers doesn't lose words: a newly added extension gets them from
  the app. A word deleted in one is deleted in the other. It works while the app is closed, as long as the app has
  been opened once. Firefox asks for permission to exchange messages with the app.

Without the desktop app, removing the extension deletes its words, so make a backup first.
