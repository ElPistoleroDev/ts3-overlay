// TeamSpeak 3 ClientQuery client (telnet-style protocol on 127.0.0.1:25639).
// No Electron imports here so it can be tested with plain Node.
const net = require('net');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const UNESC = { s: ' ', p: '|', '/': '/', '\\': '\\', n: '\n', r: '\r', t: '\t', a: '\x07', b: '\b', f: '\f', v: '\v' };
const unescape = (s) => s.replace(/\\(.)/g, (m, c) => (c in UNESC ? UNESC[c] : c));

// "a=1 b=2|a=3 b=4" -> [{a:'1',b:'2'},{a:'3',b:'4'}]
function parse(text) {
  return text.split('|').map((part) => {
    const obj = {};
    for (const tok of part.split(' ')) {
      if (!tok) continue;
      const i = tok.indexOf('=');
      if (i === -1) obj[tok] = '';
      else obj[tok.slice(0, i)] = unescape(tok.slice(i + 1));
    }
    return obj;
  });
}

// Reads the ClientQuery API key TeamSpeak stores in %APPDATA%\TS3Client\clientquery.ini
function readApiKeyFromTs3() {
  try {
    const ini = fs.readFileSync(path.join(process.env.APPDATA || '', 'TS3Client', 'clientquery.ini'), 'utf8');
    const m = ini.match(/^\s*api_key\s*=\s*([A-Z0-9-]+)\s*$/im);
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

class QueryConnection extends EventEmitter {
  constructor(host, port) {
    super();
    this.host = host;
    this.port = port;
    this.queue = [];
    this.current = null;
    this.ready = false;
    this.buf = '';
  }

  connect() {
    const sock = (this.sock = net.createConnection({ host: this.host, port: this.port }));
    sock.setEncoding('utf8');
    sock.on('connect', () => {
      // The banner ends with "selected schandlerid=N"; fall back to a timer just in case.
      this.readyTimer = setTimeout(() => this._setReady(), 1500);
    });
    sock.on('data', (d) => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf('\n')) !== -1) {
        const line = this.buf.slice(0, i).replace(/\r/g, '').trim();
        this.buf = this.buf.slice(i + 1);
        if (line) this._line(line);
      }
    });
    sock.on('error', (e) => this.emit('error', e));
    sock.on('close', () => {
      clearTimeout(this.readyTimer);
      const pending = [this.current, ...this.queue].filter(Boolean);
      this.current = null;
      this.queue = [];
      for (const p of pending) p.reject(new Error('connection closed'));
      this.emit('close');
    });
  }

  destroy() {
    this.sock?.destroy();
  }

  send(cmd) {
    return new Promise((resolve, reject) => {
      this.queue.push({ cmd, resolve, reject, data: [] });
      this._next();
    });
  }

  _setReady() {
    if (this.ready) return;
    clearTimeout(this.readyTimer);
    this.ready = true;
    this.emit('ready');
    this._next();
  }

  _next() {
    if (this.current || !this.ready || !this.queue.length) return;
    this.current = this.queue.shift();
    const cmd = this.current.cmd.split(' ')[0]; // (not the rest: it can hold the API key)
    this.current.timer = setTimeout(() => {
      this.emit('error', Object.assign(new Error(`TeamSpeak didn't answer "${cmd}" within 10s`), { code: 'TIMEOUT' }));
      this.destroy();
    }, 10000);
    this.sock.write(this.current.cmd + '\n');
  }

  _line(line) {
    if (line.startsWith('selected ')) return this._setReady();
    if (!this.ready) return; // banner

    if (line.startsWith('notify')) {
      const sp = line.indexOf(' ');
      const name = sp === -1 ? line : line.slice(0, sp);
      const rows = sp === -1 ? [{}] : parse(line.slice(sp + 1));
      this.emit('notify', name, rows[0], rows);
      return;
    }

    const c = this.current;
    if (!c) return;
    if (line.startsWith('error ')) {
      clearTimeout(c.timer);
      this.current = null;
      const e = parse(line.slice(6))[0];
      if (e.id === '0') c.resolve(c.data);
      else {
        const err = new Error(e.msg || 'error');
        err.id = Number(e.id);
        c.reject(err);
      }
      this._next();
      return;
    }
    c.data.push(...parse(line));
  }
}

const flag = (v) => v === '1';

