//! Glossa's desktop overlay. The pages (../src) do the work; this side gives them what a web page can't
//! have: the PC's sound and a speech engine, a transparent window over everything else, the system's media
//! controls and its credential store.

mod extension;
mod gemma;
mod keyboard;
mod media;
mod screen;
mod secrets;
mod speech;
mod translate;
mod words;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

/// Opens one of Glossa's own windows, or brings it to the front. As openWindow in src/windows.ts.
fn open_window(app: &AppHandle, label: &str, title: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    let _ = WebviewWindowBuilder::new(app, label, WebviewUrl::App(format!("{label}.html").into()))
        .title(title)
        .inner_size(860.0, 760.0)
        .center()
        // The overlay is always on top, and would cover it otherwise.
        .always_on_top(true)
        .build();
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

/// The app runs from wherever it was downloaded to. Libraries that it, its engines or the system's parts in it open by
/// name alone come from the system's folder or an engine's, never from the one the app is in.
fn only_known_folders() {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::LibraryLoader::{SetDefaultDllDirectories, LOAD_LIBRARY_SEARCH_SYSTEM32, LOAD_LIBRARY_SEARCH_USER_DIRS};
        let _ = SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_USER_DIRS);
    }
}

pub fn run() {
    only_known_folders();
    if std::env::args().nth(1).is_some_and(|argument| argument == speech::HELPER) {
        return speech::run_helper();
    }
    if std::env::args().nth(1).is_some_and(|argument| argument == speech::parakeet::HELPER) {
        return speech::parakeet::run_helper();
    }
    if std::env::args().nth(1).is_some_and(|argument| argument == speech::haas::HELPER) {
        return speech::haas::run_helper();
    }
    if std::env::args().nth(1).is_some_and(|argument| argument == speech::speakers::HELPER) {
        return speech::speakers::run_helper();
    }
    // A browser started this program to read or write the shared words: no windows, only that.
    if words::started_by_browser() {
        return words::serve();
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(keyboard::Keyboard::default())
        .manage(speech::Speech::default())
        .manage(translate::Translate::default())
        .manage(gemma::Gemma::default())
        .invoke_handler(tauri::generate_handler![
            speech::pc_check,
            speech::speech_status,
            speech::speech_download,
            speech::speech_cancel_download,
            speech::speech_retry_graphics,
            speech::speech_delete,
            speech::listen_start,
            speech::listen_stop,
            extension::extension_status,
            extension::extension_unpack,
            extension::extension_open_browser,
            extension::extension_open_firefox,
            gemma::gemma_status,
            gemma::gemma_download,
            gemma::gemma_cancel_download,
            gemma::gemma_delete,
            gemma::gemma_connect,
            keyboard::keyboard_available,
            keyboard::keyboard_give_back,
            keyboard::keyboard_reserve,
            media::media_pause,
            media::media_resume,
            media::media_watch,
            screen::screen_use,
            secrets::secrets_get,
            secrets::secrets_set,
            translate::translator_status,
            translate::translator_download,
            translate::translator_cancel_download,
            translate::translator_translate,
            words::words_read,
            words::words_write,
            words::words_modified,
            words::save_to_downloads,
            quit,
        ])
        .setup(|app| {
            screen::keep_above(app.handle());
            screen::watch_mouse(app.handle());
            media::watch(app.handle());
            extension::update(app.handle());
            words::register();
            gemma::watch(app.handle());

            let listen = MenuItem::with_id(app, "listen", "Start listening", true, None::<&str>)?;
            let next_screen = MenuItem::with_id(app, "screen", "Move to the next screen", true, None::<&str>)?;
            let history = MenuItem::with_id(app, "history", "History", true, None::<&str>)?;
            let settings = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Glossa", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&listen, &history, &next_screen, &settings, &quit])?;
            *app.state::<speech::Speech>().menu_item.lock().unwrap() = Some(listen);
            let mut tray = TrayIconBuilder::new().tooltip("Glossa").menu(&menu).on_menu_event(|app, event| match event.id.as_ref() {
                // The page knows the language and the other choices, so it starts and stops.
                "listen" => drop(app.emit("toggle-listening", ())),
                "screen" => screen::next(app),
                "settings" => open_window(app, "settings", "Glossa settings"),
                "history" => open_window(app, "history", "Glossa history"),
                "quit" => app.exit(0),
                _ => {}
            });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Glossa failed to start");
}
