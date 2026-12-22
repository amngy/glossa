//! Nemotron 3.5 streaming, run by NVIDIA's NeMo-Speech.cpp inside this process: its library is loaded from
//! the app's data folder (see setup.rs). The bindings match include/nemo_speech/asr.h of the pinned release
//! and apps/companion/glossa_companion.py, which uses the same engine.

use libloading::Library;
use std::ffi::{c_char, c_void, CStr, CString};
use std::path::Path;
use std::ptr::{null, null_mut};
use std::sync::Arc;

pub enum Heard {
    /// The current guess; empty if the line ended without text.
    Partial(String),
    /// A finished line, in seconds from the stream's first sample.
    Final { start: f32, end: f32, text: String },
}

pub trait Recognizer {
    fn open(&self, language: &str) -> Result<Box<dyn Stream>, String>;
}

pub trait Stream {
    /// 16 kHz mono.
    fn push(&mut self, samples: &[f32]) -> Result<Vec<Heard>, String>;
    fn finish(&mut self) -> Result<Vec<Heard>, String>;
}

type Handle = *mut c_void;

// Config structs start with their own size; a null pointer means the library's defaults.
#[repr(C)]
struct Backend {
    size: usize,
    gpu: i32,
}
#[repr(C)]
struct Model {
    size: usize,
    path: *const c_char,
    name: *const c_char,
}
#[repr(C)]
struct Streaming {
    size: usize,
    chunk_size: f32,
    ctc_left_padding: f32,
    ctc_right_padding: f32,
    rnnt_right_context: i32,
}
#[repr(C)]
struct Endpointing {
    size: usize,
    enable: bool,
    vad_based: bool,
    stop_history_eou_ms: i32,
}
#[repr(C)]
struct Config {
    size: usize,
    backend: *const Backend,
    model: *const Model,
    streaming: *const Streaming,
    decoder: *const c_void,
    vad: *const c_void,
    endpointing: *const Endpointing,
    postproc: *const c_void,
    diar: *const c_void,
    batching: *const c_void,
}
#[repr(C)]
struct Options {
    size: usize,
    request_id: *const c_char,
    language_code: *const c_char,
    interim_results: bool,
    enable_word_time_offsets: bool,
    enable_automatic_punctuation: bool,
    verbatim_transcripts: bool,
    profanity_filter: bool,
    stop_history_eou_ms: i32,
    speech_contexts: *const c_void,
    speech_context_count: usize,
    max_alternatives: i32,
    enable_speaker_diarization: bool,
    max_speaker_count: i32,
}

struct Api {
    create: unsafe extern "C" fn(*const Config, *mut Handle) -> i32,
    last_error: unsafe extern "C" fn() -> *const c_char,
    options_default: unsafe extern "C" fn() -> Options,
    streaming_recognize: unsafe extern "C" fn(Handle, *const Options, *mut Handle) -> i32,
    push: unsafe extern "C" fn(Handle, *const f32, usize, i32) -> i32,
    next: unsafe extern "C" fn(Handle, *mut Handle) -> i32,
    finish: unsafe extern "C" fn(Handle) -> i32,
    close: unsafe extern "C" fn(Handle),
    transcript: unsafe extern "C" fn(Handle, usize) -> *const c_char,
    is_final: unsafe extern "C" fn(Handle) -> bool,
    audio_processed: unsafe extern "C" fn(Handle) -> f32,
    word_count: unsafe extern "C" fn(Handle, usize) -> usize,
    word_start: unsafe extern "C" fn(Handle, usize, usize) -> i32,
    word_end: unsafe extern "C" fn(Handle, usize, usize) -> i32,
    destroy_result: unsafe extern "C" fn(Handle),
    /// Keeps the functions above loaded.
    _library: Library,
}

#[cfg(windows)]
unsafe fn open_library(path: &Path) -> Result<Library, String> {
    use windows::core::HSTRING;
    use windows::Win32::System::LibraryLoader::{AddDllDirectory, LOAD_LIBRARY_SEARCH_DEFAULT_DIRS, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR};
    // The library loads others from its own folder, some of them only when it starts.
    AddDllDirectory(&HSTRING::from(path.parent().unwrap_or(path)));
    let flags = LOAD_LIBRARY_SEARCH_DEFAULT_DIRS.0 | LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR.0;
    libloading::os::windows::Library::load_with_flags(path, flags).map(Into::into).map_err(|e| describe(&e))
}

#[cfg(not(windows))]
unsafe fn open_library(path: &Path) -> Result<Library, String> {
    Library::new(path).map_err(|e| describe(&e))
}

/// libloading keeps the system's message in the error's source.
fn describe(error: &dyn std::error::Error) -> String {
    error.source().map_or_else(|| error.to_string(), |source| format!("{error}: {source}"))
}

impl Api {
    unsafe fn load(path: &Path) -> Result<Self, String> {
        let library = open_library(path)?;
        macro_rules! symbol {
            ($name:literal) => {
                *library.get(concat!("nemo_speech_asr_", $name, "\0").as_bytes()).map_err(|e| describe(&e))?
            };
        }
        Ok(Self {
            create: symbol!("create"),
            last_error: symbol!("last_error"),
            options_default: symbol!("recognition_options_default"),
            streaming_recognize: symbol!("streaming_recognize"),
            push: symbol!("stream_push_f32"),
            next: symbol!("stream_next"),
            finish: symbol!("stream_finish"),
            close: symbol!("stream_close"),
            transcript: symbol!("result_transcript"),
            is_final: symbol!("result_is_final"),
            audio_processed: symbol!("result_audio_processed"),
            word_count: symbol!("result_word_count"),
            word_start: symbol!("result_word_start_time"),
            word_end: symbol!("result_word_end_time"),
            destroy_result: symbol!("result_destroy"),
            _library: library,
        })
    }

