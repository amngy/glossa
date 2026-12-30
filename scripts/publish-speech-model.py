"""Puts the files of the European speech pack on this repository's "parakeet-ultra" release, where the extension
downloads them from. They are built by build-ultra-model.py and must be exactly the ones apps/extension/lib/packs.ts
expects.

    python3 scripts/publish-speech-model.py <built folder> [--check]

--check only compares. Publishing needs the gh command and GH_TOKEN; .github/workflows/speech-models.yml runs it.
Files that are already there are skipped. Nothing is ever deleted: older versions still need their files.
"""
import hashlib, os, pathlib, re, subprocess, sys, time

TAG = "parakeet-ultra"
PACKS = pathlib.Path(__file__).parent.parent / "apps/extension/lib/packs.ts"
NOTES = """The speech recognition model for European languages of Glossa's browser extension. The extension downloads it \
when you press Install, so there's nothing to do here. To get the app, see the \
[latest release](https://github.com/{repository}/releases/latest).

This is [Parakeet Ultra](https://huggingface.co/moondream/parakeet-ultra) by Moondream, which is NVIDIA's \
[Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) trained further, both licensed under \
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The files start from \
[Olicorne's ONNX export](https://huggingface.co/Olicorne/parakeet-tdt-0.6b-v3-ultra-onnx). Changes made for Glossa: \
the decoder and joiner are split into two files, and all three networks are quantized to 8 bit \
([how](https://github.com/{repository}/blob/main/scripts/build-ultra-model.py)). The export itself changes the model too: it never writes the unknown-word mark, its weights are rounded and \
it leaves out the voice detection. Neither NVIDIA, Moondream nor \
Olicorne endorses Glossa.
"""


def expected():
    source = PACKS.read_text()
    block = source[source.index("export const PARAKEET_EUROPEAN"):source.index("replaces: PARAKEET_V3")]
    return {name: (int(size), sha256) for name, size, sha256 in re.findall(r"name: '([^']+)', bytes: (\d+), sha256: '(\w+)'", block)}


def main():
    folder = pathlib.Path(sys.argv[1])
    wanted = expected()
    for name, (size, sha256) in wanted.items():
        with open(folder / name, "rb") as data:
            found = hashlib.file_digest(data, "sha256").hexdigest()
        if (folder / name).stat().st_size != size or found != sha256:
            raise SystemExit(f"{name} isn't the file in lib/packs.ts: {(folder / name).stat().st_size} bytes, {found}")
    print(f"All {len(wanted)} files match lib/packs.ts.")
    if "--check" in sys.argv:
        return

    def gh(*args):
        return subprocess.run(["gh", *args], check=True, stdout=subprocess.PIPE, text=True).stdout

    repository = os.environ["GITHUB_REPOSITORY"]
    if TAG not in gh("api", "--paginate", f"repos/{repository}/releases", "--jq", ".[].tag_name").split():
        # "latest" stays with the app's own releases: the download button leads there.
        gh("release", "create", TAG, "--latest=false", "--target", os.environ["GITHUB_SHA"],
           "--title", "Speech model (Parakeet Ultra)", "--notes", NOTES.format(repository=repository))
    def there():
        """The hash of every file that's completely there. An upload that broke off leaves an unfinished one behind."""
        rows = gh("api", f"repos/{repository}/releases/tags/{TAG}", "--jq", '.assets[] | select(.state == "uploaded") | [.name, .digest] | @tsv')
        return dict(line.split("\t") for line in rows.splitlines())

    def upload(name):
        for wait in (10, 60, 300, None):
            try:
                # --clobber replaces what an upload that broke off left behind.
                return gh("release", "upload", TAG, str(folder / name), "--clobber")
            except subprocess.CalledProcessError as error:
                if wait is None:
                    raise
                print(f"{error}; again in {wait} s", flush=True)
                time.sleep(wait)

    found = there()
    other = [name for name, (_, sha256) in wanted.items() if name in found and found[name] != f"sha256:{sha256}"]
    if other:
        raise SystemExit(f"{', '.join(other)} in the release with other content. A new model needs a new release.")
    for name in wanted:
        if name not in found:
            upload(name)
        print(name, flush=True)
    found = there()
    wrong = [name for name, (_, sha256) in wanted.items() if found.get(name) != f"sha256:{sha256}"]
    if wrong:
        raise SystemExit(f"Not in the release as they should be: {', '.join(wrong)}")
    print(f"All {len(wanted)} files are there, with the right hashes.")


if __name__ == "__main__":
    main()
