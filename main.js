const { app, BrowserWindow, Tray, Menu, ipcMain, globalShortcut, nativeImage, screen, shell, clipboard, Notification, dialog } = require('electron');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { execFile, spawn } = require('child_process');
const { TS3Client, readApiKeyFromTs3 } = require('./ts3');
const { ChatWatcher } = require('./chatwatch');
const { downloadFull } = require('./download');

const DEFAULTS = {
  apiKey: '',
  host: '127.0.0.1',
  port: 25639,
  x: null,
  y: 60,
  width: 260,
  opacity: 0.95,
  scale: 1,
  maxRows: 20,
  talkingFirst: false,
  onlyTalking: false,
  hideSelf: false,
  showToasts: true,
  showServerName: true,
  tacTracker: false, // marker under the channel list for busy TAC channels (off until turned on)
  tacPattern: 'TAC, Mutual Aid', // which channel names count (comma-separated words)
  tacMin: 3, // shown when more than this many people are in one
  tacShown: [], // the TAC channels ticked in Settings (by short name, e.g. "TAC 1"); none by default
  tacAlert: false, // sound + pop-up when a ticked TAC channel gets busy
  tacAlertSound: 'triple',
  hotkeyTac: 'Alt+Shift+C', // who's in the TAC channels
  shiftTimer: false, // "On duty 2h 14m" under the server name
  dutySince: null, // when this shift started (kept over a restart)
  dutySeen: null, // last time you were seen on duty (a gap of over 30 minutes starts a new shift)
  mutedWarning: true, // red "Mic muted" bar while your TeamSpeak mic is muted
  lastPanic: true, // the last panic alarm stays under the list (who, where, how long ago)
  hotkeyRadio: 'Alt+Shift+R', // last radio lines
  hotkeyPlate: 'Alt+Shift+P', // search the stolen vehicles list
  setupDone: false, // "Getting started" in Settings (existing users are marked done in loadConfig)
  callsignAlerts: true,
  callsign: '', // blank = take it from the [TAG] in your TeamSpeak name
  callsignExtra: '',
  alertSpokenTo: true, // beep for "(to <my name>)" lines
  phoneticCallsigns: true,
  shortCallsigns: true, // "Lincoln 51" counts for 2L51
  ignoreOwnMessages: true,
  characterName: '', // blank = surname from your TeamSpeak name
  alertSound: 'chirp',
  alertVolume: 0.6,
  alertCooldown: 3,
  alertPopup: true,
  whisperInList: true,
  whisperPopup: true,
  whisperLinger: 3, // seconds the whisper pop-up stays after the whisper ends
  whisperX: null,
  whisperY: null,
  whisperScale: null, // null = same as scale
  whisperHistory: false, // "Recent whispers" box shown
  historyCount: 6,
  historyX: null,
  historyY: null,
  historyScale: null,
  historySeconds: 0, // 0 = always shown; otherwise it hides this long after the last whisper
  hotkeyHistory: 'Alt+Shift+W',
  notepad: false, // notepad box shown (click in and type with the game's cursor up)
  notepadText: '',
  notepadW: 260, // size before scaling, changed by dragging its corner in move mode
  notepadH: 180,
  notepadX: null,
  notepadY: null,
  notepadScale: null,
  hotkeyNotepad: 'Alt+Shift+N',
  gameCursorKey: 'F3', // the key that shows/hides your cursor in game; pressed while typing, it hands back to the game
  stolenBox: true, // "Stolen vehicles" box, shown while there are dispatch stolen-plate reports
  stolenMinutes: 60, // how long each report stays listed
  stolenSpotted: true, // alert when a listed stolen plate turns up in chat
  stolenCount: 5,
  stolenX: null,
  stolenY: null,
  stolenScale: null,
  hotkeyStolen: 'Alt+Shift+S',
  betaUpdates: false, // offered pre-releases (betas) on GitHub as well as normal releases
  friendAlerts: true, // pop-up when one of your TeamSpeak friends connects to the server you're on
  friendNames: true, // channel list: your TeamSpeak friends in green, with the name you gave them in TeamSpeak
  friendNameStyle: 'both', // 'both' = "[2L51] Alejandra Vargas (Ally)", 'custom' = "[2L51] Ally" (see friendName in overlay.html)
  startWithWindows: true,
  onlyWithFiveM: true,
  onlyWithTeamSpeak: false, // Settings → Startup: hidden while TeamSpeak isn't open (for using the overlay without FiveM)
  devMode: false, // Settings → Developer: show the overlay without FiveM running, to test things without the game
  devLog: false, // Settings → Developer: save a developer log (only while developer mode is on)
  devLogDir: '', // where the developer log goes; blank = a "logs" folder in the app's own folder
  hotkeyToggle: 'Alt+Shift+T',
  hotkeyEdit: 'Alt+Shift+E',
  hotkeyAlerts: 'Alt+Shift+A',
  alertsPanelCount: 8,
  alertsPanelSeconds: 10,
  showPokes: true,
  showPrivateMessages: true,
  showChannelMessages: false,
  showServerMessages: false,
  messageSound: 'off', // TeamSpeak already plays its own poke/message sounds; any alert sound can be picked
  messageSeconds: 8,
  priorityAlerts: true,
  priorityPhrases: 'officer needs help, 999, 998, officer down, shots fired',
  priorityPanic: true, // any "PANIC ALARM" line
  priorityChannels: 'BASE', // radio channels (the "CH:" part); blank = any channel
  priorityHQ: true, // "**HQ Name: …" dispatch lines
  prioritySound: 'wail',
  prioritySeconds: 15,
  priorityCooldown: 30, // per phrase
  priorityX: null,
  priorityY: null,
  priorityScale: null,
  hotkeyDismiss: 'Alt+Shift+X',
};

const WHISPER_WIDTH = 300;
const HISTORY_WIDTH = 240;
const PRIORITY_WIDTH = 420;
const STOLEN_WIDTH = 280;
const PLATE_WIDTH = 340;

// Same settings folder whether run from source or as the built exe (whose product name differs).
app.setPath('userData', path.join(app.getPath('appData'), 'ts3-overlay'));
// Windows notifications (e.g. the fullscreen warning) need the app's id, the same one its Start menu shortcut has
app.setAppUserModelId('com.local.ts3overlay');
// If the GPU process keeps crashing (see onGpuProcessGone) the overlay runs without the GPU for a few days. This has to be
// decided before the app is ready, so it's a marker file rather than a setting.
const GPU_OFF_FILE = path.join(app.getPath('userData'), 'gpu-off');
const GPU_OFF_DAYS = 3;
try { if (Date.now() - fs.statSync(GPU_OFF_FILE).mtimeMs < GPU_OFF_DAYS * 24 * 3600 * 1000) app.disableHardwareAcceleration(); } catch {}

// ---- Crash reports ----
// Errors nothing else caught, and windows or helper processes that crash, go to crash.log in the settings folder
// (nothing is sent anywhere; attach it to a GitHub issue if it helps)
function reportCrash(kind, err) {
  const message = String(err?.message || err || 'unknown error').slice(0, 500);
  const stack = String(err?.stack || '').slice(0, 4000);
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'crash.log'), `${new Date().toLocaleString()} | ${kind} | ${message}\n${stack ? `${stack}\n` : ''}\n`); } catch {}
  try { devLog('crash', `${kind}: ${stack || message}`); } catch {} // (could be before the developer log is set up)
}
process.on('uncaughtException', (e) => reportCrash('error', e));
process.on('unhandledRejection', (e) => reportCrash('promise', e));
app.on('render-process-gone', (_e, wc, d) => reportCrash('window', { message: `a window crashed: ${d.reason} (exit code ${d.exitCode}) in ${path.basename(wc.getURL() || '?')}` }));
app.on('child-process-gone', (_e, d) => {
  if (d.reason === 'clean-exit') return;
  if (d.type === 'GPU') return onGpuProcessGone(d);
  reportCrash('process', { message: `${d.type} process ${d.reason} (exit code ${d.exitCode})` });
});

// The GPU process exits when the graphics driver resets: an NVIDIA/AMD driver update or reinstall, a driver crash and
// recovery, sleep/wake, a display change. Chromium reports that as exit code 34 and starts a new GPU process by itself,
// so it isn't an overlay crash. What can go wrong is that the transparent overlay windows
// are left blank or frozen, so they're reloaded once the new GPU process is up (they rebuild from main.js's messages).
// If the GPU process keeps dying (3 times in 5 minutes) the driver is unstable: run without the GPU for a few days.
const gpuExits = [];
let gpuRecoverTimer = null;
function onGpuProcessGone(d) {
  const now = Date.now();
  gpuExits.push(now);
  while (gpuExits.length && now - gpuExits[0] > 5 * 60 * 1000) gpuExits.shift();
  const driverReset = d.exitCode === 34;
  reportCrash('gpu', { message: `GPU process ${d.reason} (exit code ${d.exitCode})${driverReset ? ': graphics driver reset, reloading the overlay' : ''}` }, driverReset);
  if (gpuExits.length >= 3) {
    try { fs.writeFileSync(GPU_OFF_FILE, String(now)); } catch {}
    reportCrash('process', { message: `GPU process kept crashing (${gpuExits.length} times in 5 minutes, last exit code ${d.exitCode}): switching to software rendering for ${GPU_OFF_DAYS} days` });
    setTimeout(() => { app.relaunch(); app.exit(0); }, 1500); // gives the report a moment to be sent
    return;
  }
  clearTimeout(gpuRecoverTimer);
  gpuRecoverTimer = setTimeout(recoverOverlays, 1500);
}
function recoverOverlays() {
  for (const w of overlayWindows()) {
    const wasShown = w.isVisible() && !w.fadingOut;
    // runs after the window's own did-finish-load handler has re-sent its config and state
    w.webContents.once('did-finish-load', () => {
      if (wasShown) setTimeout(() => { if (!w.isDestroyed() && w.isVisible()) w.webContents.send('fade', 'in'); }, 300);
    });
    try { w.webContents.reload(); } catch {}
  }
  updateVisibility();
}
// Alert beeps play without any click in the overlay first.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// The installed app won't run with debugging switches (they'd let someone script its windows)
if (app.isPackaged && ['remote-debugging-port', 'remote-debugging-pipe', 'inspect', 'inspect-brk', 'js-flags']
  .some((s) => app.commandLine.hasSwitch(s))) app.exit(1);

let configPath;
let cfg;
let overlay;
let whisperWin;
let historyWin;
let priorityWin;
let notepadWin;
let stolenWin;
let plateWin;
let quitting = false;
app.on('before-quit', () => { quitting = true; });
let settingsWin;
let tray;
let ts;
let chat;
let lastAlert = 0;
let lastState = null;
let editMode = false;
let userHidden = false;
let gameRunning = false;
let tsRunning = false; // TeamSpeak's own program is open (see checkFiveM)

// One line per launch, so a start that didn't pick up settings (or didn't happen) can be traced.
// Falls back to %TEMP% if the settings folder can't be written to (seen right after login).
function startupLog(msg) {
  const line = `${new Date().toLocaleString()} | ${msg}\n`;
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.appendFileSync(path.join(app.getPath('userData'), 'startup.log'), line);
  } catch (e) {
    try { fs.appendFileSync(path.join(app.getPath('temp'), 'ts3-overlay-startup.log'), line.trimEnd() + ` | (settings folder not writable: ${e.code})\n`); } catch {}
  }
  devLog('startup', msg);
}

// ---- Developer log (Settings → Developer) ----
// While developer mode and "Save a developer log" are both on, a detailed record of what the overlay does goes to
// one file a day: TeamSpeak, the chat lines it checks, FiveM, which boxes are shown and why, hotkeys pressed,
// settings saved, warnings, and everything the logs above get. Those carry on as usual. Nothing is sent anywhere.
// The default folder is "logs" in the app's own folder: the project folder when run from source, else the exe's.
const appFolder = () => (process.defaultApp ? app.getAppPath() : path.dirname(process.env.PORTABLE_EXECUTABLE_FILE || process.execPath));
const defaultDevLogDir = () => path.join(appFolder(), 'logs');
const isFullPath = (p) => /^([a-zA-Z]:[\\/]|\\\\[^\\/])/.test(String(p || '')); // C:\… or \\server\…
const devLogDir = () => (isFullPath(cfg?.devLogDir) ? cfg.devLogDir : defaultDevLogDir());
const devLogOn = () => !!(cfg?.devMode && cfg?.devLog);
const DEV_LOG_MAX = 20 * 1024 * 1024; // a day's file stops growing here
let devLogFile = null; // the file being written to
let devLogSize = 0;
let devLogError = ''; // why the last line couldn't be written (shown in Settings)
function devLog(area, msg) {
  if (!devLogOn()) return;
  const now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const file = path.join(devLogDir(), `ts3-overlay-${day}.log`);
  const line = `${now.toLocaleTimeString()}.${String(now.getMilliseconds()).padStart(3, '0')} | ${area} | ${String(msg).replace(/\s+/g, ' ').trim().slice(0, 1000)}\n`;
  try {
    if (file !== devLogFile) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      try { devLogSize = fs.statSync(file).size; } catch { devLogSize = 0; }
      devLogFile = file;
    }
    if (devLogSize > DEV_LOG_MAX) return;
    fs.appendFileSync(file, line);
    devLogSize += line.length;
    devLogError = '';
  } catch (e) {
    devLogFile = null; // try the folder afresh next time
    devLogError = e.code || e.message || String(e);
  }
}
// For things logged when they change rather than every time they're looked at (what's shown, TeamSpeak's state)
const devSeen = new Map();
function devLogChange(key, area, text) {
  if (!devLogOn() || devSeen.get(key) === text) return;
  devSeen.set(key, text);
  devLog(area, text);
}
function devLogStarted(how) {
  devSeen.clear(); // so the new file starts with where things stand
  const build = /^\d/.test(process.versions.electron || '') ? `Electron ${process.versions.electron}` : 'Tauri build';
  devLog('app', `developer log ${how}: TS3 Overlay v${app.getVersion()} (${build}) | ${process.env.PORTABLE_EXECUTABLE_FILE || process.execPath}` +
    ` | settings folder ${app.getPath('userData')} | Windows ${os.release()}`);
}
// Warnings and errors (a hotkey that's taken, say) otherwise only show in a terminal
for (const level of ['warn', 'error']) {
  const write = console[level].bind(console);
  console[level] = (...args) => {
    write(...args);
    devLog(level, args.map((a) => (a instanceof Error ? a.stack || a.message : String(a))).join(' '));
  };
}

