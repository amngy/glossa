[← Glossa](../README.md)

# Installing Glossa

The [website](https://amngy.github.io/glossa/) walks you through this with pictures.

## Windows app

1. From the [latest release](https://github.com/amngy/glossa/releases/latest), download the file ending in
   `-windows.exe`. It's the whole app, with no installer, so keep it anywhere.
2. Start it. The app isn't signed, so Windows may warn you: **More info → Run anyway**.
3. In the settings that open, choose the language you listen to and press **Download**.

## Desktop app (Windows)

The Windows app shows subtitles over anything that plays on your PC: a browser, a video player, a call. It
recognises the speech on your computer and needs no other program.

- It needs Windows 11 and a fairly fast processor or an NVIDIA graphics card. AMD and Intel graphics haven't been
  tried yet.
- It downloads 745 to 845 MB for speech and 11 to 50 MB for translation, once, when you ask.
- It has been tried on very few PCs.

[How to use it](../apps/desktop/README.md)

## Browser extension

Glossa isn't in the browser extension stores.

**With the Windows app:** open **Settings → Browser and keyboard** and press **Set up** (Chrome, Edge, Brave), or
**Add to Firefox** if the button is there. The app also keeps the extension up to date.

**Without it, in Chrome, Edge or Brave:**

1. From the [latest release](https://github.com/amngy/glossa/releases/latest), download the file ending in
   `-chrome.zip`.
2. Unzip it into a folder you will keep.
3. Open `chrome://extensions` (or `edge://extensions`), turn on **Developer mode**, click **Load unpacked** and
   choose that folder.

**Without it, in Firefox (140 or newer) or LibreWolf:**

- If the release has a file ending in `-firefox.xpi`, download it. On Firefox's **Add-ons and themes** page, click
  the gear, choose **Install Add-on From File** and pick it.
- With only `-firefox.zip`: open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and
  choose the zip. Firefox removes it when it closes, so load it again after a restart. Your settings and downloads
  are kept.

**Then:** on the settings page that opens, press **Agree and start** (not in Firefox) and pick your language, and open a YouTube video with subtitles. In Firefox,
also download your languages under **Settings → Translation and AI**.

**Updating** (unless the Windows app does it): replace the folder's contents with the new zip's and press the
reload button on the extensions page. In Firefox, install the new file the same way.
