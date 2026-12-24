//! Runs a small neural network from an ONNX file on the processor: just the operations that the sound cleaner's
//! model uses (clean.rs), for inputs whose shapes never change. A general runtime would add 14 MB to the app
//! (tract), or can send usage data to its maker (ONNX Runtime's official builds).

use std::collections::HashMap;
use std::sync::Arc;

type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug)]
enum Data {
    Floats(Arc<Vec<f32>>),
    Ints(Arc<Vec<i64>>),
}

#[derive(Clone, Debug)]
pub struct Tensor {
    shape: Vec<usize>,
    data: Data,
}

impl Tensor {
    pub fn new(shape: Vec<usize>, floats: Vec<f32>) -> Self {
        debug_assert_eq!(shape.iter().product::<usize>(), floats.len());
        Self { shape, data: Data::Floats(Arc::new(floats)) }
    }

    fn of_ints(shape: Vec<usize>, ints: Vec<i64>) -> Self {
        Self { shape, data: Data::Ints(Arc::new(ints)) }
    }

    pub fn floats(&self) -> Result<&[f32]> {
        match &self.data {
            Data::Floats(floats) => Ok(floats),
            Data::Ints(_) => Err("expected floats".into()),
        }
    }

    fn ints(&self) -> Result<&[i64]> {
        match &self.data {
            Data::Ints(ints) => Ok(ints),
            Data::Floats(_) => Err("expected integers".into()),
        }
    }

    /// The same numbers in another shape.
    fn shaped(&self, shape: Vec<usize>) -> Result<Self> {
        if shape.iter().product::<usize>() != self.len() {
            return Err(format!("{:?} can't become {shape:?}", self.shape));
        }
        Ok(Self { shape, data: self.data.clone() })
    }

    fn len(&self) -> usize {
        self.shape.iter().product()
    }

    /// Picks numbers by their place.
    fn pick(&self, shape: Vec<usize>, places: impl Iterator<Item = usize>) -> Self {
        match &self.data {
            Data::Floats(from) => Self::new(shape, places.map(|at| from[at]).collect()),
            Data::Ints(from) => Self::of_ints(shape, places.map(|at| from[at]).collect()),
        }
    }

    /// Picks numbers that lie at regular distances: `steps` along the axes of `shape`, starting at `from`.
    fn copy(&self, shape: Vec<usize>, steps: &[usize], from: usize) -> Self {
        fn copied<T: Copy>(data: &[T], shape: &[usize], steps: &[usize], from: usize) -> Vec<T> {
            // Axes whose numbers follow each other are one long axis.
            let (mut sizes, mut strides): (Vec<usize>, Vec<usize>) = (Vec::new(), Vec::new());
            for (size, step) in shape.iter().zip(steps).filter(|(size, _)| **size != 1) {
                match (sizes.last_mut(), strides.last_mut()) {
                    (Some(before), Some(stride)) if *stride == size * step => {
                        *before *= size;
                        *stride = *step;
                    }
                    _ => {
                        sizes.push(*size);
                        strides.push(*step);
                    }
                }
            }
            let (length, step) = (sizes.pop().unwrap_or(1), strides.pop().unwrap_or(1));
            let mut out = Vec::with_capacity(length * sizes.iter().product::<usize>());
            for start in places(&sizes, &strides, from) {
                match step {
                    1 => out.extend_from_slice(&data[start..start + length]),
                    0 => out.extend(std::iter::repeat_n(data[start], length)),
                    _ if length > 0 => out.extend(data[start..].iter().step_by(step).take(length)),
                    _ => (),
                }
            }
            out
        }
        match &self.data {
            Data::Floats(data) => Self::new(shape.clone(), copied(data, &shape, steps, from)),
            Data::Ints(data) => Self::of_ints(shape.clone(), copied(data, &shape, steps, from)),
        }
    }

    fn axis(&self, axis: i64) -> Result<usize> {
        axis_of(axis, self.shape.len())
    }
}

fn axis_of(axis: i64, dimensions: usize) -> Result<usize> {
    let axis = if axis < 0 { axis + dimensions as i64 } else { axis };
    usize::try_from(axis).ok().filter(|axis| *axis < dimensions).ok_or_else(|| "no such axis".into())
}

#[derive(Clone, Debug, Default)]
struct Attribute {
    float: f32,
    int: i64,
    text: String,
    ints: Vec<i64>,
    tensor: Option<Tensor>,
}

#[derive(Debug)]
struct Node {
    kind: String,
    inputs: Vec<String>,
    outputs: Vec<String>,
    attributes: HashMap<String, Attribute>,
}

impl Node {
    fn int(&self, name: &str, otherwise: i64) -> i64 {
        self.attributes.get(name).map_or(otherwise, |attribute| attribute.int)
    }

    fn float(&self, name: &str, otherwise: f32) -> f32 {
        self.attributes.get(name).map_or(otherwise, |attribute| attribute.float)
    }

    fn ints(&self, name: &str) -> Option<Vec<usize>> {
        self.attributes.get(name).map(|attribute| attribute.ints.iter().map(|int| *int as usize).collect())
    }
}

/// A node ready to run: its tensors are numbered.
struct Step {
    node: Node,
    inputs: Vec<Option<usize>>,
    outputs: Vec<usize>,
    /// Tensors nobody needs after it.
    done: Vec<usize>,
}

