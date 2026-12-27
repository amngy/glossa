//! Looking up words with the keyboard. The overlay never takes the keyboard from the app underneath, so one
//! shortcut works everywhere, reserved only while there are lines to look up (src/keyboard.ts says when). It
//! hands the keyboard to the overlay, which gives it back when the viewer is done.

use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[derive(Default)]
pub struct Keyboard {
    /// The shortcut reserved now.
    reserved: Mutex<Option<String>>,
    /// The window that had the keyboard before the overlay.
    #[cfg(windows)]
    before: std::sync::atomic::AtomicIsize,
}

/// Reserves this shortcut for Glossa, or none. Fails if another app has it.
#[tauri::command(async)]
pub fn keyboard_reserve(app: AppHandle, keyboard: State<Keyboard>, shortcut: Option<String>) -> Result<(), String> {
    let mut reserved = keyboard.reserved.lock().unwrap();
    if *reserved == shortcut {
        return Ok(());
    }
    if let Some(old) = reserved.take() {
        app.global_shortcut().unregister(old.as_str()).map_err(|error| error.to_string())?;
    }
    if let Some(new) = &shortcut {
        app.global_shortcut()
            .on_shortcut(new.as_str(), |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    // Now, not when the page asks: Windows only lets an app come to the front in answer to a key.
                    take(app);
                    let _ = app.emit_to("overlay", "lookup-key", ());
                }
            })
            .map_err(|error| error.to_string())?;
    }
    *reserved = shortcut;
    Ok(())
}

/// Whether the shortcut can be reserved, for the settings window.
#[tauri::command(async)]
pub fn keyboard_available(app: AppHandle, keyboard: State<Keyboard>, shortcut: String) -> bool {
    let reserved = keyboard.reserved.lock().unwrap();
    if reserved.as_ref() == Some(&shortcut) {
        return true;
    }
    let free = app.global_shortcut().register(shortcut.as_str()).is_ok();
    if free {
        let _ = app.global_shortcut().unregister(shortcut.as_str());
    }
    free
}

#[cfg(windows)]
fn take(app: &AppHandle) {
    use std::sync::atomic::Ordering;
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, SetForegroundWindow};
    let Some(overlay) = app.get_webview_window("overlay").and_then(|window| window.hwnd().ok()) else { return };
    unsafe {
        let front = GetForegroundWindow();
        if front != overlay {
            app.state::<Keyboard>().before.store(front.0 as isize, Ordering::Relaxed);
            let _ = SetForegroundWindow(overlay);
        }
    }
}

/// The lookup is over: the app from before gets the keyboard back, unless the viewer has gone to another one.
#[cfg(windows)]
#[tauri::command]
pub fn keyboard_give_back(app: AppHandle, keyboard: State<Keyboard>) {
    use std::sync::atomic::Ordering;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, SetForegroundWindow};
    let Some(overlay) = app.get_webview_window("overlay").and_then(|window| window.hwnd().ok()) else { return };
    let before = HWND(keyboard.before.swap(0, Ordering::Relaxed) as *mut _);
    unsafe {
        if GetForegroundWindow() == overlay && !before.is_invalid() {
            let _ = SetForegroundWindow(before);
        }
    }
}

// Elsewhere the app only runs for working on it.

#[cfg(not(windows))]
fn take(app: &AppHandle) {
    let Some(overlay) = app.get_webview_window("overlay") else { return };
    let _ = overlay.set_focusable(true);
    let _ = overlay.set_focus();
}

#[cfg(not(windows))]
#[tauri::command]
pub fn keyboard_give_back(app: AppHandle) {
    if let Some(overlay) = app.get_webview_window("overlay") {
        // Hiding it is what makes the window manager turn to the window below.
        let _ = overlay.hide();
        let _ = overlay.set_focusable(false);
        let _ = overlay.show();
    }
}
