// Telephone Doodle server. No dependencies. Run: node server.js
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const MIN_PLAYERS = +process.env.MIN_PLAYERS || 3;
const MAX_PLAYERS = 12;
const rooms = new Map();

const rid = n => crypto.randomBytes(n).toString('hex');
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
const kindOf = r => (r % 2 === 0 ? 'text' : 'draw');
const chainFor = (idx, r, N) => (((idx - r) % N) + N) % N;
const FALLBACK = ['a confused potato', 'a very serious duck', 'an angry cloud', 'a sleepy robot'];

function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do { c = Array.from({ length: 4 }, () => A[Math.floor(Math.random() * A.length)]).join(''); } while (rooms.has(c));
  return c;
}
function uniqueName(room, name) {
  let n = name || 'Player', k = 2, base = n;
  const taken = () => room.players.some(p => p.name.toLowerCase() === n.toLowerCase());
  while (taken()) n = base.slice(0, 12) + ' ' + k++;
  return n;
}
function addPlayer(room, name) {
  const p = { id: rid(8), name: uniqueName(room, clean(name, 14)), connected: false, timer: null };
  room.players.push(p);
  return p;
}
function nameOf(room, id) { const p = room.players.find(p => p.id === id); return p ? p.name : '?'; }
function dur(room, r) {
  if (!room.secs) return null;
  return (kindOf(r) === 'draw' ? room.secs : Math.max(20, Math.round(room.secs / 2))) * 1000;
}

// ---------- views ----------
function pubEntry(room, e) {
  if (!e) return null;
  return { type: e.type, text: e.text || null, img: e.img ? `/img/${room.code}/${room.game}/${e.c}/${e.r}` : null, by: nameOf(room, e.by), r: e.r };
}
function view(room, pid) {
  const N = room.order.length;
  const v = {
    code: room.code, me: pid, host: room.hostId, phase: room.phase, game: room.game, secs: room.secs,
    min: MIN_PLAYERS,
    players: room.players.map(p => ({ id: p.id, name: p.name, connected: p.connected, done: room.phase === 'play' && room.submitted.has(p.id) })),
  };
  if (room.phase === 'play') {
    const idx = room.order.indexOf(pid), r = room.round, c = chainFor(idx, r, N);
    v.round = r; v.N = N; v.kind = kindOf(r);
    v.left = room.deadline ? Math.max(0, room.deadline - Date.now()) : null;
    v.dur = room.dur;
    v.submitted = room.submitted.has(pid);
    if (r > 0) v.task = pubEntry(room, room.entries[c + ':' + (r - 1)]);
  }
  if (room.phase === 'reveal') {
    const { c, s } = room.rev;
    const chain = [];
    for (let r = 0; r < s; r++) chain.push(pubEntry(room, room.entries[c + ':' + r]));
    v.rev = { c, s, N, owner: nameOf(room, room.order[c]), chain, final: c === N - 1 && s >= N, chainDone: s >= N };
  }
  return v;
}
function broadcast(room) {
  room.touched = Date.now();
  room.clients.forEach((set, pid) => {
    const data = 'data: ' + JSON.stringify(view(room, pid)) + '\n\n';
    set.forEach(res => res.write(data));
  });
}

