//! What the extension's worker calls. Texts and files are written to memory from `reserve`, which each call takes
//! over; what a call answers is at `answer` until the next one.

use crate::{run, Engine, Shortlist};
use std::cell::RefCell;

thread_local! {
    static ENGINES: RefCell<Vec<Option<Engine>>> = const { RefCell::new(Vec::new()) };
    static ANSWER: RefCell<String> = const { RefCell::new(String::new()) };
}

#[no_mangle]
pub extern "C" fn reserve(bytes: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; bytes].into_boxed_slice()).cast()
}

/// # Safety
/// `at` and `bytes` are from one call of `reserve`, used once.
unsafe fn take(at: *mut u8, bytes: usize) -> Box<[u8]> {
    Box::from_raw(std::ptr::slice_from_raw_parts_mut(at, bytes))
}

unsafe fn take_text(at: *mut u8, bytes: usize) -> String {
    String::from_utf8_lossy(&take(at, bytes)).into_owned()
}

#[no_mangle]
pub extern "C" fn answer() -> *const u8 {
    ANSWER.with_borrow(|answer| answer.as_ptr())
}

#[no_mangle]
pub extern "C" fn answer_bytes() -> usize {
    ANSWER.with_borrow(|answer| answer.len())
}

fn say(text: String) {
    ANSWER.set(text);
}

/// Loads a model and gives its number, or -1 and the reason as the answer.
///
/// # Safety
/// Each pair is from `reserve`.
#[no_mangle]
pub unsafe extern "C" fn load(
    model: *mut u8, model_bytes: usize,
    source: *mut u8, source_bytes: usize,
    target: *mut u8, target_bytes: usize,
    shortlist: *mut u8, shortlist_bytes: usize,
) -> i32 {
    let [model, source, target, shortlist] =
        [take(model, model_bytes), take(source, source_bytes), take(target, target_bytes), take(shortlist, shortlist_bytes)];
    let engine = match Engine::from_bytes(&model, &source, &target) {
        Ok(engine) => engine.with_shortlist(Shortlist::from_bytes(&shortlist)),
        Err(error) => {
            say(error);
            return -1;
        }
    };
    ENGINES.with_borrow_mut(|engines| {
        let free = engines.iter().position(Option::is_none).unwrap_or(engines.len());
        if free == engines.len() {
            engines.push(None);
        }
        engines[free] = Some(engine);
        free as i32
    })
}

#[no_mangle]
pub extern "C" fn unload(engine: usize) {
    ENGINES.with_borrow_mut(|engines| engines[engine] = None);
}

/// Answers with the translation, 0, or what's wrong, -1. `second` is -1 for one model, `sentence_bytes` 0 for a line.
///
/// # Safety
/// Each pair is from `reserve`.
#[no_mangle]
pub unsafe extern "C" fn translate(
    first: usize, second: i32,
    text: *mut u8, text_bytes: usize,
    sentence: *mut u8, sentence_bytes: usize,
    to: *mut u8, to_bytes: usize,
) -> i32 {
    let [text, sentence, to] = [take_text(text, text_bytes), take_text(sentence, sentence_bytes), take_text(to, to_bytes)];
    let result = ENGINES.with_borrow(|engines| {
        let used: Vec<&Engine> = [Some(first), usize::try_from(second).ok()].into_iter().flatten().filter_map(|i| engines.get(i)?.as_ref()).collect();
        run(&used, &text, (!sentence.is_empty()).then_some(&*sentence), &to)
    });
    let failed = result.is_err();
    say(result.unwrap_or_else(|error| error));
    if failed { -1 } else { 0 }
}
