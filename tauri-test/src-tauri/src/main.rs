// TS3 Overlay on Tauri. The app itself is the same JavaScript as the Electron build (main.js, ts3.js,
// chatwatch.js and every page, unchanged). It runs in a hidden "backend" page; this file gives it what
// Electron and Node gave it: windows, tray, hotkeys, files, processes, sockets.
//
// The backend calls in two ways:
//   - synchronous calls (Node's fs.readFileSync etc.): a blocking request to tso://op, answered by `op()`.
//     Only the backend page may make them (see main()): the visible pages talk to it with events instead.
//   - events back to it (socket data, hotkeys, tray clicks...): emit() -> "tso-ev"
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod net;
mod win;

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::os::windows::process::CommandExt;
use std::sync::{Mutex, OnceLock};
use tauri::menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;

static APP: OnceLock<AppHandle> = OnceLock::new();
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const DETACHED_PROCESS: u32 = 0x0000_0008;

// Same for every window (WebView2 needs them identical): sounds play without a click, and the hidden background
// page keeps its timers running at full speed (FiveM check every 3s, chat read every 0.5s)
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion,IntensiveWakeUpThrottling \
--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

const PRELOAD: &str = include_str!("../../shim/preload.js");

// Debug builds only: DevTools on port 9333, to look inside the hidden background page while testing
fn browser_args() -> String {
    if cfg!(debug_assertions) {
        format!("{BROWSER_ARGS} --remote-debugging-port=9333")
    } else {
        BROWSER_ARGS.to_string()
    }
}

pub fn emit(v: Value) {
    if let Some(a) = APP.get() {
        let _ = a.emit_to("backend", "tso-ev", v);
    }
}

fn app() -> &'static AppHandle {
    APP.get().unwrap()
}

// Overlay windows (transparent, click-through) are shown/hidden with Win32 directly, see win.rs
fn overlays() -> &'static Mutex<HashMap<String, bool>> {
    static O: OnceLock<Mutex<HashMap<String, bool>>> = OnceLock::new();
    O.get_or_init(Default::default)
}
fn is_overlay(label: &str) -> bool {
    overlays().lock().unwrap().get(label).copied().unwrap_or(false)
}

type R = Result<Value, (String, String)>;
fn err(code: &str, msg: impl ToString) -> (String, String) {
    (code.to_string(), msg.to_string())
}
fn ioerr(e: std::io::Error) -> (String, String) {
    let code = match e.kind() {
        std::io::ErrorKind::NotFound => "ENOENT",
        std::io::ErrorKind::PermissionDenied => "EPERM",
        std::io::ErrorKind::AlreadyExists => "EEXIST",
        _ => "EIO",
    };
    err(code, e)
}
fn s(a: &Value, k: &str) -> String {
    a.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string()
}
fn f(a: &Value, k: &str) -> f64 {
    a.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0)
}
fn b(a: &Value, k: &str) -> bool {
    a.get(k).and_then(|v| v.as_bool()).unwrap_or(false)
}
fn strs(a: &Value, k: &str) -> Vec<String> {
    a.get(k).and_then(|v| v.as_array()).map(|v| v.iter().map(|x| x.as_str().unwrap_or("").to_string()).collect()).unwrap_or_default()
}

// ---------- screen: Electron works in "DIP" (Windows-scaled pixels); each monitor has its own scale ----------
struct Mon {
    px: (i32, i32, u32, u32),
    work: (i32, i32, u32, u32),
    scale: f64,
    primary: bool,
}
fn monitors() -> Vec<Mon> {
    let a = app();
    let primary = a.primary_monitor().ok().flatten().map(|m| *m.position());
    a.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let p = m.position();
            let sz = m.size();
            let w = m.work_area();
            Mon {
                px: (p.x, p.y, sz.width, sz.height),
                work: (w.position.x, w.position.y, w.size.width, w.size.height),
                scale: m.scale_factor(),
                primary: Some(*p) == primary,
            }
        })
        .collect()
}
fn dip_rect(r: (i32, i32, u32, u32), sc: f64) -> Value {
    json!({ "x": (r.0 as f64 / sc).round(), "y": (r.1 as f64 / sc).round(), "width": (r.2 as f64 / sc).round(), "height": (r.3 as f64 / sc).round() })
}
fn scale_at_px(x: i32, y: i32) -> f64 {
    let ms = monitors();
    ms.iter()
        .find(|m| x >= m.px.0 && y >= m.px.1 && x < m.px.0 + m.px.2 as i32 && y < m.px.1 + m.px.3 as i32)
        .or_else(|| ms.iter().find(|m| m.primary))
        .map(|m| m.scale)
        .unwrap_or(1.0)
}
fn scale_at_dip(x: f64, y: f64) -> f64 {
    let ms = monitors();
    ms.iter()
        .find(|m| {
            let (mx, my, mw, mh) = (m.px.0 as f64 / m.scale, m.px.1 as f64 / m.scale, m.px.2 as f64 / m.scale, m.px.3 as f64 / m.scale);
            x >= mx && y >= my && x < mx + mw && y < my + mh
        })
        .or_else(|| ms.iter().find(|m| m.primary))
        .map(|m| m.scale)
        .unwrap_or(1.0)
}

