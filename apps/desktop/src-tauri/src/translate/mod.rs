//! The built-in translator: the translation models Mozilla trains for Firefox, run on the processor by
//! `fxtranslate`. Text never leaves the PC. A language's model is fetched once, when the viewer asks for it.
//! The pages see it as the browser's `Translator` (../../src/translator.ts).

mod models;
mod text;
mod word;

use fxtranslate::engine::Engine;
use fxtranslate::segment::{IcuSegmenter, Segmenter};
use fxtranslate::shortlist::Shortlist;
use models::{Folder, Model};
use serde::Serialize;
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use tauri::async_runtime::Sender;
use tauri::{AppHandle, Emitter, Manager, State};

/// A pair of languages needs two models at most. Another pair's stay for going back and forth.
const KEPT: usize = 4;

/// Far more than a subtitle. The time grows with the square of a sentence's length.
const LONGEST: usize = 2000;

/// The models in memory (50 to 100 MB each), the last used at the end.
type Loaded = Vec<(&'static str, Rc<Engine>)>;

/// A text to translate, and where the translation goes.
struct Job {
    folder: Folder,
    models: Vec<&'static Model>,
    text: String,
    /// The text is a word in this sentence.
    sentence: Option<String>,
    to: String,
    answer: Sender<Result<String, String>>,
}

pub struct Translate {
    /// To the one thread that has the models. One text at a time leaves the other cores to whatever plays.
    jobs: mpsc::Sender<Job>,
    /// Held while downloading, so that both windows can ask for the same model.
    download: tauri::async_runtime::Mutex<()>,
    downloading: AtomicBool,
    cancel: AtomicBool,
}

impl Default for Translate {
    fn default() -> Self {
        let (jobs, todo) = mpsc::channel::<Job>();
        std::thread::spawn(move || {
            let mut loaded = Loaded::new();
            for job in todo {
                // Nobody waits any more if the window closed.
                let _ = job.answer.blocking_send(run(&mut loaded, &job));
            }
        });
        Translate { jobs, download: Default::default(), downloading: Default::default(), cancel: Default::default() }
    }
}

fn run(loaded: &mut Loaded, job: &Job) -> Result<String, String> {
    let engines = job.models.iter().map(|model| engine(loaded, &job.folder, model)).collect::<Result<Vec<_>, _>>()?;
    Ok(match &job.sentence {
        Some(sentence) => translate_word(&engines, &job.text, sentence, &job.to),
        None => translate(&engines, &job.text, &job.to),
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// As the browser's `Translator.availability()` has it.
    availability: &'static str,
    /// Still to download for this pair of languages.
    missing_bytes: u64,
    /// Why nothing can be translated on this PC.
    problem: Option<&'static str>,
}

fn folder(app: &AppHandle) -> Result<Folder, String> {
    Ok(Folder(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("translate")))
}

/// The fast kernel is built for AVX2, which processors have had since about 2013.
fn problem() -> Option<&'static str> {
    #[cfg(target_arch = "x86_64")]
    if !std::arch::is_x86_feature_detected!("avx2") {
        return Some("The built-in translator needs a processor with AVX2, which this PC doesn’t have.");
    }
    None
}

fn route(from: &str, to: &str) -> Result<Vec<&'static Model>, String> {
    models::route(from, to).ok_or_else(|| "The built-in translator doesn’t know this pair of languages.".into())
}

#[tauri::command]
pub fn translator_status(app: AppHandle, state: State<'_, Translate>, from: String, to: String) -> Result<Status, String> {
    let folder = folder(&app)?;
    let problem = problem();
    let missing = route(&from, &to).ok().map(|models| models.iter().map(|model| folder.missing(model)).sum());
    Ok(Status {
        availability: match missing {
            _ if problem.is_some() => "unavailable",
            None => "unavailable",
            Some(0) => "available",
            Some(_) if state.downloading.load(Ordering::Relaxed) => "downloading",
            Some(_) => "downloadable",
        },
        missing_bytes: missing.unwrap_or(0),
        problem,
    })
}

/// Fetches what this pair of languages still needs. Waits if a download is under way.
#[tauri::command]
pub async fn translator_download(app: AppHandle, state: State<'_, Translate>, from: String, to: String) -> Result<(), String> {
    let models = route(&from, &to)?;
    let folder = folder(&app)?;
    let _one = state.download.lock().await;
    state.cancel.store(false, Ordering::Relaxed);
    state.downloading.store(true, Ordering::Relaxed);
    let total: u64 = models.iter().map(|model| folder.missing(model)).sum();
    let mut before = 0;
    let mut result = Ok(());
    for model in models {
        let missing = folder.missing(model);
        let progress = |done: u64| drop(app.emit("translator-progress", serde_json::json!({ "done": before + done, "total": total })));
        result = folder.fetch(model, &state.cancel, progress).await;
        if result.is_err() {
            break;
        }
        before += missing;
    }
    state.downloading.store(false, Ordering::Relaxed);
    result
}

#[tauri::command]
pub fn translator_cancel_download(state: State<'_, Translate>) {
    state.cancel.store(true, Ordering::Relaxed);
}

/// Translates a line, or a word as it's meant in `sentence`.
#[tauri::command]
pub async fn translator_translate(
    app: AppHandle,
    state: State<'_, Translate>,
    from: String,
    to: String,
    text: String,
    sentence: Option<String>,
) -> Result<String, String> {
    if text.len().max(sentence.as_ref().map_or(0, String::len)) > LONGEST {
        return Err("This text is too long for the built-in translator.".into());
    }
    if let Some(problem) = problem() {
        return Err(problem.into());
    }
    let (answer, mut translated) = tauri::async_runtime::channel(1);
    let job = Job { folder: folder(&app)?, models: route(&from, &to)?, text, sentence, to, answer };
    let stopped = || "The built-in translator stopped. Restart Glossa.".to_owned();
    state.jobs.send(job).map_err(|_| stopped())?;
    translated.recv().await.unwrap_or_else(|| Err(stopped()))
}

fn engine(loaded: &mut Loaded, folder: &Folder, model: &'static Model) -> Result<Rc<Engine>, String> {
    let found = loaded.iter().position(|(name, _)| *name == model.name);
    let entry = match found {
        Some(index) => loaded.remove(index),
        None => (model.name, Rc::new(load(folder, model)?)),
    };
    let engine = entry.1.clone();
    loaded.push(entry);
    if loaded.len() > KEPT {
        loaded.remove(0);
    }
    Ok(engine)
}

fn load(folder: &Folder, model: &Model) -> Result<Engine, String> {
    if folder.missing(model) > 0 {
        return Err("Download this language for the built-in translator in Glossa’s settings first.".into());
    }
    let failed = |e: String| format!("Couldn’t load the translation model: {e}");
    let (source, target) = model.vocabularies();
    let engine = Engine::load(folder.file(model, "model"), folder.file(model, source), folder.file(model, target)).map_err(failed)?;
    // The words each word may become, which makes it several times faster.
    let shortlist = Shortlist::load(folder.file(model, "shortlist")).map_err(|e| failed(e.to_string()))?;
    Ok(engine.with_shortlist(shortlist))
}

/// Sentence by sentence, as the models learnt it, and through English if there are two engines.
fn translate(engines: &[Rc<Engine>], line: &str, to: &str) -> String {
    let spans = IcuSegmenter::new().sentences(line);
    let mut out = String::new();
    let mut end = 0;
    for span in &spans {
        let sentence = engines.iter().fold(span.of(line).to_owned(), |sentence, engine| text::join_bytes(&engine.translate_long(&sentence)));
        if !out.is_empty() {
            out.push_str(text::between(&line[end..span.start], text::has_spaces(to)));
        }
        out.push_str(sentence.trim());
        end = span.end;
    }
    out
}

fn translate_word(engines: &[Rc<Engine>], word: &str, line: &str, to: &str) -> String {
    let spans = IcuSegmenter::new().sentences(line);
    let sentence = spans.iter().map(|span| span.of(line)).find(|sentence| sentence.contains(word));
    let (Some(sentence), Some((first, rest))) = (sentence, engines.split_first()) else { return translate(engines, word, to) };
    // English, between two engines, has spaces.
    let spaces = !rest.is_empty() || text::has_spaces(to);
    match word::in_sentence(first, sentence, word, spaces) {
        Some(meaning) if rest.is_empty() => meaning,
        Some(meaning) => translate(rest, &meaning, to),
        None => translate(engines, word, to),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// With the real models: GLOSSA_TEST_DIR=<a folder to keep them in> cargo test translate -- --ignored --nocapture
    #[test]
    #[ignore = "downloads about 150 MB"]
    fn translates_with_the_real_models() {
        let folder = Folder(std::path::PathBuf::from(std::env::var("GLOSSA_TEST_DIR").expect("GLOSSA_TEST_DIR")).join("translate"));
        let mut loaded = Loaded::new();
        let mut run = |from: &str, to: &str, line: &str| {
            let models = route(from, to).unwrap();
            for model in &models {
                tauri::async_runtime::block_on(folder.fetch(model, &AtomicBool::new(false), |_| {})).unwrap();
            }
            let engines: Vec<_> = models.iter().map(|model| engine(&mut loaded, &folder, model).unwrap()).collect();
            let start = std::time::Instant::now();
            let translated = translate(&engines, line, to);
            let took = start.elapsed();
            println!("{from} to {to}, {} ms: {translated}", took.as_millis());
            // The slow kernel takes seconds. CI's machines are no faster than an old laptop.
            assert!(took.as_millis() < 1000, "too slow: {took:?}");
            translated
        };
        let english = run("hu", "en", "Szerintem ez nem fog működni, mert senki sem tudja, hogyan kell használni.");
        assert!(english.contains("nobody knows how to use it"), "{english}");
        let hungarian = run("en", "hu", "Hey everyone, welcome back to the channel!");
        assert!(!hungarian.contains("<0x"), "{hungarian}");
        let two = run("ja", "en", "皆さん、こんにちは。今日のビデオへようこそ！");
        assert!(two.contains(". Welcome"), "{two}");
        let german = run("ja", "de", "ちょっと待って、すぐ戻るから。");
        assert!(german.contains("ich"), "{german}");
        assert_eq!(run("hu", "en", "♪"), "♪");

        let mut word = |from: &str, to: &str, word: &str, sentence: &str| {
            let engines: Vec<_> = route(from, to).unwrap().iter().map(|model| engine(&mut loaded, &folder, model).unwrap()).collect();
            let meaning = translate_word(&engines, word, sentence, to);
            println!("{word} in {sentence}: {meaning}");
            meaning
        };
        assert_eq!(word("ja", "en", "気", "気をつけて帰ってね。"), "Be careful");
        assert_eq!(word("hu", "en", "működni", "Szerintem ez nem fog működni, mert senki sem tudja."), "work");
        assert!(word("ja", "de", "先生", "先生、うちの子は大丈夫でしょうか？").contains("Arzt"));
    }
}
