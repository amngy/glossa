[← Glossa](../README.md)

# Translation and AI options

Everything is set up on the settings page. You can open it from the toolbar popup or from the gear icon
under the subtitles. Changes count as soon as you make them. For DeepL, an online AI service or a server, press
**Connect and try it** once: the browser asks whether Glossa may reach it, and you see whether it works.

**Translation** is used for word cards, and for lines when YouTube has no translation of its own. If you pick
DeepL or an AI model, lines are translated with it even when YouTube has a translation, since YouTube's machine
translation often misses the point (Japanese especially); YouTube's version shows while yours loads.

| Option | Cost | Notes |
| --- | --- | --- |
| Built in, in Chrome or Edge 138+ (default) | Free | The browser's own translator, on your device. Downloads a language pack the first time you use a language pair. |
| Built in, in Firefox, LibreWolf and the [desktop app](../apps/desktop/README.md#the-built-in-translator) (default there) | Free | Runs on your computer with the models Mozilla makes for Firefox, about 55 languages. Each is a download of 11 to 50 MB, once: in Firefox, press Download in Settings → Translation and AI. |
| [LibreTranslate](https://libretranslate.com) | Free if you host it | Open source. Run it with `docker run -p 5000:5000 libretranslate/libretranslate`, or use any instance. |
| [DeepL](https://www.deepl.com/pro-api) | Free tier: 500k characters per month | High quality. Needs an API key. |
| AI model | Depends on the model | Uses the model you set up below. Good with slang and context. |

**AI explanations** are optional. They explain a word or line in context. The model also sees the few
subtitle lines before and after (within the same scene), so it can tell who "he" is or which meaning of a
word fits. AI translation gets up to eight lines before and three after, and DeepL gets the same as context.
A subtitle in two rows is translated as one piece, unless the rows belong to two speakers.

With a subtitle track, the lines of the next 20 seconds are translated while the video plays, so a translation is
there when its line shows. An AI model gets up to eight of them in one request:
that costs less, and it translates them better, since it sees the conversation as a whole (table below). A line that is
only part of a sentence is always translated by itself, by every translator. That sometimes reads less smoothly, but
the translation then says what its own line says, not what comes in the next one.

In the settings, choose **On this computer** or **With an online service**, then the model or the service.

| Option | Cost | Notes |
| --- | --- | --- |
| Built into the browser | Free, on your device | Chrome's own model (Gemini Nano). Chrome 138+ on a computer with 22 GB free disk space and a GPU with more than 4 GB of memory or 16 GB of RAM. Writes English, Spanish, Japanese, German and French. |
| Glossa's on-device model | Free, on your device | Downloads [Qwen3.5](https://huggingface.co/Qwen) once and runs it on your graphics card with [WebLLM](https://github.com/mlc-ai/web-llm), even offline. Standard is 1.1 GB; under **Other sizes** there are Large (2.4 GB, needs about 4 GB of GPU memory) and Best (5.1 GB, needs about 8 GB). Chrome and Edge only: it needs WebGPU, which LibreWolf turns off and Firefox doesn't have everywhere. |
| Claude (Anthropic) | Pay per use | Paste an API key from [console.anthropic.com](https://console.anthropic.com). Defaults to Claude Sonnet 5.6. The best explanations, at about $0.002 each. |
| ChatGPT, Gemini, DeepSeek and others | Mostly pay per use | OpenAI, Google Gemini, DeepSeek, Mistral, Groq or OpenRouter. Pick the service, open the link to its page for API keys and paste the key. A ChatGPT subscription doesn't include one. |
| Ollama or LM Studio | Free if you run it | [Ollama](https://ollama.com) (`http://localhost:11434`), [LM Studio](https://lmstudio.ai) (`http://localhost:1234/v1`) or any other OpenAI-compatible server. **Find my models** lists what's installed. Good models: `gemma4:e4b` (best in our Japanese test), `qwen3.5:9b` or `qwen3.5:4b`. |

How local models compare on Japanese → English (40 lines and words from
`packages/core/eval/ja-en.json`, through Ollama on an RTX 3070 with 8 GB, October 2026):

| Model | Passed | Median per call |
| --- | --- | --- |
| `gemma4:e4b` | 36 / 40 | 0.2 s |
| `gemma4:12b-it-qat` | 37 / 40 | 0.8–1.7 s (7.2 GB: a quarter runs on the CPU) |
| `gemma4:26b-a4b-it-qat` | 35 / 40 | 0.75 s (15 GB, two thirds on the CPU; only 4B active, so still fast) |
| `qwen3.5:9b` | 34 / 40 | 0.3 s |
| `qwen2.5:7b` | 29 / 40 | 0.1 s |
| `qwen3.5:4b` | 28 / 40 | 0.2 s |
| `translategemma:4b` | 28 / 40 | 0.2 s (a translation-only model: fine for lines, weaker on single words) |
| `demonbyron/HY-MT1.5-7B` | 28 / 40 | 0.15 s (December, with its own prompt format. Translation only: explanations and "Look up with AI" use the same model, so pick a general model if you want those) |
| `aya-expanse:8b` | 27 / 40 | 0.2 s |
| `demonbyron/HY-MT1.5-1.8B` | 27 / 40 | 0.1 s (December, like the 7B; still translates the nearby lines now and then) |
| `deepseek-r1:8b` | 26 / 40 | 5.6 s (it thinks first, and sometimes returns nothing) |

The pass check is rough (it looks for phrases a good translation contains), and some misses are fair
translations, so read the outputs too: `pnpm --filter @glossa/core eval <model>` runs it on your machine.
A smaller Spanish → English set (18 cases, `es-en.json`; run it with `EVAL_SUITE=es-en.json`) gave
`gemma4:e4b` 18, `qwen3.5:9b` 17, `translategemma:4b` 16, HY-MT 7B 14 and `qwen3.5:4b` 14. A Turkish → English
set (14 cases, mostly lines with nearby lines that must not be translated, `tr-en.json`) gave `gemma4:e4b` 12,
HY-MT 7B 10, `translategemma:4b` 9, `aya-expanse:8b` 9 and HY-MT 1.8B 5. Only models served by Ollama have been measured;
Glossa's packaged on-device models are not in these tables yet.

A harder Japanese set (25 idioms, grammar patterns, Kansai dialect, sarcasm and subjects only the context
gives; `EVAL_SUITE=ja-en-hard.json`) separates the small models: `gemma4:12b-it-qat` 25, `gemma4:26b-a4b-it-qat`
25, `gemma4:e4b` 24, `qwen3.5:9b` 24, `translategemma:4b` 15, `qwen3.5:4b` 13. On both sets the bigger Gemma 4
models are not clearly better than `gemma4:e4b`, only slower on an 8 GB card, so `gemma4:e4b` stays the
recommendation. With 16 GB or more of video memory, `gemma4:26b-a4b` or `gemma4:31b` fit entirely and are
worth trying; nobody has measured them on such a card yet.

How much context helps (67 lines nobody can translate right alone: he or she, du or Sie, names, split sentences;
`eval:context`, December 2026, best and worst of two or three runs):

| Model | Up to 0.5.0 (3 lines before, 2 after) | 8 before, 3 after | Up to eight lines in one request |
| --- | --- | --- | --- |
| `gemma4:e4b` | 43 | 48–51 | 60–61 |
| `qwen3.5:9b` | 35 | 39–43 | 48–50 |
| `qwen3.5:4b` | 34 | 38–41 | 49–51 |
| `gemma4:e2b-it-qat` | 31–32 | 35–37 | 47–49 |
| `claude-sonnet-5-6` (one run) | – | 67 | 66 |
| `claude-haiku-5-5` (one run) | – | 53 | 61 of 65 |
| `Hy-MT3-1.8B` (Q4_K_M) | 32–33 | 40–43 | Takes single lines only |

The Claude rows are corrected by hand: the check failed nine right answers such as "I wonder why she…", which it now
lets through. Only `gemma4:e4b` was measured again after that, and with parts of sentences sent one by one.

Tencent's [Hy-MT3 1.8B](https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF) is the fastest of them (0.08 s a line, 1.7 GB of
graphics memory), but its Hungarian is poor. Pulled into Ollama 0.40.3 it gets a broken template and answers
nonsense. A copy made with `ollama create hy-mt3-fixed -f Modelfile` works:

```
FROM hf.co/tencent/Hy-MT3-1.8B-GGUF:Q4_K_M
TEMPLATE """<｜hy_begin▁of▁sentence｜>{{ if .System }}{{ .System }}<｜hy_place▁holder▁no▁3｜>{{ end }}<｜hy_User｜>{{ .Prompt }}<｜hy_Assistant｜>"""
PARAMETER stop "<｜hy_place▁holder▁no▁2｜>"
PARAMETER top_p 0.6
PARAMETER top_k 20
PARAMETER repeat_penalty 1.05
```

How Claude models compare on explanations (77 words and lines in 27 languages from `explain.json`, December 2026).
Two Claude models judged the answers without seeing which model wrote them, so the counts are a guide:

| Model | No flaw (reviewer 1 / 2) | Median per call | Cost each |
| --- | --- | --- | --- |
| `claude-sonnet-5-6` (default) | 74 / 71 of 77 | 1.3 s | $0.0019 |
| `claude-opus-5-5` | 75 / 72 of 77 | 2.6 s | $0.0054 |
| `claude-haiku-5-5` at medium effort (Glossa sends low) | 62 / 47 of 77 | 2.7 s | $0.0003 |

Both sections have a **Test** button. Ollama normally refuses requests from browser extensions; Glossa
handles that for you once you allow it to reach Ollama, in Firefox too. If you still get a 403, set the environment
variable `OLLAMA_ORIGINS=chrome-extension://*,moz-extension://*` and restart Ollama.

The on-device models aren't part of the extension download, which stays small for people who don't use
them; only their compiled GPU code (about 6 MB per size) ships with Glossa. Small models make more
mistakes than Claude or a bigger model on your own server, so treat their explanations as hints.

**One server for a household or classroom.** Run Ollama or LibreTranslate on one computer and point
everyone's Glossa at it; nothing leaves your network, and there is nothing to build.

- *Ollama:* start it with the environment variable `OLLAMA_HOST=0.0.0.0` so other devices can reach it. In
  each person's Glossa, choose **Ollama or LM Studio, on your computer** and enter
  `http://<that computer's address>:11434`.
- *LibreTranslate:* `docker run -p 5000:5000 libretranslate/libretranslate`, then pick LibreTranslate and
  enter `http://<that computer's address>:5000`.

Each browser asks for permission to reach that address when you save. Traffic inside a home network is
plain HTTP, so don't expose these ports to the internet.