// false while the saved settings exist but couldn't be read, so defaults never overwrite them.
let configLoaded = false;

// Reads config.json, falling back to the backup written after the last good load.
// Returns { msg, retry } where retry means the files exist but couldn't be read (e.g. locked at login).
function loadConfig() {
  configPath = path.join(app.getPath('userData'), 'config.json');
  const backupPath = configPath + '.bak';
  const errors = [];
  for (const p of [configPath, backupPath]) {
    let text;
    try {
      text = fs.readFileSync(p, 'utf8');
    } catch (e) {
      if (e.code !== 'ENOENT') errors.push(`${path.basename(p)}: ${e.code || e.message}`);
      continue;
    }
    try {
      const saved = JSON.parse(text);
      cfg = { ...DEFAULTS, ...saved };
      // Settings saved before "Getting started" existed belong to someone already set up
      if (!('setupDone' in saved)) cfg.setupDone = true;
    } catch (e) {
      errors.push(`${path.basename(p)}: not valid JSON`);
      if (p === configPath) {
        try { fs.copyFileSync(configPath, configPath.replace(/\.json$/, `.broken-${Date.now()}.json`)); } catch {}
      }
      continue;
    }
    configLoaded = true;
    // Saved phrase lists still on an earlier default pick up newly added default phrases; customised lists are left alone
    const oldDefaults = ['officer needs help, 999, officer down', 'officer needs help, 999, officer down, shots fired'];
    if (oldDefaults.includes(cfg.priorityPhrases)) cfg.priorityPhrases = DEFAULTS.priorityPhrases;
    try { fs.writeFileSync(backupPath, text); } catch {}
    return { msg: `settings loaded from ${path.basename(p)}${errors.length ? ` (after: ${errors.join(', ')})` : ''}`, retry: false };
  }
  cfg = { ...DEFAULTS };
  // Nothing on disk at all is a genuine first run; anything else is worth retrying.
  const retry = errors.some((e) => !e.endsWith('not valid JSON'));
  configLoaded = !retry;
  return { msg: errors.length ? `could not read settings (${errors.join(', ')}), using defaults` : 'no saved settings yet, using defaults', retry };
}

// Keeps trying to read settings that exist but were unreadable at startup, then applies them live.
function retryConfigInBackground(attempt = 1) {
  setTimeout(() => {
    const prev = cfg;
    const { msg, retry } = loadConfig();
    if (retry) {
      cfg = prev;
      if (attempt < 60) return retryConfigInBackground(attempt + 1);
      return startupLog(`gave up reading settings: ${msg}`);
    }
    startupLog(`later: ${msg}`);
    applyLoadedConfig();
  }, 5000);
}

// Pushes freshly loaded settings to everything that was set up with defaults.
function applyLoadedConfig() {
  const main = cfg.x == null ? defaultMainPos() : [cfg.x, cfg.y];
  const wh = cfg.whisperX == null ? defaultWhisperPos() : [cfg.whisperX, cfg.whisperY];
  overlay.setPosition(...main);
  whisperWin.setPosition(...wh);
  historyWin.setPosition(...(cfg.historyX == null ? defaultHistoryPos() : [cfg.historyX, cfg.historyY]));
  priorityWin.setPosition(...(cfg.priorityX == null ? defaultPriorityPos() : [cfg.priorityX, cfg.priorityY]));
  notepadWin.setPosition(...(cfg.notepadX == null ? defaultNotepadPos() : [cfg.notepadX, cfg.notepadY]));
  stolenWin.setPosition(...(cfg.stolenX == null ? defaultStolenPos() : [cfg.stolenX, cfg.stolenY]));
  for (const w of overlayWindows()) {
    w.setOpacity(cfg.opacity);
    applyScale(w);
    w.webContents.send('config', cfg);
  }
  ts.restart(cfg);
  registerHotkeys();
  applyChatWatcher();
  updateVisibility();
}

// Write to a temp file then rename, so a crash or shutdown mid-save can't leave a half-written config.
function saveConfig() {
  if (!configLoaded) return; // real settings exist but weren't readable; don't replace them with defaults
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const tmp = configPath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, configPath);
}

const defaultMainPos = () => {
  const wa = screen.getPrimaryDisplay().workArea;
  return [wa.x + wa.width - cfg.width - 20, wa.y + 60];
};
const defaultWhisperPos = () => {
  const wa = screen.getPrimaryDisplay().workArea;
  return [Math.round(wa.x + (wa.width - WHISPER_WIDTH) / 2), wa.y + 80];
};
// Left edge, a bit above the middle: clear of the chat box (top-left) and minimap (bottom-left).
const defaultHistoryPos = () => {
  const wa = screen.getPrimaryDisplay().workArea;
  return [wa.x + 20, Math.round(wa.y + wa.height * 0.4)];
};
// Top-centre, below where the whisper pop-up starts
const defaultPriorityPos = () => {
  const wa = screen.getPrimaryDisplay().workArea;
  return [Math.round(wa.x + (wa.width - PRIORITY_WIDTH) / 2), Math.round(wa.y + wa.height * 0.18)];
};
// Right edge, below the channel list
const defaultNotepadPos = () => {
  const wa = screen.getPrimaryDisplay().workArea;
  return [wa.x + wa.width - cfg.notepadW - 20, Math.round(wa.y + wa.height * 0.55)];
};
// Top right, to the left of the channel list
const defaultStolenPos = () => {
  const wa = screen.getPrimaryDisplay().workArea;
  return [wa.x + wa.width - cfg.width - STOLEN_WIDTH - 40, wa.y + 60];
};
// Top-centre, above the priority box
const defaultPlatePos = () => {
  const wa = screen.getPrimaryDisplay().workArea;
  return [Math.round(wa.x + (wa.width - PLATE_WIDTH) / 2), Math.round(wa.y + wa.height * 0.08)];
};

// Each overlay has its own size setting (win.scaleKey): the main list uses cfg.scale, the others
// their own key, falling back to cfg.scale. Scroll in edit mode changes the one under the mouse.
const winScale = (win) => cfg[win.scaleKey] ?? cfg.scale;
const baseWidth = (win) => (win === overlay ? cfg.width : win === notepadWin ? cfg.notepadW : win.baseW);

// Windows ignores requests to shrink a non-resizable window, so allow resizing just for the change.
function setWinSize(win, w, h) {
  const [cw, ch] = win.getSize();
  if (cw === w && ch === h) return; // nothing to do; resizing anyway can flicker
  win.setResizable(true);
  win.setSize(w, h);
  win.setResizable(false);
}

// Zooms the content and widens the window to match, so text isn't squeezed at larger sizes.
// The page then reports its new height back via 'overlay-height' (the notepad has a set height instead).
function applyScale(win) {
  const s = winScale(win);
  win.webContents.setZoomFactor(s);
  const h = win === notepadWin ? Math.round(cfg.notepadH * s) : win.getSize()[1];
  setWinSize(win, Math.round(baseWidth(win) * s), h);
  win.webContents.send('scale', s);
}

// Transparent, click-through, always-on-top window. xKey/yKey are the config keys its position is saved under.
function createOverlayWindow(file, width, [x, y], xKey, yKey, scaleKey) {
  const win = new BrowserWindow({
    x,
    y,
    width: Math.round(width * (cfg[scaleKey] ?? cfg.scale)),
    height: 120,
    transparent: true,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    hasShadow: false,
    show: false,
    // No background throttling: hidden overlays keep their content and size current, so they're
    // ready the instant they're shown (throttled, they'd open at a stale size and then jump).
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false, devTools: !app.isPackaged },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true);
  win.setOpacity(cfg.opacity);
  win.loadFile(file);

  // Overlays are never really closed, only hidden. If one ever shows on the taskbar and gets "Close window",
  // the notepad is just turned off (its hotkey brings it back); the others ignore it.
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    if (win === notepadWin && cfg.notepad) toggleNotepad();
  });
  // ...but never hold up Windows shutting down or signing out
  win.on('query-session-end', () => { quitting = true; });
  win.on('session-end', () => { quitting = true; });
  win.posKeys = [xKey, yKey];
  win.scaleKey = scaleKey;
  win.baseW = width;
  win.webContents.on('did-finish-load', () => {
    applyScale(win);
    win.webContents.send('config', cfg);
    win.webContents.send('edit-mode', editMode);
    if (lastState) win.webContents.send('state', lastState);
    if (win === overlay) sendExtras(); // (also after a reload: friends, the shift timer, the last panic)
  });
  win.once('ready-to-show', updateVisibility);
  return win;
}

// Edit-mode dragging, driven from preload.js. It moves the window by how far the cursor has
// travelled, instead of using a CSS drag region, because drag regions swallow scroll-wheel events.
let drag = null;
ipcMain.on('drag-start', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!editMode || !win) return;
  drag = { win, cursor: screen.getCursorScreenPoint(), pos: win.getPosition() };
});
ipcMain.on('drag-move', (e) => {
  if (!drag || drag.win.webContents !== e.sender) return;
  const c = screen.getCursorScreenPoint();
  drag.win.setPosition(drag.pos[0] + c.x - drag.cursor.x, drag.pos[1] + c.y - drag.cursor.y);
});
ipcMain.on('drag-end', () => {
  if (!drag) return;
  const [x, y] = drag.win.getPosition();
  const [xKey, yKey] = drag.win.posKeys;
  Object.assign(cfg, { [xKey]: x, [yKey]: y });
  saveConfig();
  drag = null;
});

// Edit-mode corner drag on the notepad: changes its width and height (text size stays the same)
let resize = null;
ipcMain.on('resize-start', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!editMode || !win || win !== notepadWin) return;
  resize = { win, cursor: screen.getCursorScreenPoint(), size: [cfg.notepadW, cfg.notepadH] };
});
ipcMain.on('resize-move', (e) => {
  if (!resize || resize.win.webContents !== e.sender) return;
  const c = screen.getCursorScreenPoint();
  const s = winScale(resize.win);
  cfg.notepadW = Math.round(Math.min(1200, Math.max(160, resize.size[0] + (c.x - resize.cursor.x) / s)));
  cfg.notepadH = Math.round(Math.min(1000, Math.max(80, resize.size[1] + (c.y - resize.cursor.y) / s)));
  setWinSize(resize.win, Math.round(cfg.notepadW * s), Math.round(cfg.notepadH * s));
});
ipcMain.on('resize-end', () => {
  if (!resize) return;
  saveConfig();
  resize = null;
});

// Clicking into the notepad (with the game's cursor up): give it the keyboard so typing goes there.
// Pressing the game's cursor key in the notepad hands the keyboard back to the game.
ipcMain.on('focus-window', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (win !== notepadWin) return;
  win.focus();
  win.setSkipTaskbar(true);
});
ipcMain.on('notepad-release', () => {
  if (notepadWin?.isFocused()) notepadWin.blur();
});
ipcMain.on('notepad-text', (_e, text) => {
  cfg.notepadText = String(text ?? '').slice(0, 20000);
  saveConfig();
});

// Edit-mode scroll wheel: 5% bigger or smaller per notch, 50%–250%.
ipcMain.on('scale-by', (e, dir) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!editMode || !win || !win.posKeys) return;
  const next = Math.min(2.5, Math.max(0.5, Math.round((winScale(win) + dir * 0.05) * 100) / 100));
  cfg[win.scaleKey] = next;
  applyScale(win);
  saveConfig();
});

const overlayWindows = () => [overlay, whisperWin, historyWin, priorityWin, notepadWin, stolenWin].filter((w) => w && !w.isDestroyed());
const sendAll = (channel, data) => overlayWindows().forEach((w) => w.webContents.send(channel, data));

function createOverlays() {
  const main = cfg.x == null ? defaultMainPos() : [cfg.x, cfg.y];
  const wh = cfg.whisperX == null ? defaultWhisperPos() : [cfg.whisperX, cfg.whisperY];
  const hist = cfg.historyX == null ? defaultHistoryPos() : [cfg.historyX, cfg.historyY];
  const prio = cfg.priorityX == null ? defaultPriorityPos() : [cfg.priorityX, cfg.priorityY];
  priorityWin = createOverlayWindow('priority.html', PRIORITY_WIDTH, prio, 'priorityX', 'priorityY', 'priorityScale');
  priorityWin.webContents.on('did-finish-load', sendPriority);
  overlay = createOverlayWindow('overlay.html', cfg.width, main, 'x', 'y', 'scale');
  overlay.webContents.on('did-finish-load', sendExtras);
  whisperWin = createOverlayWindow('whisper.html', WHISPER_WIDTH, wh, 'whisperX', 'whisperY', 'whisperScale');
  historyWin = createOverlayWindow('history.html', HISTORY_WIDTH, hist, 'historyX', 'historyY', 'historyScale');
  historyWin.webContents.on('did-finish-load', sendWhisperHistory);
  const note = cfg.notepadX == null ? defaultNotepadPos() : [cfg.notepadX, cfg.notepadY];
  notepadWin = createOverlayWindow('notepad.html', cfg.notepadW, note, 'notepadX', 'notepadY', 'notepadScale');
  // Unlike the other boxes it can take clicks outside move mode, so with the game's cursor up you can click in
  // and type (see watchNotepadHover)
  notepadWin.setFocusable(true);
  notepadWin.setSkipTaskbar(true); // Windows puts a window back on the taskbar when it's made focusable
  watchNotepadHover();
  const stolen = cfg.stolenX == null ? defaultStolenPos() : [cfg.stolenX, cfg.stolenY];
  stolenWin = createOverlayWindow('stolen.html', STOLEN_WIDTH, stolen, 'stolenX', 'stolenY', 'stolenScale');
  stolenWin.webContents.on('did-finish-load', sendStolen);
  setInterval(pruneStolen, 30000);
  // Plate search (hotkey): takes the keyboard while it's up, so it can't be click-through or unfocusable
  plateWin = createOverlayWindow('plate.html', PLATE_WIDTH, defaultPlatePos(), 'plateX', 'plateY', 'plateScale');
  plateWin.setIgnoreMouseEvents(false);
  plateWin.setFocusable(true);
  plateWin.setSkipTaskbar(true);
  plateWin.webContents.on('did-finish-load', sendPlateSearch);

  // Games like to steal topmost; re-assert it periodically.
  setInterval(() => {
    for (const w of overlayWindows()) if (w.isVisible()) w.setAlwaysOnTop(true, 'screen-saver');
  }, 5000);
}

