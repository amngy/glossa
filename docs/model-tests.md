[← Translation and AI options](translation-and-ai.md)

# Model tests

For developers and the curious: what the recommendations are based on. AI translation gets up to eight lines before
and three after as context, and DeepL gets the same. For translation, subtitle lines of the next 20 seconds are translated ahead, up to eight in one request for an AI model. A line that is only part of a sentence is always translated by itself, so it says what its own line says.

The desktop app's built-in translator (Mozilla's models) passes 30 of 40 Japanese cases (23 of 30 lines, 7 of
10 words).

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