// ---------- game logic ----------
function startRound(room) {
  room.submitted = new Set();
  room.dur = dur(room, room.round);
  room.deadline = room.dur ? Date.now() + room.dur : null;
}
function advance(room) {
  room.round++;
  if (room.round >= room.order.length) {
    room.phase = 'reveal'; room.rev = { c: 0, s: 1 }; room.deadline = null;
  } else startRound(room);
  broadcast(room);
}
function fillMissing(room) {
  const N = room.order.length;
  room.order.forEach((pid, idx) => {
    if (room.submitted.has(pid)) return;
    const r = room.round, c = chainFor(idx, r, N), kind = kindOf(r);
    room.entries[c + ':' + r] = { c, r, by: pid, type: kind, text: kind === 'text' ? (r === 0 ? FALLBACK[Math.floor(Math.random() * FALLBACK.length)] : '(no answer)') : null, img: null, auto: true };
    room.submitted.add(pid);
  });
}
function leaveLobby(room, pid) {
  const i = room.players.findIndex(p => p.id === pid);
  if (i < 0) return;
  clearTimeout(room.players[i].timer);
  room.players.splice(i, 1);
  const set = room.clients.get(pid);
  if (set) { set.forEach(res => { res.write('event: gone\ndata: {}\n\n'); res.end(); }); room.clients.delete(pid); }
  if (!room.players.length) { rooms.delete(room.code); return; }
  fixHost(room);
  broadcast(room);
}
function fixHost(room) {
  const h = room.players.find(p => p.id === room.hostId);
  if (!h || !h.connected) {
    const n = room.players.find(p => p.connected);
    if (n) room.hostId = n.id;
  }
}

setInterval(() => {
  const now = Date.now();
  rooms.forEach(room => {
    if (room.phase === 'play' && room.deadline && now > room.deadline + 5000) { fillMissing(room); advance(room); }
    if (now - room.touched > 3 * 3600 * 1000 && ![...room.players].some(p => p.connected)) rooms.delete(room.code);
  });
}, 1000);
setInterval(() => rooms.forEach(room => room.clients.forEach(set => set.forEach(res => res.write(': hb\n\n')))), 15000);

// ---------- http ----------
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', d => { b += d; if (b.length > 3e6) { reject(new Error('big')); req.destroy(); } });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
  });
}

const actions = {
  create(b) {
    const room = { code: newCode(), hostId: null, phase: 'lobby', game: 1, secs: 60, players: [], order: [], round: 0, deadline: null, dur: null, entries: {}, submitted: new Set(), rev: { c: 0, s: 1 }, clients: new Map(), touched: Date.now() };
    rooms.set(room.code, room);
    const p = addPlayer(room, b.name);
    room.hostId = p.id;
    return { code: room.code, pid: p.id };
  },
  join(b) {
    const room = rooms.get(clean(b.code, 4).toUpperCase());
    if (!room) return { error: 'No room with that code.' };
    if (room.phase !== 'lobby') return { error: 'That game already started.' };
    if (room.players.length >= MAX_PLAYERS) return { error: 'Room is full.' };
    const p = addPlayer(room, b.name);
    broadcast(room);
    return { code: room.code, pid: p.id };
  },
};
const roomActions = { // need valid room + pid
  settings(room, pid, b) {
    if (pid !== room.hostId || room.phase !== 'lobby') return;
    const s = +b.secs;
    if ([0, 30, 60, 90, 120].includes(s)) room.secs = s;
  },
  start(room, pid) {
    if (pid !== room.hostId || room.phase !== 'lobby') return;
    const ps = room.players.filter(p => p.connected);
    if (ps.length < MIN_PLAYERS) return { error: `Need at least ${MIN_PLAYERS} players.` };
    room.players = ps;
    const ids = ps.map(p => p.id);
    for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    room.order = ids; room.entries = {}; room.round = 0; room.phase = 'play';
    startRound(room);
  },
  submit(room, pid, b) {
    if (room.phase !== 'play' || room.submitted.has(pid)) return;
    const idx = room.order.indexOf(pid); if (idx < 0) return;
    const N = room.order.length, r = room.round, c = chainFor(idx, r, N), kind = kindOf(r);
    const e = { c, r, by: pid, type: kind, text: null, img: null };
    if (kind === 'text') {
      e.text = clean(b.text, 80) || (r === 0 ? FALLBACK[Math.floor(Math.random() * FALLBACK.length)] : '(no answer)');
    } else {
      const m = /^data:image\/(jpeg|png);base64,/.exec(String(b.img || ''));
      if (m && b.img.length < 2.5e6) e.img = b.img;
    }
    room.entries[c + ':' + r] = e;
    room.submitted.add(pid);
    if (room.submitted.size >= N) { advance(room); return { noBroadcast: true }; }
  },
  skip(room, pid) {
    if (pid !== room.hostId || room.phase !== 'play') return;
    fillMissing(room); advance(room); return { noBroadcast: true };
  },
  next(room, pid) {
    if (pid !== room.hostId || room.phase !== 'reveal') return;
    const N = room.order.length, rev = room.rev;
    if (rev.s < N) rev.s++;
    else if (rev.c < N - 1) { rev.c++; rev.s = 1; }
  },
  again(room, pid) {
    if (pid !== room.hostId || room.phase !== 'reveal') return;
    room.players = room.players.filter(p => p.connected);
    room.phase = 'lobby'; room.game++; room.entries = {}; room.order = []; room.round = 0;
  },
  leave(room, pid) {
    if (room.phase === 'lobby') { leaveLobby(room, pid); return { noBroadcast: true }; }
    const p = room.players.find(p => p.id === pid);
    if (p) p.connected = false;
    const set = room.clients.get(pid);
    if (set) { set.forEach(res => { res.write('event: gone\ndata: {}\n\n'); res.end(); }); room.clients.delete(pid); }
    fixHost(room);
  },
};