// The notepad only takes clicks once the mouse pointer has rested on it for a moment. While you look around in
// game the pointer flicks across the screen, so passing over it mustn't show a text cursor or catch a click.
const NOTEPAD_DWELL_MS = 200;
let notepadClickable = false;
function watchNotepadHover() {
  let since = 0; // when the pointer arrived over it (0 = not over it)
  const setClickable = (on) => {
    if (on === notepadClickable) return;
    notepadClickable = on;
    notepadWin.setIgnoreMouseEvents(!on);
  };
  setInterval(() => {
    if (!notepadWin || notepadWin.isDestroyed() || editMode) return (since = 0); // move mode: always clickable
    const c = screen.getCursorScreenPoint();
    const b = notepadWin.getBounds();
    const over = notepadWin.isVisible() && c.x >= b.x && c.x < b.x + b.width && c.y >= b.y && c.y < b.y + b.height;
    if (!over) {
      since = 0;
      return setClickable(false);
    }
    if (!since) since = Date.now();
    if (Date.now() - since >= NOTEPAD_DWELL_MS) setClickable(true);
  }, 50);
}

function setEditMode(on) {
  editMode = on;
  notepadClickable = on; // outside move mode the notepad starts click-through again (see watchNotepadHover)
  for (const w of overlayWindows()) {
    w.setIgnoreMouseEvents(!on);
    w.setFocusable(on || w === notepadWin);
    w.setSkipTaskbar(true); // changing focusable can put it on the taskbar
    w.webContents.send('edit-mode', on);
    if (!on) w.setAlwaysOnTop(true, 'screen-saver');
  }
  updateVisibility();
}

// Whisperers, kept for cfg.whisperLinger seconds after they stop, then faded out over FADE_MS:
// clid -> { name, active, fading, until }
const recentWhispers = new Map();
const FADE_MS = 600;

function updateWhispers() {
  const now = Date.now();
  const recheck = (ms) => setTimeout(() => { updateWhispers(); updateVisibility(); }, ms + 50);
  const current = lastState ? [...lastState.clients.filter((c) => c.whisper), ...lastState.whispers] : [];
  const currentIds = new Set(current.map((c) => c.clid));
  for (const c of current) {
    if (!recentWhispers.get(c.clid)?.active) recordWhisper(c.name); // a new whisper, not one still going
    recentWhispers.set(c.clid, { name: c.name, active: true });
  }
  for (const [clid, w] of recentWhispers) {
    if (currentIds.has(clid)) continue;
    if (w.active) {
      // just stopped: linger
      w.active = false;
      w.until = now + cfg.whisperLinger * 1000;
      recheck(cfg.whisperLinger * 1000);
    }
    if (w.until > now) continue;
    if (!w.fading) {
      // linger over: fade out, then remove
      w.fading = true;
      w.until = now + FADE_MS;
      recheck(FADE_MS);
    } else {
      recentWhispers.delete(clid);
    }
  }
  sendAll('whispers', [...recentWhispers].map(([clid, { name, active, fading }]) => ({ clid, name, active, fading: !!fading })));
  sendWhisperHistory();
}

// "Recent whispers" box: one entry per person, newest first: { name, at, count }.
// count is how many separate whispers they've sent today. Saved so it survives a restart.
let whisperHistory = [];
const whisperHistoryPath = () => path.join(app.getPath('userData'), 'whisper-history.json');

function loadWhisperHistory() {
  try {
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    whisperHistory = JSON.parse(fs.readFileSync(whisperHistoryPath(), 'utf8')).filter((w) => w.at > dayAgo);
  } catch {
    whisperHistory = [];
  }
}

function recordWhisper(name) {
  const prev = whisperHistory.find((w) => w.name === name);
  whisperHistory = [{ name, at: Date.now(), count: (prev?.count || 0) + 1 }, ...whisperHistory.filter((w) => w !== prev)].slice(0, 30);
  fs.writeFile(whisperHistoryPath(), JSON.stringify(whisperHistory), () => {});
}

// With cfg.historySeconds set, the Recent whispers box stays hidden and only shows when its hotkey brings it up,
// for that many seconds (whispers don't bring it up), like the Recent alerts panel. 0 = always shown.
let historyUntil = 0;
let historyTimer = null;
function bumpHistory() {
  if (!(cfg.historySeconds > 0)) return;
  historyUntil = Date.now() + cfg.historySeconds * 1000;
  clearTimeout(historyTimer);
  historyTimer = setTimeout(updateVisibility, cfg.historySeconds * 1000 + 50);
}
const historyShowing = () => !(cfg.historySeconds > 0) || Date.now() < historyUntil;

function sendWhisperHistory() {
  if (!historyWin || historyWin.isDestroyed()) return;
  const live = new Set([...recentWhispers.values()].filter((w) => w.active).map((w) => w.name));
  historyWin.webContents.send('whisper-history', {
    items: whisperHistory.slice(0, Math.max(1, cfg.historyCount || 6)).map((w) => ({ ...w, live: live.has(w.name) })),
  });
}

function toggleHistoryBox() {
  cfg.whisperHistory = !cfg.whisperHistory;
  if (cfg.whisperHistory) bumpHistory(); // show it straight away, even if it then hides by itself
  saveConfig();
  updateVisibility();
}

// Hotkey: when the box hides by itself, it brings it up for its seconds (or puts it away if it's up);
// otherwise it turns the box on and off.
function historyHotkey() {
  if (!(cfg.historySeconds > 0) || !cfg.whisperHistory) return toggleHistoryBox();
  if (historyWin?.isVisible() && !historyWin.fadingOut) {
    historyUntil = 0;
    clearTimeout(historyTimer);
  } else {
    bumpHistory();
  }
  updateVisibility();
}

function toggleNotepad() {
  cfg.notepad = !cfg.notepad;
  saveConfig();
  updateVisibility();
}

const someoneWhispering = () => recentWhispers.size > 0;

// Waiting for FiveM: "only with FiveM" is on, the game isn't running and developer mode isn't on to stand in for it
function waitingForFiveM() {
  return cfg.onlyWithFiveM && !gameRunning && !cfg.devMode;
}

// Waiting for TeamSpeak: "only while TeamSpeak is open" is on and it isn't. Its program running counts, and so does
// ClientQuery answering (a TeamSpeak on another PC, see Connection), even with a wrong API key, so the overlay can say
// what's wrong. Not until either has been seen, so it doesn't flash up at launch.
function waitingForTeamSpeak() {
  return cfg.onlyWithTeamSpeak && !tsRunning && !['connected', 'error'].includes(lastState?.status);
}

// Shown unless the user hid it, or it's waiting for FiveM or TeamSpeak.
// Edit mode always shows both windows so you can position them without the game open.
function updateVisibility() {
  const allowed = !userHidden && !waitingForFiveM() && !waitingForTeamSpeak();
  const boxes = [
    ['overlay', overlay, editMode || allowed || alertsPanelOpen || Date.now() < overlayPeekUntil],
    ['whisper', whisperWin, editMode || (allowed && cfg.whisperPopup && someoneWhispering())],
    ['history', historyWin, editMode || (allowed && cfg.whisperHistory && historyShowing())],
    ['notepad', notepadWin, cfg.notepad && (editMode || allowed)],
    // A test report from Settings shows it even with the game closed
    ['stolen', stolenWin, editMode || stolenReports.some((r) => r.until) || (allowed && cfg.stolenBox && stolenReports.length > 0)],
    // Priority alerts show even if you've hidden the overlay: they're the ones you mustn't miss
    ['priority', priorityWin, editMode || priorityItems.length > 0],
    ['plate search', plateWin, plateOpen && !editMode],
  ];
  for (const [, win, show] of boxes) setShown(win, show);
  devLogChange('shown', 'overlay', `shown: ${boxes.filter((b) => b[2]).map((b) => b[0]).join(', ') || 'nothing'}` +
    ` | hidden by you: ${userHidden} | waiting for FiveM: ${waitingForFiveM()} | FiveM running: ${gameRunning}` +
    ` | waiting for TeamSpeak: ${waitingForTeamSpeak()} | TeamSpeak open: ${tsRunning} | move mode: ${editMode}`);
  if (tray) {
    tray.setToolTip(waitingForFiveM() ? 'TS3 Overlay (waiting for FiveM)' : waitingForTeamSpeak() ? 'TS3 Overlay (waiting for TeamSpeak)'
      : cfg.devMode ? 'TS3 Overlay (developer mode)' : 'TS3 Overlay');
  }
  buildTrayMenu();
}

// Shows/hides an overlay with a fade. Hiding: the page fades out, then the window hides.
// Showing: the window appears with its content still transparent, the page settles its size,
// then fades in (see 'fade' in preload.js), so it never visibly jumps size as it opens.
const FADE_OUT_MS = 220;
function setShown(win, show) {
  if (!win || win.isDestroyed()) return;
  if (show) {
    if (win.isVisible() && !win.fadingOut) return;
    clearTimeout(win.hideTimer);
    win.fadingOut = false;
    if (!win.isVisible()) {
      win.showInactive();
      win.setAlwaysOnTop(true, 'screen-saver');
    }
    win.webContents.send('fade', 'in');
  } else if (win.isVisible() && !win.fadingOut) {
    win.fadingOut = true;
    win.webContents.send('fade', 'out');
    win.hideTimer = setTimeout(() => {
      win.fadingOut = false;
      if (!win.isDestroyed()) win.hide();
    }, FADE_OUT_MS);
  }
}

function toggleOverlay() {
  userHidden = !userHidden;
  updateVisibility();
}

function resetPositions() {
  const defaults = [[overlay, defaultMainPos()], [whisperWin, defaultWhisperPos()], [historyWin, defaultHistoryPos()],
    [priorityWin, defaultPriorityPos()], [notepadWin, defaultNotepadPos()], [stolenWin, defaultStolenPos()]];
  for (const [win, pos] of defaults) {
    win.setPosition(...pos);
    Object.assign(cfg, { [win.posKeys[0]]: pos[0], [win.posKeys[1]]: pos[1] });
  }
  saveConfig();
}

// ---- TeamSpeak friends: a pop-up when one connects (cfg.friendAlerts), and green in the channel list (cfg.friendNames) ----
// Your friends are read (read-only) from TeamSpeak's own contacts list in %APPDATA%\TS3Client\settings.db: each
// contact is text like "Nickname=…\nFriend=0\n…\nIDS=<unique id>", where Friend=0 is a friend (1 blocked, 2 neutral)
// and Nickname is the custom name you gave them (how it's shown is cfg.friendNameStyle: see friendName in overlay.html).
let tsFriends = new Map(); // unique id -> { name: the custom name you gave them }
let tsFriendsError = '';
function loadTsFriends() {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(app.getPath('appData'), 'TS3Client', 'settings.db'), { readOnly: true });
    const next = new Map();
    for (const { value } of db.prepare('SELECT value FROM Contacts').all()) {
      const field = (k) => (String(value).match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
      if (field('Friend') === '0' && field('IDS')) {
        next.set(field('IDS').trim(), { name: (field('Nickname') || '').trim() });
      }
    }
    db.close();
    if (next.size !== tsFriends.size) startupLog(`TeamSpeak friends: ${next.size}`);
    const changed = JSON.stringify([...next]) !== JSON.stringify([...tsFriends]);
    tsFriends = next;
    tsFriendsError = '';
    if (changed) sendExtras(); // (a friend added, removed or renamed in TeamSpeak)
  } catch (e) {
    // Not installed here, or its settings are busy: keep the last list (logged once, not on every try)
    if (e.message !== tsFriendsError) startupLog(`couldn't read TeamSpeak friends: ${e.message}`);
    tsFriendsError = e.message;
  }
}
const friendSeen = new Map(); // unique id -> when we last popped up for them (reconnects don't repeat within a minute)
function onClientConnected({ uid, name }) {
  if (!cfg.friendAlerts || !uid || !tsFriends.has(uid) || uid === lastState?.myUid) return;
  if (Date.now() - (friendSeen.get(uid) || 0) < 60000) return;
  friendSeen.set(uid, Date.now());
  if (!overlay.isDestroyed()) overlay.webContents.send('toast', { kind: 'friend', title: 'Friend online', text: `${name || tsFriends.get(uid).name} connected to TeamSpeak`, seconds: 6 });
}

