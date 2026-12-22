use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::{env, fs};

fn main() {
    embed_extension();
    embed_signed_for_firefox();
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
    fs::write(PathBuf::from(env::var("OUT_DIR").unwrap()).join("extension.zip"), bytes).unwrap();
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