fn window(label: &str) -> Result<WebviewWindow, (String, String)> {
    app().get_webview_window(label).ok_or_else(|| err("EWIN", format!("no window {label}")))
}
fn hwnd(w: &WebviewWindow) -> win::Hwnd {
    w.hwnd().map(|h| h.0 as win::Hwnd).unwrap_or(std::ptr::null_mut())
}

fn win_create(a: &Value) -> R {
    let label = s(a, "label");
    let overlay = b(a, "overlay");
    let sc = scale_at_dip(f(a, "x"), f(a, "y"));
    let mut wb = WebviewWindowBuilder::new(app(), &label, WebviewUrl::App(s(a, "url").into()))
        .initialization_script(PRELOAD)
        .additional_browser_args(&browser_args())
        .visible(false)
        .focused(false)
        .title(s(a, "title"))
        .decorations(b(a, "frame"))
        .resizable(b(a, "resizable"))
        .skip_taskbar(b(a, "skipTaskbar"))
        .always_on_top(b(a, "alwaysOnTop"))
        .focusable(!overlay && a.get("focusable").and_then(|v| v.as_bool()).unwrap_or(true))
        .shadow(b(a, "frame"))
        .transparent(b(a, "transparent"))
        .inner_size(f(a, "width").max(1.0), f(a, "height").max(1.0));
    if a.get("minWidth").is_some() {
        wb = wb.min_inner_size(f(a, "minWidth"), f(a, "minHeight"));
    }
    if let Some(c) = a.get("bg").and_then(|v| v.as_str()).and_then(|h| u32::from_str_radix(h.trim_start_matches('#'), 16).ok()) {
        wb = wb.background_color(tauri::window::Color((c >> 16) as u8, (c >> 8) as u8, c as u8, 255));
    }
    let w = wb.build().map_err(|e| err("EWIN", e))?;
    if a.get("x").map(|v| v.is_number()).unwrap_or(false) {
        let _ = w.set_position(tauri::PhysicalPosition::new((f(a, "x") * sc).round() as i32, (f(a, "y") * sc).round() as i32));
    } else {
        let _ = w.center();
    }
    overlays().lock().unwrap().insert(label.clone(), overlay);
    if overlay {
        let h = hwnd(&w);
        win::focusable(h, false);
    }
    if b(a, "show") {
        let _ = w.show();
        let _ = w.set_focus();
    }
    Ok(Value::Null)
}

