// Puts the app together for Tauri from the real app's files in the folder above (nothing is copied by hand, so
// both builds always run the same code):
//   dist/backend.html  main.js + ts3.js + chatwatch.js on top of shim/backend.js
//   dist/*.html        every page as it is, minus its CSP tag (Tauri's messaging needs to get through)
//   dist/changelog.json
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(__dirname, 'dist');
const PAGES = ['overlay', 'whisper', 'history', 'priority', 'notepad', 'stolen', 'plate', 'settings', 'update'];
const MODULES = ['main', 'ts3', 'chatwatch']; // (download.js is done in Rust: see shim/backend.js)

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);

for (const p of PAGES) {
  const html = fs.readFileSync(path.join(root, `${p}.html`), 'utf8').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\s*/i, '');
  fs.writeFileSync(path.join(out, `${p}.html`), html);
}
fs.copyFileSync(path.join(root, 'changelog.json'), path.join(out, 'changelog.json'));

const ARGS = 'module, exports, require, __dirname, __filename, process, Buffer, fetch, WebSocket';
const mods = MODULES.map((m) => {
  const src = fs.readFileSync(path.join(root, `${m}.js`), 'utf8');
  const stmt = `window.__tsoModules[${JSON.stringify(m)}] = function (${ARGS}) {\n${src}\n};`;
  return `<script>\n${stmt}\n</script>`;
});
const shim = fs.readFileSync(path.join(__dirname, 'shim', 'backend.js'), 'utf8');
const page = `<!doctype html>
<html><head><meta charset="utf-8"><title>TS3 Overlay</title></head><body>
<script>window.__tsoModules = {};</script>
${mods.join('\n')}
<script>
(function go() {
  if (!window.__TAURI__ || !window.__TAURI__.event || !window.__TAURI_INTERNALS__) return setTimeout(go, 5);
${shim}
  window.__tsoStart();
})();
</script>
</body></html>
`;
if (/<\/script>/i.test(page.slice(page.indexOf('<script>') + 8, page.lastIndexOf('</script>')).replace(/<\/script>\s*<script>/g, ''))) {
  throw new Error('a module contains "</script>", which would break backend.html');
}
fs.writeFileSync(path.join(out, 'backend.html'), page);
console.log(`built ${PAGES.length} pages + backend.html`);
