// Update downloads, done ourselves rather than by electron-updater (whose downloads stalled on real PCs with
// no working timeout). Every request has a stall timeout and is retried; a dropped full download resumes.
//
// downloadDelta: rebuilds the new installer from the installer already on this PC plus only the changed
//   blocks (worked out from electron-builder's .blockmap files). Usually well under 1 MB.
// downloadFull:  the whole installer, resumable. Used when there's no usable old installer or the delta fails.
// Both verify the result against the sha512 in latest.yml and resolve true/false; they never throw.
// No Electron imports, so this can be tested with plain Node.
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// fetch() whose body must keep arriving: aborts if no bytes for stallMs. Returns { status, buffer }.
async function fetchWithStall(url, headers, stallMs, onBytes) {
  const ctrl = new AbortController();
  let last = Date.now();
  const timer = setInterval(() => { if (Date.now() - last > stallMs) ctrl.abort(); }, 1000);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    const chunks = [];
    for await (const c of res.body) {
      chunks.push(c);
      last = Date.now();
      onBytes?.(c.length);
    }
    return { status: res.status, buffer: Buffer.concat(chunks) };
  } finally {
    clearInterval(timer);
  }
}

async function getBlockmap(url, headers, stallMs) {
  const { status, buffer } = await fetchWithStall(url, headers, stallMs);
  if (status !== 200) throw new Error(`blockmap ${url.split('/').pop()}: HTTP ${status}`);
  const map = JSON.parse(zlib.gunzipSync(buffer)).files[0];
  const blocks = [];
  let offset = map.offset || 0;
  map.checksums.forEach((sum, i) => { blocks.push({ key: `${sum}:${map.sizes[i]}`, offset, size: map.sizes[i] }); offset += map.sizes[i]; });
  return blocks;
}

const sha512File = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha512');
  fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('base64'))).on('error', reject);
});

/**
 * @param o.baseFile        installer of the currently installed version (on this PC)
 * @param o.oldBlockmapUrl  its .blockmap on the server
 * @param o.newBlockmapUrl  the new installer's .blockmap
 * @param o.fileUrl         the new installer
 * @param o.size / o.sha512 from latest.yml
 * @param o.onProgress({ phase, done, total })  phase: 'delta' (bytes downloaded of the changed parts)
 */
async function downloadDelta(o) {
  const { log = () => {}, stallMs = 20000, headers = {} } = o;
  try {
    if (!fs.existsSync(o.baseFile)) { log('no installer from the current version on this PC, so no delta'); return false; }
    const [oldBlocks, newBlocks] = await Promise.all([getBlockmap(o.oldBlockmapUrl, headers, stallMs), getBlockmap(o.newBlockmapUrl, headers, stallMs)]);

    // Plan: each new block is either copied from the old installer or downloaded; merge neighbours
    const inOld = new Map();
    for (const b of oldBlocks) if (!inOld.has(b.key)) inOld.set(b.key, b.offset);
    const ops = [];
    for (const b of newBlocks) {
      const from = inOld.get(b.key);
      const op = from != null ? { copy: true, from, size: b.size } : { copy: false, from: b.offset, size: b.size };
      const prev = ops[ops.length - 1];
      if (prev && prev.copy === op.copy && prev.from + prev.size === op.from) prev.size += op.size;
      else ops.push(op);
    }
    const downloads = ops.filter((p) => !p.copy);
    const toDownload = downloads.reduce((n, p) => n + p.size, 0);
    log(`delta: ${newBlocks.length} blocks, ${downloads.length} ranges to download, ${(toDownload / 1024).toFixed(0)} KB of ${(o.size / 1048576).toFixed(1)} MB`);

    // Download the changed ranges (a few at a time), each with its own stall timeout and retries
    let done = 0;
    o.onProgress?.({ phase: 'delta', done, total: toDownload });
    const queue = [...downloads];
    const worker = async () => {
      while (queue.length) {
        const p = queue.shift();
        for (let attempt = 1; ; attempt++) {
          let got = 0;
          try {
            const range = `bytes=${p.from}-${p.from + p.size - 1}`;
            const { status, buffer } = await fetchWithStall(o.fileUrl, { ...headers, Range: range }, stallMs, (n) => { got += n; done += n; o.onProgress?.({ phase: 'delta', done, total: toDownload }); });
            if (status !== 206 || buffer.length !== p.size) throw new Error(`range ${range}: HTTP ${status}, ${buffer.length} bytes`);
            p.data = buffer;
            break;
          } catch (e) {
            done -= got;
            if (attempt >= 4) throw e;
            log(`range retry ${attempt}: ${e.name === 'AbortError' ? 'stalled' : e.message}`);
            await sleep(1000 * attempt);
          }
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);

    // Assemble: unchanged parts from the old installer, changed parts from the downloads
    const oldFd = fs.openSync(o.baseFile, 'r');
    const outFd = fs.openSync(o.dest, 'w');
    try {
      const buf = Buffer.alloc(1 << 20);
      for (const p of ops) {
        if (!p.copy) { fs.writeSync(outFd, p.data); continue; }
        for (let off = 0; off < p.size; off += buf.length) {
          const n = Math.min(buf.length, p.size - off);
          if (fs.readSync(oldFd, buf, 0, n, p.from + off) !== n) throw new Error('old installer is shorter than its blockmap');
          fs.writeSync(outFd, buf, 0, n);
        }
      }
    } finally {
      fs.closeSync(oldFd);
      fs.closeSync(outFd);
    }
    if ((await sha512File(o.dest)) !== o.sha512) { log('delta result failed the sha512 check'); return false; }
    return true;
  } catch (e) {
    log(`delta failed: ${e.name === 'AbortError' ? 'stalled' : e.message}`);
    return false;
  }
}

/** Full installer, resumable after drops. o.onProgress({ phase: 'full', done, total }) */
async function downloadFull(o) {
  const { log = () => {}, stallMs = 20000, headers = {} } = o;
  let have = 0;
  try { fs.unlinkSync(o.dest); } catch {}
  for (let tries = 1; have < o.size; tries++) {
    if (tries > 6) { log('full download: gave up after 6 tries'); return false; }
    const ctrl = new AbortController();
    let last = Date.now();
    const timer = setInterval(() => { if (Date.now() - last > stallMs) ctrl.abort(); }, 1000);
    try {
      const res = await fetch(o.fileUrl, { headers: { ...headers, ...(have ? { Range: `bytes=${have}-` } : {}) }, signal: ctrl.signal });
      if (res.status !== 200 && res.status !== 206) throw new Error(`HTTP ${res.status}`);
      if (have && res.status === 200) have = 0; // server sent the whole file instead of resuming
      const out = fs.createWriteStream(o.dest, { flags: have ? 'a' : 'w' });
      for await (const chunk of res.body) {
        if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
        have += chunk.length;
        last = Date.now();
        o.onProgress?.({ phase: 'full', done: have, total: o.size });
      }
      await new Promise((r) => out.end(r));
    } catch (e) {
      log(`full download try ${tries} stopped at ${have} bytes (${ctrl.signal.aborted ? 'stalled' : e.message}), resuming`);
      o.onRetry?.();
      await sleep(2000);
    } finally {
      clearInterval(timer);
    }
  }
  if ((await sha512File(o.dest)) !== o.sha512) {
    log('full download failed the sha512 check');
    try { fs.unlinkSync(o.dest); } catch {}
    return false;
  }
  return true;
}

module.exports = { downloadDelta, downloadFull };
