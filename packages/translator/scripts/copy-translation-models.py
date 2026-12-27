"""Copies the built-in translator's models from Mozilla's storage to this repository's "translation-models" release,
which the app and the extension for Firefox download them from (apps/desktop/src-tauri/src/translate/models.rs).

    python3 packages/translator/scripts/copy-translation-models.py

Needs the gh command and GH_TOKEN; .github/workflows/translation-models.yml runs it. Files that are already there
are skipped, so it can be run again after a failure. Nothing is ever deleted: older apps still need older files.
"""
import hashlib, http.client, json, os, pathlib, subprocess, tempfile, time, urllib.request

TAG = "translation-models"
LIST = pathlib.Path(__file__).parent.parent / "models.json"
NOTES = """The models of Glossa's built-in translator, in the Windows app and the extension for Firefox. They download what they need by themselves, so there's \
nothing to do here. To get the app, see the [latest release](https://github.com/{repository}/releases/latest).

Mozilla trains these models for Firefox. These are unchanged copies, licensed under the \
[Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/). Their source is at \
[mozilla/translations](https://github.com/mozilla/translations), and [the app's list]\
(https://github.com/{repository}/blob/main/packages/translator/models.json) has where each file came \
from and its SHA-256.
"""


def gh(*args):
    return subprocess.run(["gh", *args], check=True, stdout=subprocess.PIPE, text=True).stdout


def retry(action):
    for wait in (10, 60, 300, None):
        try:
            return action()
        except (OSError, http.client.HTTPException, subprocess.CalledProcessError) as error:
            if wait is None:
                raise
            print(f"{error}; again in {wait} s", flush=True)
            time.sleep(wait)


def there(repository):
    """The hash of every file in the release, or None without a release."""
    tags = gh("api", "--paginate", f"repos/{repository}/releases", "--jq", ".[] | [.tag_name, .id] | @tsv")
    ids = dict(line.split("\t") for line in tags.splitlines())
    if TAG not in ids:
        return None
    rows = gh("api", "--paginate", f"repos/{repository}/releases/{ids[TAG]}/assets?per_page=100", "--jq", ".[] | [.name, .digest] | @tsv")
    return dict(line.split("\t") for line in rows.splitlines())


def copy(url, name, sha256, folder):
    with urllib.request.urlopen(url, timeout=120) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != sha256:
        raise SystemExit(f"{url} isn't the file in models.json")
    file = pathlib.Path(folder) / name
    file.write_bytes(data)
    # Replaces what an upload that broke off left behind.
    gh("release", "upload", TAG, str(file), "--clobber")
    file.unlink()


def main():
    repository = os.environ["GITHUB_REPOSITORY"]
    listed = json.loads(LIST.read_text())
    wanted = {
        f"{model}-{part}-{sha256[:8]}.gz": (listed["base"] + path, sha256)
        for model, parts in listed["models"].items()
        for part, (path, _, sha256) in parts.items()
    }
    found = there(repository)
    if found is None:
        # "latest" stays with the app's own releases: the download button leads there.
        gh("release", "create", TAG, "--latest=false", "--target", os.environ["GITHUB_SHA"],
           "--title", "Translation models", "--notes", NOTES.format(repository=repository))
        found = {}
    missing = [name for name, (_, sha256) in wanted.items() if found.get(name) != f"sha256:{sha256}"]
    print(f"{len(wanted)} files, {len(missing)} to copy", flush=True)
    with tempfile.TemporaryDirectory() as folder:
        for name in missing:
            url, sha256 = wanted[name]
            retry(lambda: copy(url, name, sha256, folder))
            print(name, flush=True)
            time.sleep(1)  # GitHub limits how fast files may be added.
    found = there(repository)
    wrong = [name for name, (_, sha256) in wanted.items() if found.get(name) != f"sha256:{sha256}"]
    if wrong:
        raise SystemExit(f"Not in the release as they should be: {', '.join(wrong)}")
    print(f"All {len(wanted)} files are there, with the right hashes.")


if __name__ == "__main__":
    main()
