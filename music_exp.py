import sys, os, io, re, glob, time, zipfile, urllib.request, ctypes, importlib.util
import numpy as np, soundfile as sf, jiwer
from math import gcd
from scipy.signal import resample_poly
from huggingface_hub import hf_hub_download, list_repo_files
from whisper_normalizer.english import EnglishTextNormalizer
system, conds = sys.argv[1], sys.argv[2].split(",")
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
    if total > 120: break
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
clean = cleaner(system)
# Glossa's engine
os.makedirs("speech", exist_ok=True)
urls = re.findall(r'url: "([^"]+)"', open("apps/desktop/src-tauri/src/speech/setup.rs", encoding="utf8").read())
if not os.path.exists("speech/model.gguf"): urllib.request.urlretrieve(next(u for u in urls if u.endswith("gguf")), "speech/model.gguf")
if not glob.glob("speech/*cpu*"):
    urllib.request.urlretrieve(next(u for u in urls if "windows-x86_64-cpu" in u), "speech/e.zip"); zipfile.ZipFile("speech/e.zip").extractall("speech")
spec = importlib.util.spec_from_file_location("c", "apps/companion/glossa_companion.py"); c = importlib.util.module_from_spec(spec); spec.loader.exec_module(c)
c.NEMOTRON_BIN = os.path.abspath(os.path.dirname(glob.glob("speech/**/nemo_speech_asr_c.dll", recursive=True)[0])); c.NEMOTRON_MODEL = os.path.abspath("speech/model.gguf")
lib, rec = c._load_nemotron()
def hear(x):
    x = np.concatenate([np.zeros(8000, "f4"), x, np.zeros(24000, "f4")]).astype("f4"); st = c.NemotronStream(lib, rec, "en"); out = []
    for i in range(0, len(x), 1280): out += st.push(x[i:i + 1280].copy())
    return " ".join(e["text"] for e in out + st.stop() if e["type"] == "final")
for cond in conds:
    k, s = re.match(r"([a-z]+)(-?\d*)", cond).groups(); hyps = []; tc = ta = dur = 0
    if k == "songonly":
        for nm, b in (("song", full), ("vocals", voc)):
            h = hear(clean(b[:48000 * 100])); print(f"RESULT {system} {nm} only, 100 s: {len(h.split())} words shown | {h}", flush=True)
        continue
    for i, x in enumerate(speech):
        if k != "clean":
            b = np.roll({"inst": inst, "song": full}[k], -i * 48000 * 21); b = np.tile(b, 3)[:len(x)]
            x = x + b * (rms(x) / rms(b)) * 10 ** (-float(s) / 20)
        x = (x * min(1, 0.95 / np.abs(x).max())).astype("f4")
        t = time.time(); y = clean(x); tc += time.time() - t; t = time.time(); hyps.append(hear(y)); ta += time.time() - t; dur += len(x) / 48000
    o = jiwer.process_words(refs, [norm(h) for h in hyps]); n = sum(len(r.split()) for r in refs)
    print(f"RESULT {system:16}{cond:8} WER {o.wer*100:5.1f} wrong {o.substitutions*100/n:5.1f} missing {o.deletions*100/n:5.1f} added {o.insertions*100/n:5.1f} | cleaner {tc/dur:.3f}x, engine {ta/dur:.3f}x of real time", flush=True)
    print("HEARD", hyps[1][:400], flush=True)
if system == "none" and "clean" in conds:
    import sherpa_onnx as so, tarfile
    b = "sherpa-onnx-ced-tiny-audio-tagging-2024-04-19"
    urllib.request.urlretrieve(f"https://github.com/k2-fsa/sherpa-onnx/releases/download/audio-tagging-models/{b}.tar.bz2", "t.tbz"); tarfile.open("t.tbz").extractall(".", filter="data")
    t = so.AudioTagging(so.AudioTaggingConfig(model=so.AudioTaggingModelConfig(ced=b + "/model.int8.onnx", num_threads=1), labels=b + "/class_labels_indices.csv", top_k=527))
    sp = np.concatenate(speech); L = min(len(sp), len(full)); sp, so_ = sp[:L], full[:L]
    for nm, x in (("speech", sp), ("song", so_), ("song0", sp + so_), ("song-5", sp + so_ * 1.78), ("inst0", sp + inst[:L])):
        x = rs(x, 48000, 16000); p = []; t0 = time.time()
        for i in range(0, len(x) - 32000, 32000):
            st = t.create_stream(); st.accept_waveform(16000, x[i:i + 32000]); p.append({e.name: e.prob for e in t.compute(st)}.get("Speech", 0))
        p = np.array(p); print(f"RESULT tagger {nm:8} Speech prob percentiles 0/10/50/90/100: {np.percentile(p, [0,10,50,90,100]).round(2)}, >0.2 in {(p>0.2).mean()*100:.0f}% of {len(p)} windows, {(time.time()-t0)/len(p)*1000:.0f} ms each", flush=True)
