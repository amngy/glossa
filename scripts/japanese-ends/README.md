# Where a Japanese sentence ends

Parakeet's Japanese model hardly writes full stops, so two speakers often ended up in one line. These scripts make the
small network that finds the ends from the words: `apps/extension/public/speech/japanese-ends.bin`, read by
`packages/core/src/asr/sentence-end.ts`.

A large Japanese language model first learns the task. It then marks several million characters of text, and the small
network learns from those marks and from the punctuation itself. It doesn't get the pauses: actors pause in the middle of
sentences, and networks that saw pauses relied on them too much. `export.py` adds the pause after a word as a plain sum.

## Sources

Nothing from a game, film or show is trained on.

| In `sources/` | From | Licence |
| --- | --- | --- |
| `yodas-text/`, `yodas-audio/` | Japanese YouTube videos with subtitles written by people, [YODAS 2.1](https://huggingface.co/datasets/espnet/yodas2.1) (`ja000`) | CC BY 4.0; the videos CC BY 3.0 |
| `aozora.jsonl.gz` | Novels out of copyright, [Aozora Bunko clean](https://huggingface.co/datasets/globis-university/aozorabunko-clean) | CC BY 4.0 |
| `tatoeba.tsv` | Japanese sentences of [Tatoeba](https://tatoeba.org/en/downloads) | CC BY 2.0 |
| `roleplay-v3.parquet`, `roleplay-r1.parquet` | Written conversations, Aratako's Synthetic-Japanese-Roleplay-SFW [V3-0324-20k](https://huggingface.co/datasets/Aratako/Synthetic-Japanese-Roleplay-SFW-DeepSeek-V3-0324-20k) and [R1-0528-10k](https://huggingface.co/datasets/Aratako/Synthetic-Japanese-Roleplay-SFW-DeepSeek-R1-0528-10k), only rows for all ages | MIT |
| `dialogues-short.jsonl`, `dialogues-long.jsonl` | Written conversations, alfredplpl's [meguru dialogues](https://huggingface.co/datasets/alfredplpl/meguru-30m-japanese-dialogues-10k), 10k and long-10k | CC0 |
| `bert/` | [bert-base-japanese-char-v3](https://huggingface.co/tohoku-nlp/bert-base-japanese-char-v3) by Tohoku University, the large model | Apache 2.0 |
| `parakeet/`, `vad.safetensors` | The extension's Japanese speech pack and its Silero weights | CC BY 4.0, MIT |

## Results

Three games and some YouTube videos that neither training nor tuning used. The games are only for tests, and three
other games were used to choose the settings.

| | Fixed rules alone | With the network |
| --- | --- | --- |
| Games: two speakers in one line, of 738 changes | 33.5 % | 19.4 % |
| Games: sentence ends inside a line, of 861 | 27.6 % | 18.1 % |
| Games: lines that end in the middle of a clause | 10.0 % | 9.4 % |
| YouTube: sentence ends missed, of 395 | 61 % | 31 % |
| YouTube: wrong breaks | 14 | 30 |

What didn't help: training longer (it levels off), giving the network the pauses, and a second round with a better
taught large model (next to nothing).

## Steps

In a folder with `sources/`, with `pip install -r requirements.txt`:

```bash
python3 speech.py choose     # YouTube videos whose subtitles have full stops
npx tsx recognise.ts         # what Parakeet writes for them
python3 speech.py label      # where their sentences end in that
python3 text.py              # the written sources, with the mistakes Parakeet makes
python3 teacher.py learn
python3 teacher.py mark
python3 train.py
python3 export.py japanese-ends.bin
```

The shipped file was trained in several goes with the same settings, not with one call of these scripts, so a new run
gives a similar file, not the same bytes.