// ---- Boxes left off-screen (a monitor unplugged or rearranged): move them back to their default spot ----
// Default positions by each window's saved x key
const DEFAULT_POS = {
  x: () => defaultMainPos(), whisperX: () => defaultWhisperPos(), historyX: () => defaultHistoryPos(),
  priorityX: () => defaultPriorityPos(), notepadX: () => defaultNotepadPos(), stolenX: () => defaultStolenPos(),
};
// A box on any connected monitor (a second screen included) stays put. One whose saved spot isn't on any monitor
// is shown at its default spot for now, but its saved position is kept, so it goes back there when that monitor
// is connected again (unless you move it meanwhile, which saves the new spot as usual).
function rescueOffscreenBoxes() {
  const displays = screen.getAllDisplays().map((d) => d.bounds);
  // On screen = the top-left corner area (where you'd grab it) is on some monitor
  const onScreen = (x, y) => displays.some((d) => x + 20 >= d.x && x + 20 < d.x + d.width && y + 10 >= d.y && y + 10 < d.y + d.height);
  const moved = [];
  for (const w of overlayWindows()) {
    const [xKey, yKey] = w.posKeys || [];
    if (!xKey || !DEFAULT_POS[xKey] || cfg[xKey] == null) continue; // never moved: already at its default
    const saved = [cfg[xKey], cfg[yKey]];
    const [x, y] = w.getPosition();
    if (onScreen(...saved)) {
      if (x !== saved[0] || y !== saved[1]) w.setPosition(...saved); // its monitor is back
    } else if (!onScreen(x, y) || (x === saved[0] && y === saved[1])) {
      w.setPosition(...DEFAULT_POS[xKey]()); // not saved: its own spot is kept for when the monitor returns
      moved.push(xKey);
    }
  }
  if (moved.length) startupLog(`showing boxes whose monitor isn't connected on the main screen for now: ${moved.join(', ')}`);
}
let rescueTimer = null;
const rescueSoon = () => { clearTimeout(rescueTimer); rescueTimer = setTimeout(rescueOffscreenBoxes, 1500); };

// ---- FiveM in exclusive fullscreen: nothing can be drawn over it, so the overlay can't be seen ----
// FiveM keeps GTA's graphics settings in %APPDATA%\CitizenFX\gta5_settings.xml: <Windowed value="0"> is exclusive
// fullscreen (1 windowed, 2 borderless). Warned once per game session, as a Windows notification (it shows even
// over the game), and in Settings -> Overlay.
function fiveMFullscreen() {
  try {
    const xml = fs.readFileSync(path.join(app.getPath('appData'), 'CitizenFX', 'gta5_settings.xml'), 'utf8');
    const m = xml.match(/<Windowed\s+value="(\d+)"/i);
    return m ? m[1] === '0' : null;
  } catch {
    return null; // not found: can't tell
  }
}
// Switching back to borderless clears it again: the notification is removed, and Settings' warning hides.
let fullscreenWarned = false;
let fullscreenNote = null;
function checkFullscreen() {
  const full = fiveMFullscreen() === true;
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('fivem-fullscreen', full);
  if (!full) {
    if (fullscreenWarned) startupLog('FiveM is no longer in exclusive fullscreen');
    fullscreenNote?.close();
    fullscreenNote = null;
    fullscreenWarned = false; // warn again if it's switched back to fullscreen
    return;
  }
  if (!gameRunning || fullscreenWarned) return;
  fullscreenWarned = true;
  startupLog('FiveM is set to exclusive fullscreen: the overlay can\'t show over it');
  try {
    fullscreenNote = new Notification({
      title: "TS3 Overlay can't show over FiveM",
      body: 'FiveM is in exclusive fullscreen, which hides every overlay. In FiveM go to Settings → Graphics → Screen Type → Windowed Borderless.',
    });
    fullscreenNote.show();
  } catch {}
}

// FiveM runs as FiveM.exe plus a build-specific game process (e.g. FiveM_b3258_GTAProcess.exe), which is the game
// itself (its main menu included) and always ends when the game is closed. Only that one counts: FiveM's helpers can
// outlive the game (FiveM_SteamChild.exe stays while Steam runs when FiveM is started from Steam, and sits under
// Steam in Task Manager), which kept the overlay on after closing FiveM.
const FIVEM_GAME = /^"(FiveM_[^"]*GTAProcess\.exe)"/im;
// TeamSpeak 3's program, looked for in the same list (for "Only show the overlay while TeamSpeak is open")
const TS3_CLIENT = /^"ts3client_win(?:64|32)\.exe"/im;
function checkFiveM() {
  execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true }, (err, out) => {
    if (err) return;
    const tsOpen = TS3_CLIENT.test(String(out));
    if (tsOpen !== tsRunning) {
      tsRunning = tsOpen;
      devLog('teamspeak', `TeamSpeak ${tsOpen ? 'opened' : 'closed'}`);
      updateVisibility();
    }
    const found = String(out).match(FIVEM_GAME);
    const running = !!found;
    if (running !== gameRunning) {
      // (which FiveM processes there were, so a wrong "running" can be traced in startup.log)
      const fivem = [...new Set((String(out).match(/^"FiveM[^"]*\.exe"/gim) || []).map((s) => s.replace(/"/g, '')))];
      startupLog(`FiveM ${running ? `started (${found[1]})` : 'closed'}${fivem.length ? ` | FiveM processes: ${fivem.join(', ')}` : ''}`);
      gameRunning = running;
      updateVisibility();
      if (running) setTimeout(checkFullscreen, 5000); // once the game has settled
      else { fullscreenWarned = false; fullscreenNote?.close(); fullscreenNote = null; } // warn again next session if still fullscreen
    }
  });
}

const startupShortcut = () =>
  path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'TS3 Overlay.lnk');

// Auto-start via a shortcut in the Windows Startup folder (shown in Task Manager > Startup apps).
// The portable exe unpacks to a temp folder each run, so the shortcut points at the real .exe.
// When run unpackaged, it points at electron.exe with this app's folder as the argument.
function applyLoginItem() {
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  const lnk = startupShortcut();
  try {
    if (cfg.startWithWindows) {
      shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'replace' : 'create', {
        target: exe,
        args: (app.isPackaged ? '' : `"${app.getAppPath()}" `) + '--autostart',
        cwd: path.dirname(exe),
        description: 'TS3 Overlay',
      });
    } else if (fs.existsSync(lnk)) {
      fs.unlinkSync(lnk);
    }
  } catch (e) {
    startupLog(`could not update startup shortcut: ${e.message}`);
  }
  // Older versions registered a Run-key entry instead; remove it so there's only one way in.
  app.setLoginItemSettings({ openAtLogin: false, name: 'TS3 Overlay', path: exe });
}

// First [TAG] in the TeamSpeak name that contains a digit, e.g. "[2L51] G. Mireles" -> "2L51".
// Tags without digits like [OFF] are status markers, not callsigns.
// ---- Chat tester (developer mode; see openChatTester) ----
let testerWin = null;
let simulating = false; // true while a line from the chat tester is being handled
let chatTrace = null; // what happened to that line, for the tester to show
let pretendTsName = null; // the tester's stand-in for your TeamSpeak name (null = the real one)
// Your TeamSpeak name, for your callsign, your surname and whether you're on duty
const myTsName = () => (cfg.devMode && pretendTsName != null ? pretendTsName : lastState?.myName || '');
// One thing that happened to a chat line: to the developer log, and to the chat tester if the line came from it
function chatNote(text) {
  devLog(simulating ? 'simulated chat' : 'chat', text);
  chatTrace?.push(text);
}

function detectCallsign() {
  const name = myTsName();
  for (const m of name.matchAll(/\[([^\]]+)\]/g)) if (/\d/.test(m[1])) return m[1].trim();
  return '';
}

function alertKeywords() {
  const main = cfg.callsign.trim() || detectCallsign();
  const extra = cfg.callsignExtra.split(',').map((s) => s.trim());
  return [main, ...extra].filter(Boolean);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Police (LAPD) and NATO spellings for each letter
const PHONETIC = {
  A: ['Adam', 'Alpha'], B: ['Boy', 'Bravo'], C: ['Charles', 'Charlie'], D: ['David', 'Delta'],
  E: ['Edward', 'Echo'], F: ['Frank', 'Foxtrot'], G: ['George', 'Golf'], H: ['Henry', 'Hotel'],
  I: ['Ida', 'India'], J: ['John', 'Juliet', 'Juliett'], K: ['King', 'Kilo'], L: ['Lincoln', 'Lima'],
  M: ['Mary', 'Mike'], N: ['Nora', 'November'], O: ['Ocean', 'Oscar'], P: ['Paul', 'Papa'],
  Q: ['Queen', 'Quebec'], R: ['Robert', 'Romeo'], S: ['Sam', 'Sierra'], T: ['Tom', 'Tango'],
  U: ['Union', 'Uniform'], V: ['Victor'], W: ['William', 'Whiskey'], X: ['X-ray', 'Xray'],
  Y: ['Young', 'Yankee'], Z: ['Zebra', 'Zulu'],
};

// Whole-word matcher for a keyword. Callsigns (letters + numbers, e.g. 2L51 or R40D) also match
// spaced/dashed and phonetic forms: "2 Lincoln 51", "2-L-51", "Robert 40 David".
function keywordRegex(k) {
  let core = escapeRe(k);
  const compact = k.replace(/[\s-]/g, '');
  if (cfg.phoneticCallsigns && /^[a-z0-9]+$/i.test(compact) && /\d/.test(compact) && /[a-z]/i.test(compact)) {
    const tokens = compact.match(/\d+|[a-z]/gi);
    const part = (t) => (/\d/.test(t) ? t : `(?:${[t, ...PHONETIC[t.toUpperCase()]].map(escapeRe).join('|')})`);
    const join = (ts) => ts.map(part).join('[\\s-]*');
    // The leading part, up to the first number, may be dropped: "Lincoln 51" for 2L51, "Nora 1" for D4N1. Only if a
    // number still follows the letters, though: 117B would be just "Boy" (or "B"), which is said all the time.
    // It can't be swapped for another one: the lookbehind stops "3 Lincoln 51" and "D5 Nora 1" from matching.
    const first = tokens.findIndex((t) => /\d/.test(t));
    const lead = tokens.slice(0, first + 1);
    const rest = tokens.slice(first + 1);
    if (cfg.shortCallsigns && rest.some((t) => /\d/.test(t))) {
      core = `(?:${join(lead)}[\\s-]*|(?<!\\d[\\s-]*))` + join(rest);
    } else {
      core = tokens.map(part).join('[\\s-]*');
    }
  }
  return new RegExp(`(^|[^A-Za-z0-9])${core}($|[^A-Za-z0-9])`, 'i');
}

// Surname from your TeamSpeak name, ignoring tags, bracketed notes and nicknames after / or |:
//   "[2L51] G. Mireles (Test)" -> "Mireles", "[240K93] E. Sledge / Jugz" -> "Sledge"
function tsSurname() {
  const name = myTsName()
    .replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ') // [tags] (notes) {notes}
    .split(/[\/|]/)[0]; // "Name / Nickname"
  const words = name.split(/\s+/).map((w) => w.replace(/[^\p{L}'-]/gu, '')).filter((w) => w.length > 1);
  return words[words.length - 1] || '';
}

// Names that count as you in chat: every name in the Character name setting (comma-separated, for people with
// several characters), AND the surname in your current TeamSpeak name, always. Both, because people set one in
// Settings and retag in TeamSpeak for another: "Elijah Sledge" set, playing "[Air 21] B. Morrison" -> your own
// "Brihanna Morrison says: Air 21…" isn't an alert.
function myChatNames() {
  const set = cfg.characterName.split(',').map((s) => s.trim());
  return [...new Set([...set, tsSurname()].filter(Boolean))];
}
const myChatName = () => myChatNames().join(' / '); // for the alerts log
const nameMatcher = (names) => new RegExp(`(^|[^A-Za-z])(?:${names.map(escapeRe).join('|')})($|[^A-Za-z])`, 'i');

// Speaker part of a chat line: "[20:52:00] ** [S: 1 | CH: BASE] Henry Warren says: ..." -> "** Henry Warren says".
// Bracket groups are dropped first so the colons in timestamps and radio tags don't count.
function isMyMessage(line) {
  const text = line.replace(/\[[^\]]*\]/g, ' ');
  const colon = text.indexOf(':');
  let speaker = colon === -1 ? text.slice(0, 60) : text.slice(0, colon); // no colon: /me style "* Name does…"
  // "Emma Myers says (to Gaspar Mireles):" is someone talking to you, so drop the "(to …)" part
  speaker = speaker.replace(/\(to [^)]*\)/gi, ' ');
  // Outgoing PMs name the recipient, not you: "(( PM to (320) Estel Tonra: 2L51 ))"
  if (/\bPM to\b/i.test(speaker)) return true;
  const names = myChatNames();
  return names.length > 0 && nameMatcher(names).test(speaker);
}

// Every matching chat line and what was done with it, to diagnose unexpected (or missing) beeps.
function logAlert(result, keyword, line) {
  const what = simulating ? `${result} (simulated)` : result;
  const entry = `${new Date().toLocaleString()} | ${what} | keyword "${keyword}" | my name "${myChatName()}" | ${line}\n`;
  fs.appendFile(path.join(app.getPath('userData'), 'alerts.log'), entry, () => {});
  devLog('alert', `→ ${what} | keyword "${keyword}" | my name "${myChatName()}"`);
  chatTrace?.push(`→ ${result} (keyword "${keyword}")`);
}

// True if the line is addressed to you: "Emma Myers says (to Gaspar Mireles): …"
function isSpokenToMe(line) {
  const names = myChatNames();
  if (!names.length) return false;
  const nameRe = nameMatcher(names);
  return [...line.matchAll(/\(to ([^)]*)\)/gi)].some((m) => nameRe.test(m[1]));
}

// ---- Priority alerts: urgent phrases on the radio, shown in their own red box ----

// Which radio source a chat line came from, or null if it isn't radio:
//   "[18:28:18] **HQ Milena Torres: …"                -> "HQ"
//   "[20:52:00] ** [S: 1 | CH: BASE] Henry Warren says: …" -> "BASE"
function radioSource(line) {
  const t = line.replace(/^\[\d{1,2}:\d{2}:\d{2}\]\s*/, '');
  if (/^\*\*\s*HQ\b/i.test(t)) return 'HQ';
  const m = t.match(/^\*\*\s*\[S:\s*\d+\s*\|\s*CH:\s*([^\]]+)\]/i);
  return m ? m[1].trim().toUpperCase() : null;
}