fn win_do(a: &Value) -> R {
    let label = s(a, "label");
    let m = s(a, "m");
    let w = window(&label)?;
    let h = hwnd(&w);
    let ov = is_overlay(&label);
    let pos_dip = |w: &WebviewWindow| {
        let (x, y, ww, hh) = win::rect(hwnd(w));
        let sc = scale_at_px(x, y);
        json!({ "x": (x as f64 / sc).round(), "y": (y as f64 / sc).round(), "width": (ww as f64 / sc).round(), "height": (hh as f64 / sc).round() })
    };
    match m.as_str() {
        "showInactive" => {
            if ov {
                win::show_inactive(h, true)
            } else {
                let _ = w.show();
            }
        }
        "show" => {
            if ov {
                win::show_inactive(h, true);
                win::focus(h);
            } else {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }
        "hide" => {
            if ov {
                win::hide(h)
            } else {
                let _ = w.hide();
            }
        }
        "isVisible" => return Ok(json!(win::is_visible(h))),
        "isFocused" => return Ok(json!(win::is_focused(h))),
        "focus" => {
            if ov {
                win::focus(h)
            } else {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }
        "blur" => win::blur(h),
        "getBounds" => return Ok(pos_dip(&w)),
        "setPosition" => {
            let (x, y) = (f(a, "x"), f(a, "y"));
            let sc = scale_at_dip(x, y);
            let _ = w.set_position(tauri::PhysicalPosition::new((x * sc).round() as i32, (y * sc).round() as i32));
        }
        "setSize" => {
            let (x, y, _, _) = win::rect(h);
            let sc = scale_at_px(x, y);
            let size = tauri::PhysicalSize::new((f(a, "w") * sc).round().max(1.0) as u32, (f(a, "h") * sc).round().max(1.0) as u32);
            if ov {
                let _ = w.set_size(size); // frameless: outer = inner
            } else {
                let _ = w.set_size(size);
            }
        }
        "ignoreMouse" => {
            if ov {
                win::ignore_mouse(h, b(a, "on"))
            } else {
                let _ = w.set_ignore_cursor_events(b(a, "on"));
            }
        }
        "focusable" => {
            if ov {
                win::focusable(h, b(a, "on"))
            } else {
                let _ = w.set_focusable(b(a, "on"));
            }
        }
        "alwaysOnTop" => {
            if ov {
                win::set_topmost(h, b(a, "on"))
            } else {
                let _ = w.set_always_on_top(b(a, "on"));
            }
        }
        "skipTaskbar" => {
            let _ = w.set_skip_taskbar(b(a, "on"));
        }
        "resizable" => {
            if !ov {
                let _ = w.set_resizable(b(a, "on"));
            }
        }
        "title" => {
            let _ = w.set_title(&s(a, "t"));
        }
        "zoom" => {
            let _ = w.set_zoom(f(a, "f"));
        }
        "reload" => {
            let _ = w.eval("location.reload()");
        }
        "close" => {
            let _ = w.close();
        }
        "destroy" => {
            overlays().lock().unwrap().remove(&label);
            let _ = w.destroy();
        }
        _ => return Err(err("EWIN", format!("unknown window call {m}"))),
    }
    Ok(Value::Null)
}

// ---------- tray ----------
fn tray_menu(a: &Value) -> R {
    let app = app();
    let tray = app.tray_by_id("main").ok_or_else(|| err("ETRAY", "no tray"))?;
    let mut items: Vec<Box<dyn IsMenuItem<Wry>>> = Vec::new();
    for it in a.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default() {
        let id = s(&it, "id");
        let label = s(&it, "label");
        let enabled = it.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true);
        match s(&it, "type").as_str() {
            "separator" => items.push(Box::new(PredefinedMenuItem::separator(app).map_err(|e| err("ETRAY", e))?)),
            "checkbox" => items.push(Box::new(CheckMenuItem::with_id(app, id, label, enabled, b(&it, "checked"), None::<&str>).map_err(|e| err("ETRAY", e))?)),
            _ => items.push(Box::new(MenuItem::with_id(app, id, label, enabled, None::<&str>).map_err(|e| err("ETRAY", e))?)),
        }
    }
    let refs: Vec<&dyn IsMenuItem<Wry>> = items.iter().map(|b| b.as_ref()).collect();
    let menu = Menu::with_items(app, &refs).map_err(|e| err("ETRAY", e))?;
    tray.set_menu(Some(menu)).map_err(|e| err("ETRAY", e))?;
    Ok(Value::Null)
}

fn tray_create(a: &Value) -> R {
    let app = app();
    let rgba = B64.decode(s(a, "rgba")).map_err(|e| err("ETRAY", e))?;
    let icon = tauri::image::Image::new_owned(rgba, f(a, "w") as u32, f(a, "h") as u32);
    TrayIconBuilder::with_id("main")
        .icon(icon)
        .tooltip(s(a, "tip"))
        .show_menu_on_left_click(false)
        .on_menu_event(|_app, e| emit(json!({ "t": "tray", "k": "menu", "id": e.id.as_ref() })))
        .on_tray_icon_event(|_tray, e| {
            if let TrayIconEvent::DoubleClick { .. } = e {
                emit(json!({ "t": "tray", "k": "dblclick" }));
            }
        })
        .build(app)
        .map_err(|e| err("ETRAY", e))?;
    Ok(Value::Null)
}

// ---------- processes ----------
fn command(a: &Value) -> std::process::Command {
    let mut c = std::process::Command::new(s(a, "cmd"));
    c.args(strs(a, "args"));
    c.creation_flags(CREATE_NO_WINDOW);
    c
}

// ---------- the synchronous calls ----------
fn op(name: &str, a: &Value) -> R {
    let app = app();
    match name {
        "boot" => {
            let env: serde_json::Map<String, Value> = std::env::vars().map(|(k, v)| (k, json!(v))).collect();
            Ok(json!({
                "env": env,
                "argv": std::env::args().collect::<Vec<_>>(),
                "exe": std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_default(),
                "temp": std::env::temp_dir().display().to_string().trim_end_matches('\\'),
                "version": app.package_info().version.to_string(),
                "release": win::os_release(),
                "uptime": win::uptime_secs(),
            }))
        }
        // ---- fs ----
        "fs.read" => {
            let d = std::fs::read(s(a, "p")).map_err(ioerr)?;
            Ok(if s(a, "enc").is_empty() { json!({ "b": B64.encode(d) }) } else { json!({ "t": String::from_utf8_lossy(&d) }) })
        }
        "fs.write" => {
            use std::io::Write;
            let data = match a.get("b").and_then(|v| v.as_str()) {
                Some(b) => B64.decode(b).map_err(|e| err("EINVAL", e))?,
                None => s(a, "t").into_bytes(),
            };
            let mut file = std::fs::OpenOptions::new().create(true).write(true).append(b(a, "append")).truncate(!b(a, "append")).open(s(a, "p")).map_err(ioerr)?;
            file.write_all(&data).map_err(ioerr)?;
            Ok(Value::Null)
        }
        "fs.stat" => {
            let m = std::fs::metadata(s(a, "p")).map_err(ioerr)?;
            let mtime = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as f64).unwrap_or(0.0);
            Ok(json!({ "size": m.len(), "mtimeMs": mtime, "dir": m.is_dir() }))
        }
        "fs.mkdir" => std::fs::create_dir_all(s(a, "p")).map(|_| Value::Null).map_err(ioerr),
        "fs.rename" => std::fs::rename(s(a, "a"), s(a, "b")).map(|_| Value::Null).map_err(ioerr),
        "fs.copy" => std::fs::copy(s(a, "a"), s(a, "b")).map(|_| Value::Null).map_err(ioerr),
        "fs.unlink" => std::fs::remove_file(s(a, "p")).map(|_| Value::Null).map_err(ioerr),
        "fs.exists" => Ok(json!(std::path::Path::new(&s(a, "p")).exists())),
        "fs.readdir" => {
            let names: Vec<String> = std::fs::read_dir(s(a, "p")).map_err(ioerr)?.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().to_string()).collect();
            Ok(json!(names))
        }
        // ---- processes ----
        "proc.sync" => {
            let out = command(a).output().map_err(ioerr)?;
            if !out.status.success() {
                return Err(err("EEXIT", format!("exit code {:?}", out.status.code())));
            }
            Ok(json!(String::from_utf8_lossy(&out.stdout)))
        }
        "proc.start" => {
            let id = s(a, "id");
            let mut c = command(a);
            std::thread::spawn(move || {
                let r = c.output();
                emit(match r {
                    Ok(o) => json!({ "t": "proc", "id": id, "code": o.status.code(), "stdout": String::from_utf8_lossy(&o.stdout), "stderr": String::from_utf8_lossy(&o.stderr) }),
                    Err(e) => json!({ "t": "proc", "id": id, "err": e.to_string() }),
                });
            });
            Ok(Value::Null)
        }
        "proc.spawn" => {
            let mut c = std::process::Command::new(s(a, "cmd"));
            c.args(strs(a, "args")).creation_flags(DETACHED_PROCESS);
            c.spawn().map_err(ioerr)?;
            Ok(Value::Null)
        }
        // ---- crypto ----
        "hash" => {
            use sha2::Digest;
            let d = B64.decode(s(a, "b")).map_err(|e| err("EINVAL", e))?;
            let out = match s(a, "alg").as_str() {
                "sha256" => sha2::Sha256::digest(&d).to_vec(),
                "sha512" => sha2::Sha512::digest(&d).to_vec(),
                other => return Err(err("EINVAL", format!("hash {other} not supported"))),
            };
            Ok(json!(B64.encode(out)))
        }
        // ---- TeamSpeak's settings.db (friends) ----
        "sqlite.all" => {
            let db = rusqlite::Connection::open_with_flags(s(a, "p"), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(|e| err("ESQL", e))?;
            let mut st = db.prepare(&s(a, "sql")).map_err(|e| err("ESQL", e))?;
            let cols: Vec<String> = st.column_names().iter().map(|c| c.to_string()).collect();
            let rows = st
                .query_map([], |r| {
                    let mut o = serde_json::Map::new();
                    for (i, c) in cols.iter().enumerate() {
                        let v = match r.get_ref(i)? {
                            rusqlite::types::ValueRef::Null => Value::Null,
                            rusqlite::types::ValueRef::Integer(n) => json!(n),
                            rusqlite::types::ValueRef::Real(x) => json!(x),
                            rusqlite::types::ValueRef::Text(t) => json!(String::from_utf8_lossy(t)),
                            rusqlite::types::ValueRef::Blob(bl) => json!(String::from_utf8_lossy(bl)),
                        };
                        o.insert(c.clone(), v);
                    }
                    Ok(Value::Object(o))
                })
                .map_err(|e| err("ESQL", e))?
                .filter_map(|r| r.ok())
                .collect::<Vec<_>>();
            Ok(json!(rows))
        }
        // ---- desktop ----
        "clip.write" => {
            arboard::Clipboard::new().and_then(|mut c| c.set_text(s(a, "t"))).map_err(|e| err("ECLIP", e))?;
            Ok(Value::Null)
        }
        "notify" => {
            app.notification().builder().title(s(a, "title")).body(s(a, "body")).show().map_err(|e| err("ENOTIFY", e))?;
            Ok(Value::Null)
        }
        "shell.open" => Ok(json!(win::open_path(&s(a, "p")))),
        // ---- Electron's dialog.showOpenDialog, for a folder (Settings → Developer → Choose folder…) ----
        // Answers straight away and sends the choice back as a "dialog" event, so the backend isn't held up while
        // the dialog is open
        "dialog.folder" => {
            let id = s(a, "id");
            let mut d = rfd::AsyncFileDialog::new();
            let title = s(a, "title");
            if !title.is_empty() {
                d = d.set_title(title);
            }
            let dir = s(a, "dir");
            if !dir.is_empty() {
                d = d.set_directory(dir);
            }
            if let Ok(w) = window(&s(a, "win")) {
                d = d.set_parent(&w);
            }
            let picked = d.pick_folder();
            tauri::async_runtime::spawn(async move {
                let path = picked.await.map(|f| f.path().to_string_lossy().into_owned());
                emit(json!({ "t": "dialog", "id": id, "path": path }));
            });
            Ok(Value::Null)
        }
        "shell.lnk" => {
            // WScript.Shell writes the .lnk; the values go in as environment variables so nothing needs quoting
            let script = "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:TSO_LNK);$s.TargetPath=$env:TSO_TARGET;$s.Arguments=$env:TSO_ARGS;$s.WorkingDirectory=$env:TSO_CWD;$s.Description=$env:TSO_DESC;$s.Save()";
            let ok = std::process::Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", script])
                .env("TSO_LNK", s(a, "p"))
                .env("TSO_TARGET", s(a, "target"))
                .env("TSO_ARGS", s(a, "args"))
                .env("TSO_CWD", s(a, "cwd"))
                .env("TSO_DESC", s(a, "desc"))
                .creation_flags(CREATE_NO_WINDOW)
                .status()
                .map(|st| st.success())
                .unwrap_or(false);
            Ok(json!(ok))
        }
        "aumid" => {
            win::set_app_id(&s(a, "id"));
            Ok(Value::Null)
        }
        // ---- screen ----
        "screen.cursor" => {
            // Windows can't say where the pointer is while the PC is locked or an admin (UAC) prompt is up:
            // give the last known position then, as Electron does, rather than an error
            static LAST: Mutex<(f64, f64)> = Mutex::new((0.0, 0.0));
            let mut last = LAST.lock().unwrap();
            if let Ok(p) = app.cursor_position() {
                let sc = scale_at_px(p.x as i32, p.y as i32);
                *last = ((p.x / sc).round(), (p.y / sc).round());
            }
            Ok(json!({ "x": last.0, "y": last.1 }))
        }
        "screen.displays" => Ok(json!(monitors()
            .iter()
            .enumerate()
            .map(|(i, m)| json!({ "id": i, "bounds": dip_rect(m.px, m.scale), "workArea": dip_rect(m.work, m.scale), "scaleFactor": m.scale, "primary": m.primary }))
            .collect::<Vec<_>>())),
        // ---- windows / tray / hotkeys ----
        "win.create" => win_create(a),
        "win.do" => win_do(a),
        "tray.create" => tray_create(a),
        "tray.tip" => {
            if let Some(t) = app.tray_by_id("main") {
                let _ = t.set_tooltip(Some(s(a, "t")));
            }
            Ok(Value::Null)
        }
        "tray.menu" => tray_menu(a),
        "hk.reg" => {
            let accel = s(a, "accel");
            let id = accel.clone();
            match app.global_shortcut().on_shortcut(accel.as_str(), move |_app, _sc, ev| {
                if ev.state() == ShortcutState::Pressed {
                    emit(json!({ "t": "hk", "accel": id }));
                }
            }) {
                Ok(()) => Ok(json!(true)),
                Err(e) => Err(err("EHOTKEY", e)),
            }
        }
        "hk.clear" => {
            let _ = app.global_shortcut().unregister_all();
            Ok(Value::Null)
        }
        // ---- network (answers come as events) ----
        "tcp.open" => {
            net::tcp_open(a);
            Ok(Value::Null)
        }
        "tcp.write" | "ws.send" => {
            net::conn_write(a);
            Ok(Value::Null)
        }
        "tcp.close" => {
            net::conn_close(a, "tcp");
            Ok(Value::Null)
        }
        "ws.open" => {
            net::ws_open(a);
            Ok(Value::Null)
        }
        "ws.close" => {
            net::conn_close(a, "ws");
            Ok(Value::Null)
        }
        "http.start" => {
            net::http_start(a);
            Ok(Value::Null)
        }
        "task.abort" => {
            net::task_abort(a);
            Ok(Value::Null)
        }
        "dl.full" => {
            net::download_full(a);
            Ok(Value::Null)
        }
        // ---- app ----
        "app.exit" => {
            if b(a, "relaunch") {
                // Started a moment after this one has gone, so the single-instance check lets it through
                let exe = std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_default();
                let _ = std::process::Command::new("cmd")
                    .args(["/c", "ping -n 3 127.0.0.1 >nul & start \"\"", &exe])
                    .creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS)
                    .spawn();
            }
            let code = f(a, "code") as i32;
            let h = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(50));
                h.exit(code);
            });
            Ok(Value::Null)
        }
        _ => Err(err("ENOSYS", format!("unknown call {name}"))),
    }
}

