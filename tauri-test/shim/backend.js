// What main.js, ts3.js, chatwatch.js and download.js get from require(): Electron and the bits of
// Node they use, done over the Rust side (src-tauri/src/main.rs). Those files run unchanged on top of this.
/* global __tsoModules */
(() => {
  // ---------- calls to Rust ----------
  // Synchronous (a blocking request), because main.js uses Node's synchronous calls (fs.readFileSync...)
  function call(op, a = {}) {
    const x = new XMLHttpRequest();
    x.open('POST', 'http://tso.localhost/op', false);
    x.setRequestHeader('Content-Type', 'text/plain');
    x.send(JSON.stringify({ op, a }));
    const r = JSON.parse(x.responseText);
    if (!r.ok) throw Object.assign(new Error(r.msg), { code: r.code });
    return r.v;
  }
  let uid = 0;
  const nextId = () => `j${++uid}`;

  // Events from Rust, by kind
  const evHandlers = {};
  const onEv = (t, fn) => { (evHandlers[t] ||= []).push(fn); };
  // Tauri's listen() can fail while its own scripts are still starting up: keep trying. main.js only starts
  // once every listener is in place (see __tsoStart).
  const listening = [];
  const listenSure = (name, cb) => listening.push(new Promise((resolve) => {
    let done = false;
    const attempt = () => {
      let settled = false;
      const retry = () => { if (!settled && !done) { settled = true; setTimeout(attempt, 20); } };
      window.__TAURI__.event.listen(name, cb).then((unlisten) => {
        if (done) return unlisten(); // a slow earlier try: one listener is enough
        done = true;
        resolve();
      }, retry);
      setTimeout(retry, 2000);
    };
    attempt();
  }));
  listenSure('tso-ev', (e) => {
    for (const fn of evHandlers[e.payload.t] || []) {
      try { fn(e.payload); } catch (err) { setTimeout(() => { throw err; }); }
    }
  });

  // ---------- tiny EventEmitter ----------
  class EventEmitter {
    constructor() { this._ev = {}; }
    on(n, fn) { (this._ev[n] ||= []).push(fn); return this; }
    addListener(n, fn) { return this.on(n, fn); }
    once(n, fn) { const w = (...a) => { this.off(n, w); fn(...a); }; w.fn = fn; return this.on(n, w); }
    off(n, fn) { this._ev[n] = (this._ev[n] || []).filter((f) => f !== fn && f.fn !== fn); return this; }
    removeListener(n, fn) { return this.off(n, fn); }
    removeAllListeners(n) { if (n) delete this._ev[n]; else this._ev = {}; return this; }
    listenerCount(n) { return (this._ev[n] || []).length; }
    emit(n, ...a) {
      const l = this._ev[n];
      if (!l || !l.length) {
        if (n === 'error') console.error(a[0]);
        return false;
      }
      for (const fn of [...l]) fn.apply(this, a);
      return true;
    }
  }

  // ---------- Buffer (what these files use of it) ----------
  const te = new TextEncoder();
  const td = new TextDecoder();
  const toB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const fromB64 = (s) => { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
  class Buffer extends Uint8Array {
    static from(v, enc) {
      if (typeof v === 'string') {
        const u = enc === 'base64' ? fromB64(v) : enc === 'hex' ? new Uint8Array((v.match(/../g) || []).map((h) => parseInt(h, 16))) : te.encode(v);
        return Buffer._wrap(u);
      }
      if (v instanceof ArrayBuffer) return Buffer._wrap(new Uint8Array(v));
      return Buffer._wrap(Uint8Array.from(v));
    }
    static _wrap(u) { const b = new Buffer(u.length); b.set(u); return b; }
    static alloc(n, fill = 0) { const b = new Buffer(n); if (fill) b.fill(fill); return b; }
    static isBuffer(v) { return v instanceof Buffer; }
    static concat(list) { const n = list.reduce((s, b) => s + b.length, 0); const out = new Buffer(n); let o = 0; for (const b of list) { out.set(b, o); o += b.length; } return out; }
    static byteLength(s) { return te.encode(String(s)).length; }
    toString(enc = 'utf8') {
      if (enc === 'base64') return toB64(this);
      if (enc === 'hex') return [...this].map((x) => x.toString(16).padStart(2, '0')).join('');
      return td.decode(this);
    }
    slice(a, b) { return Buffer._wrap(this.subarray(a, b)); }
  }
  const bytesOf = (d) => (typeof d === 'string' ? te.encode(d) : d instanceof Uint8Array ? d : te.encode(String(d)));

  // ---------- boot info ----------
  const boot = call('boot');
  const env = boot.env;
  const upper = Object.fromEntries(Object.entries(env).map(([k, v]) => [k.toUpperCase(), v]));
  const processEnv = new Proxy(env, { get: (o, k) => (typeof k === 'string' ? upper[k.toUpperCase()] : undefined) });

  // ---------- path (Windows) ----------
  const norm = (p) => {
    const parts = [];
    const lead = /^[a-zA-Z]:/.test(p) ? p.slice(0, 2) : '';
    for (const seg of p.slice(lead.length).split(/[\\/]+/)) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop(); else parts.push(seg);
    }
    const abs = /^([a-zA-Z]:)?[\\/]/.test(p);
    return lead + (abs ? '\\' : '') + parts.join('\\');
  };
  const path = {
    sep: '\\',
    join: (...p) => norm(p.filter((x) => x !== '').join('\\')),
    resolve: (...p) => norm(p.reduce((acc, x) => (/^([a-zA-Z]:)?[\\/]/.test(x) ? x : `${acc}\\${x}`), '')),
    dirname: (p) => { const n = norm(p); const i = n.lastIndexOf('\\'); return i <= 2 && /^[a-zA-Z]:/.test(n) ? n.slice(0, 3) : i === -1 ? '.' : n.slice(0, i); },
    basename: (p, ext) => { const b = norm(p).split('\\').pop(); return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b; },
    extname: (p) => { const b = norm(p).split('\\').pop(); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; },
  };
  path.win32 = path;

  // The app's own files (changelog.json, the pages) come with the app, not from disk
  const APP_DIR = 'A:\\tso-app';
  const appFile = (p) => (norm(p).toLowerCase().startsWith(APP_DIR.toLowerCase()) ? norm(p).slice(APP_DIR.length + 1).replace(/\\/g, '/') : null);
  function readAppFile(rel) {
    const x = new XMLHttpRequest();
    x.open('GET', `/${rel}`, false);
    x.send();
    if (x.status !== 200) throw Object.assign(new Error(`ENOENT: no such file, open '${rel}'`), { code: 'ENOENT' });
    return x.responseText;
  }

  // ---------- fs ----------
  const fsErr = (fn) => (...a) => {
    try { return fn(...a); } catch (e) { throw Object.assign(new Error(`${e.code || 'EIO'}: ${e.message}`), { code: e.code || 'EIO' }); }
  };
  const encOf = (o) => (typeof o === 'string' ? o : o?.encoding);
  const writeArgs = (p, d, append) => (typeof d === 'string' ? { p, t: d, append } : { p, b: toB64(bytesOf(d)), append });
  const later = (fn, cb) => setTimeout(() => { let e = null; try { fn(); } catch (x) { e = x; } cb?.(e); }, 0);
  const fs = {
    readFileSync: fsErr((p, o) => {
      const rel = appFile(p);
      if (rel) { const t = readAppFile(rel); return encOf(o) ? t : Buffer.from(t); }
      const r = call('fs.read', { p, enc: encOf(o) || '' });
      return r.t !== undefined ? r.t : Buffer._wrap(fromB64(r.b));
    }),
    writeFileSync: fsErr((p, d) => call('fs.write', writeArgs(p, d, false))),
    appendFileSync: fsErr((p, d) => call('fs.write', writeArgs(p, d, true))),
    writeFile: (p, d, o, cb) => later(() => fs.writeFileSync(p, d), typeof o === 'function' ? o : cb),
    appendFile: (p, d, o, cb) => later(() => fs.appendFileSync(p, d), typeof o === 'function' ? o : cb),
    statSync: fsErr((p) => { const s = call('fs.stat', { p }); return { size: s.size, mtimeMs: s.mtimeMs, mtime: new Date(s.mtimeMs), isDirectory: () => s.dir, isFile: () => !s.dir }; }),
    existsSync: (p) => { try { return appFile(p) ? true : call('fs.exists', { p }); } catch { return false; } },
    mkdirSync: fsErr((p) => call('fs.mkdir', { p })),
    renameSync: fsErr((a, b) => call('fs.rename', { a, b })),
    copyFileSync: fsErr((a, b) => call('fs.copy', { a, b })),
    unlinkSync: fsErr((p) => call('fs.unlink', { p })),
    readdirSync: fsErr((p) => call('fs.readdir', { p })),
  };

  // ---------- os ----------
  const os = {
    hostname: () => env.COMPUTERNAME || upper.COMPUTERNAME || '',
    userInfo: () => ({ username: upper.USERNAME || '' }),
    release: () => boot.release,
    uptime: () => boot.uptime + (Date.now() - bootAt) / 1000,
    platform: () => 'win32',
    homedir: () => upper.USERPROFILE,
    tmpdir: () => boot.temp,
    EOL: '\r\n',
  };
  const bootAt = Date.now();

  // ---------- crypto ----------
  const crypto = {
    createHash(alg) {
      const parts = [];
      const h = {
        update(d) { parts.push(bytesOf(d)); return h; },
        digest(enc) {
          const out = Buffer._wrap(fromB64(call('hash', { alg, b: toB64(Buffer.concat(parts)) })));
          return enc ? out.toString(enc) : out;
        },
      };
      return h;
    },
    randomBytes(n) { const b = new Buffer(n); globalThis.crypto.getRandomValues(b); return b; },
  };

  // ---------- child_process ----------
  const procWaiting = new Map();
  onEv('proc', (e) => { const cb = procWaiting.get(e.id); procWaiting.delete(e.id); cb?.(e); });
  const child_process = {
    execFile(cmd, args, opts, cb) {
      if (typeof opts === 'function') cb = opts;
      const id = nextId();
      procWaiting.set(id, (e) => {
        if (e.err) return cb?.(Object.assign(new Error(e.err), { code: 'ENOENT' }), '', '');
        cb?.(e.code === 0 ? null : Object.assign(new Error(`exit code ${e.code}`), { code: e.code }), e.stdout, e.stderr);
      });
      call('proc.start', { id, cmd, args: args || [] });
    },
    execFileSync: (cmd, args) => call('proc.sync', { cmd, args: args || [] }),
    spawn(cmd, args) {
      call('proc.spawn', { cmd, args: args || [] });
      return { unref() {}, on() { return this; } };
    },
  };

  // ---------- net (ts3.js) ----------
  const sockets = new Map();
  onEv('tcp', (e) => {
    const s = sockets.get(e.id);
    if (!s) return;
    if (e.k === 'connect') s.emit('connect');
    else if (e.k === 'data') s.emit('data', e.d);
    else if (e.k === 'error') s.emit('error', Object.assign(new Error(e.msg), { code: e.code }));
    else if (e.k === 'close') { sockets.delete(e.id); s.destroyed = true; s.emit('close', false); }
  });
  class Socket extends EventEmitter {
    constructor(id) { super(); this.id = id; this.destroyed = false; }
    setEncoding() { return this; }
    setKeepAlive() { return this; }
    setNoDelay() { return this; }
    write(d) { if (!this.destroyed) call('tcp.write', { id: this.id, d: String(d) }); return true; }
    end() { this.destroy(); }
    destroy() { if (this.destroyed) return; this.destroyed = true; call('tcp.close', { id: this.id }); }
  }
  // 'error' with no listener must not throw from the event handler
  Socket.prototype.emit = function (n, ...a) { if (n === 'error' && !this.listenerCount('error')) return false; return EventEmitter.prototype.emit.call(this, n, ...a); };
  const net = {
    createConnection({ host, port }) {
      const s = new Socket(nextId());
      sockets.set(s.id, s);
      call('tcp.open', { id: s.id, host: host || '127.0.0.1', port: Number(port) });
      return s;
    },
  };
  net.connect = net.createConnection;

  // ---------- fetch / AbortSignal.timeout (GitHub updates, FiveM's DevTools list) ----------
  const fetches = new Map();
  onEv('http', (e) => { const f = fetches.get(e.id); fetches.delete(e.id); f?.(e); });
  class Headers {
    constructor(h) { this.h = Object.fromEntries(Object.entries(h || {}).map(([k, v]) => [k.toLowerCase(), v])); }
    get(k) { return this.h[String(k).toLowerCase()] ?? null; }
    has(k) { return String(k).toLowerCase() in this.h; }
  }
  function nodeFetch(url, opts = {}) {
    return new Promise((resolve, reject) => {
      const id = nextId();
      const signal = opts.signal;
      const abortErr = () => Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
      if (signal?.aborted) return reject(abortErr());
      const onAbort = () => { if (fetches.delete(id)) { call('task.abort', { id }); reject(abortErr()); } };
      signal?.addEventListener('abort', onAbort, { once: true });
      fetches.set(id, (e) => {
        signal?.removeEventListener('abort', onAbort);
        if (e.k === 'error') return reject(new TypeError(`fetch failed: ${e.msg}`));
        const bytes = fromB64(e.b);
        const text = () => td.decode(bytes);
        resolve({
          status: e.status, ok: e.status >= 200 && e.status < 300, headers: new Headers(e.headers), url,
          text: async () => text(),
          json: async () => JSON.parse(text()),
          arrayBuffer: async () => bytes.buffer,
          body: { async *[Symbol.asyncIterator]() { yield Buffer._wrap(bytes); } },
        });
      });
      const headers = opts.headers instanceof Headers ? opts.headers.h : opts.headers || {};
      call('http.start', { id, url: String(url), method: opts.method || 'GET', headers, body: opts.body == null ? undefined : String(opts.body) });
    });
  }

  // ---------- WebSocket (chatwatch.js: FiveM's DevTools) ----------
  const wsById = new Map();
  onEv('ws', (e) => {
    const w = wsById.get(e.id);
    if (!w) return;
    if (e.k === 'open') { w.readyState = 1; w.onopen?.({}); }
    else if (e.k === 'message') w.onmessage?.({ data: e.d });
    else if (e.k === 'error') w.onerror?.({ message: e.d });
    else if (e.k === 'close') { w.readyState = 3; wsById.delete(e.id); w.onclose?.({}); }
  });
  class NodeWebSocket {
    constructor(url) { this.id = nextId(); this.url = url; this.readyState = 0; wsById.set(this.id, this); call('ws.open', { id: this.id, url: String(url) }); }
    send(d) { call('ws.send', { id: this.id, d: String(d) }); }
    close() { if (this.readyState >= 2) return; this.readyState = 2; call('ws.close', { id: this.id }); }
  }

  // ---------- electron ----------
  const ipcMain = new EventEmitter();
  const handlers = new Map();
  ipcMain.handle = (ch, fn) => handlers.set(ch, fn);
  ipcMain.removeHandler = (ch) => handlers.delete(ch);

  const windows = new Map(); // label -> BrowserWindow
  let winSeq = 0;
  const toPage = (label, ch, data, replyTo) => window.__TAURI__.event.emitTo(label, 'tso', { ch, data, replyTo });

  class WebContents extends EventEmitter {
    constructor(win) { super(); this.win = win; this.url = ''; }
    send(ch, data) { if (!this.win.destroyed) toPage(this.win.label, ch, data); }
    setZoomFactor(f) { this.win._zoom = f; this.win._do('zoom', { f }); }
    getZoomFactor() { return this.win._zoom || 1; }
    reload() { this.win._do('reload'); }
    getURL() { return this.url; }
    isDestroyed() { return this.win.destroyed; }
    openDevTools() {}
  }

  class BrowserWindow extends EventEmitter {
    constructor(o = {}) {
      super();
      this.label = `w${++winSeq}`;
      this.destroyed = false;
      this.webContents = new WebContents(this);
      this._opacity = 1;
      // Overlays: frameless, transparent and not focusable, shown without taking the keyboard
      this.overlay = !!(o.transparent && o.frame === false);
      this._create = {
        label: this.label, overlay: this.overlay, title: o.title || 'TS3 Overlay',
        x: o.x, y: o.y, width: o.width || 800, height: o.height || 600, minWidth: o.minWidth, minHeight: o.minHeight,
        frame: o.frame !== false, transparent: !!o.transparent, resizable: o.resizable !== false,
        skipTaskbar: !!o.skipTaskbar, alwaysOnTop: !!o.alwaysOnTop, focusable: o.focusable !== false,
        show: false, bg: o.backgroundColor,
      };
      this._wantShow = o.show !== false;
      windows.set(this.label, this);
    }
    static fromWebContents(wc) { return wc?.win && !wc.win.destroyed ? wc.win : null; }
    static getAllWindows() { return [...windows.values()].filter((w) => !w.destroyed); }
    // Calls made before loadFile (when the window is actually created) are done right after it
    _do(m, a = {}) {
      if (this.destroyed) return undefined;
      if (!this.created) {
        if (!['isVisible', 'isFocused', 'getBounds'].includes(m)) (this._pending ||= []).push([m, a]);
        return m === 'getBounds' ? { x: this._create.x ?? 0, y: this._create.y ?? 0, width: this._create.width, height: this._create.height } : undefined;
      }
      try { return call('win.do', { label: this.label, m, ...a }); } catch (e) { if (!this.destroyed) console.warn(m, e.message); return undefined; }
    }
    loadFile(file) {
      this.webContents.url = file;
      if (!this.created) {
        call('win.create', { ...this._create, url: file, show: false });
        this.created = true;
        for (const [m, a] of (this._pending || []).splice(0)) this._do(m, a);
      } else {
        call('win.do', { label: this.label, m: 'reload' });
      }
      return Promise.resolve();
    }
    loadURL(u) { return this.loadFile(u); }
    isDestroyed() { return this.destroyed; }
    show() { this._do('show'); }
    showInactive() { this._do('showInactive'); }
    hide() { this._do('hide'); }
    isVisible() { return !!this._do('isVisible'); }
    focus() { this._do('focus'); }
    blur() { this._do('blur'); }
    isFocused() { return !!this._do('isFocused'); }
    close() { this._do('close'); }
    destroy() { this._do('destroy'); }
    setPosition(x, y) { this._do('setPosition', { x: Math.round(x), y: Math.round(y) }); }
    getPosition() { const b = this.getBounds(); return [b.x, b.y]; }
    getBounds() { return this._do('getBounds') || { x: 0, y: 0, width: 0, height: 0 }; }
    setSize(w, h) { this._do('setSize', { w, h }); }
    getSize() { const b = this.getBounds(); return [b.width, b.height]; }
    setResizable(on) { this._do('resizable', { on }); }
    setIgnoreMouseEvents(on) { this._do('ignoreMouse', { on: !!on }); }
    setFocusable(on) { this._do('focusable', { on: !!on }); }
    setSkipTaskbar(on) { this._do('skipTaskbar', { on: !!on }); }
    setAlwaysOnTop(on) { this._do('alwaysOnTop', { on: !!on }); }
    setOpacity(o) { this._opacity = o; toPage(this.label, '__opacity', o); }
    getOpacity() { return this._opacity; }
    setTitle(t) { this._do('title', { t }); }
    setMenuBarVisibility() {}
    removeMenu() {}
  }

  // Messages from the pages
  listenSure('tso-ipc', async (e) => {
    const { label, ch, args = [], id } = e.payload;
    const win = windows.get(label);
    if (!win || win.destroyed) return;
    const ev = { sender: win.webContents, reply: (c, d) => win.webContents.send(c, d) };
    if (ch === '__loaded') {
      if (win._opacity !== 1) toPage(label, '__opacity', win._opacity);
      const first = !win._loadedOnce;
      win._loadedOnce = true;
      win.webContents.emit('did-finish-load', ev);
      if (first) {
        win.emit('ready-to-show');
        if (win._wantShow && !win.overlay) win.show();
      }
      return;
    }
    if (id) {
      const h = handlers.get(ch);
      let result;
      try { result = h ? await h(ev, ...args) : undefined; } catch (err) { console.error(err); result = undefined; }
      toPage(label, ch, result, id);
      return;
    }
    ipcMain.emit(ch, ev, ...args);
  });

  onEv('win', (e) => {
    const w = windows.get(e.label);
    if (!w) return;
    if (e.k === 'close') {
      let prevented = false;
      const ev = { preventDefault: () => { prevented = true; } };
      w.emit('close', ev);
      if (!prevented) w.destroy();
    } else if (e.k === 'closed') {
      w.destroyed = true;
      windows.delete(e.label);
      w.emit('closed');
    }
  });

  // ---- app ----
  const app = new EventEmitter();
  const paths = {
    // TSO_APPDATA: testing only, so a test run uses a copy of the settings rather than the real ones
    appData: upper.TSO_APPDATA || upper.APPDATA,
    temp: boot.temp,
    home: upper.USERPROFILE,
    exe: boot.exe,
    userData: path.join(upper.APPDATA, 'TS3 Overlay'),
  };
  let quitting = false;
  let relaunching = false;
  Object.assign(app, {
    isPackaged: !/\\target\\debug\\/i.test(boot.exe),
    getVersion: () => boot.version,
    getName: () => 'TS3 Overlay',
    getPath: (n) => paths[n],
    setPath: (n, p) => { paths[n] = p; },
    getAppPath: () => APP_DIR,
    setAppUserModelId: (id) => { try { call('aumid', { id }); } catch {} },
    disableHardwareAcceleration() {},
    commandLine: { appendSwitch() {}, hasSwitch: () => false },
    requestSingleInstanceLock: () => true, // (the Rust side makes sure only one runs)
    whenReady: () => Promise.resolve(),
    isReady: () => true,
    getLoginItemSettings: () => ({ openAtLogin: false, launchItems: [] }),
    setLoginItemSettings() {},
    relaunch() { relaunching = true; },
    exit(code = 0) { call('app.exit', { code, relaunch: relaunching }); },
    quit() {
      if (quitting) return;
      const ev = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      app.emit('before-quit', ev);
      if (ev.defaultPrevented) return;
      quitting = true;
      app.emit('will-quit', { preventDefault() {} });
      app.exit(0);
    },
  });
  onEv('app', (e) => { if (e.k === 'second-instance') app.emit('second-instance', {}, e.argv || [], ''); });

  // ---- screen ----
  const screen = new EventEmitter();
  // Screen info never throws (Electron's doesn't): if Windows won't answer for a moment, the last answer is used
  let lastDisplays_ = [{ id: 0, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1, primary: true }];
  let lastCursor = { x: 0, y: 0 };
  const displays = () => { try { const d = call('screen.displays'); if (d.length) lastDisplays_ = d; } catch {} return lastDisplays_; };
  screen.getAllDisplays = displays;
  screen.getPrimaryDisplay = () => { const d = displays(); return d.find((x) => x.primary) || d[0]; };
  screen.getCursorScreenPoint = () => { try { lastCursor = call('screen.cursor'); } catch {} return lastCursor; };
  screen.getDisplayNearestPoint = (p) => { const d = displays(); return d.find((x) => p.x >= x.bounds.x && p.x < x.bounds.x + x.bounds.width && p.y >= x.bounds.y && p.y < x.bounds.y + x.bounds.height) || d[0]; };
  let lastDisplays = '';
  setInterval(() => {
    let now = '';
    try { now = JSON.stringify(displays()); } catch { return; }
    if (lastDisplays && now !== lastDisplays) screen.emit('display-metrics-changed');
    lastDisplays = now;
  }, 3000);

  // ---- tray / menu / nativeImage ----
  const nativeImage = {
    createFromBitmap(buf, { width, height }) {
      const rgba = new Uint8Array(buf.length);
      for (let i = 0; i < buf.length; i += 4) { rgba[i] = buf[i + 2]; rgba[i + 1] = buf[i + 1]; rgba[i + 2] = buf[i]; rgba[i + 3] = buf[i + 3]; }
      return { rgba, width, height };
    },
  };
  const Menu = { buildFromTemplate: (items) => ({ items }) };
  let trayClicks = new Map();
  class Tray extends EventEmitter {
    constructor(img) {
      super();
      this.tip = 'TS3 Overlay';
      this.lastMenu = '';
      call('tray.create', { rgba: toB64(img.rgba), w: img.width, h: img.height, tip: this.tip });
      tray = this;
    }
    setToolTip(t) { if (t !== this.tip) { this.tip = t; call('tray.tip', { t }); } }
    setContextMenu(menu) {
      const clicks = new Map();
      const items = menu.items.map((it, i) => {
        const id = `m${i}`;
        if (it.click) clicks.set(id, it);
        return { id, type: it.type || 'normal', label: it.label || '', enabled: it.enabled !== false, checked: !!it.checked };
      });
      trayClicks = clicks;
      const key = JSON.stringify(items);
      if (key === this.lastMenu) return; // rebuilt very often by main.js; only send real changes
      this.lastMenu = key;
      call('tray.menu', { items });
    }
    destroy() {}
  }
  let tray = null;
  onEv('tray', (e) => {
    if (e.k === 'menu') { const it = trayClicks.get(e.id); it?.click?.(it, null, {}); }
    else if (e.k === 'dblclick') tray?.emit('double-click');
  });

  // ---- globalShortcut ----
  const hotkeys = new Map(); // accelerator -> fn
  onEv('hk', (e) => hotkeys.get(e.accel)?.());
  const globalShortcut = {
    register(accel, fn) {
      if (hotkeys.has(accel)) return false;
      try { call('hk.reg', { accel }); } catch (e) { if (e.code === 'EHOTKEY' && /parse|invalid|unknown|unsupported|recogni/i.test(e.message)) throw e; return false; }
      hotkeys.set(accel, fn);
      return true;
    },
    unregisterAll() { hotkeys.clear(); call('hk.clear'); },
    isRegistered: (a) => hotkeys.has(a),
  };

  // ---- shell / clipboard / Notification / safeStorage ----
  const shell = {
    openPath: (p) => { call('shell.open', { p }); return Promise.resolve(''); },
    openExternal: (u) => { call('shell.open', { p: u }); return Promise.resolve(); },
    writeShortcutLink: (p, _mode, o = {}) => call('shell.lnk', { p, target: o.target || '', args: o.args || '', cwd: o.cwd || '', desc: o.description || '' }),
  };
  const clipboard = { writeText: (t) => call('clip.write', { t: String(t) }) };
  class Notification {
    constructor(o) { this.o = o; }
    show() { call('notify', { title: this.o.title || '', body: this.o.body || '' }); }
    close() {}
    static isSupported() { return true; }
  }
  // Only what main.js uses: choosing a folder (Settings → Developer → Choose folder…). The choice comes back as an event.
  const dialogWaits = new Map();
  onEv('dialog', (e) => {
    const done = dialogWaits.get(e.id);
    dialogWaits.delete(e.id);
    done?.(e.path || null);
  });
  const dialog = {
    showOpenDialog(win, opts) {
      if (!(win instanceof BrowserWindow)) [win, opts] = [null, win];
      if (!opts?.properties?.includes('openDirectory')) return Promise.reject(new Error('showOpenDialog: only folders are supported here'));
      const id = nextId();
      return new Promise((resolve) => {
        dialogWaits.set(id, (p) => resolve({ canceled: !p, filePaths: p ? [p] : [] }));
        call('dialog.folder', { id, title: opts.title || '', dir: opts.defaultPath || '', win: win && !win.destroyed ? win.label : '' });
      });
    },
  };
  const electron = { app, BrowserWindow, Tray, Menu, ipcMain, globalShortcut, nativeImage, screen, shell, clipboard, Notification, dialog };

  // ---------- electron-updater (only used to check: same rules as its generic provider) ----------
  function cmpSemver(a, b) {
    const p = (v) => { const [m, pre] = String(v).replace(/^v/, '').split('-'); return { n: m.split('.').map(Number), pre }; };
    const x = p(a), y = p(b);
    for (let i = 0; i < 3; i++) if ((x.n[i] || 0) !== (y.n[i] || 0)) return (x.n[i] || 0) - (y.n[i] || 0);
    if (x.pre === y.pre) return 0;
    if (!x.pre) return 1;
    if (!y.pre) return -1;
    const xs = x.pre.split('.'), ys = y.pre.split('.');
    for (let i = 0; i < Math.max(xs.length, ys.length); i++) {
      if (xs[i] === undefined) return -1;
      if (ys[i] === undefined) return 1;
      const xn = /^\d+$/.test(xs[i]), yn = /^\d+$/.test(ys[i]);
      if (xn && yn && Number(xs[i]) !== Number(ys[i])) return Number(xs[i]) - Number(ys[i]);
      if (xs[i] !== ys[i]) return xn ? -1 : yn ? 1 : xs[i] < ys[i] ? -1 : 1;
    }
    return 0;
  }
  // latest.yml as electron-builder writes it
  function parseYml(text) {
    const out = { files: [] };
    let file = null;
    for (const raw of text.split(/\r?\n/)) {
      const m = raw.match(/^(\s*)(-\s+)?([A-Za-z0-9_]+):\s*(.*)$/);
      if (!m) continue;
      const [, indent, dash, key, rawVal] = m;
      const val = rawVal.replace(/^['"]|['"]$/g, '');
      if (dash) { file = {}; out.files.push(file); }
      if (indent.length || dash) { if (file) file[key] = key === 'size' ? Number(val) : val; }
      else if (key !== 'files') { out[key] = val; file = null; }
    }
    return out;
  }
﻿  // GitHub Releases, as electron-updater's github provider does it: setFeedURL({ provider: 'github', owner, repo }).
  // The newest release (pre-releases too when allowPrerelease, i.e. "Get beta updates") that carries a latest.yml
  // (version, installer name, size, sha512); info.baseUrl is where that release's files download from.
  const autoUpdater = Object.assign(new EventEmitter(), {
    autoDownload: true, autoInstallOnAppQuit: true, allowPrerelease: false, allowDowngrade: false, requestHeaders: {}, logger: null, feed: null,
    setFeedURL(o) { this.feed = o; },
    async checkForUpdates() {
      const log = this.logger || { info() {}, error() {} };
      this.emit('checking-for-update');
      try {
        if (!this.feed?.owner || !this.feed?.repo) throw new Error('no update feed set');
        const headers = { 'User-Agent': 'TS3-Overlay', Accept: 'application/vnd.github+json', ...this.requestHeaders };
        const res = await nodeFetch(`https://api.github.com/repos/${this.feed.owner}/${this.feed.repo}/releases?per_page=30`, { headers, signal: AbortSignal.timeout(30000) });
        if (res.status !== 200) throw new Error(`GitHub releases: HTTP ${res.status}`);
        const releases = JSON.parse(await res.text())
          .filter((r) => !r.draft && (this.allowPrerelease || !r.prerelease) && (r.assets || []).some((a) => a.name === 'latest.yml'))
          .sort((a, b) => cmpSemver(b.tag_name, a.tag_name));
        const rel = releases[0];
        if (!rel) throw new Error('no release with a latest.yml');
        const yml = await nodeFetch(rel.assets.find((a) => a.name === 'latest.yml').browser_download_url, { headers: { 'User-Agent': 'TS3-Overlay' }, signal: AbortSignal.timeout(30000) });
        if (yml.status !== 200) throw new Error(`latest.yml of ${rel.tag_name}: HTTP ${yml.status}`);
        const info = parseYml(await yml.text());
        info.path ||= info.files[0]?.url;
        info.baseUrl = `https://github.com/${this.feed.owner}/${this.feed.repo}/releases/download/${encodeURIComponent(rel.tag_name)}`;
        log.info(`Found version ${info.version} in release ${rel.tag_name}${rel.prerelease ? ' (pre-release)' : ''}`);
        const cur = app.getVersion();
        const available = this.allowDowngrade ? info.version !== cur : cmpSemver(info.version, cur) > 0;
        if (available) this.emit('update-available', info);
        else this.emit('update-not-available', info);
        return { updateInfo: info, isUpdateAvailable: available };
      } catch (e) {
        log.error(e.message);
        this.emit('error', e);
        throw e;
      }
    },
  });  autoUpdater.emit = function (n, ...a) { if (n === 'error' && !this.listenerCount('error')) return false; return EventEmitter.prototype.emit.call(this, n, ...a); };

  // ---------- download.js: the full download runs in Rust (no Electron blockmaps for this installer) ----------
  const downloads = new Map();
  onEv('dl', (e) => downloads.get(e.id)?.(e));
  const download = {
    async downloadDelta(o) { o.log?.('changed-parts updates are not used by this build; downloading the full installer'); return false; },
    downloadFull(o) {
      return new Promise((resolve) => {
        const id = nextId();
        downloads.set(id, (e) => {
          if (e.k === 'progress') o.onProgress?.({ phase: 'full', done: e.done, total: e.total || o.size });
          else if (e.k === 'retry') o.onRetry?.();
          else if (e.k === 'log') o.log?.(e.m);
          else if (e.k === 'done') { downloads.delete(id); resolve(!!e.ok); }
        });
        call('dl.full', { id, url: o.fileUrl, headers: o.headers || {}, dest: o.dest, size: o.size, sha512: o.sha512, stallMs: o.stallMs || 20000 });
      });
    },
  };

  // ---------- node:sqlite (TeamSpeak friends) ----------
  class DatabaseSync {
    constructor(p) { this.p = p; call('fs.stat', { p }); }
    prepare(sql) { return { all: () => call('sqlite.all', { p: this.p, sql }) }; }
    close() {}
  }

  // ---------- process ----------
  const proc = new EventEmitter();
  Object.assign(proc, {
    env: processEnv,
    argv: boot.argv,
    execPath: boot.exe,
    platform: 'win32',
    versions: { electron: 'none (Tauri build)', node: 'none' },
    pid: 0,
    cwd: () => path.dirname(boot.exe),
    nextTick: (fn, ...a) => queueMicrotask(() => fn(...a)),
    exit: (c) => app.exit(c),
  });
  window.addEventListener('error', (e) => { if (proc.listenerCount('uncaughtException')) { e.preventDefault(); proc.emit('uncaughtException', e.error || new Error(e.message)); } });
  window.addEventListener('unhandledrejection', (e) => { if (proc.listenerCount('unhandledRejection')) { e.preventDefault(); proc.emit('unhandledRejection', e.reason); } });

  // ---------- require ----------
  const builtins = {
    electron, fs, path, os, crypto, child_process, net, events: { EventEmitter }, 'node:sqlite': { DatabaseSync },
    'electron-updater': { autoUpdater }, './download': download, zlib: {},
  };
  const cache = {};
  function makeRequire() {
    return function require(name) {
      if (name in builtins) return builtins[name];
      const key = name.replace(/^\.\//, '').replace(/\.js$/, '');
      if (cache[key]) return cache[key].exports;
      const fn = __tsoModules[key];
      if (!fn) throw new Error(`Cannot find module '${name}'`);
      const module = { exports: {} };
      cache[key] = module;
      fn(module, module.exports, makeRequire(), APP_DIR, `${APP_DIR}\\${key}.js`, proc, Buffer, nodeFetch, NodeWebSocket);
      return module.exports;
    };
  }
  window.__tsoStart = () => Promise.all(listening).then(() => makeRequire()('./main'));
  if (!app.isPackaged) { // testing
    window.__tsoRequire = makeRequire();
    window.__tsoDebug = { sockets, windows, hotkeys, wsById, fetches, call, ipcMain, tray: () => tray, menu: () => [...trayClicks.values()].map((i) => i.label), clickMenu: (label) => { const it = [...trayClicks.values()].find((i) => i.label.startsWith(label)); it?.click?.(it, null, {}); return !!it; } };
  }
})();