pub struct Network {
    steps: Vec<Step>,
    inputs: Vec<usize>,
    outputs: Vec<usize>,
    /// What's known before running: the weights and all that only depends on them.
    known: Vec<Option<Tensor>>,
}

/// The tensors by number, while the network is being prepared.
#[derive(Default)]
struct Tensors {
    numbers: HashMap<String, usize>,
    values: Vec<Option<Tensor>>,
    /// Whether each stays the same whatever the input.
    known: Vec<bool>,
}

impl Tensors {
    fn number(&mut self, name: &str) -> usize {
        if let Some(number) = self.numbers.get(name) {
            return *number;
        }
        self.numbers.insert(name.to_owned(), self.values.len());
        self.values.push(None);
        self.known.push(false);
        self.values.len() - 1
    }

    fn put(&mut self, name: &str, tensor: Tensor, known: bool) -> usize {
        let number = self.number(name);
        self.values[number] = Some(tensor);
        self.known[number] = known;
        number
    }
}

impl Network {
    /// Works out everything that stays the same, by running once with these inputs.
    pub fn new(file: &[u8], inputs: &[Tensor]) -> Result<Self> {
        let graph = read::model(file).ok_or("this isn't an ONNX file")?;
        let mut tensors = Tensors::default();
        for (name, tensor) in graph.weights {
            tensors.put(&name, tensor, true);
        }
        // Files may list the weights as inputs too.
        let names: Vec<&String> = graph.inputs.iter().filter(|name| !tensors.numbers.contains_key(*name)).collect();
        if names.len() != inputs.len() {
            return Err(format!("the model has {} inputs", names.len()));
        }
        let input_numbers: Vec<usize> = names.iter().zip(inputs).map(|(name, tensor)| tensors.put(name, tensor.clone(), false)).collect();
        let mut steps = Vec::new();
        for node in graph.nodes {
            let mut numbered: Vec<Option<usize>> = node.inputs.iter().map(|name| (!name.is_empty()).then(|| tensors.number(name))).collect();
            // Weights are turned once, so that running goes along their rows.
            let turns: &[(usize, &[usize])] = match node.kind.as_str() {
                "Gemm" if node.int("transB", 0) == 1 => &[(1, &[1, 0])],
                "GRU" => &[(1, &[0, 2, 1]), (2, &[0, 2, 1])],
                _ => &[],
            };
            for (input, order) in turns {
                let weights = numbered.get(*input).copied().flatten().filter(|at| tensors.known[*at]).and_then(|at| tensors.values[at].as_ref());
                let turned = transpose(weights.ok_or_else(|| format!("{}: its weights change", node.kind))?, order)?;
                numbered[*input] = Some(tensors.put(&format!("{} turned", node.inputs[*input]), turned, true));
            }
            let known = node.kind == "Shape" || numbered.iter().flatten().all(|at| tensors.known[*at]);
            let given: Vec<Option<&Tensor>> = numbered.iter().map(|at| at.and_then(|at| tensors.values[at].as_ref())).collect();
            let results = run(&node, &given).map_err(|e| format!("{}: {e}", node.kind))?;
            let outputs: Vec<usize> = node.outputs.iter().zip(results).map(|(name, result)| tensors.put(name, result, known)).collect();
            if !known {
                steps.push(Step { node, inputs: numbered, outputs, done: Vec::new() });
            }
        }
        let outputs: Vec<usize> = graph.outputs.iter().map(|name| tensors.number(name)).collect();
        let mut needed = vec![false; tensors.values.len()];
        for at in &outputs {
            needed[*at] = true;
        }
        for step in steps.iter_mut().rev() {
            for at in step.inputs.iter().flatten().chain(&step.outputs) {
                if !needed[*at] {
                    needed[*at] = true;
                    if !tensors.known[*at] {
                        step.done.push(*at);
                    }
                }
            }
        }
        // Weights that only fed what's known by now can go, and what depends on the input comes with it.
        for ((value, known), needed) in tensors.values.iter_mut().zip(tensors.known).zip(needed) {
            if !known || !needed {
                *value = None;
            }
        }
        Ok(Self { steps, inputs: input_numbers, outputs, known: tensors.values })
    }

    pub fn run(&self, inputs: Vec<Tensor>) -> Result<Vec<Tensor>> {
        // Copies only pointers.
        let mut values = self.known.clone();
        for (at, input) in self.inputs.iter().zip(inputs) {
            values[*at] = Some(input);
        }
        for step in &self.steps {
            let given: Vec<Option<&Tensor>> = step.inputs.iter().map(|at| at.and_then(|at| values[at].as_ref())).collect();
            let results = run(&step.node, &given)?;
            for (at, result) in step.outputs.iter().zip(results) {
                values[*at] = Some(result);
            }
            for at in &step.done {
                values[*at] = None;
            }
        }
        self.outputs.iter().map(|at| values[*at].clone().ok_or_else(|| "an output is missing".to_owned())).collect()
    }
}

