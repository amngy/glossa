import sys, os, io, re, glob, time, zipfile, urllib.request, ctypes, importlib.util
import numpy as np, soundfile as sf, jiwer
from math import gcd
from scipy.signal import resample_poly
from huggingface_hub import hf_hub_download, list_repo_files
from whisper_normalizer.english import EnglishTextNormalizer
cond = sys.argv[1]
def rs(x, a, b):
    g = gcd(a, b); return x.astype("f4") if a == b else resample_poly(x, b // g, a // g, axis=0).astype("f4")
rms = lambda x: float(np.sqrt((x ** 2).mean()) + 1e-9)
norm = EnglishTextNormalizer()
# speech: real monologue clips
import pyarrow.parquet as pq
files = [f for f in list_repo_files("distil-whisper/meanwhile", repo_type="dataset") if f.endswith("parquet")]
rows = pq.read_table(hf_hub_download("distil-whisper/meanwhile", files[0], repo_type="dataset")).to_pylist()
speech, refs, total = [], [], 0
for r in rows:
    a = next(v for v in r.values() if isinstance(v, dict) and "bytes" in v)
    x, sr = sf.read(io.BytesIO(a["bytes"])); x = rs(x if x.ndim == 1 else x.mean(1), sr, 48000)
    if len(x) > 48000 * 40: continue
    speech.append(x * 0.08 / rms(x)); refs.append(norm(r["text"])); total += len(x) / 48000
    if total > 270: break
# songs: MUSDB18 7 s samples whose singing is prominent
import musdb
full, inst, voc, names = [], [], [], []
for t in musdb.DB(root="mus", download=True):
    m, v = t.audio.mean(1), t.targets["vocals"].audio.mean(1)
    if rms(v) < 0.45 * rms(m): continue
    g = 0.08 / rms(m); full.append(rs(m * g, t.rate, 48000)); voc.append(rs(v * g, t.rate, 48000)); inst.append(full[-1] - voc[-1]); names.append(t.name)
    if len(names) == 20: break
full, inst, voc = map(np.concatenate, (full, inst, voc)); inst *= 0.08 / rms(inst)
print(f"speech {total:.0f} s in {len(refs)} clips; songs {len(full)/48000:.0f} s: {names}", flush=True)
# cleaners, 48 kHz in, 16 kHz out
def cleaner(n):
    if n == "none": return lambda x: rs(x, 48000, 16000)
    if n == "isolator":
        d = os.path.dirname(hf_hub_download("moonbox-dev/voice-isolator-realtime-ONNX", "fp16/model.onnx")); hf_hub_download("moonbox-dev/voice-isolator-realtime-ONNX", "fp16/pipeline.py")
        sys.path.insert(0, d); from pipeline import VoiceIsolator
        iso = VoiceIsolator(d); return lambda x: rs(iso.isolate(x), 48000, 16000)
    import sherpa_onnx as so
    if not os.path.exists(n + ".onnx"): urllib.request.urlretrieve(f"https://github.com/k2-fsa/sherpa-onnx/releases/download/speech-enhancement-models/{n}.onnx", n + ".onnx")
    c = so.OfflineSpeechDenoiserConfig(); c.model.num_threads = 1
    if n.startswith("gtcrn"): c.model.gtcrn.model = n + ".onnx"
    else: c.model.dpdfnet.model = n + ".onnx"
    d = so.OfflineSpeechDenoiser(c)
    def f(x):
        o = d.run(rs(x, 48000, 16000), 16000); return rs(np.array(o.samples, "f4"), o.sample_rate, 16000)
    return f
# Glossa's engine
os.makedirs("speech", exist_ok=True)
urls = re.findall(r'url: "([^"]+)"', open("apps/desktop/src-tauri/src/speech/setup.rs", encoding="utf8").read())
if not os.path.exists("speech/model.gguf"): urllib.request.urlretrieve(next(u for u in urls if u.endswith("gguf")), "speech/model.gguf")
if not glob.glob("speech/*cpu*"):
    urllib.request.urlretrieve(next(u for u in urls if "windows-x86_64-cpu" in u), "speech/e.zip"); zipfile.ZipFile("speech/e.zip").extractall("speech")
spec = importlib.util.spec_from_file_location("c", "apps/companion/glossa_companion.py"); c = importlib.util.module_from_spec(spec); spec.loader.exec_module(c)
c.NEMOTRON_BIN = os.path.abspath(os.path.dirname(glob.glob("speech/**/nemo_speech_asr_c.dll", recursive=True)[0])); c.NEMOTRON_MODEL = os.path.abspath("speech/model.gguf")
lib, rec = c._load_nemotron()

import sherpa_onnx as so, tarfile
tn = "sherpa-onnx-ced-tiny-audio-tagging-2024-04-19"
urllib.request.urlretrieve(f"https://github.com/k2-fsa/sherpa-onnx/releases/download/audio-tagging-models/{tn}.tar.bz2", "t.tbz"); tarfile.open("t.tbz").extractall(".", filter="data")
tagger = so.AudioTagging(so.AudioTaggingConfig(model=so.AudioTaggingModelConfig(ced=tn + "/model.int8.onnx", num_threads=1), labels=tn + "/class_labels_indices.csv", top_k=527))
def talk(x):
    """Speech probability of the 2 s up to each half second."""
    out = []
    for e in range(8000, len(x) + 8000, 8000):
        w = x[max(0, e - 32000):e]; w = np.concatenate([np.zeros(32000 - len(w), "f4"), w]).astype("f4")
        st = tagger.create_stream(); st.accept_waveform(16000, w); out.append({v.name: v.prob for v in tagger.compute(st)}.get("Speech", 0))
    return np.array(out)
def hear(x):
    x = np.concatenate([np.zeros(8000, "f4"), x, np.zeros(24000, "f4")]).astype("f4"); st = c.NemotronStream(lib, rec, "en"); out = []
    for i in range(0, len(x), 1280): out += st.push(x[i:i + 1280].copy())
    return [(e["start"] - .5, e["end"] - .5, e["text"]) for e in out + st.stop() if e["type"] == "final"]
def align(y, x):
    n = min(len(x), len(y), 16000 * 20); k = np.fft.irfft(np.fft.rfft(y[:n], 2 * n) * np.conj(np.fft.rfft(x[:n], 2 * n))); l = int(np.argmax(k)); l = l if l < n else l - 2 * n
    y = y[l:] if l > 0 else y; return np.concatenate([y, np.zeros(max(0, len(x) - len(y)), "f4")])[:len(x)], l
def adapt(x, y):
    """The sound as it is while speech is most of it, the cleaned one when it isn't. Uses only the past 1.5 s."""
    out = np.empty_like(x); ex = ey = 1e-9; w = 1.0; k = np.exp(-0.08 / 1.5)
    for i in range(0, len(x), 1280):
        a, b = x[i:i + 1280], y[i:i + 1280]; ex = k * ex + float((a ** 2).sum()); ey = k * ey + float((b ** 2).sum())
        db = 10 * np.log10(ey / ex + 1e-9); n = float(np.clip((db + 3) / 1.5, 0, 1)); r = np.linspace(w, n, len(a)); out[i:i + 1280] = a * r + b * (1 - r); w = n
    return out
def gaps(x, step=8, gap=4):
    """Opens a silence of `gap` s at the quietest point around every `step` s."""
    e = np.convolve(x ** 2, np.ones(9600) / 9600, "same"); out = []; at = 0
    while len(x) - at > 48000 * (step + 3):
        lo = at + 48000 * (step - 3); cut = lo + int(np.argmin(e[lo:lo + 48000 * 6])); out += [x[at:cut], np.zeros(48000 * gap, "f4")]; at = cut
    return np.concatenate(out + [x[at:]])
d8, d2 = cleaner("dpdfnet8"), cleaner("dpdfnet2"); H = {}
k, s = re.match(r"([a-z]+)(-?\d*)", cond).groups()
for i, x in enumerate(speech):
    level = rms(x)
    if k.startswith("gap"): x = gaps(x)
    if k != "clean":
        b = np.roll({"inst": inst, "song": full}[k.removeprefix("gap")], -i * 48000 * 21); b = np.tile(b, 3)[:len(x)]
        x = x + b * (level / rms(b)) * 10 ** (-float(s) / 20)
    x = (x * min(1, 0.95 / np.abs(x).max())).astype("f4"); raw = rs(x, 48000, 16000)
    (y8, l8), (y2, l2) = align(d8(x), raw), align(d2(x), raw); p = talk(raw)
    if i == 0: print("lags", l8, l2, "tagger", p.round(2)[:40])
    for n, v in (("raw", raw), ("clean8", y8), ("blend8", 0.75 * y8 + 0.25 * raw), ("adapt8", adapt(raw, y8)), ("adapt2", adapt(raw, y2))):
        h = hear(v); H.setdefault(n, []).append(" ".join(t for *_, t in h))
        near = lambda a, b: p[max(0, int(a * 2)):max(int(a * 2) + 1, int(np.ceil(b * 2)) + 2)].max(initial=0)
        H.setdefault(n + "+hide", []).append(" ".join(t for a, b, t in h if near(a, b) >= 0.2))
n = sum(len(r.split()) for r in refs)
for v, h in H.items():
    o = jiwer.process_words(refs, [norm(t) for t in h])
    print(f"RESULT {cond:10}{v:12} WER {o.wer*100:5.1f} wrong {o.substitutions*100/n:5.1f} missing {o.deletions*100/n:5.1f} added {o.insertions*100/n:5.1f} of {n} words", flush=True)
for v in ("raw", "adapt8", "adapt8+hide"): print("HEARD", v, H[v][0][:900])
