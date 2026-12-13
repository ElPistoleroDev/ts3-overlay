// The Tauri version of preload.js: the same window.ts API and the same edit-mode / fade behaviour, sent to and
// from the hidden background page (which runs main.js) instead of Electron's main process.
// Runs before the page's own scripts in every window except the background page.
(() => {
  if (window.__tsoPreload) return;
  window.__tsoPreload = true;

  // ---- transport: queued until Tauri's own scripts are ready ----
  const listeners = new Map(); // channel -> [cb]
  const waiting = new Map(); // invoke id -> resolve
  const queue = [];
  let ready = false;
  let label = null;
  let seq = 0;

  function post(msg) {
    if (!ready) return queue.push(msg);
    window.__TAURI__.event.emitTo('backend', 'tso-ipc', { ...msg, label });
  }
  const send = (ch, ...args) => post({ ch, args });
  const invoke = (ch, ...args) => new Promise((resolve) => {
    const id = ++seq;
    waiting.set(id, resolve);
    post({ ch, args, id });
  });
  const on = (ch) => (cb) => {
    if (!listeners.has(ch)) listeners.set(ch, []);
    listeners.get(ch).push(cb);
  };
  const dispatch = (ch, data) => (listeners.get(ch) || []).forEach((cb) => { try { cb(data); } catch (e) { console.error(e); } });

  function start() {
    if (ready) return;
    let me;
    try {
      if (!window.__TAURI__?.event || !window.__TAURI__?.webviewWindow || !window.__TAURI_INTERNALS__?.metadata) throw new Error('not yet');
      label = window.__TAURI_INTERNALS__.metadata.currentWebview?.label || window.__TAURI_INTERNALS__.metadata.currentWindow.label;
      me = window.__TAURI__.webviewWindow.getCurrentWebviewWindow();
    } catch {
      return setTimeout(start, 5); // Tauri's own scripts aren't set up yet
    }
    me.listen('tso', (e) => {
      const { ch, data, replyTo } = e.payload;
      if (replyTo) {
        const r = waiting.get(replyTo);
        waiting.delete(replyTo);
        return r?.(data);
      }
      dispatch(ch, data);
    }).then(() => {
      ready = true;
      for (const m of queue.splice(0)) post(m);
      // did-finish-load (once the page has loaded, as in Electron)
      if (document.readyState === 'complete') send('__loaded');
      else window.addEventListener('load', () => send('__loaded'), { once: true });
    }, () => setTimeout(start, 50));
  }
  start();
  window.__tsoPreloadState = () => ({ ready, label, queued: queue.length, listening: [...listeners.keys()] });

  // ---- Electron window things the background page asks of the page ----
  // setOpacity: Electron fades the whole window; here the page's content
  let opacity = '';
  on('__opacity')((o) => {
    opacity = String(o);
    if (document.body) document.body.style.opacity = opacity;
  });
  window.addEventListener('DOMContentLoaded', () => { if (opacity) document.body.style.opacity = opacity; });

  // ---- below here: preload.js as it is ----
  let editing = false;
  let dragging = null; // 'drag' | 'resize'
  on('edit-mode')((v) => { editing = v; });
  window.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest?.('[data-nodrag]')) return send('focus-window');
    if (!editing) return;
    dragging = e.target.closest?.('[data-resize]') ? 'resize' : 'drag';
    document.documentElement.setPointerCapture(e.pointerId);
    send(`${dragging}-start`);
  });
  window.addEventListener('pointermove', () => { if (dragging) send(`${dragging}-move`); });
  const endDrag = () => {
    if (!dragging) return;
    send(`${dragging}-end`);
    dragging = null;
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  let lastStep = 0;
  window.addEventListener('wheel', (e) => {
    if (!editing) return;
    e.preventDefault();
    const now = Date.now();
    if (now - lastStep < 80 || e.deltaY === 0) return;
    lastStep = now;
    send('scale-by', e.deltaY < 0 ? 1 : -1);
  }, { passive: false });

  const isOverlayPage = /(overlay|whisper|history|priority|notepad|stolen|plate)\.html$/i.test(location.pathname);
  let fadeState = null;
  const HIDDEN = { opacity: '0', transform: 'translateY(-6px)' };
  function setLook(look, animate) {
    const el = document.documentElement;
    el.style.transition = animate ? 'opacity .22s ease-out, transform .22s ease-out' : 'none';
    el.style.opacity = look.opacity;
    el.style.transform = look.transform;
  }
  on('fade')((dir) => {
    fadeState = dir;
    if (dir === 'out') return setLook(HIDDEN, true);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (fadeState === 'in') setLook({ opacity: '1', transform: 'none' }, true);
    }));
  });
  window.addEventListener('DOMContentLoaded', () => {
    if (isOverlayPage && fadeState === null) setLook(HIDDEN, false);
  });

  window.ts = {
    onScale: on('scale'),
    onAlertsPanel: on('alerts-panel'),
    onWhisperHistory: on('whisper-history'),
    onPriority: on('priority'),
    onStolen: on('stolen'),
    onStolenSpotted: on('stolen-spotted'),
    onExtras: on('extras'),
    onPlateSearch: on('plate-search'),
    closePlateSearch: () => send('plate-close'),
    testExtras: (what, sound) => send('test-extras', what, sound),
    setupDone: () => invoke('setup-done'),
    demo: (what) => send('demo', what),
    testStolen: () => send('test-stolen'),
    testStolenSpotted: () => send('test-stolen-spotted'),
    checkUpdates: () => invoke('check-updates'),
    openLink: (which) => send('open-link', which),
    openSettingsFolder: () => send('open-settings-folder'),
    pickLogFolder: (current) => invoke('pick-log-folder', current),
    openLogFolder: (dir) => invoke('open-log-folder', dir),
    openChatTester: () => invoke('open-chat-tester'),
    chatTesterInfo: () => invoke('chat-tester-info'),
    chatTesterLine: (line) => invoke('chat-tester-line', line),
    chatTesterName: (name) => invoke('chat-tester-name', name),
    chatTesterClear: () => invoke('chat-tester-clear'),
    onTesterRefresh: on('tester-refresh'),
    copyDiagnostics: () => invoke('copy-diagnostics'),
    revertStable: () => invoke('revert-stable'),
    onFiveMFullscreen: on('fivem-fullscreen'),
    onUpdate: on('update'),
    updateStart: () => send('update-start'),
    updateClose: () => send('update-close'),
    testPriority: (opts) => send('test-priority', opts),
    onState: on('state'),
    onToast: on('toast'),
    onConfig: on('config'),
    onEditMode: on('edit-mode'),
    onAlert: on('alert'),
    onWhispers: on('whispers'),
    testAlert: (opts) => send('test-alert', opts),
    showAlertsPanel: () => send('show-alerts-panel'),
    reportHeight: (h) => send('overlay-height', h),
    saveNotepad: (text) => send('notepad-text', text),
    releaseNotepad: () => send('notepad-release'),
    getConfig: () => invoke('get-config'),
    detectKey: () => invoke('detect-key'),
    saveConfig: (cfg) => invoke('save-config', cfg),
  };
})();