fn run(node: &Node, inputs: &[Option<&Tensor>]) -> Result<Vec<Tensor>> {
    let input = |at: usize| inputs.get(at).copied().flatten().ok_or_else(|| format!("input {at} is missing"));
    let one = |tensor: Tensor| Ok(vec![tensor]);
    match node.kind.as_str() {
        "Constant" => one(node.attributes.get("value").and_then(|value| value.tensor.clone()).ok_or("no value")?),
        "Shape" => {
            let shape = &input(0)?.shape;
            one(Tensor::of_ints(vec![shape.len()], shape.iter().map(|size| *size as i64).collect()))
        }
        "Add" => one(combine(input(0)?, input(1)?, |a, b| a + b, |a, b| a + b)?),
        "Sub" => one(combine(input(0)?, input(1)?, |a, b| a - b, |a, b| a - b)?),
        "Mul" => one(combine(input(0)?, input(1)?, |a, b| a * b, |a, b| a * b)?),
        "Div" => one(combine(input(0)?, input(1)?, |a, b| a / b, |a, b| a.checked_div(b).unwrap_or(0))?),
        "Pow" => {
            let power = input(1)?;
            if power.len() == 1 && power.floats().is_ok_and(|power| power[0] == 2.0) {
                return one(each(input(0)?, |x| x * x)?);
            }
            one(combine(input(0)?, power, f32::powf, |a, b| a.pow(b as u32))?)
        }
        "Sqrt" => one(each(input(0)?, f32::sqrt)?),
        "Log" => one(each(input(0)?, f32::ln)?),
        "Relu" => one(each(input(0)?, |x| x.max(0.0))?),
        "Tanh" => one(each(input(0)?, tanh)?),
        "Sigmoid" => one(each(input(0)?, sigmoid)?),
        "Reshape" => {
            let tensor = input(0)?;
            let mut shape: Vec<usize> = Vec::new();
            let mut open = None;
            for (at, size) in input(1)?.ints()?.iter().enumerate() {
                shape.push(match size {
                    0 => *tensor.shape.get(at).ok_or("no such axis")?,
                    -1 => {
                        open = Some(at);
                        1
                    }
                    size => *size as usize,
                });
            }
            if let Some(at) = open {
                shape[at] = tensor.len() / shape.iter().product::<usize>().max(1);
            }
            one(tensor.shaped(shape)?)
        }
        "Flatten" => {
            let tensor = input(0)?;
            let before = tensor.shape[..tensor.axis(node.int("axis", 1))?].iter().product();
            one(tensor.shaped(vec![before, tensor.len() / before])?)
        }
        "Unsqueeze" => {
            let (tensor, axes) = (input(0)?, input(1)?.ints()?);
            let dimensions = tensor.shape.len() + axes.len();
            let new = axes.iter().map(|axis| axis_of(*axis, dimensions)).collect::<Result<Vec<_>>>()?;
            let mut old = tensor.shape.iter();
            one(tensor.shaped((0..dimensions).map(|at| if new.contains(&at) { 1 } else { *old.next().unwrap_or(&1) }).collect())?)
        }
        "Squeeze" => {
            let tensor = input(0)?;
            let axes = match inputs.get(1).copied().flatten() {
                Some(axes) => axes.ints()?.iter().map(|axis| tensor.axis(*axis)).collect::<Result<Vec<_>>>()?,
                None => (0..tensor.shape.len()).filter(|at| tensor.shape[*at] == 1).collect(),
            };
            one(tensor.shaped(tensor.shape.iter().enumerate().filter(|(at, _)| !axes.contains(at)).map(|(_, size)| *size).collect())?)
        }
        "Transpose" => one(transpose(input(0)?, &node.ints("perm").ok_or("no order")?)?),
        "Expand" => {
            let tensor = input(0)?;
            let wanted: Vec<usize> = input(1)?.ints()?.iter().map(|size| *size as usize).collect();
            let shape = broadcast(&tensor.shape, &wanted)?;
            let steps = steps_for(&tensor.shape, &shape);
            one(tensor.copy(shape, &steps, 0))
        }
        "Gather" => {
            let (tensor, indices) = (input(0)?, input(1)?);
            let axis = tensor.axis(node.int("axis", 0))?;
            let size = tensor.shape[axis];
            let after: usize = tensor.shape[axis + 1..].iter().product();
            let before: usize = tensor.shape[..axis].iter().product();
            let rows = indices.ints()?.iter().map(|at| axis_of(*at, size)).collect::<Result<Vec<_>>>()?;
            let shape = [&tensor.shape[..axis], &indices.shape, &tensor.shape[axis + 1..]].concat();
            let rows = &rows;
            one(tensor.pick(shape, (0..before).flat_map(move |block| rows.iter().flat_map(move |row| {
                let from = (block * size + row) * after;
                from..from + after
            }))))
        }
        "Slice" => {
            let tensor = input(0)?;
            let (starts, ends) = (input(1)?.ints()?, input(2)?.ints()?);
            let axes: Vec<i64> = match inputs.get(3).copied().flatten() {
                Some(axes) => axes.ints()?.to_vec(),
                None => (0..starts.len() as i64).collect(),
            };
            let every = inputs.get(4).copied().flatten().map(|every| every.ints()).transpose()?;
            let mut shape = tensor.shape.clone();
            let mut steps = steps_of(&shape);
            let mut from = 0;
            for (i, axis) in axes.iter().enumerate() {
                let axis = tensor.axis(*axis)?;
                let size = tensor.shape[axis] as i64;
                let every = every.map_or(1, |every| every[i]);
                if every < 1 {
                    return Err("only goes forward".into());
                }
                let inside = |at: i64| (if at < 0 { at + size } else { at }).clamp(0, size);
                let (start, end) = (inside(starts[i]), inside(ends[i]));
                from += start as usize * steps[axis];
                shape[axis] = ((end - start).max(0) as usize).div_ceil(every as usize);
                steps[axis] *= every as usize;
            }
            one(tensor.copy(shape, &steps, from))
        }
        "Split" => {
            let tensor = input(0)?;
            let axis = tensor.axis(node.int("axis", 0))?;
            let steps = steps_of(&tensor.shape);
            let mut from = 0;
            let sizes = match inputs.get(1).copied().flatten() {
                Some(sizes) => sizes.ints()?.to_vec(),
                None => vec![(tensor.shape[axis] / node.outputs.len()) as i64; node.outputs.len()],
            };
            Ok(sizes.iter().map(|size| {
                let mut shape = tensor.shape.clone();
                shape[axis] = *size as usize;
                let part = tensor.copy(shape, &steps, from);
                from += *size as usize * steps[axis];
                part
            }).collect())
        }
        "Concat" => {
            let parts = (0..inputs.len()).map(input).collect::<Result<Vec<_>>>()?;
            let axis = parts[0].axis(node.int("axis", 0))?;
            let mut shape = parts[0].shape.clone();
            shape[axis] = parts.iter().map(|part| part.shape[axis]).sum();
            let before: usize = shape[..axis].iter().product();
            fn join<T: Copy>(parts: &[&[T]], before: usize) -> Vec<T> {
                let mut out = Vec::with_capacity(parts.iter().map(|part| part.len()).sum());
                for block in 0..before {
                    for part in parts {
                        let size = part.len() / before;
                        out.extend_from_slice(&part[block * size..(block + 1) * size]);
                    }
                }
                out
            }
            one(match parts[0].data {
                Data::Floats(_) => Tensor::new(shape, join(&parts.iter().map(|part| part.floats()).collect::<Result<Vec<_>>>()?, before)),
                Data::Ints(_) => Tensor::of_ints(shape, join(&parts.iter().map(|part| part.ints()).collect::<Result<Vec<_>>>()?, before)),
            })
        }
        "ReduceSum" => {
            let tensor = input(0)?;
            let axes = input(1)?.ints()?.iter().map(|axis| tensor.axis(*axis)).collect::<Result<Vec<_>>>()?;
            let kept: Vec<usize> = tensor.shape.iter().enumerate().map(|(at, size)| if axes.contains(&at) { 1 } else { *size }).collect();
            let mut sums = vec![0.0; kept.iter().product()];
            for (value, to) in tensor.floats()?.iter().zip(places(&tensor.shape, &steps_for(&kept, &tensor.shape), 0)) {
                sums[to] += value;
            }
            let shape = if node.int("keepdims", 1) == 1 { kept } else { kept.iter().enumerate().filter(|(at, _)| !axes.contains(at)).map(|(_, size)| *size).collect() };
            one(Tensor::new(shape, sums))
        }
        "LayerNormalization" => {
            let (tensor, scale) = (input(0)?, input(1)?.floats()?);
            if tensor.axis(node.int("axis", -1))? + 1 != tensor.shape.len() {
                return Err("only over the last axis".into());
            }
            let bias = inputs.get(2).copied().flatten().map(|bias| bias.floats()).transpose()?;
            let epsilon = node.float("epsilon", 1e-5);
            let mut out = tensor.floats()?.to_vec();
            for row in out.chunks_exact_mut(scale.len()) {
                let mean = row.iter().sum::<f32>() / row.len() as f32;
                let spread = row.iter().map(|x| (x - mean) * (x - mean)).sum::<f32>() / row.len() as f32;
                let factor = 1.0 / (spread + epsilon).sqrt();
                for (at, x) in row.iter_mut().enumerate() {
                    *x = (*x - mean) * factor * scale[at] + bias.map_or(0.0, |bias| bias[at]);
                }
            }
            one(Tensor::new(tensor.shape.clone(), out))
        }
        "Gemm" => {
            if node.float("alpha", 1.0) != 1.0 || node.float("beta", 1.0) != 1.0 || node.int("transA", 0) != 0 {
                return Err("only plain ones".into());
            }
            let product = matmul(input(0)?, input(1)?)?;
            match inputs.get(2).copied().flatten() {
                Some(bias) => one(combine(&product, bias, |a, b| a + b, |a, b| a + b)?),
                None => one(product),
            }
        }
        "MatMul" => one(matmul(input(0)?, input(1)?)?),
        "Conv" => one(convolve(node, input(0)?, input(1)?, inputs.get(2).copied().flatten())?),
        "GRU" => {
            if node.int("linear_before_reset", 0) != 1 || inputs.get(4).copied().flatten().is_some() || node.attributes.contains_key("activations") {
                return Err("only PyTorch's kind".into());
            }
            gru(node, input(0)?, input(1)?, input(2)?, input(3)?, inputs.get(5).copied().flatten())
        }
        _ => Err("this operation isn't there".into()),
    }
}

