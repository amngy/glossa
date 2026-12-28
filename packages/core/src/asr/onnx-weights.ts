/**
 * Loads a big ONNX file with half the memory. ONNX Runtime copies the whole file into WebAssembly's memory, copies
 * the weights out of it again, and that memory never shrinks. So this makes a small copy of the file without the
 * weights, which says where they lie in the original. The original is then handed over as the file they are in.
 */

/** Smaller pieces stay in the file: the runtime needs some of them to work out shapes. */
const WORTH_MOVING = 1024;

/** Protobuf field numbers from onnx.proto. */
const MODEL_GRAPH = 7;
const GRAPH_INITIALIZER = 5;
const TENSOR_RAW_DATA = 9;
const TENSOR_EXTERNAL_DATA = 13;
const TENSOR_DATA_LOCATION = 14;
const BYTES = 2;

interface Field {
  number: number;
  type: number;
  /** Where the field starts, its content starts and it ends. */
  start: number;
  content: number;
  end: number;
}

function readVarint(file: Uint8Array, at: number): [number, number] {
  let value = 0;
  let scale = 1;
  for (;;) {
    const byte = file[at++];
    if (byte === undefined) throw new Error('This isn’t an ONNX file.');
    value += (byte & 127) * scale;
    if (byte < 128) return [value, at];
    scale *= 128;
  }
}

function* fields(file: Uint8Array, from: number, to: number): Generator<Field> {
  for (let at = from; at < to; ) {
    const start = at;
    let tag: number;
    [tag, at] = readVarint(file, at);
    const type = tag & 7;
    let content = at;
    if (type === 0) [, at] = readVarint(file, at);
    else if (type === 1) at += 8;
    else if (type === 5) at += 4;
    else if (type === BYTES) {
      let length: number;
      [length, content] = readVarint(file, at);
      at = content + length;
    } else throw new Error('This isn’t an ONNX file.');
    if (at > to) throw new Error('This isn’t an ONNX file.');
    yield { number: Math.floor(tag / 8), type, start, content, end: at };
  }
}

function varint(value: number): number[] {
  const out: number[] = [];
  for (; value > 127; value = Math.floor(value / 128)) out.push((value % 128) + 128);
  out.push(value);
  return out;
}

/** Parts of a message to be written one after the other. */
type Parts = Uint8Array[];
const lengthOf = (parts: Parts) => parts.reduce((sum, part) => sum + part.length, 0);
const wrap = (number: number, parts: Parts): Parts => [Uint8Array.from([...varint(number * 8 + BYTES), ...varint(lengthOf(parts))]), ...parts];
const text = (value: string): Parts => [new TextEncoder().encode(value)];
const entry = (key: string, value: string): Parts => wrap(TENSOR_EXTERNAL_DATA, [...wrap(1, text(key)), ...wrap(2, text(value))]);

/** The file without its weights, which it expects in a file called `name` with the same bytes as `file`. */
export function withoutWeights(file: Uint8Array, name: string): Uint8Array {
  const model: Parts = [];
  for (const field of fields(file, 0, file.length)) {
    if (field.number !== MODEL_GRAPH) {
      model.push(file.subarray(field.start, field.end));
      continue;
    }
    const graph: Parts = [];
    for (const part of fields(file, field.content, field.end)) {
      const data = part.number === GRAPH_INITIALIZER ? [...fields(file, part.content, part.end)].find((f) => f.number === TENSOR_RAW_DATA) : undefined;
      if (!data || data.end - data.content < WORTH_MOVING) {
        graph.push(file.subarray(part.start, part.end));
        continue;
      }
      graph.push(
        ...wrap(GRAPH_INITIALIZER, [
          file.subarray(part.content, data.start),
          file.subarray(data.end, part.end),
          ...entry('location', name),
          ...entry('offset', String(data.content)),
          ...entry('length', String(data.end - data.content)),
          Uint8Array.from([TENSOR_DATA_LOCATION * 8, 1]),
        ]),
      );
    }
    model.push(...wrap(MODEL_GRAPH, graph));
  }
  const out = new Uint8Array(lengthOf(model));
  let at = 0;
  for (const part of model) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
