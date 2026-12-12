// Win32 for the overlay windows, done directly rather than through Tauri: showing one must never take the
// keyboard from the game (Electron's showInactive), and click-through / no-activate are toggled at runtime.
// Tauri's own show()/style setters can't be mixed with these for overlays: its internal state would then think
// the window is hidden and hide it again on the next style change, so overlays only ever use these.
use windows_sys::Win32::Foundation::{HWND, RECT};
use windows_sys::Win32::UI::WindowsAndMessaging::*;

pub type Hwnd = HWND;

pub fn show_inactive(h: Hwnd, topmost: bool) {
    unsafe {
        ShowWindow(h, SW_SHOWNOACTIVATE);
        if topmost {
            SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
    }
}

pub fn hide(h: Hwnd) {
    unsafe {
        ShowWindow(h, SW_HIDE);
    }
}

pub fn is_visible(h: Hwnd) -> bool {
    unsafe { IsWindowVisible(h) != 0 }
}

pub fn set_topmost(h: Hwnd, on: bool) {
    unsafe {
        SetWindowPos(h, if on { HWND_TOPMOST } else { HWND_NOTOPMOST }, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
}

fn set_ex(h: Hwnd, bits: u32, on: bool) {
    unsafe {
        let cur = GetWindowLongPtrW(h, GWL_EXSTYLE) as u32;
        let next = if on { cur | bits } else { cur & !bits };
        if next != cur {
            SetWindowLongPtrW(h, GWL_EXSTYLE, next as isize);
            SetWindowPos(h, std::ptr::null_mut(), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        }
    }
}

// Click-through, the same way Tauri/tao does it (transparent + layered)
pub fn ignore_mouse(h: Hwnd, on: bool) {
    set_ex(h, WS_EX_TRANSPARENT | WS_EX_LAYERED, on);
}

pub fn focusable(h: Hwnd, on: bool) {
    set_ex(h, WS_EX_NOACTIVATE, !on);
}

pub fn focus(h: Hwnd) {
    unsafe {
        SetForegroundWindow(h);
    }
}

// Like Electron's blur() on Windows: give the foreground to the next window down
pub fn blur(h: Hwnd) {
    unsafe {
        let next = GetWindow(h, GW_HWNDNEXT);
        if !next.is_null() {
            SetForegroundWindow(next);
        }
    }
}

pub fn is_focused(h: Hwnd) -> bool {
    unsafe { GetForegroundWindow() == h }
}

pub fn rect(h: Hwnd) -> (i32, i32, i32, i32) {
    let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    unsafe {
        GetWindowRect(h, &mut r);
    }
    (r.left, r.top, r.right - r.left, r.bottom - r.top)
}

pub fn set_app_id(id: &str) {
    let w: Vec<u16> = id.encode_utf16().chain(Some(0)).collect();
    unsafe {
        windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID(w.as_ptr());
    }
}

pub fn open_path(p: &str) -> bool {
    let w: Vec<u16> = p.encode_utf16().chain(Some(0)).collect();
    let verb: Vec<u16> = "open".encode_utf16().chain(Some(0)).collect();
    let r = unsafe {
        windows_sys::Win32::UI::Shell::ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), w.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL)
    };
    r as isize > 32
}

// "10.0.26100", like Node's os.release() on Windows
pub fn os_release() -> String {
    use windows_sys::Win32::System::SystemInformation::OSVERSIONINFOW;
    #[link(name = "ntdll")]
    extern "system" {
        fn RtlGetVersion(info: *mut OSVERSIONINFOW) -> i32;
    }
    let mut v: OSVERSIONINFOW = unsafe { std::mem::zeroed() };
    v.dwOSVersionInfoSize = std::mem::size_of::<OSVERSIONINFOW>() as u32;
    unsafe { RtlGetVersion(&mut v) };
    format!("{}.{}.{}", v.dwMajorVersion, v.dwMinorVersion, v.dwBuildNumber)
}

pub fn uptime_secs() -> f64 {
    unsafe { windows_sys::Win32::System::SystemInformation::GetTickCount64() as f64 / 1000.0 }
}
