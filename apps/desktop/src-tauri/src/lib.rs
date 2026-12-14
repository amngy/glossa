//! Glossa's desktop overlay. The pages (../src) do the work; this side gives them what a web page can't
//! have: a transparent window over another app's window, mpv's IPC socket, subtitle files on disk and the
//! system's credential store.

mod files;
mod follow;
mod mpv;
mod secrets;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

fn open_settings(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("settings") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    let _ = WebviewWindowBuilder::new(app, "settings", WebviewUrl::App("settings.html".into()))
        .title("Glossa settings")
        .inner_size(620.0, 760.0)
        .center()
        // The overlay is always on top, and would cover it otherwise.
        .always_on_top(true)
        .build();
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .manage(mpv::Mpv::default())
        .manage(follow::Follow::default())
        .invoke_handler(tauri::generate_handler![
            mpv::mpv_connect,
            mpv::mpv_send,
            follow::follow_process,
            files::read_subtitle_file,
            secrets::secrets_get,
            secrets::secrets_set,
            quit,
        ])
        .setup(|app| {
            let overlay = app.get_webview_window("overlay").expect("the overlay window is in tauri.conf.json");
            // Until mpv is found, cover the main screen.
            if let Ok(Some(monitor)) = overlay.primary_monitor() {
                let _ = overlay.set_position(*monitor.position());
                let _ = overlay.set_size(*monitor.size());
            }
            follow::start(app.handle().clone());

            let settings = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Glossa", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&settings, &quit])?;
            let mut tray = TrayIconBuilder::new().tooltip("Glossa").menu(&menu).on_menu_event(|app, event| match event.id.as_ref() {
                "settings" => open_settings(app),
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
