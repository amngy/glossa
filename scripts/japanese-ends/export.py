"""network.pt -> the file sentence-end.ts reads: a header in JSON, then whole numbers with a factor for each row.

    python3 export.py [../../apps/extension/public/speech/japanese-ends.bin]
"""
import json, struct, sys

import numpy as np
import torch

from train import REACH, SPACING, WIDTH

# Chosen on recordings that weren't used for training. Each of these pauses that is reached adds `worth` to the
# network's answer, and a sentence ends from `least` on.
PAUSES, WORTH, LEAST = [0.2, 0.28, 0.36], 1.33, 2.7


def main(path):
    saved = torch.load("network.pt")
    weights = {name: value.numpy() for name, value in saved["network"].items()}
    column = lambda name: weights[name][:, None]
    tables = [("characters", weights["characters.weight"]), ("places", weights["places.weight"])]
    for i in range(len(SPACING)):
        tables.append((f"layer{i}", weights[f"layers.{i}.weight"].transpose(0, 2, 1).reshape(WIDTH, -1)))
        tables += [(f"start{i}", column(f"layers.{i}.bias")), (f"gain{i}", column(f"norms.{i}.weight")), (f"shift{i}", column(f"norms.{i}.bias"))]
    tables += [("last", weights["last.weight"]), ("lastStart", column("last.bias"))]
    header = {
        "characters": "".join(saved["characters"]),
        "width": WIDTH,
        "reach": REACH,
        "spacing": SPACING,
        "pauses": PAUSES,
        "worth": WORTH,
        "least": LEAST,
        "tables": [[name, *table.shape] for name, table in tables],
    }
    head = json.dumps(header, ensure_ascii=False, separators=(",", ":")).encode()
    with open(path, "wb") as file:
        file.write(struct.pack("<I", len(head)) + head)
        for _, table in tables:
            factors = np.abs(table).max(1) / 127 + 1e-12
            file.write(factors.astype("<f4").tobytes() + np.round(table / factors[:, None]).astype("i1").tobytes())


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "japanese-ends.bin")
