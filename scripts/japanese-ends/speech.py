"""Real speech: what Parakeet wrote for YouTube videos, labelled from the subtitles someone wrote for them.

    python3 speech.py choose      subtitles with full stops      -> videos.json
    (then recognise.ts)           their sound through Parakeet   -> heard/<shard>_<video>.json
    python3 speech.py label       both lined up                  -> speech.json
"""
import collections, glob, json, os, re, sys

from rapidfuzz.distance import Levenshtein

from common import CHARACTER, COMMA, END, NOTHING, UNSURE, labelled, normal


def subtitles():
    for path in sorted(glob.glob("sources/yodas-text/*.json")):
        for video in json.load(open(path)):
            yield os.path.basename(path)[:-5], video["audio_id"], list(video["text"].items())


def choose():
    """Japanese videos whose subtitles have a mark at least every 45 characters and aren't too fast or slow for speech."""
    chosen = collections.defaultdict(list)
    for shard, video, lines in subtitles():
        text = "".join(line for _, line in lines)
        japanese = len(re.findall("[ぁ-んァ-ヶ一-龠]", text))
        if len(text) < 300 or japanese < 0.7 * len(text):
            continue
        seconds = int(lines[-1][0].split("-")[-1]) / 100
        marks = len(re.findall("[。！？!?]", text))
        if len(text) / max(marks, 1) < 45 and 2.5 < japanese / seconds < 12:
            chosen[shard].append(video)
    json.dump(chosen, open("videos.json", "w"))


def heard(stretches):
    """[character, is it the last of its stretch of sound] as Parakeet wrote them."""
    out = []
    for stretch in stretches:
        before = len(out)
        for token, _, _ in stretch["pieces"]:
            if not re.match(r"^<.*>$", token):
                out += [[c, False] for c in normal(token.replace("▁", "")) if CHARACTER.match(c)]
        if len(out) > before:
            out[-1][1] = True
    return out


def labels(wrote, truth):
    """The subtitles' labels for what Parakeet wrote, UNSURE where the two differ too much, and how much is the same."""
    out, same = [NOTHING] * len(wrote), [0] * len(wrote)
    for op in Levenshtein.opcodes(wrote, "".join(c for c, _ in truth)):
        a, b, c, d = op.src_start, op.src_end, op.dest_start, op.dest_end
        if op.tag == "equal":
            for i in range(a, b):
                same[i] = 1
                out[i] = max(out[i], truth[c + i - a][1])
        elif op.tag == "replace":
            most = max(label for _, label in truth[c:d])
            if most:
                at = max(j for j in range(c, d) if truth[j][1] == most)
                i = b - 1 if at == d - 1 else min(b - 1, a + (at - c) * (b - a) // (d - c))
                out[i] = max(out[i], most)
        elif op.tag == "insert" and a:  # words Parakeet left out: an end among them belongs to the character before
            out[a - 1] = max(out[a - 1], max(label for _, label in truth[c:d]))
    near = lambda i: same[max(0, i - 6) : i + 7]
    return [label if sum(near(i)) >= 0.6 * len(near(i)) else UNSURE for i, label in enumerate(out)], sum(same) / max(1, len(wrote))


def recordings():
    """(shard, what Parakeet wrote, the subtitles) of each recognised video."""
    videos = {(shard, video) for shard, all_ in json.load(open("videos.json")).items() for video in all_}
    for shard, video, lines in subtitles():
        path = f"heard/{shard}_{video}.json"
        if (shard, video) in videos and os.path.exists(path):
            yield shard, heard(json.load(open(path))), sum((labelled(line, NOTHING) for _, line in lines), [])


def label():
    """Shards ending in 0 are for the last test, in 1 for choosing between models, the rest for training."""
    out = {"train": [], "choose": [], "test": []}
    for shard, wrote, truth in recordings():
        if len(wrote) < 80:
            continue
        found, same = labels("".join(c for c, _ in wrote), truth)
        if same >= 0.55:
            part = {"0": "test", "1": "choose"}.get(shard[-1], "train")
            out[part].append({"text": "".join(c for c, _ in wrote), "labels": "".join(map(str, found)), "stops": [i for i, (_, last) in enumerate(wrote) if last]})
    json.dump(out, open("speech.json", "w"), ensure_ascii=False)
    print({part: (len(videos), sum(v["labels"].count(str(END)) for v in videos)) for part, videos in out.items()}, "videos, ends")


if __name__ == "__main__":
    {"choose": choose, "label": label}[sys.argv[1]]()