/// How far apart neighbours along each axis are.
fn steps_of(shape: &[usize]) -> Vec<usize> {
    let mut steps = vec![1; shape.len()];
    for at in (1..shape.len()).rev() {
        steps[at - 1] = steps[at] * shape[at];
    }
    steps
}

/// The same for a tensor repeated to fill `whole`: 0 along the axes where it repeats.
fn steps_for(shape: &[usize], whole: &[usize]) -> Vec<usize> {
    let missing = whole.len() - shape.len();
    let steps = steps_of(shape);
    (0..whole.len()).map(|at| if at < missing || shape[at - missing] == 1 { 0 } else { steps[at - missing] }).collect()
}

fn broadcast(a: &[usize], b: &[usize]) -> Result<Vec<usize>> {
    let dimensions = a.len().max(b.len());
    let size = |shape: &[usize], at: usize| if at < dimensions - shape.len() { 1 } else { shape[at + shape.len() - dimensions] };
    (0..dimensions)
        .map(|at| match (size(a, at), size(b, at)) {
            (a, b) if a == b || b == 1 => Ok(a),
            (1, b) => Ok(b),
            _ => Err(format!("{a:?} and {b:?} don't fit")),
        })
        .collect()
}

/// The place of each number of a tensor of this shape, in order, in data with these steps.
fn places<'a>(shape: &'a [usize], steps: &'a [usize], from: usize) -> impl Iterator<Item = usize> + 'a {
    let (last, step) = (shape.last().copied().unwrap_or(1), steps.last().copied().unwrap_or(0));
    let outer = &shape[..shape.len().saturating_sub(1)];
    let rows = if last == 0 { 0 } else { outer.iter().product() };
    let mut index = vec![0; outer.len()];
    let mut at = from;
    (0..rows).flat_map(move |_| {
        let start = at;
        for axis in (0..index.len()).rev() {
            index[axis] += 1;
            at += steps[axis];
            if index[axis] < outer[axis] {
                break;
            }
            at -= steps[axis] * index[axis];
            index[axis] = 0;
        }
        (0..last).map(move |i| start + i * step)
    })
}

