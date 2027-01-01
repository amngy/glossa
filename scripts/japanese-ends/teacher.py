"""A large Japanese language model learns where sentences end, then marks the text for the small network.

    python3 teacher.py learn      -> teacher.pt     (about 4 hours on 4 processor cores, minutes on a graphics card)
    python3 teacher.py mark       -> teacher.npz    how likely a comma or an end is after each character, 0 to 255

Starts from Tohoku University's bert-base-japanese-char-v3, in `sources/bert`.
"""
import sys

import numpy as np
import torch
from torch.nn.functional import cross_entropy
from transformers import BertForTokenClassification

from common import UNSURE

STEPS, BATCH, LENGTH, RATE = 10_000, 16, 128, 4e-5
# How often each source comes up.
SHARES = {"roleplay": 0.37, "novels": 0.3, "subtitles": 0.08, "tatoeba": 0.1, "dialogues": 0.03, "narration": 0.02, "speech": 0.1}
START, STOP = 2, 3  # BERT's marks around a text
device = "cuda" if torch.cuda.is_available() else "cpu"


def bert_numbers(characters):
    vocabulary = {line.rstrip("\n"): i for i, line in enumerate(open("sources/bert/vocab.txt", encoding="utf8"))}
    return np.array([0, 1] + [vocabulary.get(str(c), 1) for c in characters])


def batch(texts):
    """Texts of BERT's numbers, filled up to one length."""
    longest = max(map(len, texts)) + 2
    numbers = np.zeros((len(texts), longest), "i8")
    for i, text in enumerate(texts):
        numbers[i, : len(text) + 2] = [START, *text, STOP]
    numbers = torch.from_numpy(numbers).to(device)
    return {"input_ids": numbers, "attention_mask": (numbers > 0).long()}


def learn():
    data = np.load("data.npz")
    data = {name: data[name] for name in data.files}
    numbers, rng = bert_numbers(data["characters"]), np.random.default_rng(0)
    model = BertForTokenClassification.from_pretrained("sources/bert", num_labels=3).to(device).train()
    names, shares = list(SHARES), np.array(list(SHARES.values()))
    optimizer = torch.optim.AdamW(model.parameters(), RATE, weight_decay=0.01)
    for step in range(STEPS):
        texts, truths = [], []
        for name in rng.choice(names, BATCH, p=shares / shares.sum()):
            text, labels, rows = data[f"{name}_text"], data[f"{name}_labels"], data[f"{name}_rows"]
            at = int(rng.integers(0, rows[-1]))
            r = int(np.searchsorted(rows, at, "right")) - 1
            length = LENGTH if rng.random() < 0.6 else int(rng.integers(8, LENGTH))
            first = max(rows[r], min(at, rows[r + 1] - 10))
            last = min(rows[r + 1], first + length)
            if name == "speech":  # a piece of speech ends where the sound does
                stops = data["speech_stops"]
                before = stops[np.searchsorted(stops, last, "right") - 1]
                last = before if before > first else last
            texts.append(numbers[text[first:last]])
            truths.append(labels[first:last])
        for group in optimizer.param_groups:
            group["lr"] = RATE * min(1, (step + 1) / 300) * max(0.02, 1 - step / STEPS)
        inputs = batch(texts)
        truth = np.full(inputs["input_ids"].shape, -100, "i8")
        for i, labels in enumerate(truths):
            truth[i, 1 : len(labels) + 1] = np.where(labels == UNSURE, -100, labels.astype("i8"))
        with torch.autocast(device, torch.bfloat16):
            answers = model(**inputs).logits
        loss = cross_entropy(answers.float().reshape(-1, 3), torch.from_numpy(truth).to(device).reshape(-1), ignore_index=-100)
        optimizer.zero_grad()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        optimizer.step()
        if step % 500 == 499:
            print(step + 1, round(loss.item(), 4), flush=True)
            torch.save(model.state_dict(), "teacher.pt")
    torch.save(model.state_dict(), "teacher.pt")


@torch.no_grad()
def mark(length=160, edge=16, size=128):
    """Long rows are read in overlapping parts; of each part, `edge` characters at a cut are left to the next one."""
    data = np.load("data.npz")
    numbers = bert_numbers(data["characters"])
    model = BertForTokenClassification.from_pretrained("sources/bert", num_labels=3)
    model.load_state_dict(torch.load("teacher.pt", map_location="cpu"))
    model.to(device).eval()
    out = {}
    for name in SHARES:
        text, rows = data[f"{name}_text"], data[f"{name}_rows"]
        marks, parts = np.zeros((len(text), 2), "u1"), []
        for first, last in zip(rows[:-1], rows[1:]):
            at = first
            while at < last:
                to = min(last, at + length)
                parts.append((at, to, at == first, to == last))
                at = to if to == last else to - 2 * edge
        parts.sort(key=lambda part: part[1] - part[0])
        for i in range(0, len(parts), size):
            some = parts[i : i + size]
            with torch.autocast(device, torch.bfloat16):
                answers = model(**batch([numbers[text[a:b]] for a, b, _, _ in some])).logits
            likely = (torch.softmax(answers.float(), -1)[:, 1:, 1:] * 255).round().byte().cpu().numpy()
            for (a, b, starts, stops), values in zip(some, likely):
                left, right = 0 if starts else edge, b - a if stops else b - a - edge
                marks[a + left : a + right] = values[left:right]
        out[name] = marks
        print(name, len(text), flush=True)
    np.savez_compressed("teacher.npz", **out)


if __name__ == "__main__":
    {"learn": learn, "mark": mark}[sys.argv[1]]()
