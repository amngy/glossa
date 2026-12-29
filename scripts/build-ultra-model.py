"""Builds the files of the European speech pack: Moondream's Parakeet Ultra, 8 bit, in the layout of
sherpa-onnx's Parakeet v3, so the extension loads both the same way (apps/extension/lib/parakeet.ts).

    pip install -r scripts/build-ultra-model.txt
    python3 scripts/build-ultra-model.py <out folder>

Starts from the full-precision ONNX export of https://huggingface.co/moondream/parakeet-ultra made by
Olicorne, pinned to a commit. Quantized with the settings sherpa-onnx uses for Parakeet v3
(scripts/nemo/parakeet-tdt-0.6b-v3/export_onnx.py in k2-fsa/sherpa-onnx). The same versions of the
packages give the same bytes, which lib/packs.ts has the checksums of.
"""
import hashlib, pathlib, shutil, sys, tempfile, urllib.request

import onnx
from onnx import helper
from onnx.utils import Extractor
from onnxruntime.quantization import QuantType, quantize_dynamic

SOURCE = "https://huggingface.co/Olicorne/parakeet-tdt-0.6b-v3-ultra-onnx/resolve/1024c48eabd5238be40858ec784ddd2c67ab0a5a/"
FILES = {
    "fp32/encoder-model.onnx": "af8d232c654c696eb07a3cf9fa164a9649209b759409e6ec9913f8155d255a23",
    "fp32/encoder-model.onnx.data.000": "2762ecdbc59be479843dca0140e49300fd6e98ec994e19d0a7003308f0b3282d",
    "fp32/encoder-model.onnx.data.001": "d26ce092d3291e893f79794cb06306f6d18390dee332330d68fc4b096b4762f3",
    "fp32/decoder_joint-model.onnx": "7fa05c5183dfc89dbb0f34d4b2e7935f877762f2438bbcc79729f4e2d00eb041",
    "fp32/decoder_joint-model.onnx.data": "5d6873a9bf49b704270a3e3dcc6c71090e1edd3248c6499b5d3cadd9f23dbcec",
    "vocab.txt": None,
}
# What NeMo calls things, and what sherpa-onnx's files call them.
NAMES = {
    "input_states_1": "states.1",
    "input_states_2": "onnx::Slice_3",
    "output_states_1": "states",
    "output_states_2": "162",
}
HEARD = "/decoder/dec_rnn/lstm/Squeeze_1_output_0"


def download(folder):
    for path, sha256 in FILES.items():
        file = folder / pathlib.Path(path).name
        if not file.exists():
            print(f"Downloading {path}", flush=True)
            with urllib.request.urlopen(SOURCE + path, timeout=300) as response, open(file, "wb") as out:
                shutil.copyfileobj(response, out, 1 << 20)
        if sha256:
            with open(file, "rb") as data:
                if hashlib.file_digest(data, "sha256").hexdigest() != sha256:
                    raise SystemExit(f"{path} isn't the file this was written for")


def rename(graph):
    for node in graph.node:
        node.input[:] = [NAMES.get(name, name) for name in node.input]
        node.output[:] = [NAMES.get(name, name) for name in node.output]
    for value in [*graph.input, *graph.output]:
        value.name = NAMES.get(value.name, value.name)


def split(source, work):
    """The export has the text network and the deciding one in one file. sherpa-onnx has them apart."""
    model = onnx.load(source)
    graph = model.graph
    heard_shape = helper.make_tensor_value_info("decoder_outputs", onnx.TensorProto.FLOAT, ["batch", 640, "tokens"])

    # The text network gives (tokens, batch, 640) here; sherpa-onnx's gives (batch, 640, tokens).
    graph.node.append(helper.make_node("Transpose", [HEARD], ["decoder_outputs"], perm=[1, 2, 0], name="/decoder/out"))
    graph.value_info.append(heard_shape)
    whole = work / "both.onnx"
    onnx.save(model, whole, save_as_external_data=True, location="both.onnx.data")

    decoder = Extractor(onnx.load(whole)).extract_model(
        ["targets", "target_length", "input_states_1", "input_states_2"],
        ["decoder_outputs", "prednet_lengths", "output_states_1", "output_states_2"],
    )
    for node in decoder.graph.node:
        node.output[:] = ["outputs" if name == "decoder_outputs" else name for name in node.output]
    decoder.graph.output[0].name = "outputs"
    rename(decoder.graph)

    for node in graph.node:
        if node.name == "/joint/Transpose_1":
            node.input[0] = "decoder_outputs"
            del node.attribute[:]
            node.attribute.append(helper.make_attribute("perm", [0, 2, 1]))
    graph.input.append(heard_shape)
    del graph.value_info[:]
    onnx.save(model, whole, save_as_external_data=True, location="joiner.data")
    joiner = Extractor(onnx.load(whole)).extract_model(["encoder_outputs", "decoder_outputs"], ["outputs"])

    for name, part in (("decoder", decoder), ("joiner", joiner)):
        onnx.checker.check_model(part)
        onnx.save(part, work / f"{name}.onnx")


def float32_convs(filename):
    """The convolutions that lose too much in 8 bit: the same ones sherpa-onnx keeps for Parakeet v3."""
    nodes = onnx.load(filename, load_external_data=False).graph.node
    convs = [node.name for node in nodes if node.op_type == "Conv"]
    kept = [name for name in convs if "/depthwise_conv/" in name or name.startswith("/pre_encode/")]
    if len(kept) != 29:
        raise SystemExit(f"Expected 29 convolutions to keep, found {len(kept)}")
    return kept


def main():
    out = pathlib.Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    source = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else None
    with tempfile.TemporaryDirectory() as temporary:
        work = pathlib.Path(temporary)
        source = source or work
        download(source)
        split(source / "decoder_joint-model.onnx", work)
        for name in ("decoder", "joiner"):
            quantize_dynamic(work / f"{name}.onnx", out / f"{name}.int8.onnx", weight_type=QuantType.QInt8)
        encoder = source / "encoder-model.onnx"
        quantize_dynamic(encoder, out / "encoder.int8.onnx", weight_type=QuantType.QUInt8, nodes_to_exclude=float32_convs(encoder))
        # sherpa-onnx's tokens.txt: the same list, with the blank under its other name.
        tokens = (source / "vocab.txt").read_text(encoding="utf-8")
        (out / "tokens.txt").write_text(tokens.rstrip("\n") + "\n", encoding="utf-8")
    for file in sorted(out.iterdir()):
        with open(file, "rb") as data:
            print(file.name, file.stat().st_size, hashlib.file_digest(data, "sha256").hexdigest())


if __name__ == "__main__":
    main()
