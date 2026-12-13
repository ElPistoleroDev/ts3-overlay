const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => ipcRenderer.on(channel, (_e, data) => cb(data));

// Edit mode in the overlay windows: drag to move, scroll wheel to resize. Main only acts on these
// while edit mode is on, and ignores them from the Settings window.
// Dragging a [data-resize] grip resizes the window instead. Clicking [data-nodrag] (the notepad's text
// outside move mode) gives that window the keyboard.
let editing = false;
let dragging = null; // 'drag' | 'resize'
ipcRenderer.on('edit-mode', (_e, on) => { editing = on; });
window.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  if (e.target.closest?.('[data-nodrag]')) return ipcRenderer.send('focus-window');
  if (!editing) return;
  dragging = e.target.closest?.('[data-resize]') ? 'resize' : 'drag';
  document.documentElement.setPointerCapture(e.pointerId); // keep getting moves if the cursor outruns the window
  ipcRenderer.send(`${dragging}-start`);
});
window.addEventListener('pointermove', () => { if (dragging) ipcRenderer.send(`${dragging}-move`); });
const endDrag = () => {
  if (!dragging) return;
  ipcRenderer.send(`${dragging}-end`);
  dragging = null;
};
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);
// One 5% step per wheel notch at most: a single notch can arrive as several events
// (and touchpads send a stream), so steps are spaced at least 80ms apart.
let lastStep = 0;
window.addEventListener('wheel', (e) => {
  if (!editing) return;
  e.preventDefault();
  const now = Date.now();
  if (now - lastStep < 80 || e.deltaY === 0) return;
  lastStep = now;
  ipcRenderer.send('scale-by', e.deltaY < 0 ? 1 : -1);
}, { passive: false });

// Fade + slide for overlay windows as main shows/hides them (see setShown in main.js).
// Overlay pages rest fully transparent until main says 'in'; the Settings window is never faded.
const isOverlayPage = /(overlay|whisper|history|priority|notepad|stolen|plate)\.html$/i.test(location.pathname);
let fadeState = null;
const HIDDEN = { opacity: '0', transform: 'translateY(-6px)' };
function setLook(look, animate) {
  const el = document.documentElement;
  el.style.transition = animate ? 'opacity .22s ease-out, transform .22s ease-out' : 'none';
  el.style.opacity = look.opacity;
  el.style.transform = look.transform;
}
ipcRenderer.on('fade', (_e, dir) => {
  fadeState = dir;
  if (dir === 'out') return setLook(HIDDEN, true);
  // Two frames after the window becomes visible, so any size change has landed before it fades in
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (fadeState === 'in') setLook({ opacity: '1', transform: 'none' }, true);
  }));
});
window.addEventListener('DOMContentLoaded', () => {
  if (isOverlayPage && fadeState === null) setLook(HIDDEN, false);
});

contextBridge.exposeInMainWorld('ts', {
  onScale: on('scale'),
  onAlertsPanel: on('alerts-panel'),
  onWhisperHistory: on('whisper-history'),
  onPriority: on('priority'),
  onStolen: on('stolen'),
  onStolenSpotted: on('stolen-spotted'),
  onExtras: on('extras'),
  onPlateSearch: on('plate-search'),
  closePlateSearch: () => ipcRenderer.send('plate-close'),
  testExtras: (what, sound) => ipcRenderer.send('test-extras', what, sound),
  setupDone: () => ipcRenderer.invoke('setup-done'),
  demo: (what) => ipcRenderer.send('demo', what),
  testStolen: () => ipcRenderer.send('test-stolen'),
  testStolenSpotted: () => ipcRenderer.send('test-stolen-spotted'),
  checkUpdates: () => ipcRenderer.invoke('check-updates'),
  openLink: (which) => ipcRenderer.send('open-link', which),
  openSettingsFolder: () => ipcRenderer.send('open-settings-folder'),
  pickLogFolder: (current) => ipcRenderer.invoke('pick-log-folder', current),
  openLogFolder: (dir) => ipcRenderer.invoke('open-log-folder', dir),
  openChatTester: () => ipcRenderer.invoke('open-chat-tester'),
  chatTesterInfo: () => ipcRenderer.invoke('chat-tester-info'),
  chatTesterLine: (line) => ipcRenderer.invoke('chat-tester-line', line),
  chatTesterName: (name) => ipcRenderer.invoke('chat-tester-name', name),
  chatTesterClear: () => ipcRenderer.invoke('chat-tester-clear'),
  onTesterRefresh: on('tester-refresh'),
  copyDiagnostics: () => ipcRenderer.invoke('copy-diagnostics'),
  revertStable: () => ipcRenderer.invoke('revert-stable'),
  onFiveMFullscreen: on('fivem-fullscreen'),
  onUpdate: on('update'),
  updateStart: () => ipcRenderer.send('update-start'),
  updateClose: () => ipcRenderer.send('update-close'),
  testPriority: (opts) => ipcRenderer.send('test-priority', opts),
  onState: on('state'),
  onToast: on('toast'),
  onConfig: on('config'),
  onEditMode: on('edit-mode'),
  onAlert: on('alert'),
  onWhispers: on('whispers'),
  testAlert: (opts) => ipcRenderer.send('test-alert', opts),
  showAlertsPanel: () => ipcRenderer.send('show-alerts-panel'),
  reportHeight: (h) => ipcRenderer.send('overlay-height', h),
  saveNotepad: (text) => ipcRenderer.send('notepad-text', text),
  releaseNotepad: () => ipcRenderer.send('notepad-release'),
  getConfig: () => ipcRenderer.invoke('get-config'),
  detectKey: () => ipcRenderer.invoke('detect-key'),
  saveConfig: (cfg) => ipcRenderer.invoke('save-config', cfg),
});
