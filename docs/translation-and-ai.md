[← Glossa](../README.md)

# Translation and AI options

The settings page (toolbar popup, or the gear under the subtitles) asks one thing first: **Free and private** (the
built-in translator, no online AI), **Gemma on this PC** (Windows, with Glossa's Windows app) or **Best translations** (an
online AI translates and explains). Everything below is
under **Advanced**. Changes count as soon as you make them. For DeepL, an online AI service or a server, press **Connect and try it** once: the
browser asks whether Glossa may reach it, and you see whether it works.

## Translation

Used for word cards and for lines.

| Option | Cost | What to know |
| --- | --- | --- |
| **Built in** (default) | Free | On your computer. Chrome and Edge 138+ use the browser's translator. Firefox, LibreWolf and the [desktop app](../apps/desktop/README.md#the-built-in-translator) use Mozilla's models (about 55 languages, 11 to 50 MB each, once). |
| [DeepL](https://www.deepl.com/pro-api) | First 1 million characters free, once; then paid. An older API Free key has 500k a month | Better. Needs an API key. |
| [LibreTranslate](https://libretranslate.com) | Free if you host it | `docker run -p 5000:5000 libretranslate/libretranslate` |
| AI model | Depends | The model you set up below. Best with slang and context. |

Mozilla's Japanese model is rough: it lost the meaning of 25 of 46 spoken sentences, `gemma4:e4b` of 3. The settings in
Firefox say so when the videos are in Japanese, and offer the AI model that's set up for explanations instead.

YouTube's own translation is used where there is one, unless you pick DeepL or an AI model.

Lines are translated as you watch, so Glossa takes a break when a page has far more text than a video needs (about 12,000
characters a minute). That way no website can use up your DeepL characters or run up an AI bill.

## AI explanations (optional)

An AI model explains a word or line in context. It also sees the lines around it. Choose **On this computer** or
**With an online service**, then the model or the service.

| Option | Cost | What to know |
| --- | --- | --- |
| **Built into the browser** | Free, on your computer | Chrome's Gemini Nano. Needs Chrome 138+, 22 GB free disk, and a strong graphics card or 16 GB of RAM. Writes English, Spanish, Japanese, German and French. |
| **Glossa's on-device model** | Free, on your computer | Chrome and Edge. A one-time download of 1.1 GB (recommended), 2.4 GB or 5.1 GB. For translating spoken Japanese, take 2.4 GB: it lost the meaning of 9 of 46 sentences, the 1.1 GB size of 41. |
| **Claude** | Pay per use, about $0.002 per explanation | The best explanations. Needs a key from [console.anthropic.com](https://console.anthropic.com). |
| **ChatGPT, Gemini, DeepSeek, Mistral, Groq, OpenRouter** | Mostly pay per use | Paste an API key from the service. A ChatGPT subscription doesn't include one. |
| **Gemma, run by Glossa** | Free, on your computer | Needs the Windows app; the browser extension then uses it too ([how](#gemma-in-the-browser)). A one-time download of 4.2 GB, best with a graphics card ([more](../apps/desktop/README.md#gemma-on-your-pc)). |
| **Ollama or LM Studio** | Free, on your computer | Press **Find my models**. We recommend `gemma4:e4b`, or `qwen3.5:4b` on a weaker machine. |

A [question about the video](features.md) sends all lines so far: with Claude, up to about 5 cents at the end of a film.

Small models make mistakes, so treat their explanations as hints. [How we tested models](model-tests.md).

If Ollama answers with error 403, set `OLLAMA_ORIGINS` to the address that Glossa's settings show there, and restart it.

## Gemma in the browser

1. Install [Glossa's Windows app](install.md#windows-app), open it once, and press **Download Gemma** in its settings.
2. In the extension's settings, choose **Gemma on this PC**. It says what is missing, if anything. Firefox asks once
   whether Glossa may talk to the app.

The app needn't be open. Gemma loads when you watch something and leaves your memory ten minutes after the last question, or
when you close the browser. App and extension share one Gemma, so it never takes the memory twice; whenever the app starts
or stops, Gemma is loaded again, which takes a few seconds. The built-in translator does the lines while Gemma
loads, is busy or is too slow, and the toolbar says so. Word cards and explanations wait for Gemma.

## One server for a household or classroom

Run Ollama (with `OLLAMA_HOST=0.0.0.0`) or LibreTranslate on one computer. In everyone's Glossa, choose it and
enter `http://<that computer's address>:11434` (Ollama) or `:5000` (LibreTranslate). Keep these ports inside your
home network, since the traffic isn't encrypted.
