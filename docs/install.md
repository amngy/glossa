[← Glossa](../README.md)

# Installing Glossa

## Windows app

Subtitles for anything that plays on your PC, not only in the browser.

1. Download the file ending in `-windows.exe`. It's the whole app, with no installer; keep it anywhere.
2. Start it. The app isn't signed, so Windows may warn about it: **More info → Run anyway**.
3. In the settings that open, choose the language you listen to and press **Download** to get the speech model.

It's made for Windows 11, with a fairly fast processor or an NVIDIA graphics card. AMD and Intel graphics are
used if they turn out faster than the processor, which hasn't been tried on a real one yet. See
[Desktop app](#desktop-app-windows) for what it does.

## Desktop app (Windows)

An early app that shows Glossa's subtitles over anything that plays on your PC: a browser, a video player, a
call. It listens to the PC's sound, recognises the speech on your own computer and shows each line on the
screen while it's spoken, with the same word cards and translations as the extension. No other program is
needed; the app downloads its speech model (745 to 845 MB, depending on your graphics card) and a
language for its built-in translator (11 to 50 MB) when you ask it to. More models can be added in its settings: one that corrects the words and punctuation while you watch, for
25 European languages (714 MB) or Japanese (705 MB), and one that turns music down so that speech is recognised better (15 MB). The app can
also set up the browser extension. It's been tried on one real PC, with an NVIDIA graphics card, in English and
Hungarian; the rest was checked on GitHub's Windows machines. [Get it here](#windows-app), and see
[apps/desktop/README.md](../apps/desktop/README.md) for how to use it and what has been tried.

## Browser extension

Glossa isn't published to any browser extension store. The Windows app can set the extension up in Chrome, Edge
or Brave and keep it up to date, and add a signed release to Firefox: **Settings → Browser extension**. To add it
yourself:

1. From the [latest release](https://github.com/amngy/glossa/releases/latest), download the file ending in
   `-chrome.zip` (Chrome, Edge, Brave), or the one for Firefox (see step 3).
2. **Chrome, Edge or Brave:** unzip it into a folder you will keep. Open `chrome://extensions` (or
   `edge://extensions`), turn on **Developer mode**, click **Load unpacked**, and choose that folder.
3. **Firefox** (140 or newer) **or LibreWolf:** if the release has a file ending in `-firefox.xpi`, it's signed by Mozilla.
   Download it, then on Firefox's **Add-ons and themes** page click the gear, choose **Install Add-on From
   File** and pick it. Do the same for a new version. With only the `-firefox.zip`, open
   `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and choose the zip. Firefox removes
   temporary add-ons when it closes, so load it again after a restart; your settings and downloads are kept.

The settings page opens when you install Glossa. Pick your native language, then open any YouTube video
that has subtitles. In Firefox, also download your languages for the built-in translator: **Settings → Translation**.

Unless the desktop app set it up, Glossa doesn't update itself. To update in Chrome, Edge or Brave, replace the
folder's contents with the new zip's and click the reload button on the extensions page.
