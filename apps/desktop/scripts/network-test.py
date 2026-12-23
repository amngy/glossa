"""Makes src-tauri/network/src/test.onnx for the test in network/: every operation of the sound
cleaner's model, with random weights, minus what ONNX Runtime gives for the test's input.

    uv run --with onnx --with onnxruntime apps/desktop/scripts/network-test.py
"""
from pathlib import Path

import numpy as np
import onnx
import onnxruntime
from onnx import TensorProto, helper, numpy_helper

random = np.random.default_rng(1)
nodes, weights, outputs = [], [], []


def weight(*shape, ints=None):
    name = f"w{len(weights)}"
    values = np.array(ints, np.int64) if ints is not None else random.normal(0, 0.5, shape).astype(np.float32)
    weights.append(numpy_helper.from_array(values, name))
    return name


def add(kind, *inputs, count=1, keep=True, **attributes):
    names = [f"{kind}{len(nodes)}_{i}" for i in range(count)]
    nodes.append(helper.make_node(kind, inputs, names, **attributes))
    if keep:
        outputs.extend(names)
    return names if count > 1 else names[0]


x = "x"  # [2, 4, 6, 8]
add("Conv", x, weight(6, 4, 3, 3), weight(6), pads=[0, 1, 0, 1], kernel_shape=[3, 3])
add("Conv", x, weight(8, 1, 1, 3), pads=[0, 1, 0, 1], strides=[1, 2], group=4, kernel_shape=[1, 3])
add("Conv", x, weight(4, 2, 5, 1), weight(4), group=2, kernel_shape=[5, 1])
add("Conv", x, weight(2, 4, 3, 2), pads=[2, 1, 1, 2], strides=[2, 3], dilations=[2, 2], kernel_shape=[3, 2])
rows = add("Reshape", x, weight(ints=[8, 0, -1]), keep=False)  # [8, 4, 12]
for direction, ways in (("forward", 1), ("reverse", 1), ("bidirectional", 2)):
    add("GRU", rows, weight(ways, 15, 12), weight(ways, 15, 5), weight(ways, 30), "", weight(ways, 4, 5),
        count=2, hidden_size=5, linear_before_reset=1, direction=direction)
flat = add("Flatten", x, axis=2)  # [8, 48]
add("Gemm", flat, weight(7, 48), weight(7), transB=1)
add("MatMul", x, weight(8, 5))
add("MatMul", x, weight(4, 8, 3))
add("LayerNormalization", x, weight(8), weight(8), axis=-1, epsilon=1e-5)
add("Transpose", x, perm=[0, 2, 3, 1])
squared = add("Mul", x, x)
weights.append(numpy_helper.from_array(np.array(2, np.float32), "two"))
add("Pow", x, "two")
positive = add("Add", squared, add("Constant", keep=False, value=numpy_helper.from_array(np.array(0.5, np.float32))))
add("Sqrt", positive)
add("Log", positive)
add("Div", x, positive)
add("Sub", x, weight(4, 1, 8))
add("Add", weight(6, 1), x)
add("Relu", x)
big = add("Mul", x, add("Constant", keep=False, value=numpy_helper.from_array(np.array(12, np.float32))))
add("Tanh", big)
add("Tanh", x)
add("Sigmoid", big)
add("Split", x, weight(ints=[3, 5]), count=2, axis=-1)
add("Split", x, count=2, axis=1)
add("Slice", x, weight(ints=[1, -5]), weight(ints=[2**62, -1]), weight(ints=[1, 3]), weight(ints=[1, 2]))
add("Gather", x, weight(ints=[[2, 0], [-1, 1]]), axis=2)
add("Gather", x, weight(ints=3), axis=3)
add("Concat", x, positive, axis=1)
add("Concat", x, positive, axis=-1)
new = add("Unsqueeze", x, weight(ints=[0, 5]))
add("Squeeze", new, weight(ints=[0, 5]))
add("ReduceSum", x, weight(ints=[1, 3]), keepdims=0)
summed = add("ReduceSum", x, weight(ints=[2]), keepdims=1)
shape = add("Shape", x, keep=False)
add("Expand", summed, shape)
first = add("Gather", shape, weight(ints=[0]), keep=False)
add("Reshape", x, add("Concat", first, weight(ints=[-1]), axis=0, keep=False))


def model(extra_nodes, extra_weights, names):
    graph = helper.make_graph(
        nodes + extra_nodes, "test", [helper.make_tensor_value_info(x, TensorProto.FLOAT, [2, 4, 6, 8])],
        [helper.make_tensor_value_info(name, TensorProto.FLOAT, None) for name in names], weights + extra_weights)
    return helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)], ir_version=8)


def run(made):
    session = onnxruntime.InferenceSession(made.SerializeToString(), providers=["CPUExecutionProvider"])
    return session.run(None, {x: np.sin(np.arange(384, dtype=np.float32) * np.float32(0.7)).reshape(2, 4, 6, 8)})


results = run(model([], [], outputs))
# One number per result says as much as all of them, and keeps the file small: a sum with random weights.
mix = np.random.default_rng(2).normal(0, 0.05, (max(result.size for result in results), 1)).astype(np.float32)
extra_nodes, differences = [], []
extra_weights = [numpy_helper.from_array(mix, "mix"), numpy_helper.from_array(np.array([1, -1], np.int64), "row"), numpy_helper.from_array(np.array([0], np.int64), "zero")]
for name, result in zip(outputs, results):
    extra_weights += [numpy_helper.from_array(np.array([result.size], np.int64), f"{name}_size"),
                      numpy_helper.from_array(result.reshape(1, -1) @ mix[:result.size], f"{name}_wanted")]
    extra_nodes += [helper.make_node("Reshape", [name, "row"], [f"{name}_row"]),
                    helper.make_node("Slice", ["mix", "zero", f"{name}_size"], [f"{name}_mix"]),
                    helper.make_node("MatMul", [f"{name}_row", f"{name}_mix"], [f"{name}_sum"]),
                    helper.make_node("Sub", [f"{name}_sum", f"{name}_wanted"], [f"{name}_off"])]
    differences.append(f"{name}_off")
made = model(extra_nodes, extra_weights, differences)
print("largest difference in ONNX Runtime itself:", max(abs(value).max() for value in run(made)))
path = Path(__file__).parents[1] / "src-tauri/network/src/test.onnx"
path.write_bytes(made.SerializeToString())
print(path, path.stat().st_size)