const INDEX = path.join(__dirname, 'index.html');
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(INDEX));
    }
    if (req.method === 'GET' && url.pathname === '/events') {
      const room = rooms.get(url.searchParams.get('code')), pid = url.searchParams.get('pid');
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      const player = room && room.players.find(p => p.id === pid);
      if (!player) { res.write('event: gone\ndata: {}\n\n'); return res.end(); }
      clearTimeout(player.timer);
      let set = room.clients.get(pid); if (!set) room.clients.set(pid, set = new Set());
      set.add(res); player.connected = true;
      req.on('close', () => {
        set.delete(res);
        if (set.size) return;
        room.clients.delete(pid);
        player.connected = false;
        player.timer = setTimeout(() => {
          if (player.connected) return;
          if (room.phase === 'lobby') leaveLobby(room, pid);
          else { fixHost(room); broadcast(room); }
        }, room.phase === 'lobby' ? 15000 : 8000);
        broadcast(room);
      });
      res.write(': ok\n\n');
      broadcast(room);
      return;
    }
    const im = /^\/img\/([A-Z]{4})\/(\d+)\/(\d+)\/(\d+)$/.exec(url.pathname);
    if (req.method === 'GET' && im) {
      const room = rooms.get(im[1]), e = room && room.game === +im[2] && room.entries[im[3] + ':' + im[4]];
      if (!e || !e.img) { res.writeHead(404); return res.end(); }
      const m = /^data:(image\/\w+);base64,(.*)$/.exec(e.img);
      res.writeHead(200, { 'Content-Type': m[1], 'Cache-Control': 'private, max-age=86400' });
      return res.end(Buffer.from(m[2], 'base64'));
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
      const act = url.pathname.slice(5), b = await readBody(req);
      if (actions[act]) return json(res, 200, actions[act](b));
      if (roomActions[act]) {
        const room = rooms.get(clean(b.code, 4)), pid = b.pid;
        if (!room || !room.players.some(p => p.id === pid)) return json(res, 200, { error: 'gone' });
        const out = roomActions[act](room, pid, b) || {};
        if (!out.noBroadcast) broadcast(room);
        return json(res, 200, out.error ? { error: out.error } : { ok: true });
      }
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    try { json(res, 400, { error: 'bad request' }); } catch (_) {}
  }
});
server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  Telephone Doodle is running!\n');
  console.log('  On this computer:   http://localhost:' + PORT);
  Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal)
    .forEach(i => console.log('  Same Wi-Fi friends: http://' + i.address + ':' + PORT));
  console.log('\n  Friends elsewhere? In a second terminal run:');
  console.log('    ssh -R 80:localhost:' + PORT + ' nokey@localhost.run');
  console.log('  and share the https link it prints.\n');
});