// The readable part for the box: "Milena Torres: Any unit…" (drops timestamp and radio tags)
const radioText = (line) => line
  .replace(/^\[\d{1,2}:\d{2}:\d{2}\]\s*/, '')
  .replace(/^\*\*\s*HQ\s*/i, '')
  .replace(/^\*\*\s*\[S:[^\]]*\]\s*/i, '');

// On duty = your TeamSpeak name has a callsign tag (e.g. [2L51]) and no [OFF] tag.
// A callsign typed into Settings doesn't count, so it can't keep priority alerts on while off duty.
function isOnDuty() {
  const name = myTsName();
  return !/\[\s*OFF\s*\]/i.test(name) && !!detectCallsign();
}

const listSetting = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);

// Whole-phrase match, flexible about spacing: "officer down" also matches "Officer  down!"
const phraseRegex = (p) =>
  new RegExp(`(^|[^A-Za-z0-9])${escapeRe(p).replace(/\s+/g, '\\s+')}($|[^A-Za-z0-9])`, 'i');

let priorityItems = []; // shown in the red box, newest first: { id, at, phrase, source, text }
const lastPriority = new Map(); // phrase -> time, for the per-phrase cooldown
let priorityTimer = null;

// Returns true when the line was a priority alert (so the normal callsign beep is skipped).
// Panic alarms are system lines, not radio, and always look exactly like:
//   "[20:51:14] [LSSD PANIC ALARM] Deputy Sheriff (Bonus I) Ryleigh Hearst activated their panic alarm at Rancho"
// Only that shape counts: a "[<DEPT> PANIC ALARM]" tag at the start (after the timestamp) AND "activated their panic alarm".
const PANIC_LINE = /^(?:\[\d{1,2}:\d{2}:\d{2}\]\s*)?\[([A-Z0-9 ]*?)\s*PANIC ALARM\]\s*(.*\bactivated their panic alarm\b.*)$/;
function panicAlarm(line) {
  const m = line.trim().match(PANIC_LINE);
  if (!m) return null;
  const text = m[2].trim();
  // Cooldown per alarm (who and where), so two different deputies' alarms both show.
  // Silent: the game already plays its own panic alarm sound.
  return { phrase: 'Panic alarm', source: m[1].trim() || 'PANIC', text, key: `panic:${text.toLowerCase()}`, sound: 'off' };
}

// A radio line on a wanted channel (or HQ) containing one of the priority phrases
function priorityPhraseHit(line) {
  const source = radioSource(line);
  if (!source) return null;
  const channels = listSetting(cfg.priorityChannels).map((c) => c.toUpperCase());
  const fromWanted = source === 'HQ' ? cfg.priorityHQ : channels.length === 0 || channels.includes(source);
  if (!fromWanted) return null;
  const said = line.replace(/\(to [^)]*\)/gi, ' ');
  const phrase = listSetting(cfg.priorityPhrases).find((p) => phraseRegex(p).test(said));
  return phrase ? { phrase, source, text: radioText(line), key: phrase.toLowerCase() } : null;
}

function checkPriority(line) {
  if (!cfg.priorityAlerts) return false;
  const hit = (cfg.priorityPanic && panicAlarm(line)) || priorityPhraseHit(line);
  if (!hit) return false;
  const { phrase, source, text, key, sound } = hit;
  // Always required, not settings: only while on duty, and never your own radio calls / panic
  if (!isOnDuty()) {
    logAlert('skipped priority (off duty)', phrase, line);
    return false;
  }
  if (isMyMessage(line)) { // your own radio calls: expected, and not in alerts.log
    chatNote(`→ priority "${phrase}" in your own radio call: ignored`);
    return true;
  }
  const now = Date.now();
  if (now - (lastPriority.get(key) || 0) < cfg.priorityCooldown * 1000) {
    logAlert('skipped priority (cooldown)', phrase, line);
    return true;
  }
  lastPriority.set(key, now);
  logAlert('PRIORITY', phrase, line);
  rememberAlert('PRIORITY', line);
  showPriority({ phrase, source, text, sound }); // sound undefined = the chosen priority sound
  return true;
}

function showPriority({ phrase, source, text, sound = cfg.prioritySound }) {
  priorityItems = [{ id: Date.now(), at: Date.now(), phrase, source, text }, ...priorityItems].slice(0, 3);
  if (!overlay.isDestroyed() && sound !== 'off') {
    overlay.webContents.send('alert', { sound, volume: cfg.alertVolume });
  }
  sendPriority();
  updateVisibility();
  // Each alert stays prioritySeconds; the box fades out when the last one expires
  clearTimeout(priorityTimer);
  const expire = () => {
    const cutoff = Date.now() - Math.max(3, cfg.prioritySeconds) * 1000;
    const before = priorityItems.length;
    priorityItems = priorityItems.filter((p) => p.at > cutoff);
    if (priorityItems.length !== before) { sendPriority(); updateVisibility(); }
    if (priorityItems.length) priorityTimer = setTimeout(expire, 1000);
  };
  priorityTimer = setTimeout(expire, 1000);
}

function sendPriority() {
  if (priorityWin && !priorityWin.isDestroyed()) priorityWin.webContents.send('priority', { items: priorityItems, dismissKey: cfg.hotkeyDismiss });
}

// The dismiss hotkey also clears the "Last panic" line
function dismissPriority() {
  if (lastPanicInfo) clearLastPanic();
  if (!priorityItems.length) return;
  priorityItems = [];
  clearTimeout(priorityTimer);
  sendPriority();
  updateVisibility();
}

// ---- Last panic: the latest panic alarm stays as a line under the channel list for 30 minutes ----
//   "Deputy Sheriff (Bonus I) Ryleigh Hearst activated their panic alarm at Rancho" -> who / where
const LAST_PANIC_MS = 30 * 60 * 1000;
let lastPanicInfo = null; // { at, who, where }
let lastPanicTimer = null;
function recordPanic(text, ms = LAST_PANIC_MS) {
  const m = text.match(/^(.*?)\s+activated their panic alarm(?:\s+at\s+(.+?))?\.?$/i);
  lastPanicInfo = { at: Date.now(), who: (m?.[1] || text).trim(), where: (m?.[2] || '').trim() };
  clearTimeout(lastPanicTimer);
  lastPanicTimer = setTimeout(clearLastPanic, ms);
  sendExtras();
}
function clearLastPanic() {
  lastPanicInfo = null;
  clearTimeout(lastPanicTimer);
  sendExtras();
}

// ---- Shift timer: how long you've been on duty (your TeamSpeak name has a callsign and no [OFF]) ----
// Kept in the settings so a restart mid-shift doesn't reset it. Not being seen on duty for over 30 minutes (off
// TeamSpeak, game closed overnight) means the next time is a new shift.
const SHIFT_GAP_MS = 30 * 60 * 1000;
function updateShift(s) {
  if (!s.inServer || !s.myName) return; // not on TeamSpeak: can't tell, leave it as it is
  const now = Date.now();
  if (!isOnDuty()) {
    if (cfg.dutySince) { cfg.dutySince = null; saveConfig(); sendExtras(); }
    return;
  }
  if (!cfg.dutySince || now - (cfg.dutySeen || 0) > SHIFT_GAP_MS) {
    Object.assign(cfg, { dutySince: now, dutySeen: now });
    saveConfig();
    sendExtras();
  } else if (now - cfg.dutySeen > 60000) {
    cfg.dutySeen = now; // saved once a minute at most
    saveConfig();
  }
}

// What the channel list shows besides the list itself: shift timer and last panic
function sendExtras() {
  if (!overlay || overlay.isDestroyed()) return;
  const demo = Date.now() < demoUntil ? demoKind : null; // What's new "Show me"
  overlay.webContents.send('extras', {
    dutySince: demo === 'shift' ? Date.now() - 134 * 60000 : cfg.shiftTimer && isOnDuty() ? cfg.dutySince : null,
    demoMuted: demo === 'muted',
    panic: cfg.lastPanic ? lastPanicInfo : null,
    dismissKey: cfg.hotkeyDismiss,
    friends: cfg.friendNames ? Object.fromEntries(tsFriends) : {}, // unique id -> { name } (see loadTsFriends)
  });
}

// ---- TAC alert: a ticked TAC channel getting busy (going over the "more than" number) ----
const TAC_ALERT_COOLDOWN_MS = 3 * 60 * 1000;
let prevTac = null; // short names busy last time (null = not on a server, so the first look doesn't alert)
const tacAlertedAt = new Map();
function checkTacAlert(s) {
  if (!s.inServer) return (prevTac = null);
  const now = new Set((s.tac || []).map((t) => t.short || t.name));
  const before = prevTac;
  prevTac = now;
  if (!before || !cfg.tacTracker || !cfg.tacAlert) return;
  for (const t of s.tac || []) {
    const key = t.short || t.name;
    if (before.has(key) || Date.now() - (tacAlertedAt.get(key) || 0) < TAC_ALERT_COOLDOWN_MS) continue;
    tacAlertedAt.set(key, Date.now());
    if (overlay.isDestroyed()) return;
    if (cfg.tacAlertSound !== 'off') overlay.webContents.send('alert', { sound: cfg.tacAlertSound, volume: cfg.alertVolume });
    overlay.webContents.send('toast', { kind: 'tac', title: `${key} now has ${t.count}`, text: t.name !== key ? t.name : '', seconds: 8 });
  }
}

// Ticked TAC channels with anyone in them, with who (all TAC channels if none are ticked), busiest first
function tacPeopleNow() {
  const all = (ts?.tacPeople || []).filter((t) => t.count > 0);
  const shown = new Set((cfg.tacShown || []).map((n) => String(n).toLowerCase()));
  const ticked = all.filter((t) => shown.has(t.short.toLowerCase()) || shown.has(t.name.toLowerCase()));
  return (shown.size ? ticked : all).sort((a, b) => b.count - a.count).map(({ short, name, count, people }) => ({ short, name, count, people }));
}

// ---- Radio log: the last radio lines, for the hotkey panel ----
let radioLog = []; // newest first: { at, source, text }
function recordRadio(line) {
  const source = radioSource(line);
  if (!source) return;
  radioLog = [{ at: Date.now(), source, text: radioText(line), sim: simulating || undefined }, ...radioLog].slice(0, 20);
  chatTrace?.push(`→ radio (${source}): added to the radio log`);
  if (alertsPanelOpen && panelKind === 'radio') sendAlertsPanel();
}

// ---- Plate search: a small box to type a plate (or car) into, searching the stolen vehicles list ----
let plateOpen = false;
function sendPlateSearch() {
  if (!plateWin || plateWin.isDestroyed()) return;
  plateWin.webContents.send('plate-search', { open: plateOpen, items: stolenReports, hotkey: cfg.hotkeyPlate });
}
function openPlateSearch() {
  if (plateOpen) return closePlateSearch();
  plateOpen = true;
  sendPlateSearch();
  updateVisibility();
  plateWin.focus(); // takes the keyboard from the game until it closes
  plateWin.setSkipTaskbar(true);
}
function closePlateSearch() {
  if (!plateOpen) return;
  plateOpen = false;
  sendPlateSearch();
  if (plateWin.isFocused()) plateWin.blur();
  updateVisibility();
}
ipcMain.on('plate-close', closePlateSearch);

// Test from Settings uses what's currently picked there (saved or not); from the tray, the saved settings.
ipcMain.on('test-priority', (_e, opts = {}) => showPriority({
  phrase: listSetting(opts.phrases ?? cfg.priorityPhrases)[0] || 'officer needs help',
  source: 'HQ',
  text: 'Test alert: this is how a priority call will look.',
  sound: opts.sound,
}));

// ---- Stolen vehicles: dispatch stolen-plate reports, listed in their own box for cfg.stolenMinutes ----
//   "[19:15:10] [DISPATCH] Adam Xhaka (Phone number: 01741323) has reported a Sultan Classic Sedan plate as stolen at 25/SEP/2026 - 19:15:10."
//   "[17:21:11] [DISPATCH] Brian Garcia has reported a Bravado Buffalo SX plate YQU930 as stolen as a law enforcement officer."
//   "[18:48:14] [DISPATCH] Niko Markov (Phone number: 2128) has reported their Sultan Classic Sedan with plate UXD920 stolen at 04/OCT/2026 - 18:48:15."
// (members of the public give a phone number; officers don't; the plate is given in some wordings)
const STOLEN_LINE = /\[DISPATCH\]\s*(.+?)\s*(?:\(Phone number:\s*([^)]*)\)\s*)?has reported (?:an?|their)\s+(.+?)(?:\s+(?:with\s+)?plate(?:\s+(?!as\b)([A-Z0-9][A-Z0-9 -]{0,9}?))?)?\s+(?:as\s+)?stolen\b(.*)/i;
let stolenReports = []; // newest first: { at, vehicle, plate?, reporter, phone?, officer?, until? } (until: test reports expire sooner)
const stolenPath = () => path.join(app.getPath('userData'), 'stolen-vehicles.json');
const stolenExpiry = (r) => r.until ?? r.at + Math.max(1, cfg.stolenMinutes || 60) * 60000;

function loadStolen() {
  try {
    stolenReports = JSON.parse(fs.readFileSync(stolenPath(), 'utf8')).filter((r) => stolenExpiry(r) > Date.now());
  } catch {
    stolenReports = [];
  }
}

// Test reports (from Settings, or the chat tester's) aren't kept
const saveStolen = () => fs.writeFile(stolenPath(), JSON.stringify(stolenReports.filter((r) => !r.until && !r.sim)), () => {});

function addStolen(report) {
  // The same report twice in a row (e.g. repeated by the server) is listed once
  const dupe = stolenReports.find((r) => r.vehicle === report.vehicle && r.plate === report.plate && r.phone === report.phone && report.at - r.at < 60000);
  if (dupe) return;
  stolenReports = [report, ...stolenReports].slice(0, 30);
  saveStolen();
  sendStolen();
  updateVisibility();
}

