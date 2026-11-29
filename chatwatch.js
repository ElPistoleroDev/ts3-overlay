// Reads the in-game chat box through FiveM's local NUI DevTools port (the same read-only
// method GTAW-Log-Parser's Assistant uses). Emits 'line' for each new chat line and 'status'.
// No Electron imports here so it can be tested with plain Node.
const { EventEmitter } = require('events');

const DEVTOOLS = 'http://127.0.0.1:13172/json';
const ROOT_URL = 'nui://game/ui/root.html';
const CHAT_FRAME_URL = 'https://cfx-nui-client/web/index.html';
const POLL_MS = 500;
const TAIL = 40; // only the newest lines are needed to find what's new

const READ_CHAT = `(() => [...document.querySelectorAll('.chat__messages > li')]
  .slice(-${TAIL}).map((e) => e.innerText.replace(/\\s+/g, ' ').trim()).filter(Boolean))()`;

// Lines in `next` that came after what was read last time (`prev`). Anchored on the newest line from the last
// read that's still there: a line further up that the game redrew with slightly different text (it happens when
// the game loses focus) must not make the whole visible chat count as new, which re-fired old alerts. If the
// newest line itself changed, the one before it is the anchor, and so on. No anchor at all = the chat was
// redrawn, so nothing is new.
function newLines(prev, next) {
  if (!prev.length) return next;
  for (let back = 1; back <= Math.min(prev.length, 5); back++) {
    const anchor = prev[prev.length - back];
    const before = prev[prev.length - back - 1];
    // From the end, so the latest copy of a repeated line is used, but only where the line before it matches
    // too (when there is one), so a repeated line just posted isn't mistaken for the old one.
    for (let i = next.length - 1; i >= 0; i--) {
      if (next[i] !== anchor) continue;
      if (before !== undefined && i > 0 && next[i - 1] !== before) continue;
      return next.slice(i + back); // skip the lines after the anchor that were already read (then redrawn)
    }
  }
  return [];
}

// Every timestamped line that's been on screen is remembered this long: one that's been seen before is never new
// again, however the chat box is redrawn (a half-drawn read once made a 13-minute-old line look new)
const SEEN_MS = 6 * 60 * 60 * 1000;
const STAMPED = /^\[\d{1,2}:\d{2}:\d{2}\]/;

class ChatWatcher extends EventEmitter {
  constructor() {
    super();
    this.status = 'stopped';
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._connect();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    this.ws?.close();
    this.ws = null;
    this._setStatus('stopped');
  }

  // Reports the new lines from a read, then remembers every timestamped line in it. A timestamped line is unique,
  // so one that's already been on screen (even if it wasn't reported) can only be a re-read. Lines without a
  // timestamp could genuinely be said twice, so those are always reported.
  _report(fresh, lines) {
    const now = Date.now();
    this.seen ??= new Map(); // line -> last time it was on screen
    for (const line of fresh) {
      if (STAMPED.test(line) && now - (this.seen.get(line) ?? -Infinity) < SEEN_MS) continue;
      this.emit('line', line);
    }
    for (const line of lines) if (STAMPED.test(line)) this.seen.set(line, now);
    if (this.seen.size > 5000) for (const [l, t] of this.seen) if (now - t >= SEEN_MS) this.seen.delete(l);
  }

  _setStatus(s) {
    if (s === this.status) return;
    this.status = s;
    this.emit('status', s);
  }

  _retry(ms = 5000) {
    this.ws?.close();
    this.ws = null;
    if (this.running) this.timer = setTimeout(() => this._connect(), ms);
  }

  async _connect() {
    if (!this.running) return;
    try {
      const targets = await (await fetch(DEVTOOLS, { signal: AbortSignal.timeout(2000) })).json();
      const root = targets.find((t) => t.url.startsWith(ROOT_URL));
      if (!root) throw new Error('no NUI root');

      const ws = (this.ws = new WebSocket(root.webSocketDebuggerUrl));
      this.pending = new Map();
      this.seq = 0;
      ws.onmessage = (m) => {
        const d = JSON.parse(m.data);
        const p = this.pending.get(d.id);
        if (p) {
          this.pending.delete(d.id);
          d.error ? p.reject(new Error(d.error.message)) : p.resolve(d.result);
        }
      };
      ws.onclose = () => {
        for (const p of this.pending.values()) p.reject(new Error('closed'));
        this.pending.clear();
        if (this.ws === ws) {
          this._setStatus('waiting');
          this._retry();
        }
      };
      await new Promise((resolve, reject) => {
        ws.onopen = resolve;
        ws.onerror = () => reject(new Error('ws error'));
      });

      this.prev = null; // first read is the baseline, so old lines don't trigger alerts
      await this._attach();
      this._setStatus('connected');
      this._poll();
    } catch {
      this._setStatus('waiting');
      this._retry();
    }
  }

  _send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error('timeout'));
      }, 3000);
    });
  }

  // The chat lives in an iframe; read it from an isolated world so nothing touches the page's own scripts.
  async _attach() {
    const { frameTree } = await this._send('Page.getFrameTree');
    const frames = [];
    (function walk(n) {
      frames.push(n.frame);
      (n.childFrames || []).forEach(walk);
    })(frameTree);
    const chat = frames.find((f) => f.url.startsWith(CHAT_FRAME_URL));
    if (!chat) throw new Error('no chat frame');
    const { executionContextId } = await this._send('Page.createIsolatedWorld', { frameId: chat.id, worldName: 'ts3-overlay' });
    this.ctx = executionContextId;
  }

  async _poll() {
    if (!this.running || !this.ws) return;
    const ws = this.ws;
    try {
      const r = await this._send('Runtime.evaluate', { contextId: this.ctx, expression: READ_CHAT, returnByValue: true });
      if (r.exceptionDetails) throw new Error('eval failed');
      const lines = r.result.value || [];
      this._report(this.prev ? newLines(this.prev, lines) : [], lines); // the first read is only remembered
      this.prev = lines;
    } catch {
      // Chat frame reloaded (e.g. reconnecting to the server): re-attach, re-baseline
      try {
        await this._attach();
        this.prev = null;
      } catch {
        if (this.ws === ws) return this._retry();
      }
    }
    if (this.ws === ws) this.timer = setTimeout(() => this._poll(), POLL_MS);
  }
}

module.exports = { ChatWatcher, newLines };
