[← Glossa](../README.md)

# What Glossa can do

## Features

- **Subtitles you can click.** On YouTube and [other video sites](sites.md), using the video's own subtitles or a
  subtitle file you load.
- **Word cards.** Click a word for its translation and dictionary entry (from Wiktionary), and to hear it, at
  normal speed or with **Slow** (a whole line too, from **Explain this line**). Voices that send text to an online
  service are never used.
- **AI explanations (optional).** What a word or a whole line means right here: grammar, idioms, who "he" is. The
  model can [run on your own computer](translation-and-ai.md).
- **Translated lines** under each subtitle. Show them, blur them until you hover, or hide them (<kbd>Q</kbd>).
- **Made for studying.** The video pauses while your mouse is on the subtitles, and can pause after every line. A line stays on screen for a moment after it's been said, to leave time to read it.
  You can jump back, replay or skip a line.
- **All lines in a list** (<kbd>H</kbd>). Search it, click a line to go there, click a word to look it up. Lines
  still to come are blurred until you hover, so nothing is given away.
- **Ask the video** (the speech-bubble button). "What did I miss?" shows what was said in the last two minutes. With
  an [AI model](translation-and-ai.md) you can also ask your own question, such as "Who is she again?", and get the
  lines that may answer it, each with a button to play it again. With Claude or a server of your choice, a short
  written answer comes first. With a server of your own that works for roughly the first ten minutes of a video.
  It can be wrong; small models are wrong more often (in our tests Sonnet was best).
  With a model that Glossa runs itself or the browser's own, you get the lines only. No line past where you are is
  read. If there are too many lines for the server, you get the lines only. In the desktop app it's at the top of
  the history, and answers are written from the lines since the last long pause.
- **Saved words.** Star a word and it stays highlighted in later videos. Mark the ones you know. Settings can also
  underline every word that's new to you.
- **Readings (optional).** Pinyin for Chinese; furigana or romaji for Japanese, with the
  [Japanese readings pack](sound-and-packs.md#optional-packs).
- **No subtitles? (optional)** Glossa can write them [from the video's sound](sound-and-packs.md#subtitles-from-sound).
- **Subtitles in the picture (optional).** For videos where the subtitles are part of the image: with the subtitle
  reader pack (31 MB, Settings → Videos without subtitles), pick **Text in the picture**. Glossa reads each new line
  on your computer, makes the words in the video clickable and shows the translation above them. It looks for
  subtitles in the lower part of the frame and for large titles (text at least 15 % of the frame high) anywhere; signs
  and logos are smaller and left alone. Pause
  the video to click any other text in the frame, such as a title or a schedule. With other subtitles or a
  transcription, the toolbar's **text in the picture** button does the same for the frame you're on. It knows Japanese, Chinese and languages in Latin letters, not Korean. Protected streams
  (Netflix, Disney+) give black frames, so there is nothing to read there.
- **Private.** No account, server or tracking. [What is sent, and where](privacy.md#privacy).

Definitions come in the language you translate into when its Wiktionary has the word and Glossa can read it
(many European languages, Chinese, Japanese, Korean, Persian, Turkish, Vietnamese). Otherwise they're in English.

## Keyboard shortcuts (while watching)

| Key | Action |
| --- | --- |
| <kbd>A</kbd> | Previous line |
| <kbd>S</kbd> | Replay the current line |
| <kbd>D</kbd> | Next line |
| <kbd>Q</kbd> | Translation: show → blur → hide |
| <kbd>E</kbd> | Pick a word with the keyboard; again to go back to the video |
| <kbd>H</kbd> | Open or close the list of all lines (desktop app: the history) |
| <kbd>Esc</kbd> | Close the word card, or stop picking words |

**Without the mouse.** <kbd>E</kbd> pauses the video and frames the first word of the line:

- Arrow keys move between words and rows. <kbd>Home</kbd> and <kbd>End</kbd> go to the first and last word.
- <kbd>Enter</kbd> or <kbd>Space</kbd> opens the card. <kbd>Tab</kbd> goes through its buttons.
- <kbd>E</kbd> or <kbd>Esc</kbd> plays on. In fullscreen, use <kbd>E</kbd>, since <kbd>Esc</kbd> leaves fullscreen.

In the list of lines, the arrow, page, <kbd>Home</kbd> and <kbd>End</kbd> keys move, <kbd>Enter</kbd> goes to that
moment, <kbd>Space</kbd> plays or pauses, and <kbd>↑</kbd> on the first line reaches the search. In the
[desktop app](../apps/desktop/README.md#use), <kbd>Windows</kbd> + <kbd>Alt</kbd> + <kbd>E</kbd> starts from any app.

## Easier to see and hear

In the settings, under **Look**:

- **Style:** Marble (the default), Glass, Cinema, Papyrus or Vase, and, under **More options**, your own colors.
- **Size** (small to very large), with an exact size from 60 % to 180 % and how solid the **background** is under
  **More options**.
- **High contrast:** black and white with a yellow frame. It turns on by itself if your system asks for more
  contrast.
- **Screen reader** (extension only): reads each new line aloud through your screen reader. **Pause after every
  line** helps with it.

Picking words [with the keyboard](#keyboard-shortcuts-while-watching) works with screen readers; if yours takes the
letter keys, use <kbd>Tab</kbd> instead of <kbd>E</kbd>. Animations stop if your system asks for less motion.

## Saved words and Anki

On the settings page, under **Saved words**:

- **Export CSV:** each word with its translation, definition, sentence and a link to that moment in the video.
- **Export for Anki:** in Anki, choose **File → Import** and pick the file. Nothing to set up.
- **Back up** and **Restore a backup:** one file with your saved and known words, without settings or keys.
  Restoring only adds words. Works between the extension and the desktop app.
- **Share words with Glossa's desktop app:** one list for both on this computer. On by itself if the app set the
  extension up. Deleting a word in one deletes it in the other. Firefox asks for a permission first.

**Removing the extension deletes its words** unless you share them with the desktop app, so make a backup first.
