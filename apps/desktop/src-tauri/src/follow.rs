//! Keeps the overlay window over the player's window: same place, same size, hidden while it's minimized.
//! Windows and Linux (X11) for now. Elsewhere, and on Wayland, the overlay stays where it is (it starts
//! over the whole main screen), which suits a player in full screen.

use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, State};

/// About 30 times a second: often enough that the subtitles keep up when the player is dragged.
const POLL: Duration = Duration::from_millis(33);

#[derive(Default)]
pub struct Follow {
    pid: Mutex<Option<u32>>,
}

/// Follows the window of this process (mpv's `pid`), or stops following with `None`.
#[tauri::command]
pub fn follow_process(state: State<'_, Follow>, pid: Option<u32>) {
    *state.pid.lock().unwrap() = pid;
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(PartialEq, Eq, Debug)]
pub enum Target {
    /// The player's video area, in physical pixels on the desktop.
    Shown(Rect),
    Minimized,
}

pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        let mut tracker = platform::Tracker::default();
        let mut last: Option<Rect> = None;
        let mut hidden = false;
        loop {
            std::thread::sleep(POLL);
            let pid = *app.state::<Follow>().pid.lock().unwrap();
            let Some(window) = app.get_webview_window("overlay") else { continue };
            let target = pid.and_then(|pid| tracker.find(pid));
            match target {
                Some(Target::Minimized) => {
                    if !hidden {
                        let _ = window.hide();
                        hidden = true;
                    }
                }
                Some(Target::Shown(rect)) => {
                    if hidden {
                        let _ = window.show();
                        hidden = false;
                    }
                    if last != Some(rect) {
                        let _ = window.set_position(PhysicalPosition::new(rect.x, rect.y));
                        let _ = window.set_size(PhysicalSize::new(rect.width, rect.height));
                        last = Some(rect);
                    }
                }
                // Not found, or not supported here: stay put, and visible.
                None => {
                    last = None;
                    if hidden {
                        let _ = window.show();
                        hidden = false;
                    }
                }
            }
        }
    });
}

#[cfg(windows)]
mod platform {
    use super::{Rect, Target};
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
    use windows::Win32::Graphics::Gdi::ClientToScreen;
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetClientRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible};

    #[derive(Default)]
    pub struct Tracker;

    struct Search {
        pid: u32,
        /// The process's largest visible window: the video, not a tooltip or the OSC's popups.
        best: Option<(HWND, i64)>,
    }

    unsafe extern "system" fn visit(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let search = &mut *(lparam.0 as *mut Search);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == search.pid && IsWindowVisible(hwnd).as_bool() {
            let mut rect = RECT::default();
            let area = if IsIconic(hwnd).as_bool() {
                0
            } else if GetClientRect(hwnd, &mut rect).is_ok() {
                (rect.right - rect.left) as i64 * (rect.bottom - rect.top) as i64
            } else {
                -1
            };
            if area >= 0 && search.best.is_none_or(|(_, best)| area > best) {
                search.best = Some((hwnd, area));
            }
        }
        true.into()
    }

    impl Tracker {
        pub fn find(&mut self, pid: u32) -> Option<Target> {
            let mut search = Search { pid, best: None };
            unsafe {
                let _ = EnumWindows(Some(visit), LPARAM(&mut search as *mut Search as isize));
                let (hwnd, _) = search.best?;
                if IsIconic(hwnd).as_bool() {
                    return Some(Target::Minimized);
                }
                let mut rect = RECT::default();
                GetClientRect(hwnd, &mut rect).ok()?;
                let mut origin = POINT { x: 0, y: 0 };
                if !ClientToScreen(hwnd, &mut origin).as_bool() {
                    return None;
                }
                let (width, height) = ((rect.right - rect.left) as u32, (rect.bottom - rect.top) as u32);
                if width == 0 || height == 0 {
                    return Some(Target::Minimized);
                }
                Some(Target::Shown(Rect { x: origin.x, y: origin.y, width, height }))
            }
        }
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use super::{Rect, Target};
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::{Atom, AtomEnum, ConnectionExt, Window};
    use x11rb::rust_connection::RustConnection;

    struct X11 {
        conn: RustConnection,
        root: Window,
        client_list: Atom,
        wm_pid: Atom,
        wm_state: Atom,
        hidden: Atom,
    }

    /// Talks to the X server (XWayland too, for X11 apps). Native Wayland windows can't be found.
    #[derive(Default)]
    pub struct Tracker {
        x11: Option<X11>,
        failed: bool,
    }

    fn atom(conn: &RustConnection, name: &str) -> Option<Atom> {
        Some(conn.intern_atom(false, name.as_bytes()).ok()?.reply().ok()?.atom)
    }

    fn connect() -> Option<X11> {
        let (conn, screen) = x11rb::connect(None).ok()?;
        let root = conn.setup().roots.get(screen)?.root;
        Some(X11 {
            client_list: atom(&conn, "_NET_CLIENT_LIST")?,
            wm_pid: atom(&conn, "_NET_WM_PID")?,
            wm_state: atom(&conn, "_NET_WM_STATE")?,
            hidden: atom(&conn, "_NET_WM_STATE_HIDDEN")?,
            conn,
            root,
        })
    }

    impl X11 {
        fn property(&self, window: Window, name: Atom, kind: AtomEnum) -> Vec<u32> {
            self.conn
                .get_property(false, window, name, kind, 0, 4096)
                .ok()
                .and_then(|cookie| cookie.reply().ok())
                .and_then(|reply| reply.value32().map(|values| values.collect()))
                .unwrap_or_default()
        }

        fn find(&self, pid: u32) -> Option<Target> {
            let windows = self.property(self.root, self.client_list, AtomEnum::WINDOW);
            let mut best: Option<(Rect, bool, u64)> = None;
            for window in windows {
                if self.property(window, self.wm_pid, AtomEnum::CARDINAL).first() != Some(&pid) {
                    continue;
                }
                let Some(geometry) = self.conn.get_geometry(window).ok().and_then(|c| c.reply().ok()) else { continue };
                let Some(origin) = self.conn.translate_coordinates(window, self.root, 0, 0).ok().and_then(|c| c.reply().ok()) else { continue };
                let minimized = self.property(window, self.wm_state, AtomEnum::ATOM).contains(&self.hidden);
                let rect = Rect { x: origin.dst_x.into(), y: origin.dst_y.into(), width: geometry.width.into(), height: geometry.height.into() };
                let area = rect.width as u64 * rect.height as u64;
                if best.is_none_or(|(_, _, a)| area > a) {
                    best = Some((rect, minimized, area));
                }
            }
            let (rect, minimized, _) = best?;
            Some(if minimized { Target::Minimized } else { Target::Shown(rect) })
        }
    }

    impl Tracker {
        pub fn find(&mut self, pid: u32) -> Option<Target> {
            if self.x11.is_none() && !self.failed {
                self.x11 = connect();
                self.failed = self.x11.is_none();
            }
            self.x11.as_ref()?.find(pid)
        }
    }
}

#[cfg(not(any(windows, target_os = "linux")))]
mod platform {
    use super::Target;

    #[derive(Default)]
    pub struct Tracker;

    impl Tracker {
        pub fn find(&mut self, _pid: u32) -> Option<Target> {
            None
        }
    }
}
