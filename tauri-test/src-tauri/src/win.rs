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

// ---- Electron's safeStorage, byte for byte (Chromium OSCrypt "v10"): an AES-256-GCM key kept in the settings
// folder's "Local State", itself protected with Windows' per-user DPAPI. The same licence.json then works with both
// the Electron and Tauri builds, either way round.
pub mod oscrypt {
    use aes_gcm::aead::{Aead, KeyInit};
    use aes_gcm::{Aes256Gcm, Nonce};
    use base64::{engine::general_purpose::STANDARD as B64, Engine};
    use rand::RngCore;
    use std::path::Path;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB};

    fn blob(d: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB { cbData: d.len() as u32, pbData: d.as_ptr() as *mut u8 }
    }
    fn take(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        let v = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec() };
        unsafe { windows_sys::Win32::Foundation::LocalFree(out.pbData as _) };
        v
    }
    fn protect(d: &[u8]) -> Option<Vec<u8>> {
        let input = blob(d);
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        let ok = unsafe { CryptProtectData(&input, std::ptr::null(), std::ptr::null(), std::ptr::null(), std::ptr::null(), 0, &mut out) };
        (ok != 0).then(|| take(out))
    }
    fn unprotect(d: &[u8]) -> Option<Vec<u8>> {
        let input = blob(d);
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        let ok = unsafe { CryptUnprotectData(&input, std::ptr::null_mut(), std::ptr::null(), std::ptr::null(), std::ptr::null(), 0, &mut out) };
        (ok != 0).then(|| take(out))
    }

    fn local_state(dir: &str) -> std::path::PathBuf {
        Path::new(dir).join("Local State")
    }

    fn load_key(dir: &str) -> Option<Vec<u8>> {
        let text = std::fs::read_to_string(local_state(dir)).ok()?;
        let v: serde_json::Value = serde_json::from_str(&text).ok()?;
        let enc = B64.decode(v.get("os_crypt")?.get("encrypted_key")?.as_str()?).ok()?;
        let key = unprotect(enc.strip_prefix(b"DPAPI")?)?;
        (key.len() == 32).then_some(key)
    }

    // The key, created (and saved the way Chromium does) the first time if there isn't one yet
    fn ensure_key(dir: &str) -> Option<Vec<u8>> {
        if let Some(k) = load_key(dir) {
            return Some(k);
        }
        let mut key = vec![0u8; 32];
        rand::thread_rng().fill_bytes(&mut key);
        let mut wrapped = b"DPAPI".to_vec();
        wrapped.extend(protect(&key)?);
        let path = local_state(dir);
        let mut v: serde_json::Value = std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(serde_json::json!({}));
        if !v.is_object() {
            v = serde_json::json!({});
        }
        v["os_crypt"] = serde_json::json!({ "encrypted_key": B64.encode(wrapped) });
        let _ = std::fs::create_dir_all(dir);
        std::fs::write(&path, serde_json::to_string(&v).ok()?).ok()?;
        Some(key)
    }

    pub fn encrypt(dir: &str, text: &str) -> Option<Vec<u8>> {
        let key = ensure_key(dir)?;
        let cipher = Aes256Gcm::new_from_slice(&key).ok()?;
        let mut nonce = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut nonce);
        let ct = cipher.encrypt(Nonce::from_slice(&nonce), text.as_bytes()).ok()?;
        let mut out = b"v10".to_vec();
        out.extend_from_slice(&nonce);
        out.extend(ct);
        Some(out)
    }

    pub fn decrypt(dir: &str, data: &[u8]) -> Option<String> {
        let plain = if let Some(rest) = data.strip_prefix(b"v10") {
            if rest.len() < 12 + 16 {
                return None;
            }
            let key = load_key(dir)?;
            let cipher = Aes256Gcm::new_from_slice(&key).ok()?;
            cipher.decrypt(Nonce::from_slice(&rest[..12]), &rest[12..]).ok()?
        } else {
            unprotect(data)? // (very old Chromium format: DPAPI only)
        };
        String::from_utf8(plain).ok()
    }
}
