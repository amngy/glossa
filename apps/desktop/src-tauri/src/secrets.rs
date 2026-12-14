//! API keys, kept in the system's credential store as one JSON entry rather than in a file.

use keyring::Entry;

const SERVICE: &str = "Glossa";
const USER: &str = "api-keys";

fn entry() -> Result<Entry, String> {
    Entry::new(SERVICE, USER).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn secrets_get() -> Result<Option<String>, String> {
    match entry()?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("Couldn’t read the API keys from the system’s credential store: {e}")),
    }
}

#[tauri::command]
pub fn secrets_set(value: String) -> Result<(), String> {
    entry()?
        .set_password(&value)
        .map_err(|e| format!("Couldn’t save the API keys in the system’s credential store: {e}"))
}