// TAC tracker. Tactical channels are those whose name contains one of cfg.tacPattern's words (comma-separated, default
// "TAC, Mutual Aid"; whole word or followed by a number, so "Citywide Tac 1", "A-TAC 2", "S-TAC1" count but
// "[TACTICAL CHANNELS]" doesn't). Only channels TeamSpeak shows you people in (subscribed) are counted.
// The marker's label: "Citywide Tac 1" -> "TAC 1", "Mutual Aid 2" -> "MA 2"; "A-TAC 1", "S-TAC 2" stay as they are
const shortTacName = (name) => name
  .replace(/\bcitywide\s+/i, '')
  .replace(/\bmutual\s+aid\b/i, 'MA')
  .replace(/\btac\b/gi, 'TAC')
  .trim();

// Every tactical channel on the server, in channel order: [{ cid, name, short, count }] (for Settings' tick list)
function tacMatching(channels, clients, cfg) {
  if (!channels.length) return [];
  const words = String(cfg.tacPattern ?? 'TAC, Mutual Aid').split(',').map((w) => w.trim()).filter(Boolean);
  if (!words.length) return [];
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^A-Za-z])(${words.map(esc).join('|')})($|[^A-Za-z])`, 'i');
  const counts = new Map();
  const people = new Map(); // cid -> nicknames (for the "who's in it" hotkey)
  for (const row of clients) {
    if (row.client_type === '1') continue;
    counts.set(row.cid, (counts.get(row.cid) || 0) + 1);
    if (!people.has(row.cid)) people.set(row.cid, []);
    if (row.client_nickname) people.get(row.cid).push(row.client_nickname);
  }
  return channels
    .map((ch) => ({ cid: ch.cid, name: String(ch.channel_name || '').replace(/^\[[lrc*]?spacer[^\]]*\]/i, '').trim(), count: counts.get(ch.cid) || 0, people: people.get(ch.cid) || [] }))
    .filter((ch) => ch.name && re.test(ch.name))
    .map((ch) => ({ ...ch, short: shortTacName(ch.name) }))
    // Academy channels ("Academy TAC 1") aren't part of it. A-TAC 1-3 are LSSD channels, so they're kept
    .filter((ch) => !/\bacademy\b/i.test(ch.name));
}

// The markers: the tactical channels ticked in Settings (cfg.tacShown, by short name like "TAC 1" or full channel
// name; none by default) with more than cfg.tacMin people, busiest first
function tacChannels(channels, clients, cfg) {
  if (!cfg.tacTracker) return [];
  const min = Number.isFinite(Number(cfg.tacMin)) ? Number(cfg.tacMin) : 3;
  const shown = new Set((Array.isArray(cfg.tacShown) ? cfg.tacShown : []).map((n) => String(n).toLowerCase()));
  return tacMatching(channels, clients, cfg)
    .filter((ch) => ch.count > min && (shown.has(ch.name.toLowerCase()) || shown.has(ch.short.toLowerCase())))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function applyClientFields(cl, d) {
  if ('client_nickname' in d) cl.name = d.client_nickname;
  if ('client_flag_talking' in d) cl.talking = flag(d.client_flag_talking);
  if ('client_input_muted' in d) cl.inputMuted = flag(d.client_input_muted);
  if ('client_output_muted' in d) cl.outputMuted = flag(d.client_output_muted);
  if ('client_input_hardware' in d) cl.inputDisabled = d.client_input_hardware === '0';
  if ('client_output_hardware' in d) cl.outputDisabled = d.client_output_hardware === '0';
  if ('client_away' in d) cl.away = flag(d.client_away);
  if ('client_away_message' in d) cl.awayMessage = d.client_away_message;
  if ('client_is_channel_commander' in d) cl.commander = flag(d.client_is_channel_commander);
  if ('client_is_priority_speaker' in d) cl.priority = flag(d.client_is_priority_speaker);
  if ('client_talk_power' in d) cl.talkPower = Number(d.client_talk_power) || 0;
  if ('client_unique_identifier' in d) cl.uid = d.client_unique_identifier
  return cl;
}

// Tracks the current server tab, your channel and who is in it / talking.
// Emits 'state' (full snapshot) and 'toast' ({ text, kind }).
class TS3Client extends EventEmitter {
  constructor(cfg) {
    super();
    this.cfg = cfg;
    this.clients = new Map();
    this.whispers = new Map();
    this.leaveInfo = new Map();
    this.status = 'connecting';
    this.message = 'Connecting to TeamSpeak…';
    this.server = '';
    this.channel = '';
    this.cid = null;
    this.myClid = null;
    this.inServer = false;
  }

  start() {
    this.stopped = false;
    this._connect();
  }

  stop() {
    this.stopped = true;
    this.gen = (this.gen || 0) + 1; // anything from the old connection is ignored from here on
    clearTimeout(this.retryTimer);
    clearTimeout(this.refreshTimer);
    clearInterval(this.keepAlive);
    this.conn?.destroy();
  }

  // Tray "Reconnect to TeamSpeak" / changed settings: a completely fresh start, like restarting the overlay
  restart(cfg) {
    this.stop();
    this.cfg = cfg;
    this._resetView();
    this.refreshing = this.refreshAgain = false;
    this.sch = this.inServerSch = undefined;
    this.log('reconnecting (requested)');
    this.start();
  }

  // Connection events for ts.log (main.js sets this.log), so a stuck or lost connection can be traced
  log() {}

  snapshot() {
    return {
      status: this.status,
      message: this.message,
      inServer: this.inServer,
      server: this.server,
      channel: this.channel,
      myClid: this.myClid,
      myName: this.clients.get(this.myClid)?.name || '',
      myUid: this.clients.get(this.myClid)?.uid || '',
      clients: [...this.clients.values()],
      whispers: [...this.whispers.values()],
      tac: this.inServer ? this.tac || [] : [],
    };
  }

  _emit() {
    this.emit('state', this.snapshot());
  }

  _setStatus(status, message) {
    if (status !== this.status || (message || '') !== this.message) this.log(`status: ${status}${message ? ` (${message})` : ''}`);
    this.status = status;
    this.message = message || '';
    this._emit();
  }

  _connect() {
    // Each connection has its own number: once it's been replaced (reconnect, retry), its late events are ignored,
    // so an old connection closing can't start a second one or overwrite the new one's state
    const gen = (this.gen = (this.gen || 0) + 1);
    const mine = () => gen === this.gen;
    const conn = (this.conn = new QueryConnection(this.cfg.host || '127.0.0.1', Number(this.cfg.port) || 25639));
    let lastError = null;

    conn.on('ready', async () => {
      if (!mine()) return conn.destroy();
      try {
        const key = this.cfg.apiKey || readApiKeyFromTs3();
        if (key) {
          try {
            await conn.send(`auth apikey=${key}`);
          } catch (e) {
            if (e.id !== 256) throw e; // 256 = unknown command (pre-3.1.3 client, no auth needed)
          }
        }
        await conn.send('clientnotifyregister schandlerid=0 event=any');
      } catch (e) {
        this._setStatus('error', e.id === 1796 || e.id === 256 || /auth|key/i.test(e.message)
          ? 'ClientQuery API key missing or wrong — open Settings from the tray icon.'
          : `ClientQuery error: ${e.message}`);
        conn.destroy();
        return;
      }
      if (!mine()) return conn.destroy();
      this.lastClose = null; // a later drop is worth logging again
      this._setStatus('connected');
      // Self-heal: events can be missed (e.g. connected before TeamSpeak finished starting at login),
      // so while not on a server re-register and re-check every 5s, and re-check everything once a minute.
      let tick = 0;
      clearInterval(this.keepAlive);
      this.keepAlive = setInterval(async () => {
        if (!mine()) return;
        tick++;
        if (!this.inServer) {
          await conn.send('clientnotifyregister schandlerid=0 event=any').catch(() => {});
          this.refresh();
        } else if (tick % 12 === 0) {
          this.refresh();
        }
      }, 5000);
      this.refresh();
    });

    conn.on('notify', (name, d) => { if (mine()) this._onNotify(name, d); });
    conn.on('error', (e) => { lastError = e; });
    conn.on('close', () => {
      if (!mine()) return; // replaced already: the new connection is in charge
      // Logged once, not on every retry (TeamSpeak closed = a refused attempt every 3 seconds)
      const why = `connection closed${lastError ? ` (${lastError.message})` : ''}`;
      if (why !== this.lastClose) this.log(why);
      this.lastClose = why;
      clearInterval(this.keepAlive);
      if (this.status !== 'error' || lastError) {
        this._resetView();
        this._setStatus('offline', lastError?.code === 'ECONNREFUSED'
          ? 'TeamSpeak isn’t running, or the ClientQuery plugin is disabled.'
          : 'Lost connection to TeamSpeak.');
      }
      if (!this.stopped) this.retryTimer = setTimeout(() => this._connect(), this.status === 'error' ? 10000 : 3000);
    });

    conn.connect();
  }

  _resetView() {
    this.clients.clear();
    this.whispers.clear();
    this.inServer = false;
    this.server = this.channel = '';
    this.cid = this.myClid = null;
  }

  _scheduleRefresh() {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => this.refresh(), 150);
  }

  async refresh() {
    // One refresh at a time; but if one has been going for over 20s it's stuck (a reply that never came), so
    // start again rather than never updating
    if (this.refreshing && Date.now() - this.refreshStarted < 20000) {
      this.refreshAgain = true;
      return;
    }
    if (this.refreshing) this.log('refresh was stuck for 20s; starting a new one');
    this.refreshing = true;
    this.refreshStarted = Date.now();
    const c = this.conn;
    const gen = this.gen;
    try {
      let [{ schandlerid }] = await c.send('currentschandlerid');
      await c.send(`use schandlerid=${schandlerid}`);

      let me;
      try {
        [me] = await c.send('whoami');
      } catch (e) {
        if (e.id !== 1794) throw e;
        // The selected TeamSpeak tab isn't on a server: use another tab that is, if there's one
        for (const h of await c.send('serverconnectionhandlerlist').catch(() => [])) {
          if (!h.schandlerid || h.schandlerid === schandlerid) continue;
          await c.send(`use schandlerid=${h.schandlerid}`);
          try { [me] = await c.send('whoami'); schandlerid = h.schandlerid; break; } catch {}
        }
        if (!me) { // not connected to a server on any tab
          if (gen !== this.gen) return;
          if (this.inServer) this.log('not on a TeamSpeak server (no tab is connected)');
          this._resetView();
          this._emit();
          return;
        }
      }
      if (gen !== this.gen) return; // this connection was replaced meanwhile
      if (schandlerid !== this.sch) {
        this.whispers.clear();
        if (this.sch !== undefined) this.log(`using TeamSpeak tab ${schandlerid}`);
      }
      this.sch = schandlerid;

      const prevCid = this.cid;
      const prevIds = new Set(this.clients.keys());
      const wasInServer = this.inServer;

      const [sv] = await c.send('servervariable virtualserver_name');
      let channelName = '';
      try {
        const [ch] = await c.send(`channelvariable cid=${me.cid} channel_name`);
        channelName = ch.channel_name;
      } catch {
        const chans = await c.send('channellist');
        channelName = chans.find((x) => x.cid === me.cid)?.channel_name || '';
      }
      const list = await c.send('clientlist -uid -voice -away');
      // TAC tracker: the channel names too, to count people in every TAC channel (and list them in Settings)
      const allChannels = await c.send('channellist').catch(() => []);
      if (gen !== this.gen) return; // replaced meanwhile

      const next = new Map();
      for (const row of list) {
        if (row.cid !== me.cid || row.client_type === '1') continue;
        const old = this.clients.get(row.clid);
        const cl = applyClientFields({ clid: row.clid, talking: false, whisper: old?.whisper || false }, row);
        if (old) cl.talking = old.talking || cl.talking;
        cl.isMe = row.clid === me.clid;
        next.set(row.clid, cl);
      }

      if (!wasInServer || this.sch !== this.inServerSch) {
        this.inServerSince = Date.now();
        this.inServerSch = this.sch;
        this.log(`on server "${sv?.virtualserver_name || '?'}" (tab ${this.sch})`);
      }
      this.inServer = true;
      this.server = sv?.virtualserver_name || '';
      this.channel = channelName.replace(/^\[[lrc*]?spacer[^\]]*\]/i, '');
      this.myClid = me.clid;
      this.cid = me.cid;
      this.clients = next;
      for (const clid of next.keys()) this.whispers.delete(clid);
      this.tac = tacChannels(allChannels, list, this.cfg);
      this.tacPeople = tacMatching(allChannels, list, this.cfg); // with who's in each, for the "who's in it" hotkey
      this.tacAll = this.tacPeople.map((ch) => ({ name: ch.name, short: ch.short }));

      if (this.cfg.showToasts !== false && wasInServer) {
        if (prevCid !== me.cid) {
          this.emit('toast', { kind: 'move', text: `You moved to ${this.channel}` });
        } else {
          for (const [clid, cl] of next) if (!prevIds.has(clid)) this.emit('toast', { kind: 'join', text: `${cl.name} joined the channel` });
          for (const clid of prevIds) {
            if (!next.has(clid)) this.emit('toast', { kind: 'leave', text: await this._leaveText(clid) });
          }
        }
      }
      this.leaveInfo.clear();
      this.lastNames = new Map([...next].map(([id, cl]) => [id, cl.name]));
      this._emit();
    } catch (e) {
      // connection dropped mid-refresh; the close handler takes care of it
      if (gen === this.gen && !/connection closed/.test(e.message)) this.log(`refresh failed: ${e.message}${e.id ? ` (id ${e.id})` : ''}`);
    } finally {
      this.refreshing = false;
      if (this.refreshAgain) {
        this.refreshAgain = false;
        this.refresh();
      }
    }
  }

  async _channelName(cid) {
    try {
      const [ch] = await this.conn.send(`channelvariable cid=${cid} channel_name`);
      return (ch.channel_name || '').replace(/^\[[lrc*]?spacer[^\]]*\]/i, '');
    } catch {
      return '';
    }
  }

  // TeamSpeak reason ids: 0 switched, 1 moved, 3 timeout, 4 channel kick, 5 server kick, 6 ban, 8 left server
  async _leaveText(clid) {
    const who = this.lastNames?.get(clid) || 'Someone';
    const info = this.leaveInfo.get(clid);
    if (!info) return `${who} has left channel`;
    switch (info.reason) {
      case 3: return `${who} lost connection`;
      case 5: return `${who} was kicked from the server`;
      case 6: return `${who} was banned from the server`;
      case 8: return `${who} left the server`;
    }
    const where = (info.ctid && (await this._channelName(info.ctid))) || 'another channel';
    if (info.reason === 1) return `${who} was moved > ${where}${info.invoker ? ` (by ${info.invoker})` : ''}`;
    if (info.reason === 4) return `${who} was kicked from channel > ${where}`;
    return `${who} has left channel > ${where}`;
  }

  async _onNotify(name, d) {
    if (name === 'notifycurrentserverconnectionchanged') return this._scheduleRefresh();
    if (d.schandlerid && d.schandlerid !== this.sch) return; // another server tab

    switch (name) {
      case 'notifytalkstatuschange': {
        const talking = d.status === '1';
        const whisper = d.isreceivedwhisper === '1';
        const cl = this.clients.get(d.clid);
        if (cl) {
          cl.talking = talking;
          cl.whisper = talking && whisper;
          this._emit();
        } else if (whisper && talking) {
          // Someone outside your channel whispering to you
          let whisperName = `Client ${d.clid}`;
          try {
            const [v] = await this.conn.send(`clientvariable clid=${d.clid} client_nickname`);
            whisperName = v.client_nickname || whisperName;
          } catch {}
          this.whispers.set(d.clid, { clid: d.clid, name: whisperName });
          this._emit();
        } else if (this.whispers.delete(d.clid)) {
          this._emit();
        }
        break;
      }
      // Pokes and text messages, emitted as 'message' { kind, from, text }; your own sends are skipped
      case 'notifyclientpoke':
        if (d.invokerid !== this.myClid) this.emit('message', { kind: 'poke', from: d.invokername || 'Someone', text: d.msg || '' });
        break;
      case 'notifytextmessage': {
        const kind = { 1: 'private', 2: 'channel', 3: 'server' }[d.targetmode];
        if (kind && d.invokerid !== this.myClid) this.emit('message', { kind, from: d.invokername || 'Someone', text: d.msg || '' });
        break;
      }
      case 'notifyclientupdated': {
        const cl = this.clients.get(d.clid);
        if (cl) {
          applyClientFields(cl, d);
          this._emit();
        }
        break;
      }
      case 'notifyclientmoved':
      case 'notifyclientleftview':
        // Remember where someone from our channel went, for the "left" pop-up
        if (this.clients.has(d.clid) && d.clid !== this.myClid && d.ctid !== this.cid) {
          this.leaveInfo.set(d.clid, { ctid: d.ctid, reason: Number(d.reasonid), invoker: d.invokername });
        }
        this._scheduleRefresh();
        break;
      case 'notifycliententerview':
        // Someone connecting to the server (coming from no channel), emitted as 'client-connected' { uid, name }
        // for the friend pop-up. Not in the first seconds after you connect, when everyone already there appears.
        if (d.cfid === '0' && this.inServer && Date.now() - this.inServerSince > 10000 && d.clid !== this.myClid) {
          this.emit('client-connected', { uid: d.client_unique_identifier || '', name: d.client_nickname || '' });
        }
        this._scheduleRefresh();
        break;
      case 'notifyconnectstatuschange':
      case 'notifychanneledited':
        this._scheduleRefresh();
        break;
    }
  }
}

module.exports = { TS3Client, readApiKeyFromTs3, tacChannels, tacMatching };
