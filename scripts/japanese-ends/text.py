"""Written sources -> data.npz: characters and labels, once more with the mistakes Parakeet makes when it listens.

    python3 text.py
"""
import collections, glob, gzip, json, random, re

import numpy as np
import pyarrow.parquet as parquet
from rapidfuzz.distance import Levenshtein

from common import NOTHING, labelled
from speech import recordings

CHARACTERS = 3500
# How many characters of each source to keep: as many as the teacher can mark in an hour or so.
MOST = {"roleplay": 9_000_000, "novels": 4_000_000, "subtitles": 2_500_000, "tatoeba": 1_200_000, "dialogues": 800_000, "narration": 300_000}


def groups(lines, size):
    """Several lines of text in a row, as [[character, label]]; the end of each line is a sentence end."""
    for i in range(0, len(lines), size):
        yield sum((labelled(line) for line in lines[i : i + size]), [])


def tatoeba():
    lines = [line.rstrip("\n").split("\t")[-1] for line in open("sources/tatoeba.tsv")]
    random.shuffle(lines)
    yield from groups(lines, 6)


def aozora():
    """Texts in today's spelling, without readings and notes."""
    for line in gzip.open("sources/aozora.jsonl.gz", "rt"):
        book = json.loads(line)
        if book["meta"]["文字遣い種別"] == "新字新仮名":
            yield re.sub(r"\[#.*?\]|［＃.*?］|《.*?》|｜", "", book["text"])


def novels():
    for text in aozora():
        yield from groups(re.findall(r"^[　 ]*「([^「」\n]{1,120})」[　 ]*$", text, re.M), 8)


def narration():
    for text in aozora():
        paragraphs = [p.strip() for p in text.split("\n") if 40 < len(p) < 300 and "「" not in p]
        yield from groups(random.sample(paragraphs, min(len(paragraphs), 12)), 1)


def subtitles():
    """Shards ending in 0 and 1 are kept for choosing and testing (see speech.py)."""
    seen = set()
    for shard, videos in json.load(open("videos.json")).items():
        if shard[-1] in "01":
            continue
        for video in json.load(open(f"sources/yodas-text/{shard}.json")):
            if video["audio_id"] not in videos:
                continue
            lines = [line for line in video["text"].values() if not (line in seen or seen.add(line))]
            pairs = sum((labelled(line, NOTHING) for line in lines), [])
            yield from (pairs[i : i + 200] for i in range(0, len(pairs), 200))


def roleplay():
    """Only rows for all ages: the ones marked R-15 hold explicit text."""
    for path in sorted(glob.glob("sources/roleplay-*.parquet")):
        for talk in parquet.read_table(path).to_pylist():
            if talk["tag"] != "全年齢":
                continue
            lines = []
            for turn in talk["conversations"]:
                text = turn["content"]
                if "「" in text:
                    lines += [a or b for a, b in re.findall(r"「([^「」]+)」|『([^『』]+)』", text)]
                elif "地の文" not in (talk.get("conversation_format") or ""):
                    lines += re.sub(r"（[^）]*）|\([^)]*\)|\*[^*]*\*|【[^】]*】", "\n", text).split("\n")
            yield from groups([line for line in lines if line.strip()], 10)


def dialogues():
    for path in sorted(glob.glob("sources/dialogues-*.jsonl")):
        for line in open(path):
            yield sum((labelled(message["content"]) for message in json.loads(line)["messages"]), [])


class Mishearing:
    """Writes text the way Parakeet might have: its kanji for kana, its homophones, its missing particles."""

    def __init__(self):
        swaps, lost, texts = collections.defaultdict(collections.Counter), collections.Counter(), []
        for shard, wrote, truth in recordings():
            if shard[-1] in "01":
                continue
            wrote, text = "".join(c for c, _ in wrote), "".join(c for c, _ in truth)
            ops = list(Levenshtein.opcodes(text, wrote))
            if sum(op.src_end - op.src_start for op in ops if op.tag == "equal") < 0.6 * len(text):
                continue
            texts.append(text)
            for op in ops:
                a, b = text[op.src_start : op.src_end], wrote[op.dest_start : op.dest_end]
                if op.tag == "replace" and len(a) <= 4 and len(b) <= 4:
                    swaps[a][b] += 1
                elif op.tag == "delete" and len(a) <= 2:
                    lost[a] += 1
        everything = "\n".join(texts)
        self.by_first = collections.defaultdict(list)
        for a in set(swaps) | set(lost):
            times = sum(swaps[a].values()) + lost[a]
            if times >= 2:
                chance = times / max(times, everything.count(a))
                self.by_first[a[0]].append((a, chance * 1.3, [*swaps[a], ""], [*swaps[a].values(), lost[a]]))
        for options in self.by_first.values():
            options.sort(key=lambda option: -len(option[0]))

    def __call__(self, pairs):
        text, out, i = "".join(c for c, _ in pairs), [], 0
        while i < len(pairs):
            for a, chance, instead, weights in self.by_first.get(text[i], ()):
                inside = any(label for _, label in pairs[i : i + len(a) - 1])
                if text.startswith(a, i) and random.random() < chance and not inside:
                    label = pairs[i + len(a) - 1][1]
                    b = random.choices(instead, weights)[0]
                    if b:
                        out += [[c, NOTHING] for c in b[:-1]] + [[b[-1], label]]
                    elif out:
                        out[-1][1] = max(out[-1][1], label)
                    i += len(a)
                    break
            else:
                out.append(list(pairs[i]))
                i += 1
        return out


def main():
    random.seed(3)
    mishear = Mishearing()
    kept = {}
    for source in (roleplay, novels, subtitles, tatoeba, dialogues, narration):
        rows = [pairs for pairs in source() if len(pairs) > 8]
        random.shuffle(rows)
        count, name = 0, source.__name__
        kept[name] = []
        for pairs in rows:
            if count > MOST[name]:
                break
            kept[name].append(pairs if name == "narration" else mishear(pairs))
            count += len(pairs)
        print(name, count, "characters", flush=True)
    speech = json.load(open("speech.json"))["train"]
    kept["speech"] = [list(zip(video["text"], map(int, video["labels"]))) for video in speech]
    often = collections.Counter(c for rows in kept.values() for pairs in rows for c, _ in pairs)
    known = [c for c, _ in often.most_common(CHARACTERS)]
    number = {c: i + 2 for i, c in enumerate(known)}  # 0 is nothing, 1 any other character
    out = {"characters": np.array(known)}
    for name, rows in kept.items():
        flat = [pair for pairs in rows for pair in pairs]
        out[f"{name}_text"] = np.array([number.get(c, 1) for c, _ in flat], "u2")
        out[f"{name}_labels"] = np.array([label for _, label in flat], "u1")
        out[f"{name}_rows"] = np.cumsum([0] + [len(pairs) for pairs in rows])
    starts = out["speech_rows"]
    out["speech_stops"] = np.array([start + stop + 1 for start, video in zip(starts, speech) for stop in video["stops"]])
    np.savez("data.npz", **out)


if __name__ == "__main__":
    main()
