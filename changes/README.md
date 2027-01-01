# What the next release will say

A pull request that changes something people notice adds a file here, such as `changes/listen-slower.md`. Each line is one
change, in plain words, and starts with its kind:

```
New: **Slow button.** Listen can read a line again at half speed.
Better: Japanese lines end where the sentence ends.
Fixed: lines no longer vanish and come back.
```

`node scripts/release.mjs prepare` moves these lines into [CHANGELOG.md](../CHANGELOG.md) and picks the number: any **New**
line makes it 0.9.0, otherwise it's 0.8.1. Separate files, so that pull requests don't get in each other's way.