fn transpose(tensor: &Tensor, order: &[usize]) -> Result<Tensor> {
    if order.len() != tensor.shape.len() || order.iter().any(|axis| *axis >= order.len()) {
        return Err("a wrong order".into());
    }
    let steps = steps_of(&tensor.shape);
    let shape: Vec<usize> = order.iter().map(|axis| tensor.shape[*axis]).collect();
    let steps: Vec<usize> = order.iter().map(|axis| steps[*axis]).collect();
    Ok(tensor.copy(shape, &steps, 0))
}

fn each(tensor: &Tensor, change: impl Fn(f32) -> f32) -> Result<Tensor> {
    Ok(Tensor::new(tensor.shape.clone(), tensor.floats()?.iter().map(|x| change(*x)).collect()))
}

fn combine(a: &Tensor, b: &Tensor, floats: impl Fn(f32, f32) -> f32, ints: impl Fn(i64, i64) -> i64) -> Result<Tensor> {
    if let (Data::Ints(x), Data::Ints(y)) = (&a.data, &b.data) {
        let shape = broadcast(&a.shape, &b.shape)?;
        let (one, other) = (steps_for(&a.shape, &shape), steps_for(&b.shape, &shape));
        let out = places(&shape, &one, 0).zip(places(&shape, &other, 0)).map(|(i, j)| ints(x[i], y[j])).collect();
        return Ok(Tensor::of_ints(shape, out));
    }
    let (x, y) = (a.floats()?, b.floats()?);
    if a.shape == b.shape {
        return Ok(Tensor::new(a.shape.clone(), x.iter().zip(y).map(|(x, y)| floats(*x, *y)).collect()));
    }
    let shape = broadcast(&a.shape, &b.shape)?;
    if y.len() == 1 {
        return Ok(Tensor::new(shape, x.iter().map(|x| floats(*x, y[0])).collect()));
    }
    let (one, other) = (steps_for(&a.shape, &shape), steps_for(&b.shape, &shape));
    let last = shape.len() - 1;
    let length = shape[last];
    let mut out = Vec::with_capacity(shape.iter().product());
    for (i, j) in places(&shape[..last], &one[..last], 0).zip(places(&shape[..last], &other[..last], 0)) {
        match (one[last], other[last]) {
            (0, _) => out.extend(y[j..j + length].iter().map(|y| floats(x[i], *y))),
            (_, 0) => out.extend(x[i..i + length].iter().map(|x| floats(*x, y[j]))),
            _ => out.extend(x[i..i + length].iter().zip(&y[j..j + length]).map(|(x, y)| floats(*x, *y))),
        }
    }
    Ok(Tensor::new(shape, out))
}

#[inline(always)]
fn sigmoid(x: f32) -> f32 {
    1.0 / (1.0 + exp(-x))
}

#[inline(always)]
fn tanh(x: f32) -> f32 {
    // Near 0 the difference below would lose its digits.
    if x.abs() < 0.02 { x - x * x * x / 3.0 } else { 1.0 - 2.0 / (1.0 + exp(2.0 * x)) }
}

/// e^x to about seven digits, in a form that the compiler can do for several numbers at once.
#[inline(always)]
fn exp(x: f32) -> f32 {
    let x = x.clamp(-87.0, 88.0);
    // e^x = 2^whole * e^rest, with the rest within ±0.35.
    // Above 0, cutting off the fraction rounds down.
    let power = (x * std::f32::consts::LOG2_E + 128.5) as i32 - 128;
    let whole = power as f32;
    let rest = x - whole * 0.693_359_4 + whole * 2.121_944_4e-4;
    let series = 1.0 + rest * (1.0 + rest * (0.5 + rest * (1.0 / 6.0 + rest * (1.0 / 24.0 + rest * (1.0 / 120.0 + rest / 720.0)))));
    series * f32::from_bits(((power + 127) as u32) << 23)
}

