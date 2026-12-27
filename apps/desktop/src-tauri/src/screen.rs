//! Where the overlay is: over one whole screen, above other windows. Only Glossa's own parts take the mouse
//! (src/click-through.ts), and clicking them never takes the keyboard from the app underneath.

use tauri::{AppHandle, Emitter, Manager, Monitor, PhysicalSize, WebviewWindow};

fn cover(window: &WebviewWindow, monitor: &Monitor) {
    let size = *monitor.size();
    let _ = window.set_position(*monitor.position());
    // One pixel short of the screen, or Windows takes it for a full-screen app and hides the taskbar.
    let _ = window.set_size(PhysicalSize::new(size.width, size.height.saturating_sub(1)));
}

fn name(monitor: &Monitor) -> String {
    monitor.name().cloned().unwrap_or_default()
}

/// Covers the screen with this name, or the main one.
#[tauri::command]
pub fn screen_use(window: WebviewWindow, screen: Option<String>) {
    let monitors = window.available_monitors().unwrap_or_default();
    let chosen = monitors.into_iter().find(|monitor| screen.as_ref() == Some(&name(monitor)));
    if let Some(monitor) = chosen.or_else(|| window.primary_monitor().ok().flatten()) {
        cover(&window, &monitor);
    }
}

/// Moves on to the next screen; the page remembers it (`screen` event).
pub fn next(app: &AppHandle) {
    let Some(window) = app.get_webview_window("overlay") else { return };
    let monitors = window.available_monitors().unwrap_or_default();
    let current = window.current_monitor().ok().flatten().map(|monitor| name(&monitor));
    let at = monitors.iter().position(|monitor| Some(name(monitor)) == current).unwrap_or(0);
    if let Some(monitor) = monitors.get((at + 1) % monitors.len().max(1)) {
        cover(&window, monitor);
        let _ = app.emit("screen", name(monitor));
    }
}

/// Whether Settings or the history is open on the overlay's screen. They're always on top too, and shouldn't fall
/// behind the subtitles.
#[cfg(windows)]
fn own_window_over(app: &AppHandle) -> bool {
    let screen = |window: &WebviewWindow| window.current_monitor().ok().flatten().map(|monitor| name(&monitor));
    let Some(overlay) = app.get_webview_window("overlay") else { return false };
    ["settings", "history"].iter().filter_map(|label| app.get_webview_window(label)).any(|window| {
        window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false) && screen(&window) == screen(&overlay)
    })
}

/// Which window is in front, and what it shows by its title (a browser's tabs share one window). Empty if
/// it's one of Glossa's. It stays in the app: the page only looks whether it changes.
#[tauri::command]
pub fn window_in_front() -> String {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId};
        let window = GetForegroundWindow();
        let mut process = 0;
        GetWindowThreadProcessId(window, Some(&mut process));
        if window.is_invalid() || process == std::process::id() {
            return String::new();
        }
        let mut title = [0; 256];
        let length = GetWindowTextW(window, &mut title).max(0) as usize;
        format!("{:?} {}", window.0, String::from_utf16_lossy(&title[..length]))
    }
    #[cfg(not(windows))]
    String::new()
}

#[cfg(windows)]
pub fn keep_above(app: &AppHandle) {
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongW, SetWindowLongW, SetWindowPos, GWL_EXSTYLE, HWND_TOPMOST, STYLESTRUCT, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        WM_STYLECHANGING, WS_EX_TOOLWINDOW,
    };

    /// Keeps the window a tool window whatever else changes its style (taking and leaving the mouse does):
    /// not in Alt+Tab, and browsers don't count it as covering them, which would stop their video.
    unsafe extern "system" fn styled(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM, _id: usize, _data: usize) -> LRESULT {
        if message == WM_STYLECHANGING && wparam.0 as i32 == GWL_EXSTYLE.0 {
            (*(lparam.0 as *mut STYLESTRUCT)).styleNew |= WS_EX_TOOLWINDOW.0;
        }
        DefSubclassProc(hwnd, message, wparam, lparam)
    }

    let Some(window) = app.get_webview_window("overlay") else { return };
    let Ok(hwnd) = window.hwnd() else { return };
    unsafe {
        let _ = SetWindowSubclass(hwnd, Some(styled), 1, 0);
        SetWindowLongW(hwnd, GWL_EXSTYLE, GetWindowLongW(hwnd, GWL_EXSTYLE));
    }
    // Another app that's always on top (some players in full screen) can end up above it.
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(1));
        if own_window_over(&app) {
            continue;
        }
        if let Some(hwnd) = app.get_webview_window("overlay").and_then(|window| window.hwnd().ok()) {
            let _ = unsafe { SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE) };
        }
    });
}

#[cfg(not(windows))]
pub fn keep_above(_app: &AppHandle) {}
