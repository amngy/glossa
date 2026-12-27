"""Updates the built-in translator's list of models (src-tauri/src/translate/models.json) from Mozilla's.

    python3 apps/desktop/scripts/translation-models.py

Takes the best released model of each pair of languages and downloads every file (2.7 GB) for its hash.
Read the changes before committing them: they're what the app will download and trust. Once they're on main,
.github/workflows/translation-models.yml copies the new files to the release the app downloads from.
"""
import gzip, hashlib, json, pathlib, urllib.request
from concurrent.futures import ThreadPoolExecutor

LIST = "https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/db/models.json"
OUT = pathlib.Path(__file__).parent.parent / "src-tauri/src/translate/models.json"
# From smallest and fastest to most accurate.
SIZES = ["tiny", "base-memory", "base"]
# "hbs-en" reads Bosnian, Croatian and Serbian, and does it better than these (see models.rs).
REPLACED = {"bs-en", "hr-en", "sr-en"}


def rank(model):
    status = model["releaseStatus"] or ""
    return 2 if status.startswith("Release") else 1 if status else 0, SIZES.index(model["architecture"])


def get(url):
    with urllib.request.urlopen(url, timeout=120) as response:
        return response.read()


def pin(base, name, model):
    parts = {}
    for part, file in model["files"].items():
        packed = get(f"{base}{file['path']}")
        expected = file.get("uncompressedHash")
        if expected and hashlib.sha256(gzip.decompress(packed)).hexdigest() != expected:
            raise SystemExit(f"{name}: {part} isn't what Mozilla's list says")
        parts["shortlist" if part == "lexicalShortlist" else part] = [file["path"], len(packed), hashlib.sha256(packed).hexdigest()]
    return name, parts


listed = json.loads(get(LIST))
base = listed["baseUrl"] + "/"
best = {name: max(models, key=rank) for name, models in sorted(listed["models"].items()) if name not in REPLACED}
with ThreadPoolExecutor(8) as pool:
    pinned = list(pool.map(lambda item: pin(base, *item), best.items()))
rows = ",\n".join(f"  {json.dumps(name)}: {json.dumps(parts)}" for name, parts in pinned)
OUT.write_text(f'{{\n "base": {json.dumps(base)},\n "models": {{\n{rows}\n }}\n}}\n')
print(f"{len(pinned)} models")
