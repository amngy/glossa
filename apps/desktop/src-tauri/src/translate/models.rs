//! The models: which pairs of languages there are, and their files on this PC. models.json lists the best
//! released model of each pair in Mozilla's own list (../../../scripts/translation-models.py makes it), with
//! the hash of every file.

use crate::speech::fetch_file;
use flate2::read::GzDecoder;
use serde::Deserialize;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::OnceLock;

pub struct Model {
    /// "hu-en"
    pub name: &'static str,
    parts: HashMap<String, Part>,
}

/// Path under the list's address, bytes to download, SHA-256 of the download.
#[derive(Deserialize)]
struct Part(String, u64, String);

struct List {
    base: String,
    models: HashMap<&'static str, Model>,
}

fn list() -> &'static List {
    #[derive(Deserialize)]
    struct Json {
        base: String,
        #[serde(borrow)]
        models: HashMap<&'static str, HashMap<String, Part>>,
    }
    static LIST: OnceLock<List> = OnceLock::new();
    LIST.get_or_init(|| {
        let json: Json = serde_json::from_str(include_str!("models.json")).expect("models.json is part of the app");
        List { base: json.base, models: json.models.into_iter().map(|(name, parts)| (name, Model { name, parts })).collect() }
    })
}

/// The models from one language to another: one, or two by way of English. Languages are tags like "hu" and "zh-Hant".
pub fn route(from: &str, to: &str) -> Option<Vec<&'static Model>> {
    let name = |tag: &str| tag.replace('-', "_").to_lowercase();
    let (from, to) = (name(from), name(to));
    let source = match from.as_str() {
        // One model reads all of them, in both alphabets.
        "hr" | "sr" | "bs" => "hbs",
        other => other,
    };
    let model = |name: String| list().models.get(name.as_str());
    if source == to {
        None
    } else if source == "en" || to == "en" {
        Some(vec![model(format!("{source}-{to}"))?])
    } else {
        Some(vec![model(format!("{source}-en"))?, model(format!("en-{to}"))?])
    }
}

impl Model {
    /// The names of the vocabulary files read and written with; often one for both.
    pub fn vocabularies(&self) -> (&'static str, &'static str) {
        if self.parts.contains_key("vocab") { ("vocab", "vocab") } else { ("srcVocab", "trgVocab") }
    }

    /// A folder of its own for each version of a model.
    fn folder(&self) -> String {
        format!("{}-{}", self.name, &self.parts["model"].2[..8])
    }
}

/// Where the models are kept.
pub struct Folder(pub PathBuf);

impl Folder {
    pub fn file(&self, model: &Model, part: &str) -> PathBuf {
        self.0.join(model.folder()).join(part)
    }

    /// The bytes still to download. 0 when it's all here.
    pub fn missing(&self, model: &Model) -> u64 {
        model.parts.iter().filter(|(part, _)| !self.file(model, part).is_file()).map(|(_, Part(_, bytes, _))| bytes).sum()
    }

    pub async fn fetch(&self, model: &Model, cancel: &AtomicBool, progress: impl Fn(u64)) -> Result<(), String> {
        let disk = |e: io::Error| format!("Couldn’t save the translation model: {e}");
        fs::create_dir_all(self.0.join(model.folder())).map_err(disk)?;
        let mut before = 0;
        for (part, Part(path, bytes, sha256)) in &model.parts {
            let to = self.file(model, part);
            if to.is_file() {
                continue;
            }
            let packed = to.with_extension("gz");
            fetch_file(&format!("{}{path}", list().base), sha256, &packed, cancel, |done| progress(before + done)).await?;
            // Under another name until it's whole.
            let unpacked = to.with_extension("unpacking");
            io::copy(&mut GzDecoder::new(File::open(&packed).map_err(disk)?), &mut File::create(&unpacked).map_err(disk)?).map_err(disk)?;
            fs::rename(&unpacked, &to).map_err(disk)?;
            let _ = fs::remove_file(&packed);
            before += bytes;
        }
        self.remove_older(model);
        Ok(())
    }

    /// Earlier versions of this model.
    fn remove_older(&self, model: &Model) {
        let current = model.folder();
        for entry in fs::read_dir(&self.0).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name != current && name.rsplit_once('-').is_some_and(|(pair, _)| pair == model.name) {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(from: &str, to: &str) -> Option<Vec<&'static str>> {
        route(from, to).map(|models| models.iter().map(|model| model.name).collect())
    }

    #[test]
    fn goes_through_english() {
        assert_eq!(names("hu", "en"), Some(vec!["hu-en"]));
        assert_eq!(names("en", "hu"), Some(vec!["en-hu"]));
        assert_eq!(names("ja", "de"), Some(vec!["ja-en", "en-de"]));
        assert_eq!(names("sr", "zh-Hant"), Some(vec!["hbs-en", "en-zh_hant"]));
        assert_eq!(names("en", "hr"), Some(vec!["en-hr"]));
        assert_eq!(names("sw", "en"), None);
        assert_eq!(names("en", "en"), None);
    }

    #[test]
    fn every_model_has_all_its_files() {
        for model in list().models.values() {
            let (source, target) = model.vocabularies();
            for part in ["model", "shortlist", source, target] {
                let Part(path, bytes, sha256) = &model.parts[part];
                assert!(path.ends_with(".gz") && *bytes > 0 && sha256.len() == 64, "{} {part}", model.name);
            }
        }
    }
}