/// Runs the body with the processor's wide instructions if it has them, which is about twice as fast. In the
/// body, `$add(a, b, c)` is a * b + c.
macro_rules! wide {
    (fn $name:ident($($input:ident: $kind:ty),*), $add:ident, $body:block) => {
        fn $name($($input: $kind),*) {
            #[inline(always)]
            fn body($($input: $kind),*, $add: impl Fn(f32, f32, f32) -> f32) $body
            #[cfg(target_arch = "x86_64")]
            {
                #[target_feature(enable = "avx2,fma")]
                fn wide($($input: $kind),*) {
                    body($($input),*, |a, b, c| a.mul_add(b, c));
                }
                if is_x86_feature_detected!("avx2") && is_x86_feature_detected!("fma") {
                    // Safe: the processor has what the function was made for.
                    return unsafe { wide($($input),*) };
                }
            }
            body($($input),*, |a, b, c| a * b + c);
        }
    };
}

// Adds the rows of `a` times the matrix `b`, whose rows are `width` long, to `out`.
wide!(fn multiply(a: &[f32], b: &[f32], out: &mut [f32], width: usize), add, {
    const TILE: usize = 64;
    let depth = b.len() / width;
    for (a, out) in a.chunks_exact(depth).zip(out.chunks_exact_mut(width)) {
        let mut tiles = out.chunks_exact_mut(TILE);
        let mut from = 0;
        // As many columns at once as the processor can hold without storing them in between.
        for out in &mut tiles {
            let mut sums = [0.0; TILE];
            for (a, b) in a.iter().zip(b.chunks_exact(width)) {
                let b: &[f32; TILE] = b[from..from + TILE].try_into().unwrap();
                for i in 0..TILE {
                    sums[i] = add(*a, b[i], sums[i]);
                }
            }
            for (out, sum) in out.iter_mut().zip(sums) {
                *out += sum;
            }
            from += TILE;
        }
        let rest = tiles.into_remainder();
        if !rest.is_empty() {
            for (a, b) in a.iter().zip(b.chunks_exact(width)) {
                for (out, b) in rest.iter_mut().zip(&b[from..]) {
                    *out = add(*a, *b, *out);
                }
            }
        }
    }
});

// One step of a GRU: `said` comes from the input, `gates` from the state before, which it replaces.
wide!(fn remember(said: &[f32], gates: &mut [f32], bias: &[f32], state: &mut [f32]), add, {
    let hidden = state.len();
    let (from_input, from_state) = bias.split_at(3 * hidden);
    for (((gate, said), one), other) in gates.iter_mut().zip(said).zip(from_input).zip(from_state).take(2 * hidden) {
        *gate = sigmoid(*gate + said + one + other);
    }
    let (update, rest) = gates.split_at(hidden);
    let (reset, new) = rest.split_at(hidden);
    let (said, one, other) = (&said[2 * hidden..][..hidden], &from_input[2 * hidden..][..hidden], &from_state[2 * hidden..][..hidden]);
    let (update, reset, new) = (&update[..hidden], &reset[..hidden], &new[..hidden]);
    for i in 0..hidden {
        let new = tanh(add(reset[i], new[i] + other[i], said[i] + one[i]));
        state[i] = add(update[i], state[i] - new, new);
    }
});

fn matmul(a: &Tensor, b: &Tensor) -> Result<Tensor> {
    let (Some(depth), true) = (a.shape.last(), b.shape.len() >= 2 && a.shape.len() >= 2) else { return Err("needs matrices".into()) };
    let [height, width] = b.shape[b.shape.len() - 2..] else { unreachable!() };
    if *depth != height {
        return Err(format!("{:?} and {:?} don't fit", a.shape, b.shape));
    }
    let rows = a.shape[a.shape.len() - 2];
    let blocks = broadcast(&a.shape[..a.shape.len() - 2], &b.shape[..b.shape.len() - 2])?;
    let one = steps_for(&a.shape[..a.shape.len() - 2], &blocks);
    let other = steps_for(&b.shape[..b.shape.len() - 2], &blocks);
    let (x, y) = (a.floats()?, b.floats()?);
    let mut out = vec![0.0; blocks.iter().product::<usize>() * rows * width];
    for ((i, j), out) in places(&blocks, &one, 0).zip(places(&blocks, &other, 0)).zip(out.chunks_exact_mut(rows * width)) {
        multiply(&x[i * rows * depth..(i + 1) * rows * depth], &y[j * height * width..(j + 1) * height * width], out, width);
    }
    Ok(Tensor::new([&blocks[..], &[rows, width]].concat(), out))
}