function checkStolen(line) {
  const m = line.match(STOLEN_LINE);
  if (!m) return false;
  // Plates come in capitals; a lowercase word after "plate" is just a word, not a plate
  const plate = m[4]?.trim();
  addStolen({
    at: Date.now(),
    reporter: m[1].trim(),
    phone: m[2]?.trim() || undefined,
    vehicle: m[3].trim(),
    plate: plate && plate === plate.toUpperCase() ? plate : undefined,
    officer: /law enforcement officer/i.test(m[5] || '') || undefined,
    sim: simulating || undefined, // from the chat tester: listed, and spotted like a real one, but not kept
  });
  return true;
}

function pruneStolen() {
  const kept = stolenReports.filter((r) => stolenExpiry(r) > Date.now());
  if (kept.length === stolenReports.length) return;
  stolenReports = kept;
  saveStolen();
  sendStolen();
  updateVisibility();
}

// A plate from the Stolen vehicles list turning up in chat (a plate check, a radio call, an ANPR hit…): alert with
// the callsign alert sound, and flash it in the box. Matched as a whole plate, spaces/dashes inside it optional
// ("YQU930" = "YQU 930"), and in capitals as plates are shown in game: a plate made of a word (e.g. WEAPON) must not
// fire on that word in ordinary chat ("Equipping service weapon"). The same plate alerts at most once a minute; never
// for your own lines.
const stolenSpottedAt = new Map(); // plate -> when it last alerted
function checkStolenSpotted(line) {
  if (!cfg.stolenSpotted) return;
  for (const r of stolenReports) {
    if (!r.plate || r.until) continue; // (test reports don't count)
    const chars = r.plate.replace(/[\s-]/g, '').split('').map(escapeRe);
    if (chars.length < 3 || !new RegExp(`(^|[^A-Za-z0-9])${chars.join('[\\s-]?')}($|[^A-Za-z0-9])`).test(line)) continue;
    if (cfg.ignoreOwnMessages && isMyMessage(line)) return void chatTrace?.push(`→ stolen plate ${r.plate} in your own message: ignored`);
    if (Date.now() - (stolenSpottedAt.get(r.plate) || 0) < 60000) {
      chatTrace?.push(`→ stolen plate ${r.plate}: already alerted in the last minute`);
      continue;
    }
    stolenSpottedAt.set(r.plate, Date.now());
    logAlert('STOLEN PLATE', r.plate, line);
    rememberAlert(`STOLEN ${r.plate}`, line);
    stolenPlateAlert(r, line);
  }
}

// The alert itself: sound, pop-up, and the row flashing in the box
function stolenPlateAlert(r, line) {
  playAlert();
  if (!overlay.isDestroyed()) {
    overlay.webContents.send('toast', { kind: 'stolen', title: `Stolen plate: ${r.plate} · ${r.vehicle}`, text: line.length > 160 ? line.slice(0, 157) + '…' : line, seconds: 10 });
  }
  if (stolenWin && !stolenWin.isDestroyed()) stolenWin.webContents.send('stolen-spotted', r.plate);
}

// From Settings: a test stolen vehicle, then a made-up radio call mentioning its plate (shown even with the game
// closed, like the test report)
ipcMain.on('test-stolen-spotted', () => {
  const at = Date.now();
  const r = { at, until: at + 20000, reporter: 'Test Caller', officer: true, vehicle: 'Bravado Buffalo SX (test)', plate: 'TEST123' };
  addStolen(r);
  setTimeout(pruneStolen, 20500);
  overlayPeekUntil = at + 15000; // the pop-up is on the channel list's overlay: show it for the test even without the game
  updateVisibility();
  setTimeout(updateVisibility, 15100);
  setTimeout(() => stolenPlateAlert(r, '[00:00:00] ** [S: 1 | CH: DISP-5] Test Unit says: 10-28 on TEST123, heading north on Elgin (test)'), 1500);
});
let overlayPeekUntil = 0;

function sendStolen() {
  if (plateOpen) sendPlateSearch();
  if (!stolenWin || stolenWin.isDestroyed()) return;
  stolenWin.webContents.send('stolen', { items: stolenReports.slice(0, Math.max(1, cfg.stolenCount || 5)) });
}

function toggleStolenBox() {
  cfg.stolenBox = !cfg.stolenBox;
  saveConfig();
  updateVisibility();
}

// From Settings: a sample report that goes away after 15 seconds and isn't saved
ipcMain.on('test-stolen', () => {
  const at = Date.now();
  addStolen({ at, until: at + 15000, reporter: 'Test Caller', phone: '01234567', vehicle: 'Sultan Classic Sedan (test)', plate: 'TEST123' });
  setTimeout(pruneStolen, 15500);
});

function onChatLine(line) {
  devLog(simulating ? 'simulated chat' : 'chat', line);
  recordRadio(line);
  const panic = panicAlarm(line);
  if (panic && !isMyMessage(line)) {
    recordPanic(panic.text);
    if (simulating) lastPanicInfo.sim = true;
    chatTrace?.push(`→ panic alarm: ${cfg.lastPanic ? 'shown as the last panic' : 'noted (the last panic line is off in Settings)'}`);
  }
  if (checkStolen(line)) return chatNote('→ stolen vehicle report: added to the stolen vehicles list');
  checkStolenSpotted(line);
  if (checkPriority(line)) return;
  // Keywords only count in what was said; "(to Gaspar Mireles)" is handled by its own setting below
  const text = line.replace(/\(to [^)]*\)/gi, ' ');
  const hit = alertKeywords().find((k) => keywordRegex(k).test(text)) ||
    (cfg.alertSpokenTo && isSpokenToMe(line) ? '(to me)' : null);
  if (!hit) return;
  // your own lines: expected, and not in alerts.log (it was every line you said)
  if (cfg.ignoreOwnMessages && isMyMessage(line)) return chatNote(`→ keyword "${hit}" ignored: your own message`);
  rememberAlert(hit, line); // cooldown-silenced mentions still count as ones you might have missed
  const now = Date.now();
  if (now - lastAlert < cfg.alertCooldown * 1000) return logAlert('skipped (cooldown)', hit, line);
  lastAlert = now;
  logAlert('BEEP', hit, line);
  playAlert();
  if (cfg.alertPopup && !overlay.isDestroyed()) {
    overlay.webContents.send('toast', { kind: 'callsign', text: line.length > 160 ? line.slice(0, 157) + '…' : line });
  }
}

// ---- Chat tester (developer mode) ----
// A window to type in-game chat lines without FiveM: each goes through onChatLine exactly like a line read from the
// game, so callsign alerts, priority alerts, the radio log, panic alarms and stolen vehicles can all be tried, and
// the window shows what each line did. What a simulated line causes is marked: "(simulated)" in alerts.log and the
// developer log; its stolen reports and recent alerts aren't kept, and "Clear test data" removes them. It can also
// stand in a TeamSpeak name (your callsign and surname, and on duty), forgotten when the window closes.
// It isn't a test of reading FiveM's chat itself (chatwatch.js).
function openChatTester() {
  if (!cfg.devMode) return false;
  if (testerWin && !testerWin.isDestroyed()) {
    testerWin.focus();
    return true;
  }
  testerWin = new BrowserWindow({
    width: 640,
    height: 760,
    minWidth: 480,
    minHeight: 480,
    title: 'TS3 Overlay chat tester',
    autoHideMenuBar: true,
    backgroundColor: '#15171c',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), devTools: !app.isPackaged },
  });
  testerWin.on('closed', () => {
    testerWin = null;
    pretendTsName = null;
  });
  testerWin.loadFile('chat-tester.html');
  return true;
}
function closeChatTester() {
  if (testerWin && !testerWin.isDestroyed()) testerWin.close();
  pretendTsName = null;
}
const fromTester = (e) => !!cfg.devMode && !!testerWin && !testerWin.isDestroyed() && e.sender === testerWin.webContents;

ipcMain.handle('open-chat-tester', () => (openChatTester() ? '' : 'Save with Developer mode on first.'));
// What the tester needs for its examples and warnings
ipcMain.handle('chat-tester-info', () => ({
  chatOn: !!cfg.callsignAlerts,
  keywords: alertKeywords(),
  names: myChatNames(),
  tsName: lastState?.myName || '',
  pretendName: pretendTsName,
  onDuty: isOnDuty(),
  priorityAlerts: !!cfg.priorityAlerts,
  priorityHQ: !!cfg.priorityHQ,
  priorityPanic: !!cfg.priorityPanic,
  channels: listSetting(cfg.priorityChannels),
  phrases: listSetting(cfg.priorityPhrases),
  stolenPlates: stolenReports.filter((r) => r.plate && !r.until).map((r) => r.plate),
  ignoreOwn: !!cfg.ignoreOwnMessages,
}));
ipcMain.handle('chat-tester-line', (e, line) => {
  if (!fromTester(e)) return null;
  const text = String(line ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 500);
  if (!text) return null;
  simulating = true;
  chatTrace = [];
  try {
    onChatLine(text);
  } catch (err) {
    chatTrace.push(`error: ${err?.message || err}`);
  } finally {
    simulating = false;
  }
  const notes = chatTrace;
  chatTrace = null;
  return { line: text, notes };
});
ipcMain.handle('chat-tester-name', (e, name) => {
  if (!fromTester(e)) return false;
  pretendTsName = name == null ? null : String(name).trim().slice(0, 100);
  devLog('simulated chat', pretendTsName == null ? 'TeamSpeak name: back to the real one' : `TeamSpeak name stood in as "${pretendTsName}"`);
  sendExtras(); // (the shift timer follows "on duty")
  return true;
});
ipcMain.handle('chat-tester-clear', (e) => {
  if (!fromTester(e)) return false;
  stolenReports = stolenReports.filter((r) => !r.sim);
  recentAlerts = recentAlerts.filter((a) => !a.sim);
  radioLog = radioLog.filter((r) => !r.sim);
  if (lastPanicInfo?.sim) clearLastPanic();
  sendStolen();
  if (alertsPanelOpen) sendAlertsPanel();
  sendExtras();
  updateVisibility();
  devLog('simulated chat', 'test data cleared');
  return true;
});

// Recent alerts for the "missed alerts" panel, newest first: { at, keyword, line }.
// Saved to recent-alerts.json so they survive a restart; entries older than a day are dropped.
let recentAlerts = [];
let alertsPanelOpen = false;
let alertsPanelTimer = null;
const recentAlertsPath = () => path.join(app.getPath('userData'), 'recent-alerts.json');

function loadRecentAlerts() {
  try {
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    recentAlerts = JSON.parse(fs.readFileSync(recentAlertsPath(), 'utf8')).filter((a) => a.at > dayAgo);
  } catch {
    recentAlerts = [];
  }
}

function rememberAlert(keyword, line) {
  recentAlerts.unshift({ at: Date.now(), keyword, line, sim: simulating || undefined });
  recentAlerts = recentAlerts.slice(0, 30);
  fs.writeFile(recentAlertsPath(), JSON.stringify(recentAlerts.filter((a) => !a.sim)), () => {}); // (not the chat tester's)
  if (alertsPanelOpen) sendAlertsPanel();
}

// The panel under the channel list shows one thing at a time (panelKind): 'alerts' (recent alerts), 'radio' (last
// radio lines) or 'tac' (who's in the TAC channels), each with its own hotkey.
let panelKind = 'alerts';
function sendAlertsPanel() {
  if (overlay.isDestroyed()) return;
  const count = Math.max(1, cfg.alertsPanelCount || 8);
  if (!alertsPanelOpen) panelDemo = null; // a "Show me" sample only lasts while its panel is up
  overlay.webContents.send('alerts-panel', {
    open: alertsPanelOpen,
    kind: panelKind,
    alerts: panelKind === 'alerts' ? recentAlerts.slice(0, count) : [],
    radio: panelKind === 'radio' ? panelDemo?.radio || radioLog.slice(0, count) : [],
    tac: panelKind === 'tac' ? panelDemo?.tac || tacPeopleNow() : [],
    hotkey: { alerts: cfg.hotkeyAlerts, radio: cfg.hotkeyRadio, tac: cfg.hotkeyTac }[panelKind],
  });
}

// Hotkey: show the panel for a few seconds (the overlay appears even if hidden); press again to close early.
// Another panel's hotkey while one is up switches to it.
const toggleAlertsPanel = () => togglePanel('alerts');
function togglePanel(kind) {
  alertsPanelOpen = !(alertsPanelOpen && panelKind === kind);
  panelKind = kind;
  clearTimeout(alertsPanelTimer);
  if (alertsPanelOpen) {
    alertsPanelTimer = setTimeout(() => {
      alertsPanelOpen = false;
      sendAlertsPanel();
      updateVisibility();
    }, Math.max(2, cfg.alertsPanelSeconds || 10) * 1000);
  }
  sendAlertsPanel();
  updateVisibility();
}

// TeamSpeak pokes and text messages as overlay pop-ups. TeamSpeak messages can contain BBCode
// ([b], [URL]…); it's stripped so the pop-up shows plain text.
const stripBBCode = (s) => s.replace(/\[\/?[a-z*]+(=[^\]]*)?\]/gi, '').trim();

// Developer log: TeamSpeak's state whenever something in it changes (not every refresh)
function devLogTsState(s) {
  const where = s.inServer ? `on "${s.server}" | channel "${s.channel}" | ${s.clients.length} in channel | you: "${s.myName}"` : 'not on a server';
  devLogChange('ts', 'teamspeak', `${s.status}${s.message ? ` (${s.message})` : ''} | ${where}`);
  const whispering = s.whispers.map((w) => w.name).join(', ');
  devLogChange('whispers', 'teamspeak', whispering ? `whispering to you: ${whispering}` : 'no one whispering to you');
}

