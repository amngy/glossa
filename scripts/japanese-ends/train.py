"""Trains the small network that Glossa ships, from the labels and from the teacher's marks.

    python3 train.py [minutes]    -> network.pt
"""
import sys, time

import numpy as np
import torch
from torch import nn
from torch.nn.functional import cross_entropy, gelu, layer_norm

from common import UNSURE

WIDTH, REACH, SPACING = 128, 5, [1, 2, 4, 2, 1]
BATCH, LENGTH, RATE = 128, 160, 3e-3
TEACHER = 0.8  # how much of the lesson comes from the teacher
SHARES = {"roleplay": 0.45, "novels": 0.25, "subtitles": 0.12, "tatoeba": 0.06, "dialogues": 0.03, "narration": 0.02, "speech": 0.07}


class Network(nn.Module):
    """Takes characters (0 is nothing) and answers nothing, comma or end after each. sentence-end.ts is the same."""

    def __init__(self, characters):
        super().__init__()
        self.characters = nn.Embedding(characters + 2, WIDTH)
        self.places = nn.Embedding(2, WIDTH)  # 1 for the last character of a piece of speech
        self.layers = nn.ModuleList(nn.Conv1d(WIDTH, WIDTH, REACH, padding=REACH // 2 * space, dilation=space) for space in SPACING)
        self.norms = nn.ModuleList(nn.LayerNorm(WIDTH) for _ in SPACING)
        self.last = nn.Linear(WIDTH, 3)
        self.drop = nn.Dropout(0.1)
        nn.init.normal_(self.characters.weight, 0, 0.5)
        nn.init.normal_(self.places.weight, 0, 0.5)

    def forward(self, text, place):
        there = (text > 0).unsqueeze(-1).float()
        rows = (self.characters(text) + self.places(place)) * there
        for layer, norm in zip(self.layers, self.norms):
            rows = (rows + self.drop(gelu(norm(layer(rows.transpose(1, 2)).transpose(1, 2))))) * there
        return self.last(rows)


def main(minutes):
    data, teacher = np.load("data.npz"), np.load("teacher.npz")
    names, rng = list(SHARES), np.random.default_rng(1)
    shares = np.array(list(SHARES.values())) / sum(SHARES.values())
    parts = {name: (data[f"{name}_text"], data[f"{name}_labels"], teacher[name], data[f"{name}_rows"]) for name in names}
    stops = data["speech_stops"]
    characters = [str(c) for c in data["characters"]]
    network = Network(len(characters))
    optimizer = torch.optim.AdamW(network.parameters(), RATE, weight_decay=0.01)
    # What is kept in the end: a running mean of the weights.
    mean = {name: value.clone() for name, value in network.state_dict().items()}
    began, step = time.time(), 0
    while (done := (time.time() - began) / (minutes * 60)) < 1:
        text, truth = np.zeros((BATCH, LENGTH), "i8"), np.full((BATCH, LENGTH), -100, "i8")
        place, marks, trusted = np.zeros((BATCH, LENGTH), "i8"), np.zeros((BATCH, LENGTH, 2), "f4"), np.zeros((BATCH, LENGTH), "f4")
        for i, name in enumerate(rng.choice(names, BATCH, p=shares)):
            all_text, labels, teachers, rows = parts[name]
            length = LENGTH if rng.random() < 0.5 else int(rng.integers(6, LENGTH))
            if name == "speech":  # a piece of speech ends where the sound does
                k = int(rng.integers(0, len(stops)))
                last = stops[k]
                row = rows[np.searchsorted(rows, last - 1, "right") - 1]
                first = max(row, stops[k - 1] if k else 0, last - length)
            else:
                row = int(np.searchsorted(rows, int(rng.integers(0, rows[-1])), "right")) - 1
                room = max(0, rows[row + 1] - rows[row] - 12)
                first = rows[row] + (int(rng.random() * room) if rng.random() < 0.7 else 0)
                last = min(rows[row + 1], first + length)
            n = last - first
            text[i, :n] = np.where(rng.random(n) < 0.01, 1, all_text[first:last])
            truth[i, :n] = np.where(labels[first:last] == UNSURE, -100, labels[first:last].astype("i8"))
            place[i, n - 1] = 1
            marks[i, :n] = teachers[first:last] / 255
            trusted[i, : max(0, n - 10)] = 1  # the teacher also read what comes after the cut
        for group in optimizer.param_groups:
            group["lr"] = RATE * min(1, (step + 1) / 300) * max(0.02, 0.5 * (1 + np.cos(np.pi * done)))
        with torch.autocast("cpu", torch.bfloat16):
            answers = network(torch.from_numpy(text), torch.from_numpy(place))
        answers, marks, trusted = answers.float(), torch.from_numpy(marks), torch.from_numpy(trusted)
        from_labels = cross_entropy(answers.reshape(-1, 3), torch.from_numpy(truth).reshape(-1), ignore_index=-100)
        likely = torch.cat([(1 - marks.sum(-1, keepdim=True)).clamp(min=0), marks], -1)
        from_teacher = (-(likely * torch.log_softmax(answers, -1)).sum(-1) * trusted).sum() / trusted.sum().clamp(min=1)
        optimizer.zero_grad()
        ((1 - TEACHER) * from_labels + TEACHER * from_teacher).backward()
        nn.utils.clip_grad_norm_(network.parameters(), 1.0)
        optimizer.step()
        step += 1
        with torch.no_grad():
            for name, value in network.state_dict().items():
                mean[name].lerp_(value, 1 - min(0.999, step / (step + 100)))
        if step % 500 == 0:
            print(step, round(from_labels.item(), 4), round(from_teacher.item(), 4), flush=True)
    torch.save({"network": mean, "characters": characters}, "network.pt")


if __name__ == "__main__":
    main(float(sys.argv[1]) if len(sys.argv) > 1 else 120)
