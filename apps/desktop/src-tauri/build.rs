use sha2::{Digest, Sha256};
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::{env, fs};

fn main() {
    embed_extension();
    embed_signed_for_firefox();
    if env::var("CARGO_CFG_TARGET_ENV").is_ok_and(|env| env == "msvc") {
        // Windows' own libraries come from its system folder only, never from beside the app, which runs from
        // wherever it was downloaded to.
        println!("cargo:rustc-link-arg-bins=/DEPENDENTLOADFLAG:0x800");
    }
    tauri_build::build()
}

/// Puts the browser extension into the app: the zip `pnpm --filter @glossa/extension zip` makes, which
/// `pnpm app` runs first. Without it the app still builds, and its settings leave the extension out.
fn embed_extension() {
    let version = env::var("CARGO_PKG_VERSION").unwrap();
    let zip = Path::new("../../extension/.output").join(format!("glossaextension-{version}-chrome.zip"));
    println!("cargo:rerun-if-changed={}", zip.display());
    let bytes = fs::read(&zip).unwrap_or_default();
    if bytes.is_empty() {
        println!("cargo:warning=No browser extension in this build: {} isn't there.", zip.display());
    }
    let build: String = Sha256::digest(&bytes).iter().take(8).map(|byte| format!("{byte:02x}")).collect();
    println!("cargo:rustc-env=GLOSSA_EXTENSION_BUILD={version}-{build}");
    fs::write(PathBuf::from(env::var("OUT_DIR").unwrap()).join("extension.zip.br"), pack(&bytes)).unwrap();
}

/// Compresses the zip's files together instead of one by one. The code for the on-device models is four files of
/// 6 MB that are nearly the same, so this takes 6 MB in the app instead of 10.
fn pack(zip: &[u8]) -> Vec<u8> {
    if zip.is_empty() {
        return Vec::new();
    }
    let mut archive = zip::ZipArchive::new(Cursor::new(zip)).unwrap();
    let mut names: Vec<String> = archive.file_names().map(|name| name.unwrap().into_owned()).collect();
    // Files that look alike next to each other: Brotli only sees repeats at most 16 MB back.
    names.sort_by_key(|name| (Path::new(name).extension().map(|ext| ext.to_owned()), name.clone()));
    let mut plain = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for name in names {
        let mut bytes = Vec::new();
        archive.by_name(&name).unwrap().read_to_end(&mut bytes).unwrap();
        plain.start_file(name, stored).unwrap();
        plain.write_all(&bytes).unwrap();
    }
    let plain = plain.finish().unwrap().into_inner();
    let mut packed = Vec::new();
    // Level 9: 11 saves another 0.8 MB but takes over ten times as long.
    let params = brotli::enc::BrotliEncoderParams { quality: 9, lgwin: 24, size_hint: plain.len(), ..Default::default() };
    brotli::BrotliCompress(&mut Cursor::new(plain), &mut packed, &params).unwrap();
    packed
}

/// The same for Firefox, which only takes a file signed by Mozilla. The release workflow has it signed, and
/// desktop.yml puts it here once there is a release with this version.
fn embed_signed_for_firefox() {
    let version = env::var("CARGO_PKG_VERSION").unwrap();
    let xpi = Path::new("../../extension/.output").join(format!("glossa-{version}-firefox.xpi"));
    println!("cargo:rerun-if-changed={}", xpi.display());
    let bytes = fs::read(&xpi).unwrap_or_default();
    fs::write(PathBuf::from(env::var("OUT_DIR").unwrap()).join("extension.xpi"), bytes).unwrap();
}