fn convolve(node: &Node, tensor: &Tensor, weights: &Tensor, bias: Option<&Tensor>) -> Result<Tensor> {
    let ([batch, channels, height, width], [out_channels, per_group, kernel_height, kernel_width]) = (&tensor.shape[..], &weights.shape[..]) else {
        return Err("only over two axes".into());
    };
    let pads = node.ints("pads").unwrap_or_else(|| vec![0; 4]);
    let strides = node.ints("strides").unwrap_or_else(|| vec![1; 2]);
    let dilations = node.ints("dilations").unwrap_or_else(|| vec![1; 2]);
    let groups = node.int("group", 1) as usize;
    let size = |whole: usize, kernel: usize, axis: usize| {
        (whole + pads[axis] + pads[axis + 2]).checked_sub(dilations[axis] * (kernel - 1) + 1).map(|room| room / strides[axis] + 1).ok_or("too small")
    };
    if channels / groups != *per_group {
        return Err("the channels don't fit".into());
    }
    let (out_height, out_width) = (size(*height, *kernel_height, 0)?, size(*width, *kernel_width, 1)?);
    let (x, w) = (tensor.floats()?, weights.floats()?);
    let bias = bias.map(|bias| bias.floats()).transpose()?;
    let plane = out_height * out_width;
    let mut out = vec![0.0; batch * out_channels * plane];
    for (at, out) in out.chunks_exact_mut(plane).enumerate() {
        let (block, channel) = (at / out_channels, at % out_channels);
        out.fill(bias.map_or(0.0, |bias| bias[channel]));
        let group = channel / (out_channels / groups);
        for i in 0..*per_group {
            let from = &x[(block * channels + group * per_group + i) * height * width..][..height * width];
            let kernel = &w[(channel * per_group + i) * kernel_height * kernel_width..][..kernel_height * kernel_width];
            for (y, out) in out.chunks_exact_mut(out_width).enumerate() {
                for ky in 0..*kernel_height {
                    let Some(row) = (y * strides[0] + ky * dilations[0]).checked_sub(pads[0]).filter(|row| row < height) else { continue };
                    let row = &from[row * width..][..*width];
                    for kx in 0..*kernel_width {
                        let weight = kernel[ky * kernel_width + kx];
                        // The first place whose sound lies inside the row.
                        let shift = kx * dilations[1];
                        let first = pads[1].saturating_sub(shift).div_ceil(strides[1]);
                        let start = first * strides[1] + shift - pads[1];
                        if first >= out_width || start >= *width {
                            continue;
                        }
                        if strides[1] == 1 {
                            for (out, x) in out[first..].iter_mut().zip(&row[start..]) {
                                *out += weight * x;
                            }
                        } else {
                            for (out, x) in out[first..].iter_mut().zip(row[start..].iter().step_by(strides[1])) {
                                *out += weight * x;
                            }
                        }
                    }
                }
            }
        }
    }
    Ok(Tensor::new(vec![*batch, *out_channels, out_height, out_width], out))
}

/// `weights` are for the update, reset and new values, side by side: ONNX's order, turned.
fn gru(node: &Node, tensor: &Tensor, weights: &Tensor, again: &Tensor, bias: &Tensor, first: Option<&Tensor>) -> Result<Vec<Tensor>> {
    let ([length, batch, width], [directions, ..]) = (&tensor.shape[..], &weights.shape[..]) else { return Err("a wrong shape".into()) };
    let hidden = node.int("hidden_size", 0) as usize;
    let direction = node.attributes.get("direction").map_or("forward", |direction| direction.text.as_str());
    if hidden == 0 || *directions != if direction == "bidirectional" { 2 } else { 1 } {
        return Err("a wrong shape".into());
    }
    let (weights, again) = (weights.floats()?, again.floats()?);
    let (x, bias) = (tensor.floats()?, bias.floats()?);
    let mut all = vec![0.0; length * directions * batch * hidden];
    let mut last = Vec::with_capacity(directions * batch * hidden);
    let three = 3 * hidden;
    for way in 0..*directions {
        let backward = way == 1 || direction == "reverse";
        let bias = &bias[way * 2 * three..][..2 * three];
        let again = &again[way * three * hidden..][..three * hidden];
        let mut said = vec![0.0; length * batch * three];
        multiply(x, &weights[way * three * width..][..three * width], &mut said, three);
        let mut state = match first {
            Some(first) => first.floats()?[way * batch * hidden..][..batch * hidden].to_vec(),
            None => vec![0.0; batch * hidden],
        };
        let mut gates = vec![0.0; batch * three];
        for step in 0..*length {
            let at = if backward { length - 1 - step } else { step };
            gates.fill(0.0);
            multiply(&state, again, &mut gates, three);
            for b in 0..*batch {
                let state = &mut state[b * hidden..][..hidden];
                remember(&said[(at * batch + b) * three..][..three], &mut gates[b * three..][..three], bias, state);
                all[((at * directions + way) * batch + b) * hidden..][..hidden].copy_from_slice(state);
            }
        }
        last.extend(state);
    }
    Ok(vec![Tensor::new(vec![*length, *directions, *batch, hidden], all), Tensor::new(vec![*directions, *batch, hidden], last)])
}

/// The parts of ONNX's file format (protocol buffers) that are needed. `None` if the file is broken.
mod read {
    use super::{Attribute, Node, Tensor};

    #[derive(Default)]
    pub struct Graph {
        pub nodes: Vec<Node>,
        pub weights: Vec<(String, Tensor)>,
        pub inputs: Vec<String>,
        pub outputs: Vec<String>,
    }

    enum Value<'a> {
        Number(u64),
        Bytes(&'a [u8]),
    }