function onTsMessage(m) {
  const on = { poke: cfg.showPokes, private: cfg.showPrivateMessages, channel: cfg.showChannelMessages, server: cfg.showServerMessages }[m.kind];
  devLog('teamspeak', `${m.kind} from ${m.from}: ${stripBBCode(m.text) || '(no message)'}${on ? '' : ' (not shown: off in Settings)'}`);
  if (!on) return;
  const text = stripBBCode(m.text);
  const title = {
    poke: `📣 ${m.from} poked you`,
    private: `💬 Message from ${m.from}`,
    channel: `💬 ${m.from} (channel)`,
    server: `💬 ${m.from} (server)`,
  }[m.kind];
  // Pokes and PMs are aimed at you, so they also go in the Recent alerts panel
  if (m.kind === 'poke' || m.kind === 'private') rememberAlert(m.kind === 'poke' ? 'Poke' : 'PM', `${m.from}: ${text || '(no message)'}`);
  if (overlay.isDestroyed()) return;
  if (cfg.messageSound !== 'off') overlay.webContents.send('alert', { sound: cfg.messageSound, volume: cfg.alertVolume });
  overlay.webContents.send('toast', { kind: `msg-${m.kind}`, title, text, seconds: cfg.messageSeconds });
}

function playAlert() {
  if (!overlay.isDestroyed()) overlay.webContents.send('alert', { sound: cfg.alertSound, volume: cfg.alertVolume });
}

function applyChatWatcher() {
  if (cfg.callsignAlerts) chat.start();
  else chat.stop();
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) return settingsWin.focus();
  settingsWin = new BrowserWindow({
    width: 760,
    height: 640,
    minWidth: 640,
    minHeight: 480,
    title: 'TS Overlay Settings',
    autoHideMenuBar: true,
    backgroundColor: '#15171c',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), devTools: !app.isPackaged }, // no DevTools in the installed app
  });
  settingsWin.loadFile('settings.html');
}

function registerHotkeys() {
  globalShortcut.unregisterAll();
  const tryReg = (accel, fn) => {
    if (!accel) return;
    try {
      const pressed = () => { devLog('hotkey', `${accel} pressed`); fn(); };
      if (!globalShortcut.register(accel, pressed)) console.warn(`Hotkey ${accel} is in use by another app`);
    } catch {
      console.warn(`Invalid hotkey: ${accel}`);
    }
  };
  tryReg(cfg.hotkeyToggle, toggleOverlay);
  tryReg(cfg.hotkeyEdit, () => setEditMode(!editMode));
  tryReg(cfg.hotkeyAlerts, toggleAlertsPanel);
  tryReg(cfg.hotkeyHistory, historyHotkey);
  tryReg(cfg.hotkeyNotepad, toggleNotepad);
  tryReg(cfg.hotkeyStolen, toggleStolenBox);
  tryReg(cfg.hotkeyDismiss, dismissPriority);
  tryReg(cfg.hotkeyTac, () => togglePanel('tac'));
  tryReg(cfg.hotkeyRadio, () => togglePanel('radio'));
  tryReg(cfg.hotkeyPlate, openPlateSearch);
}

function trayIcon() {
  // 16x16 BGRA circle in TeamSpeak blue, so no image file is needed.
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - 7.5, y - 7.5);
      const i = (y * size + x) * 4;
      if (d <= 7) buf.set([0xe0, 0x9a, 0x2c, 255], i);
      if (d <= 3) buf.set([255, 255, 255, 255], i);
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function buildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      ...(waitingForFiveM() ? [{ label: 'Waiting for FiveM…', enabled: false }]
        : waitingForTeamSpeak() ? [{ label: 'Waiting for TeamSpeak…', enabled: false }] : []),
      ...(cfg.devMode ? [{ label: 'Developer mode is on', enabled: false }, { label: 'Chat tester…', click: openChatTester }] : []),
      { label: userHidden ? `Show overlay (${cfg.hotkeyToggle})` : `Hide overlay (${cfg.hotkeyToggle})`, click: toggleOverlay },
      { label: `Move / unlock overlays (${cfg.hotkeyEdit})`, type: 'checkbox', checked: editMode, click: () => setEditMode(!editMode) },
      { label: 'Reset positions', click: resetPositions },
      { type: 'separator' },
      { label: `Show recent alerts (${cfg.hotkeyAlerts})`, click: toggleAlertsPanel },
      { label: `Show radio log (${cfg.hotkeyRadio})`, click: () => togglePanel('radio') },
      { label: `Search stolen plates (${cfg.hotkeyPlate})`, click: openPlateSearch },
      { label: 'Test priority alert', click: () => ipcMain.emit('test-priority') },
      { label: `Recent whispers box (${cfg.hotkeyHistory})`, type: 'checkbox', checked: !!cfg.whisperHistory, click: toggleHistoryBox },
      { label: `Notepad (${cfg.hotkeyNotepad})`, type: 'checkbox', checked: !!cfg.notepad, click: toggleNotepad },
      { label: `Stolen vehicles box (${cfg.hotkeyStolen})`, type: 'checkbox', checked: !!cfg.stolenBox, click: toggleStolenBox },
      { label: 'Settings…', click: openSettings },
      { label: 'Open alert log', click: () => shell.openPath(path.join(app.getPath('userData'), 'alerts.log')) },
      { label: 'Open settings folder', click: () => shell.openPath(app.getPath('userData')) },
      { label: 'Reconnect to TeamSpeak', click: () => ts.restart(cfg) },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]),
  );
}

ipcMain.on('overlay-height', (e, h) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win || win.isDestroyed()) return;
  const [w] = win.getSize();
  setWinSize(win, w, Math.max(20, Math.ceil(h * winScale(win))));
});

// "What's new" for Settings -> About (changelog.json ships inside the app)
function readChangelog() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'changelog.json'), 'utf8')); } catch { return []; }
}

ipcMain.handle('get-config', () => ({
  ...cfg,
  detectedKey: !!readApiKeyFromTs3(),
  detectedCallsign: detectCallsign(),
  detectedChatName: tsSurname(),
  tacAvailable: ts?.tacAll || [], // the server's tactical channels, for Settings' tick list
  chatStatus: chat.status,
  fiveMFullscreen: fiveMFullscreen(), // true = exclusive fullscreen (overlay can't show), null = couldn't tell
  appVersion: app.getVersion(),
  onBeta: onBeta(),
  changelog: readChangelog(),
  devLogDirDefault: defaultDevLogDir(),
  devLogError, // the developer log's folder couldn't be written to
}));
ipcMain.on('test-alert', (_e, opts) => {
  if (!overlay.isDestroyed()) overlay.webContents.send('alert', opts);
});
ipcMain.on('show-alerts-panel', () => {
  if (!(alertsPanelOpen && panelKind === 'alerts')) toggleAlertsPanel();
});
// From Settings: what a TAC alert, the last-panic line and a muted mic look like (shown even with the game closed)
ipcMain.on('test-extras', (_e, what, sound) => {
  overlayPeekUntil = Date.now() + 12000;
  updateVisibility();
  setTimeout(updateVisibility, 12100);
  if (what === 'tac') {
    overlay.webContents.send('alert', { sound: sound || cfg.tacAlertSound, volume: cfg.alertVolume });
    overlay.webContents.send('toast', { kind: 'tac', title: 'TAC 2 now has 5', text: 'Test alert: this is how a busy TAC channel shows.', seconds: 8 });
  } else if (what === 'panic') {
    recordPanic('Test Officer activated their panic alarm at Legion Square', 12000);
  }
});
// What's new "Show me" buttons: the real thing on the overlay for a few seconds (game running or not), with sample
// content where there's nothing real to show yet
let demoUntil = 0; // shift timer / mic muted samples
let panelDemo = null; // sample content for the radio log / who's in TAC panels
ipcMain.on('demo', (_e, what) => {
  const peek = (ms) => {
    overlayPeekUntil = Math.max(overlayPeekUntil, Date.now() + ms);
    updateVisibility();
    setTimeout(updateVisibility, ms + 100);
  };
  if (what === 'tac') return ipcMain.emit('test-extras', null, 'tac');
  if (what === 'plate') return openPlateSearch();
  if (what === 'muted' || what === 'shift') {
    demoUntil = Date.now() + 12000;
    demoKind = what;
    if (what === 'shift') recordPanic('Test Officer activated their panic alarm at Legion Square', 12000);
    sendExtras();
    setTimeout(sendExtras, 12100);
    return peek(12000);
  }
  if (what === 'radio' || what === 'whotac') {
    const kind = what === 'radio' ? 'radio' : 'tac';
    const now = Date.now();
    panelDemo = kind === 'radio'
      ? (radioLog.length ? null : { radio: [
        { at: now - 21000, source: 'BASE', text: 'Henry Warren says: 2L40 show me 10-8 (example)' },
        { at: now - 65000, source: 'HQ', text: 'Milena Torres: Any unit near Legion Square (example)' }] })
      : (tacPeopleNow().length ? null : { tac: [{ short: 'TAC 2', name: 'Citywide Tac 2', count: 3, people: ['Emma Myers', 'Henry Warren', 'Ana Ruiz (example)'] }] });
    if (!(alertsPanelOpen && panelKind === kind)) togglePanel(kind);
    else sendAlertsPanel();
  }
});
let demoKind = null;
ipcMain.handle('setup-done', () => {
  cfg.setupDone = true;
  saveConfig();
  return true;
});
ipcMain.handle('detect-key', () => readApiKeyFromTs3());
ipcMain.handle('save-config', (_e, next) => {
  const connChanged = ['apiKey', 'host', 'port'].some((k) => String(next[k]) !== String(cfg[k]));
  const changed = Object.keys(next).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(cfg[k]));
  const wasLogging = devLogOn();
  const oldLogDir = devLogDir();
  if (wasLogging && !({ ...cfg, ...next }.devMode && { ...cfg, ...next }.devLog)) devLog('app', 'developer log turned off');
  cfg = { ...cfg, ...next };
  if (devLogOn() && (!wasLogging || devLogDir() !== oldLogDir)) devLogStarted(wasLogging ? 'moved here' : 'turned on');
  devLog('settings', changed.length
    ? `saved: ${changed.map((k) => `${k} = ${k === 'apiKey' ? '(hidden)' : String(JSON.stringify(cfg[k])).slice(0, 80)}`).join(', ')}`
    : 'saved (no changes)');
  configLoaded = true; // an explicit Save from Settings always wins
  saveConfig();
  if (!cfg.devMode) closeChatTester(); // (it only works in developer mode)
  else if (testerWin && !testerWin.isDestroyed()) testerWin.webContents.send('tester-refresh');
  applyUpdateChannel(); // "Get beta updates" may have changed (Settings then checks for a beta itself)
  for (const w of overlayWindows()) {
    w.setOpacity(cfg.opacity);
    applyScale(w);
    w.webContents.send('config', cfg);
  }
  ts.cfg = cfg;
  if (connChanged) ts.restart(cfg);
  else ts.refresh(); // (TAC tracker settings show straight away)
  registerHotkeys();
  applyLoginItem();
  applyChatWatcher();
  sendWhisperHistory();
  sendPriority();
  pruneStolen(); // the keep time may have changed
  sendStolen();
  sendExtras();
  updateVisibility();
  return true;
});

﻿// Everything useful for diagnosing a problem, as text: Settings -> About -> Copy diagnostics, to paste into a GitHub
// issue. Leaves out the TeamSpeak API key and your notes.
function diagnostics() {
  const safeCfg = { ...cfg };
  delete safeCfg.apiKey;
  delete safeCfg.notepadText;
  const s = lastState || {};
  return [
    `TS3 Overlay diagnostics, ${new Date().toLocaleString()}`,
    `Version: ${app.getVersion()}${onBeta() ? ' (beta)' : ''} | beta updates ${cfg.betaUpdates ? 'on' : 'off'} | Windows ${os.release()}`,
    `TeamSpeak: ${s.status || '?'}${s.message ? ` (${s.message})` : ''} | ${s.clients?.length ?? 0} in channel | program open: ${tsRunning}`,
    `FiveM running: ${gameRunning} | screen type: ${{ true: 'EXCLUSIVE FULLSCREEN (overlay hidden)', false: 'windowed/borderless', null: 'unknown' }[fiveMFullscreen()]} | chat watcher: ${chat?.status || '?'} | overlay hidden by you: ${userHidden} | move mode: ${editMode} | developer mode: ${!!cfg.devMode} | developer log: ${devLogOn() ? devLogDir() : 'off'}`,
    `Updates: ${updateState}`,
    '',
    'Settings:',
    JSON.stringify(safeCfg, null, 2),
  ].join('\n');
}
ipcMain.handle('copy-diagnostics', () => {
  clipboard.writeText(diagnostics());
  return 'Copied. Paste it into your GitHub issue.';
});
ipcMain.on('open-settings-folder', () => shell.openPath(app.getPath('userData')));

// Settings → Developer: choose the developer log's folder, and open it (blank or not a full path = the default)
ipcMain.handle('pick-log-folder', async (_e, current) => {
  const start = isFullPath(current) ? current : defaultDevLogDir();
  const opts = { title: 'Where to save the developer log', defaultPath: fs.existsSync(start) ? start : path.dirname(start), properties: ['openDirectory', 'createDirectory'] };
  const win = settingsWin && !settingsWin.isDestroyed() ? settingsWin : null;
  const r = await (win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts));
  return r.canceled ? null : r.filePaths[0] || null;
});
ipcMain.handle('open-log-folder', (_e, dir) => {
  const target = isFullPath(dir) ? dir : defaultDevLogDir();
  try {
    fs.mkdirSync(target, { recursive: true });
    if (!fs.statSync(target).isDirectory()) return `${target} isn't a folder.`;
  } catch (e) {
    return `Couldn't open ${target} (${e.code || e.message}).`;
  }
  shell.openPath(target); // (only ever a folder, never a file that could run)
  return '';
});
// Settings -> About links (fixed addresses only; a page can't make it open anything else)
ipcMain.on('open-link', (_e, which) => {
  const repo = `https://github.com/${GITHUB.owner}/${GITHUB.repo}`;
  const url = { repo, issues: `${repo}/issues/new`, releases: `${repo}/releases` }[which];
  if (url) shell.openExternal(url);
});

