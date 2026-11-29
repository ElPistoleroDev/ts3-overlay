// Network for the background page, which can't do these itself: TeamSpeak's ClientQuery socket (Node's net),
// FiveM's DevTools WebSocket (it refuses browser pages' Origin), requests to the licence server (no CORS there)
// and update downloads. Everything reports back as events to the background page.
use crate::emit;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use sha2::{Digest, Sha512};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};

enum Out {
    Data(String),
    Close,
}

struct Conn {
    tx: UnboundedSender<Out>,
    task: tauri::async_runtime::JoinHandle<()>,
}

fn conns() -> &'static Mutex<HashMap<String, Conn>> {
    static C: OnceLock<Mutex<HashMap<String, Conn>>> = OnceLock::new();
    C.get_or_init(Default::default)
}

fn client() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().connect_timeout(Duration::from_secs(15)).build().unwrap())
}

fn s(a: &Value, k: &str) -> String {
    a.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string()
}

// ---------- TCP (Node net.Socket for ts3.js) ----------
pub fn tcp_open(a: &Value) {
    let id = s(a, "id");
    let host = s(a, "host");
    let port = a.get("port").and_then(|v| v.as_u64()).unwrap_or(25639) as u16;
    let (tx, mut rx) = unbounded_channel::<Out>();
    let id2 = id.clone();
    let task = tauri::async_runtime::spawn(async move {
        let ev = |k: &str, extra: Value| {
            let mut v = json!({ "t": "tcp", "id": id2, "k": k });
            if let (Some(o), Some(e)) = (v.as_object_mut(), extra.as_object()) {
                o.extend(e.clone());
            }
            emit(v);
        };
        let sock = match tokio::net::TcpStream::connect((host.as_str(), port)).await {
            Ok(s) => s,
            Err(e) => {
                let code = if e.kind() == std::io::ErrorKind::ConnectionRefused { "ECONNREFUSED" } else { "EIO" };
                ev("error", json!({ "code": code, "msg": e.to_string() }));
                ev("close", json!({}));
                return;
            }
        };
        ev("connect", json!({}));
        let (mut rd, mut wr) = sock.into_split();
        let writer = tauri::async_runtime::spawn(async move {
            while let Some(m) = rx.recv().await {
                match m {
                    Out::Data(d) => {
                        if wr.write_all(d.as_bytes()).await.is_err() {
                            break;
                        }
                    }
                    Out::Close => break,
                }
            }
            let _ = wr.shutdown().await;
        });
        // Only whole lines are passed on, so a character split across two reads can't be garbled
        let mut pending: Vec<u8> = Vec::new();
        let mut buf = vec![0u8; 16384];
        loop {
            match rd.read(&mut buf).await {
                Ok(0) => break,
                Ok(n) => {
                    pending.extend_from_slice(&buf[..n]);
                    if let Some(i) = pending.iter().rposition(|&b| b == b'\n') {
                        let chunk: Vec<u8> = pending.drain(..=i).collect();
                        ev("data", json!({ "d": String::from_utf8_lossy(&chunk) }));
                    }
                }
                Err(e) => {
                    ev("error", json!({ "code": "ECONNRESET", "msg": e.to_string() }));
                    break;
                }
            }
        }
        writer.abort();
        ev("close", json!({}));
    });
    conns().lock().unwrap().insert(id, Conn { tx, task });
}

pub fn conn_write(a: &Value) {
    if let Some(c) = conns().lock().unwrap().get(&s(a, "id")) {
        let _ = c.tx.send(Out::Data(s(a, "d")));
    }
}

// destroy(): stops it and reports 'close' (as Node does) unless it had already closed
pub fn conn_close(a: &Value, kind: &str) {
    let id = s(a, "id");
    if let Some(c) = conns().lock().unwrap().remove(&id) {
        let _ = c.tx.send(Out::Close);
        let finished = c.task.inner().is_finished();
        c.task.abort();
        if !finished {
            emit(json!({ "t": kind, "id": id, "k": "close" }));
        }
    }
}

// ---------- WebSocket (for chatwatch.js) ----------
pub fn ws_open(a: &Value) {
    let id = s(a, "id");
    let url = s(a, "url");
    let (tx, mut rx) = unbounded_channel::<Out>();
    let id2 = id.clone();
    let task = tauri::async_runtime::spawn(async move {
        let ev = |k: &str, d: Value| emit(json!({ "t": "ws", "id": id2, "k": k, "d": d }));
        let ws = match tokio_tungstenite::connect_async(url.as_str()).await {
            Ok((ws, _)) => ws,
            Err(e) => {
                ev("error", json!(e.to_string()));
                ev("close", Value::Null);
                return;
            }
        };
        ev("open", Value::Null);
        let (mut sink, mut stream) = ws.split();
        loop {
            tokio::select! {
                m = rx.recv() => match m {
                    Some(Out::Data(d)) => { if sink.send(tokio_tungstenite::tungstenite::Message::Text(d)).await.is_err() { break; } }
                    _ => { let _ = sink.close().await; break; }
                },
                m = stream.next() => match m {
                    Some(Ok(tokio_tungstenite::tungstenite::Message::Text(t))) => ev("message", json!(t)),
                    Some(Ok(tokio_tungstenite::tungstenite::Message::Close(_))) | None | Some(Err(_)) => break,
                    _ => {}
                }
            }
        }
        ev("close", Value::Null);
    });
    conns().lock().unwrap().insert(id, Conn { tx, task });
}