    impl<'a> Value<'a> {
        fn bytes(&self) -> Option<&'a [u8]> {
            if let Value::Bytes(bytes) = self { Some(bytes) } else { None }
        }
        fn text(&self) -> Option<String> {
            String::from_utf8(self.bytes()?.to_vec()).ok()
        }
        fn number(&self) -> Option<u64> {
            if let Value::Number(number) = self { Some(*number) } else { None }
        }
        /// One number, or many packed together.
        fn ints(&self) -> Option<Vec<i64>> {
            match self {
                Value::Number(number) => Some(vec![*number as i64]),
                Value::Bytes(mut bytes) => {
                    let mut ints = Vec::new();
                    while !bytes.is_empty() {
                        ints.push(varint(&mut bytes)? as i64);
                    }
                    Some(ints)
                }
            }
        }
    }

    fn varint(bytes: &mut &[u8]) -> Option<u64> {
        let mut number = 0;
        for shift in (0..64).step_by(7) {
            let (byte, rest) = bytes.split_first()?;
            *bytes = rest;
            number |= u64::from(byte & 0x7f) << shift;
            if byte & 0x80 == 0 {
                return Some(number);
            }
        }
        None
    }

    fn take<'a>(bytes: &mut &'a [u8], length: usize) -> Option<&'a [u8]> {
        let (taken, rest) = bytes.split_at_checked(length)?;
        *bytes = rest;
        Some(taken)
    }

    /// Calls `field` with the number and value of each field.
    fn fields(mut bytes: &[u8], mut field: impl FnMut(u64, Value) -> Option<()>) -> Option<()> {
        while !bytes.is_empty() {
            let key = varint(&mut bytes)?;
            let value = match key & 7 {
                0 => Value::Number(varint(&mut bytes)?),
                1 => Value::Number(u64::from_le_bytes(take(&mut bytes, 8)?.try_into().ok()?)),
                2 => {
                    let length = varint(&mut bytes)? as usize;
                    Value::Bytes(take(&mut bytes, length)?)
                }
                5 => Value::Number(u32::from_le_bytes(take(&mut bytes, 4)?.try_into().ok()?).into()),
                _ => return None,
            };
            field(key >> 3, value)?;
        }
        Some(())
    }

    pub fn model(file: &[u8]) -> Option<Graph> {
        let mut graph = Graph::default();
        let mut found = false;
        fields(file, |number, value| {
            if number != 7 {
                return Some(());
            }
            found = true;
            fields(value.bytes()?, |number, value| {
                match number {
                    1 => graph.nodes.push(node(value.bytes()?)?),
                    5 => graph.weights.push(tensor(value.bytes()?)?),
                    11 => graph.inputs.push(name(value.bytes()?)?),
                    12 => graph.outputs.push(name(value.bytes()?)?),
                    _ => (),
                }
                Some(())
            })
        })?;
        found.then_some(graph)
    }

    fn name(bytes: &[u8]) -> Option<String> {
        let mut name = String::new();
        fields(bytes, |number, value| {
            if number == 1 {
                name = value.text()?;
            }
            Some(())
        })?;
        Some(name)
    }

    fn node(bytes: &[u8]) -> Option<Node> {
        let mut node = Node { kind: String::new(), inputs: Vec::new(), outputs: Vec::new(), attributes: Default::default() };
        fields(bytes, |number, value| {
            match number {
                1 => node.inputs.push(value.text()?),
                2 => node.outputs.push(value.text()?),
                4 => node.kind = value.text()?,
                5 => {
                    let mut name = String::new();
                    let mut attribute = Attribute::default();
                    fields(value.bytes()?, |number, value| {
                        match number {
                            1 => name = value.text()?,
                            2 => attribute.float = f32::from_bits(value.number()? as u32),
                            3 => attribute.int = value.number()? as i64,
                            4 => attribute.text = value.text().unwrap_or_default(),
                            5 => attribute.tensor = Some(tensor(value.bytes()?)?.1),
                            8 => attribute.ints.extend(value.ints()?),
                            _ => (),
                        }
                        Some(())
                    })?;
                    node.attributes.insert(name, attribute);
                }
                _ => (),
            }
            Some(())
        })?;
        Some(node)
    }

    fn tensor(bytes: &[u8]) -> Option<(String, Tensor)> {
        let (mut name, mut kind, mut shape) = (String::new(), 0, Vec::new());
        let (mut floats, mut ints, mut raw) = (Vec::new(), Vec::new(), Vec::new());
        fields(bytes, |number, value| {
            match number {
                1 => shape.extend(value.ints()?.iter().map(|size| *size as usize)),
                2 => kind = value.number()?,
                4 => match value {
                    Value::Number(number) => floats.push(f32::from_bits(number as u32)),
                    Value::Bytes(bytes) => floats.extend(bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))),
                },
                7 => ints.extend(value.ints()?),
                8 => name = value.text()?,
                9 => raw = value.bytes()?.to_vec(),
                _ => (),
            }
            Some(())
        })?;
        floats.extend(raw.chunks_exact(4).filter(|_| kind == 1).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])));
        ints.extend(raw.chunks_exact(8).filter(|_| kind == 7).filter_map(|b| b.try_into().ok()).map(i64::from_le_bytes));
        let count: usize = shape.iter().product();
        match kind {
            1 if floats.len() == count => Some((name, Tensor::new(shape, floats))),
            7 if ints.len() == count => Some((name, Tensor::of_ints(shape, ints))),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The file is made by scripts/network-test.py: a small model with every operation, which subtracts what
    /// ONNX Runtime gave for the same input.
    #[test]
    fn gives_what_onnx_runtime_gives() {
        let input = |from: usize| Tensor::new(vec![2, 4, 6, 8], (from..from + 384).map(|i| (i as f32 * 0.7).sin()).collect());
        // Prepared with another input: nothing of it may stay.
        let network = Network::new(include_bytes!("test.onnx"), &[input(1000)]).unwrap();
        for _ in 0..2 {
            let out = network.run(vec![input(0)]).unwrap();
            assert!(!out.is_empty());
            for (at, out) in out.iter().enumerate() {
                let worst = out.floats().unwrap().iter().fold(0f32, |worst, x| worst.max(x.abs()));
                assert!(worst < 2e-5, "output {at}: {worst}");
            }
        }
        assert!(Network::new(b"something else", &[]).is_err());
    }
}
