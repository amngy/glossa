"""Shared by all steps: text as characters with a label after each (0 nothing, 1 a comma, 2 a sentence end)."""
import re, unicodedata

NOTHING, COMMA, END, UNSURE = 0, 1, 2, 9
CHARACTER = re.compile(r"[^\W_]|ー")
END_MARKS = "。！？!?"
COMMA_MARKS = "、，,…・―─—　 ：:"


def normal(text):
    """As sentence-end.ts does it."""
    return unicodedata.normalize("NFKC", text).lower()


def labelled(text, last=END):
    """[[character, label]] of one line; `last` is what its end counts as, whatever mark is there."""
    out = []
    for c in normal(text):
        if CHARACTER.match(c):
            out.append([c, NOTHING])
        elif out:
            out[-1][1] = max(out[-1][1], END if c in END_MARKS else COMMA if c in COMMA_MARKS else NOTHING)
    if out:
        out[-1][1] = max(out[-1][1], last)
    return out