﻿// ---- Updates ----
// From the GitHub repository's Releases: each release carries the installer, a latest.yml (version, size, sha512)
// and the changelog. Pre-releases are the betas, only offered with "Get beta updates" on. Checked at launch; if
// there's a new version you're asked whether to install it now (the overlay restarts) or later.
const GITHUB = { owner: 'ElPistoleroDev', repo: 'ts3-overlay' };
let autoUpdater = null;
let updateState = 'idle';

function setupUpdates() {
  if (!app.isPackaged) return;
  try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  // electron-updater only checks for updates; downloading and installing is done by downloadAndInstall(),
  // so it must never download or launch an installer itself (it did both, colliding with ours, in v1.1.5).
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.setFeedURL({ provider: 'github', ...GITHUB });
  autoUpdater.requestHeaders = { 'User-Agent': `TS3-Overlay/${app.getVersion()}` }; // GitHub refuses requests without one
  applyUpdateChannel();
  try { if (fs.statSync(updaterLogPath()).size > 256 * 1024) fs.writeFileSync(updaterLogPath(), ''); } catch {}
  autoUpdater.logger = {
    info: (m) => updaterLog('info', m),
    warn: (m) => updaterLog('warn', m),
    error: (e) => { updaterLog('error', e); startupLog(`updater: ${e}`); },
    debug() {},
  };
  autoUpdater.on('update-available', async (info) => {
    updateState = 'available';
    updateInfo = info;
    const revert = reverting; // (reverting is reset once the check finishes, which can be before the notes arrive)
    const notes = revert ? [] : await updateNotes(info.version);
    showUpdateWindow({ stage: 'offer', version: info.version, current: app.getVersion(), revert, notes });
  });
  autoUpdater.on('update-not-available', () => { updateState = 'latest'; });
  // Leftovers from an earlier download
  try {
    for (const f of fs.readdirSync(app.getPath('temp'))) if (/^ts3-overlay-update-.*\.exe$/.test(f)) fs.unlinkSync(path.join(app.getPath('temp'), f));
  } catch {}
  autoUpdater.checkForUpdates().catch(() => {});
}

// "Get beta updates" (Settings -> About) = pre-releases count too
function applyUpdateChannel() {
  if (!autoUpdater) return;
  autoUpdater.allowPrerelease = !!cfg.betaUpdates;
  autoUpdater.allowDowngrade = false;
}

const onBeta = () => /-beta/i.test(app.getVersion());
let reverting = false; // the offered "update" is the stable release, older than this beta

// Settings -> About: "Go back to stable" while on a beta. Turns beta updates off and offers the current normal
// release, which has a lower version number than the beta, so downgrading is allowed just for this check.
ipcMain.handle('revert-stable', async () => {
  if (!autoUpdater) return { text: 'Updates only work in the installed app.' };
  if (!onBeta()) return { text: "You're not on a beta." };
  cfg.betaUpdates = false;
  saveConfig();
  applyUpdateChannel();
  reverting = true;
  autoUpdater.allowDowngrade = true;
  updateState = 'checking';
  try { await autoUpdater.checkForUpdates(); } catch {} finally { autoUpdater.allowDowngrade = false; reverting = false; }
  return { text: updateState === 'available' ? 'Follow the update window to install it.' : "Couldn't find the stable version right now. Try again later." };
});

// The app's own update window (instead of a Windows dialog): offer -> progress bar -> installing.
let updateWin = null;
let updatePayload = null;

function sendUpdate(payload) {
  updatePayload = payload;
  if (updateWin && !updateWin.isDestroyed()) updateWin.webContents.send('update', payload);
}

// What's new between this version and the offered one, from the changelog in the repository. Same rules as
// Settings -> About: beta entries only when updating to a beta. [] if it can't be fetched (the window then just
// doesn't list changes).
// "1.2.3" or "1.2.3-beta.4"; a beta comes before the stable release of the same number
function cmpVersion(a, b) {
  const parse = (v) => { const [main, pre] = String(v).split('-'); return { n: main.split('.').map(Number), beta: pre == null ? null : Number((pre.match(/\d+/) || [0])[0]) }; };
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) if ((x.n[i] || 0) !== (y.n[i] || 0)) return (x.n[i] || 0) - (y.n[i] || 0);
  if (x.beta === y.beta) return 0;
  return x.beta === null ? 1 : y.beta === null ? -1 : x.beta - y.beta;
}
async function updateNotes(target) {
  try {
    const res = await fetch(`${updateInfo.baseUrl}/changelog.json`, { headers: autoUpdater.requestHeaders, signal: AbortSignal.timeout(15000) });
    const entries = await res.json();
    if (!Array.isArray(entries)) return [];
    const toBeta = /-beta/i.test(target);
    return entries
      .filter((e) => cmpVersion(e.version, app.getVersion()) > 0 && cmpVersion(e.version, target) <= 0)
      .filter((e) => toBeta || !/-beta/i.test(e.version)) // a stable update lists the stable entries (they sum up the betas)
      .sort((a, b) => cmpVersion(b.version, a.version))
      .slice(0, 6)
      .map((e) => ({
        version: e.version,
        groups: ['added', 'changed', 'fixed', 'removed', 'changes']
          .map((kind) => ({
            kind: kind === 'changes' ? '' : kind,
            items: (e[kind] || []).map((c) => (typeof c === 'string' ? { text: c } : { text: c.title ? `${c.title}: ${c.text}` : c.text })),
          }))
          .filter((g) => g.items.length),
      }))
      .filter((e) => e.groups.length);
  } catch {
    return [];
  }
}

function showUpdateWindow(payload) {
  updatePayload = payload;
  const height = payload.notes?.length ? 470 : 200; // room for What's new when there is one
  if (updateWin && !updateWin.isDestroyed()) {
    if (payload.notes) { updateWin.setResizable(true); updateWin.setSize(440, height); updateWin.setResizable(false); }
    sendUpdate(payload);
    return updateWin.focus();
  }
  updateWin = new BrowserWindow({
    width: 440,
    height,
    resizable: false,
    minimizable: false,
    maximizable: false,
    alwaysOnTop: true, // so it's seen over a borderless game
    title: 'TS3 Overlay – Update',
    autoHideMenuBar: true,
    backgroundColor: '#15171c',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), devTools: !app.isPackaged },
  });
  updateWin.loadFile('update.html');
  updateWin.webContents.on('did-finish-load', () => updateWin.webContents.send('update', updatePayload));
  updateWin.on('closed', () => { updateWin = null; });
}

ipcMain.on('update-start', () => {
  if (!autoUpdater || updateState === 'downloading') return;
  updateState = 'downloading';
  sendUpdate({ stage: 'progress' });
  downloadAndInstall();
});

// Every step the updater takes goes to updater.log in the settings folder, so a slow or failed update
// can be traced afterwards.
const updaterLogPath = () => path.join(app.getPath('userData'), 'updater.log');
function updaterLog(level, msg) {
  try { fs.appendFileSync(updaterLogPath(), `${new Date().toLocaleString()} | ${level} | ${String(msg).replace(/\s+/g, ' ').slice(0, 500)}\n`); } catch {}
  devLog('update', `${level}: ${msg}`);
}

// The TeamSpeak connection's ups and downs (ts3.js), to trace a stuck or lost connection. Starts afresh past 256 KB.
const tsLogPath = () => path.join(app.getPath('userData'), 'ts.log');
function tsLog(msg) {
  try {
    if (fs.statSync(tsLogPath()).size > 256 * 1024) fs.writeFileSync(tsLogPath(), '');
  } catch {}
  try { fs.appendFileSync(tsLogPath(), `${new Date().toLocaleString()} | ${String(msg).replace(/\s+/g, ' ').slice(0, 300)}\n`); } catch {}
  devLog('teamspeak', msg);
}

// Downloads the new installer ourselves (download.js) and installs it. electron-updater's own download stalled or
// crawled on real PCs with no working timeout, so it's only used to check for updates. Resumes after a dropped
// connection, verifies sha512, installs silently.
const STALL_MS = 20000;
let updateInfo = null;
let downloading = false;
let installStarted = false;

function failUpdate(message) {
  downloading = false;
  updateState = 'error';
  startupLog(`update failed: ${message}`);
  updaterLog('error', message);
  sendUpdate({ stage: 'error', message });
}

async function downloadAndInstall() {
  if (downloading || installStarted) return;
  downloading = true;
  const file = updateInfo?.files?.[0];
  if (!file?.url || !file.sha512 || !updateInfo.baseUrl) return failUpdate("Couldn't read the update details. Try again later.");
  const dest = path.join(app.getPath('temp'), `ts3-overlay-update-${updateInfo.version}.exe`);

  // Progress, with a smoothed speed
  let tick = { at: Date.now(), done: 0 };
  let speed = 0;
  const onProgress = ({ done, total }) => {
    const now = Date.now();
    if (now - tick.at < 400 && done < total) return;
    if (done >= tick.done) {
      const rate = ((done - tick.done) / Math.max(1, now - tick.at)) * 1000;
      speed = speed ? speed * 0.7 + rate * 0.3 : rate;
    }
    tick = { at: now, done };
    sendUpdate({ stage: 'progress', transferred: done, total, percent: total ? (done / total) * 100 : 0, bytesPerSecond: speed });
  };
  updaterLog('info', `updating ${app.getVersion()} -> ${updateInfo.version} (${file.size} bytes)`);
  const ok = await downloadFull({
    fileUrl: `${updateInfo.baseUrl}/${encodeURIComponent(file.url)}`,
    size: file.size,
    sha512: file.sha512,
    dest,
    headers: autoUpdater.requestHeaders,
    stallMs: STALL_MS,
    log: (m) => updaterLog('info', m),
    onProgress,
    onRetry: () => sendUpdate({ stage: 'progress', note: 'Connection dropped, resuming…' }),
  });
  if (!ok) return failUpdate("The update couldn't be downloaded. Check your internet connection and try again.");

  installStarted = true;
  updaterLog('info', 'download verified, installing');
  sendUpdate({ stage: 'installing' });
  setTimeout(() => {
    spawn(dest, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
    app.quit();
  }, 1500);
}

ipcMain.on('update-close', () => {
  if (updateState !== 'downloading') updateWin?.close();
});

// "Check for updates" in Settings
ipcMain.handle('check-updates', async () => {
  if (!autoUpdater) return { text: app.isPackaged ? 'Updates unavailable.' : 'Updates only work in the installed app.' };
  updateState = 'checking';
  try { await autoUpdater.checkForUpdates(); } catch { updateState = 'error'; }
  return {
    text: { latest: "You're on the latest version.", available: 'An update is available.', downloading: 'Downloading the update…', error: "Couldn't check for updates right now." }[updateState] || 'Checked.',
    latest: updateState === 'latest',
    available: updateState === 'available',
  };
});
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Opening the exe again while it's running brings up Settings (but not for the login auto-start)
  app.on('second-instance', (_e, argv) => {
    if (!argv.includes('--autostart')) openSettings();
  });

  app.whenReady().then(async () => {
    // Right after login the settings files can be briefly unreadable; give it up to ~15s before falling back.
    let loaded = loadConfig();
    for (let i = 0; i < 15 && loaded.retry; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      loaded = loadConfig();
    }
    // Old registry auto-start entry, checked before applyLoginItem removes it (to trace who re-adds it)
    let runKey = 'unknown';
    try {
      const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
      runKey = (app.getLoginItemSettings({ path: exe }).launchItems || []).some((i) => i.name === 'TS3 Overlay');
    } catch {}
    if (devLogOn()) devLogStarted('started with the app');
    startupLog(`started ${process.argv.includes('--autostart') ? 'by Startup shortcut' : 'without --autostart'}` +
      ` (args: ${process.argv.slice(1).join(' ') || 'none'}, uptime ${Math.round(require('os').uptime() / 60)} min)` +
      ` | ${process.env.PORTABLE_EXECUTABLE_FILE || process.execPath} | ${loaded.msg}` +
      ` | position ${cfg.x ?? 'default'},${cfg.y} | start with Windows: ${cfg.startWithWindows} | old Run entry present: ${runKey}`);
    if (loaded.retry) retryConfigInBackground();

    setupUpdates();

    loadWhisperHistory();
    loadStolen();
    createOverlays();
    rescueOffscreenBoxes();
    for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(ev, rescueSoon);
    setInterval(() => { if (gameRunning || fullscreenWarned) checkFullscreen(); }, 30000); // FiveM's screen type can change while it runs

    tray = new Tray(trayIcon());
    tray.setToolTip('TS3 Overlay');
    tray.on('double-click', openSettings);
    registerHotkeys();
    applyLoginItem();
    checkFiveM();
    setInterval(checkFiveM, 3000);

    ts = new TS3Client(cfg);
    ts.log = tsLog;
    ts.on('state', (s) => {
      const wasOnDuty = !!lastState && isOnDuty();
      lastState = s;
      sendAll('state', s);
      checkTacAlert(s);
      updateShift(s);
      if (isOnDuty() !== wasOnDuty) sendExtras(); // shift timer shows/hides with the callsign tag
      if (alertsPanelOpen && panelKind === 'tac') sendAlertsPanel();
      updateWhispers();
      updateVisibility();
      devLogTsState(s);
    });
    ts.on('toast', (t) => {
      if (!overlay.isDestroyed()) overlay.webContents.send('toast', t);
    });
    ts.on('message', onTsMessage);
    ts.on('client-connected', onClientConnected);
    loadTsFriends();
    setInterval(loadTsFriends, 30 * 1000); // friends added, removed or renamed in TeamSpeak
    ts.start();

    fs.appendFileSync(path.join(app.getPath('userData'), 'alerts.log'), ''); // so "Open alert log" always has a file
    loadRecentAlerts();
    chat = new ChatWatcher();
    chat.on('line', onChatLine);
    chat.on('status', (st) => devLog('chat', `in-game chat: ${st}`));
    applyChatWatcher();

    if (!cfg.apiKey && !readApiKeyFromTs3()) openSettings();
  });

  app.on('window-all-closed', () => {}); // keep running in the tray
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    ts?.stop();
    chat?.stop();
  });
}