    fn check(&self, status: i32) -> Result<(), String> {
        if status == 0 {
            return Ok(());
        }
        Err(format!("Speech recognition failed: {}", unsafe { text((self.last_error)()) }))
    }
}

unsafe fn text(pointer: *const c_char) -> String {
    if pointer.is_null() {
        return String::new();
    }
    CStr::from_ptr(pointer).to_string_lossy().trim().to_owned()
}

/// The loaded model. Kept for as long as the app runs, since loading takes seconds.
pub struct Nemotron {
    api: Arc<Api>,
    recognizer: Handle,
    pub on_gpu: bool,
}

// Used by one listening thread at a time (see mod.rs).
unsafe impl Send for Nemotron {}
unsafe impl Sync for Nemotron {}

impl Nemotron {
    /// `gpu`: try the graphics card first, then the processor.
    pub fn load(library: &Path, model: &Path, gpu: bool) -> Result<Self, String> {
        let api = Arc::new(unsafe { Api::load(library)? });
        let path = CString::new(model.to_string_lossy().as_bytes()).map_err(|e| e.to_string())?;
        let model = Model { size: size_of::<Model>(), path: path.as_ptr(), name: null() };
        // 320 ms steps, and a line ends after 800 ms without speech. Against the 80 ms and 500 ms before, on four
        // minutes each of read Japanese, German and English and six of a talk show: as many words right or a few
        // more, twice the full stops in German, and about half as many lines, so fewer are cut in mid-sentence.
        let streaming =
            Streaming { size: size_of::<Streaming>(), chunk_size: 0.16, ctc_left_padding: 1.92, ctc_right_padding: 1.92, rnnt_right_context: 3 };
        let endpointing = Endpointing { size: size_of::<Endpointing>(), enable: true, vad_based: false, stop_history_eou_ms: 800 };
        let mut last = String::new();
        for device in if gpu { &[0, -1][..] } else { &[-1][..] } {
            let backend = Backend { size: size_of::<Backend>(), gpu: *device };
            let config = Config {
                size: size_of::<Config>(),
                backend: &backend,
                model: &model,
                streaming: &streaming,
                decoder: null(),
                vad: null(),
                endpointing: &endpointing,
                postproc: null(),
                diar: null(),
                batching: null(),
            };
            let mut recognizer = null_mut();
            match api.check(unsafe { (api.create)(&config, &mut recognizer) }) {
                Ok(()) => return Ok(Self { api, recognizer, on_gpu: *device >= 0 }),
                Err(error) => last = error,
            }
        }
        Err(last)
    }
}

impl Recognizer for Nemotron {
    fn open(&self, language: &str) -> Result<Box<dyn Stream>, String> {
        // Its language prompts have no bare "ja" or "zh", and an unknown tag silently falls back to detection.
        let tag = match language {
            "ja" => "ja-JP",
            "zh" => "zh-CN",
            other => other,
        };
        let tag = CString::new(tag).map_err(|e| e.to_string())?;
        let mut options = unsafe { (self.api.options_default)() };
        options.interim_results = true;
        options.enable_word_time_offsets = true;
        // Without it, English came without capitals.
        options.enable_automatic_punctuation = true;
        options.language_code = if tag.is_empty() { null() } else { tag.as_ptr() };
        let mut handle = null_mut();
        self.api.check(unsafe { (self.api.streaming_recognize)(self.recognizer, &options, &mut handle) })?;
        Ok(Box::new(NemotronStream { api: self.api.clone(), handle, partial: String::new(), line_end: 0.0 }))
    }
}

struct NemotronStream {
    api: Arc<Api>,
    handle: Handle,
    partial: String,
    line_end: f32,
}

impl NemotronStream {
    fn drain(&mut self) -> Result<Vec<Heard>, String> {
        let mut heard = Vec::new();
        loop {
            let mut result = null_mut();
            self.api.check(unsafe { (self.api.next)(self.handle, &mut result) })?;
            if result.is_null() {
                return Ok(heard);
            }
            unsafe {
                self.take(result, &mut heard);
                (self.api.destroy_result)(result);
            }
        }
    }

    unsafe fn take(&mut self, result: Handle, heard: &mut Vec<Heard>) {
        let api = &self.api;
        let said = text((api.transcript)(result, 0));
        if !(api.is_final)(result) {
            if said != self.partial {
                self.partial.clone_from(&said);
                heard.push(Heard::Partial(said));
            }
            return;
        }
        let had_partial = !std::mem::take(&mut self.partial).is_empty();
        if said.is_empty() {
            // Nothing settled: an empty guess ends the grey line.
            if had_partial {
                heard.push(Heard::Partial(String::new()));
            }
            return;
        }
        let words = (api.word_count)(result, 0);
        // Word times are milliseconds from the start of the stream.
        let (start, end) = if words > 0 {
            ((api.word_start)(result, 0, 0) as f32 / 1000.0, (api.word_end)(result, 0, words - 1) as f32 / 1000.0)
        } else {
            (self.line_end, (api.audio_processed)(result))
        };
        self.line_end = end;
        heard.push(Heard::Final { start, end, text: said });
    }
}

impl Stream for NemotronStream {
    fn push(&mut self, samples: &[f32]) -> Result<Vec<Heard>, String> {
        self.api.check(unsafe { (self.api.push)(self.handle, samples.as_ptr(), samples.len(), super::audio::RATE as i32) })?;
        self.drain()
    }

    fn finish(&mut self) -> Result<Vec<Heard>, String> {
        self.api.check(unsafe { (self.api.finish)(self.handle) })?;
        self.drain()
    }
}

impl Drop for NemotronStream {
    fn drop(&mut self) {
        unsafe { (self.api.close)(self.handle) };
    }
}
