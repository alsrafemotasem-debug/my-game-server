const http = require('http');
const { WebSocketServer } = require('ws');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 24565);
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS || 16);
const DATA_FILE = path.join(__dirname, 'accounts.json');

const accounts = loadAccounts();
const sessions = new Map();
const players = new Map();
let nextGuestId = Number(process.env.GUEST_ID_START || 900000);

const server = http.createServer((req, res) => {
  if (req.url === '/ping') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('alive');
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(`m. M Server Running! Players: ${players.size}`);
});

const wss = new WebSocketServer({ server });

function loadAccounts() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch (_) { return { nextId: 100000, users: {} }; }
}
function saveAccounts() {
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(accounts, null, 2)); } catch (_) {}
}
function send(ws, obj) { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function broadcast(obj) {
  if (players.size === 0) return;
  const text = JSON.stringify(obj);
  for (const ws of players.keys()) if (ws.readyState === 1) ws.send(text);
}
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}
function validUsername(s) { return typeof s === 'string' && /^[A-Za-z0-9_\u0600-\u06FF]{3,20}$/.test(s); }
function validPassword(s) { return typeof s === 'string' && s.length >= 6 && s.length <= 100; }
function findUserById(id) {
  return Object.values(accounts.users).find(u => Number(u.id) === Number(id));
}
function publicUser(u) { return { id: u.id, username: u.username, provider: u.provider || 'password' }; }
function playerState() {
  return [...players.values()].map(p => ({
    id: p.id, x: p.x, y: p.y, z: p.z, r: p.r,
    role: p.role || 'survivor', anim: p.anim || 'idle',
    name: p.name, provider: p.provider, friends: p.friends || []
  }));
}
function friendList(user) {
  return (user.friends || []).map(id => findUserById(id)).filter(Boolean).map(publicUser);
}

function createAccount(username, password) {
  const key = username.toLowerCase();
  if (accounts.users[key]) return { error: 'اسم المستخدم مستخدم بالفعل.' };
  if (!validUsername(username)) return { error: 'اسم المستخدم: 3 إلى 20 حرفًا أو رقمًا.' };
  if (!validPassword(password)) return { error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.' };
  const id = accounts.nextId++;
  const hp = hashPassword(password);
  const user = { id, username, provider: 'password', passwordHash: hp.hash, salt: hp.salt, friends: [] };
  accounts.users[key] = user; saveAccounts();
  return { user };
}
function checkPassword(user, password) {
  if (!user || !user.passwordHash || !user.salt) return false;
  const actual = crypto.scryptSync(password, user.salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(user.passwordHash, 'hex'));
}

function loginSocket(ws, user, provider = 'password') {
  const old = players.get(ws);
  const p = old || { x: 0, y: 1.2, z: 0, r: 0, role: 'survivor', anim: 'idle' };
  p.id = user.id; p.name = user.username; p.provider = provider; p.friends = user.friends || [];
  players.set(ws, p); sessions.set(ws, user.id);
  send(ws, { type: 'login_ok', user: publicUser(user), friends: friendList(user) });
  broadcast({ type: 'state', players: playerState() });
}

wss.on('connection', ws => {
  if (players.size >= MAX_PLAYERS) { send(ws, { type: 'full', message: 'السيرفر ممتلئ.' }); ws.close(); return; }
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw.toString()); } catch (_) { return; }
    const p = players.get(ws);

    if (m.type === 'register') {
      const result = createAccount(String(m.username || '').trim(), String(m.password || ''));
      if (result.error) return send(ws, { type: 'auth_error', message: result.error });
      return loginSocket(ws, result.user, 'password');
    }
    if (m.type === 'login') {
      const username = String(m.username || '').trim();
      const user = accounts.users[username.toLowerCase()];
      if (!user || !checkPassword(user, String(m.password || ''))) return send(ws, { type: 'auth_error', message: 'اسم المستخدم أو كلمة المرور غير صحيحة.' });
      return loginSocket(ws, user, 'password');
    }
    if (m.type === 'guest') {
      const id = nextGuestId++;
      const user = { id, username: 'ضيف_' + id, provider: 'guest', friends: [] };
      return loginSocket(ws, user, 'guest');
    }

    if (!p) return;
    if (m.type === 'move') {
      p.x = Number(m.x) || 0; p.y = Number(m.y) || 1.2; p.z = Number(m.z) || 0; p.r = Number(m.r) || 0;
      if (m.role === 'monster' || m.role === 'survivor') p.role = m.role;
      if (m.anim === 'idle' || m.anim === 'walk' || m.anim === 'run') p.anim = m.anim;
    }
    if (m.type === 'add_friend') {
      const target = findUserById(Number(m.target_id));
      if (!target) return send(ws, { type: 'friend_error', message: 'لم يتم العثور على هذا ID.' });
      if (target.id === p.id) return send(ws, { type: 'friend_error', message: 'لا يمكنك إضافة نفسك.' });
      const me = findUserById(p.id);
      if (!me) return send(ws, { type: 'friend_error', message: 'حسابات الضيوف لا تدعم إضافة الأصدقاء.' });
      me.pendingIncoming = me.pendingIncoming || [];
      target.pendingIncoming = target.pendingIncoming || [];
      if ((me.friends || []).includes(target.id)) return send(ws, { type: 'friend_error', message: 'هذا اللاعب صديق بالفعل.' });
      if (!target.pendingIncoming.includes(me.id)) target.pendingIncoming.push(me.id);
      saveAccounts();
      for (const [sock, id] of sessions) if (id === target.id) send(sock, { type: 'friend_request', from: publicUser(me) });
      return send(ws, { type: 'friend_sent', target: publicUser(target) });
    }
    if (m.type === 'accept_friend') {
      const me = findUserById(p.id); const other = findUserById(Number(m.friend_id));
      if (!me || !other) return send(ws, { type: 'friend_error', message: 'الصديق غير موجود.' });
      me.friends = [...new Set([...(me.friends || []), other.id])];
      other.friends = [...new Set([...(other.friends || []), me.id])];
      me.pendingIncoming = (me.pendingIncoming || []).filter(id => Number(id) !== Number(other.id));
      saveAccounts();
      send(ws, { type: 'friends', friends: friendList(me) });
      for (const [sock, id] of sessions) if (id === other.id) send(sock, { type: 'friend_accepted', friend: publicUser(me), friends: friendList(other) });
      return;
    }
    if (m.type === 'get_friends') {
      const me = findUserById(p.id);
      if (!me) return send(ws, { type: 'friends', friends: [], requests: [] });
      return send(ws, { type: 'friends', friends: friendList(me), requests: (me.pendingIncoming || []).map(findUserById).filter(Boolean).map(publicUser) });
    }
    if (m.type === 'chat') {
      const msg = String(m.message || '').trim().slice(0, 300);
      if (msg) broadcast({ type: 'chat', id: p.id, name: p.name, message: msg });
    }
  });
  ws.on('close', () => { players.delete(ws); sessions.delete(ws); broadcast({ type: 'state', players: playerState() }); });
  ws.on('error', () => { players.delete(ws); sessions.delete(ws); });
});

setInterval(() => {
  if (players.size > 0) broadcast({ type: 'state', players: playerState() });
}, 100);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`m. M server listening on 0.0.0.0:${PORT}`);
});