fn handle(body: &[u8]) -> Vec<u8> {
    let req: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let name = s(&req, "op");
    let a = req.get("a").cloned().unwrap_or(Value::Null);
    let out = match op(&name, &a) {
        Ok(v) => json!({ "ok": true, "v": v }),
        Err((code, msg)) => json!({ "ok": false, "code": code, "msg": msg }),
    };
    serde_json::to_vec(&out).unwrap()
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|_app, argv, _cwd| {
            emit(json!({ "t": "app", "k": "second-instance", "argv": argv }));
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .register_asynchronous_uri_scheme_protocol("tso", |ctx, req, responder| {
            // Only the hidden backend page may use these calls: they read and write files, run programs and open
            // connections. The visible pages show text from other people (TeamSpeak names, in-game chat) and only
            // ever talk to the backend with events (shim/preload.js), so a request from one of them is refused.
            if ctx.webview_label() != "backend" {
                responder.respond(tauri::http::Response::builder().status(403).body(Vec::new()).unwrap());
                return;
            }
            let preflight = req.method() == "OPTIONS";
            let body = req.body().clone();
            std::thread::spawn(move || {
                let out = if preflight { Vec::new() } else { handle(&body) };
                let res = tauri::http::Response::builder()
                    .header("Access-Control-Allow-Origin", "*")
                    .header("Access-Control-Allow-Headers", "*")
                    .header("Access-Control-Allow-Methods", "POST, OPTIONS")
                    .header("Content-Type", "application/json")
                    .body(out)
                    .unwrap();
                responder.respond(res);
            });
        })
        .on_window_event(|w, ev| match ev {
            tauri::WindowEvent::CloseRequested { api, .. } if w.label() != "backend" => {
                api.prevent_close(); // main.js decides (overlays are only ever hidden)
                emit(json!({ "t": "win", "k": "close", "label": w.label() }));
            }
            tauri::WindowEvent::Destroyed => emit(json!({ "t": "win", "k": "closed", "label": w.label() })),
            _ => {}
        })
        .setup(|app| {
            let _ = APP.set(app.handle().clone());
            WebviewWindowBuilder::new(app, "backend", WebviewUrl::App("backend.html".into()))
                .additional_browser_args(&browser_args())
                .visible(false)
                .skip_taskbar(true)
                .focused(false)
                .title("TS3 Overlay")
                .inner_size(200.0, 100.0)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running TS3 Overlay");
}