// ---------- fetch() ----------
fn tasks() -> &'static Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>> {
    static T: OnceLock<Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>>> = OnceLock::new();
    T.get_or_init(Default::default)
}

fn build(method: &str, url: &str, headers: &Value) -> reqwest::RequestBuilder {
    let m = reqwest::Method::from_bytes(method.as_bytes()).unwrap_or(reqwest::Method::GET);
    let mut rb = client().request(m, url);
    if let Some(h) = headers.as_object() {
        for (k, v) in h {
            if let Some(v) = v.as_str() {
                rb = rb.header(k.as_str(), v);
            }
        }
    }
    rb
}

pub fn http_start(a: &Value) {
    let id = s(a, "id");
    let url = s(a, "url");
    let method = a.get("method").and_then(|v| v.as_str()).unwrap_or("GET").to_string();
    let headers = a.get("headers").cloned().unwrap_or(json!({}));
    let body = a.get("body").and_then(|v| v.as_str()).map(|s| s.to_string());
    let id2 = id.clone();
    let task = tauri::async_runtime::spawn(async move {
        let mut rb = build(&method, &url, &headers);
        if let Some(b) = body {
            rb = rb.body(b);
        }
        match rb.send().await {
            Ok(res) => {
                let status = res.status().as_u16();
                let hdrs: serde_json::Map<String, Value> = res.headers().iter().map(|(k, v)| (k.to_string(), json!(v.to_str().unwrap_or("")))).collect();
                match res.bytes().await {
                    Ok(b) => emit(json!({ "t": "http", "id": id2, "k": "done", "status": status, "headers": hdrs, "b": B64.encode(&b) })),
                    Err(e) => emit(json!({ "t": "http", "id": id2, "k": "error", "msg": e.to_string() })),
                }
            }
            Err(e) => emit(json!({ "t": "http", "id": id2, "k": "error", "msg": e.to_string() })),
        }
        tasks().lock().unwrap().remove(&id2);
    });
    tasks().lock().unwrap().insert(id, task);
}

pub fn task_abort(a: &Value) {
    if let Some(t) = tasks().lock().unwrap().remove(&s(a, "id")) {
        t.abort();
    }
}

// ---------- Full update download, like download.js's downloadFull: resumable, stall timeout, sha512 checked ----------
pub fn download_full(a: &Value) {
    let id = s(a, "id");
    let url = s(a, "url");
    let dest = s(a, "dest");
    let headers = a.get("headers").cloned().unwrap_or(json!({}));
    let size = a.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
    let want = s(a, "sha512");
    let stall = Duration::from_millis(a.get("stallMs").and_then(|v| v.as_u64()).unwrap_or(20000));
    let id2 = id.clone();
    let task = tauri::async_runtime::spawn(async move {
        let ev = |k: &str, extra: Value| {
            let mut v = json!({ "t": "dl", "id": id2, "k": k });
            if let (Some(o), Some(e)) = (v.as_object_mut(), extra.as_object()) {
                o.extend(e.clone());
            }
            emit(v);
        };
        let _ = std::fs::remove_file(&dest);
        let mut have: u64 = 0;
        let mut tries = 0;
        let mut last_progress = Instant::now();
        while size == 0 || have < size {
            tries += 1;
            if tries > 6 {
                ev("log", json!({ "m": "full download: gave up after 6 tries" }));
                return ev("done", json!({ "ok": false }));
            }
            let mut rb = build("GET", &url, &headers);
            if have > 0 {
                rb = rb.header("Range", format!("bytes={have}-"));
            }
            let attempt = async {
                let res = rb.send().await.map_err(|e| e.to_string())?;
                let st = res.status().as_u16();
                if st != 200 && st != 206 {
                    return Err(format!("HTTP {st}"));
                }
                if have > 0 && st == 200 {
                    have = 0; // the whole file came back instead of the rest
                }
                let mut f = std::fs::OpenOptions::new().create(true).write(true).append(have > 0).truncate(have == 0).open(&dest).map_err(|e| e.to_string())?;
                let mut stream = res.bytes_stream();
                loop {
                    let next = tokio::time::timeout(stall, stream.next()).await.map_err(|_| "stalled".to_string())?;
                    match next {
                        Some(Ok(chunk)) => {
                            use std::io::Write;
                            f.write_all(&chunk).map_err(|e| e.to_string())?;
                            have += chunk.len() as u64;
                            if last_progress.elapsed() > Duration::from_millis(200) || (size > 0 && have >= size) {
                                last_progress = Instant::now();
                                ev("progress", json!({ "done": have, "total": size }));
                            }
                        }
                        Some(Err(e)) => return Err(e.to_string()),
                        None => break,
                    }
                }
                Ok::<(), String>(())
            };
            let result = attempt.await;
            match result {
                Ok(()) => {
                    if size == 0 {
                        break;
                    }
                }
                Err(e) => {
                    ev("log", json!({ "m": format!("full download try {tries} stopped at {have} bytes ({e}), resuming") }));
                    ev("retry", json!({}));
                    tokio::time::sleep(Duration::from_secs(2)).await;
                }
            }
        }
        let ok = std::fs::read(&dest).map(|d| B64.encode(Sha512::digest(&d)) == want).unwrap_or(false);
        if !ok {
            ev("log", json!({ "m": "full download failed the sha512 check" }));
            let _ = std::fs::remove_file(&dest);
        }
        ev("done", json!({ "ok": ok }));
    });
    tasks().lock().unwrap().insert(id, task);
}
