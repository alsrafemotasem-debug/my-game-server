const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const app = express();
app.use(express.json());


app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.get("/health", (_req, res) => {
  res.status(200).json({ ok: true, status: "healthy" });
});

app.post("/auth/google-quick", (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const name = String(body.name || "لاعب").slice(0, 32);
  const rawId = String(body.deviceId || name || Date.now());
  const uid = "g_" + rawId.replace(/[^a-zA-Z0-9_]/g, "").slice(0, 24);
  res.json({ ok: true, user: { id: uid, name, username: name, level: 1, playerLevel: 1, xp: 0, mc: 100 } });
});

const PORT = process.env.PORT || 3000;
const DB_FILE = path.join(__dirname, "accounts.json");

// تحميل وحفظ الحسابات والتصنيفات
let db = { users: {} }; // key: email lowercase -> { id, username, email, hash, salt, provider, xp, playerLevel, wins, bestStage }
if (fs.existsSync(DB_FILE)) {
  try { db = JSON.parse(fs.readFileSync(DB_FILE, "utf8")); } catch {}
}
function saveDb() {
  try { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); } catch {}
}

// token -> email
const sessions = new Map();

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function publicUser(u) {
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    provider: u.provider || "local",
    xp: u.xp || 0,
    playerLevel: u.playerLevel || 1,
    wins: u.wins || 0,
    bestStage: u.bestStage || 1,
    mc: u.mc || 0,
    ownedSkins: Array.isArray(u.ownedSkins) ? u.ownedSkins : ["classic"]
  };
}

function issueToken(email) {
  const token = crypto.randomBytes(24).toString("hex");
  sessions.set(token, email);
  return token;
}

// حالة السيرفر
app.get("/", (_req, res) => {
  res.json({
    ok: true,
    status: "running",
    rooms: rooms.size,
    accounts: Object.keys(db.users).length
  });
});

// إنشاء حساب جديد
app.post("/auth/register", (req, res) => {
  const username = String(req.body.username || "").trim().slice(0, 24);
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");

  if (!username || !email || password.length < 4) {
    return res.status(400).json({ ok: false, error: "املأ الاسم والبريد وكلمة مرور (4 أحرف على الأقل)" });
  }
  if (db.users[email]) {
    return res.status(409).json({ ok: false, error: "هذا البريد مسجّل مسبقاً" });
  }

  const salt = crypto.randomBytes(16).toString("hex");
  const hash = hashPassword(password, salt);
  const user = {
    id: "u_" + crypto.randomBytes(6).toString("hex"),
    username,
    email,
    salt,
    hash,
    provider: "local",
    xp: 0,
    playerLevel: 1,
    wins: 0,
    bestStage: 1,
    mc: 100,
    ownedSkins: ["classic"]
  };
  db.users[email] = user;
  saveDb();

  const token = issueToken(email);
  res.json({ ok: true, token, user: publicUser(user) });
});

// تسجيل دخول
app.post("/auth/login", (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const user = db.users[email];
  if (!user || user.provider !== "local") {
    return res.status(401).json({ ok: false, error: "البريد أو كلمة المرور غير صحيحة" });
  }
  const hash = hashPassword(password, user.salt);
  if (hash !== user.hash) {
    return res.status(401).json({ ok: false, error: "البريد أو كلمة المرور غير صحيحة" });
  }
  const token = issueToken(email);
  res.json({ ok: true, token, user: publicUser(user) });
});

// تسجيل دخول بـ Google عبر التحقق من التوكن
app.post("/auth/oauth", async (req, res) => {
  const provider = String(req.body.provider || "").toLowerCase();
  const accessToken = String(req.body.token || "").trim();
  if (!accessToken || provider !== "google") {
    return res.status(400).json({ ok: false, error: "بيانات تسجيل غير صالحة" });
  }

  try {
    let profile = null;
    if (provider === "google") {
      const r = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(accessToken));
      if (r.ok) {
        const d = await r.json();
        profile = { email: d.email, username: d.name || (d.email || "GooglePlayer").split("@")[0] };
      } else {
        const r2 = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
          headers: { Authorization: "Bearer " + accessToken }
        });
        if (r2.ok) {
          const d = await r2.json();
          profile = { email: d.email, username: d.name || "GooglePlayer" };
        }
      }
    }

    if (!profile || !profile.email) {
      return res.status(401).json({ ok: false, error: "التوكن غير صالح أو منتهي الصلاحية" });
    }

    const email = String(profile.email).toLowerCase();
    if (!db.users[email]) {
      db.users[email] = {
        id: "u_" + crypto.randomBytes(6).toString("hex"),
        username: String(profile.username).slice(0, 24),
        email,
        provider,
        xp: 0,
        playerLevel: 1,
        wins: 0,
        bestStage: 1,
        mc: 100,
        ownedSkins: ["classic"]
      };
      saveDb();
    }
    const token = issueToken(email);
    res.json({ ok: true, token, user: publicUser(db.users[email]) });
  } catch (e) {
    res.status(500).json({ ok: false, error: "خطأ أثناء التحقق من الحساب" });
  }
});

// تحديث XP ومستوى اللاعب ونتائجه

// صفحة الرجوع الحقيقية لـ Google OAuth (تقرأ المفاتيح من Render Environment Variables فقط)
app.get("/auth/callback/google", async (req, res) => {
  const code = String(req.query.code || "");
  if (!code) {
    return res.status(400).send("<h3>لم يصل رمز الدخول من Google</h3>");
  }
  const clientId = process.env.GOOGLE_CLIENT_ID || "197075917686-tlosv5nph528sqm9darsie9ckqfddulk.apps.googleusercontent.com";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
  if (!clientSecret) {
    return res.status(500).send("<h3>أضف GOOGLE_CLIENT_SECRET في إعدادات Environment على Render أولاً</h3>");
  }
  const redirectUri = "https://" + (req.get("host")) + "/auth/callback/google";
  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code"
      })
    });
    const tokenData = await tokenRes.json();
    if (!tokenData.id_token && !tokenData.access_token) {
      return res.status(401).send("<h3>فشل التحقق من حساب Google: " + (tokenData.error_description || tokenData.error || "") + "</h3>");
    }
    const tokenToCopy = tokenData.id_token || tokenData.access_token;
    res.send("<!DOCTYPE html><html lang=\"ar\" dir=\"rtl\"><head><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>تم تسجيل الدخول</title><style>body{background:#0b1018;color:#fff;font-family:sans-serif;text-align:center;padding:30px}textarea{width:95%;height:110px;background:#151d2b;color:#6ef;border:1px solid #3af;border-radius:10px;padding:10px}button{background:#e53935;color:#fff;border:0;padding:12px 26px;border-radius:10px;font-size:16px;margin-top:12px}</style></head><body><h2>تم تسجيل الدخول بنجاح بحساب Google!</h2><p>انسخ هذا الرمز والصقه داخل خانة Token في اللعبة:</p><textarea id=\"t\" readonly>" + (tokenToCopy) + "</textarea><br><button onclick=\"navigator.clipboard.writeText(document.getElementById('t').value);this.innerText='تم النسخ! ارجع للعبة'\">نسخ الرمز</button></body></html>");
  } catch {
    res.status(500).send("<h3>حدث خطأ أثناء الاتصال بـ Google</h3>");
  }
});

app.post("/score", (req, res) => {
  const token = String(req.body.token || "");
  const email = sessions.get(token);
  if (!email || !db.users[email]) {
    return res.status(401).json({ ok: false, error: "سجّل الدخول أولاً" });
  }
  const u = db.users[email];
  u.xp = Math.max(u.xp || 0, parseInt(req.body.xp || 0, 10) || 0);
  u.playerLevel = Math.max(u.playerLevel || 1, 1 + Math.floor(u.xp / 200));
  u.wins = Math.max(u.wins || 0, parseInt(req.body.wins || 0, 10) || 0);
  u.bestStage = Math.max(u.bestStage || 1, Math.min(20, parseInt(req.body.bestStage || 1, 10) || 1));
  if (req.body.mc !== undefined) {
    u.mc = Math.max(0, parseInt(req.body.mc || 0, 10) || 0);
  }
  if (Array.isArray(req.body.ownedSkins)) {
    const merged = new Set([...(Array.isArray(u.ownedSkins) ? u.ownedSkins : ["classic"]), ...req.body.ownedSkins.map(String)]);
    merged.add("classic");
    u.ownedSkins = Array.from(merged);
  }
  saveDb();
  res.json({ ok: true, user: publicUser(u) });
});

// ======================================================
// نظام عملة MC (Motasem Coins) والشحن وشراء السكنات
// ======================================================
const MC_CODES = {
  "MC500": 500,
  "MC1000": 1000,
  "MOTASEM2026": 500,
  "FACTORY7": 300,
  "LIBYA": 250
};
const SKIN_PRICES = {
  classic: 0,
  stealth: 150,
  bio: 200,
  hazard: 250,
  cobra: 300,
  ghost: 500,
  motasem: 1000
};

// شحن عملة MC باستخدام كود
app.post("/mc/redeem", (req, res) => {
  const token = String(req.body.token || "");
  const code = String(req.body.code || "").trim().toUpperCase();
  const email = sessions.get(token);
  if (!email || !db.users[email]) {
    return res.status(401).json({ ok: false, error: "سجّل الدخول أولاً" });
  }
  const amount = MC_CODES[code];
  if (!amount) {
    return res.status(400).json({ ok: false, error: "كود الشحن غير صحيح" });
  }
  const u = db.users[email];
  u.usedMcCodes = Array.isArray(u.usedMcCodes) ? u.usedMcCodes : [];
  if (u.usedMcCodes.includes(code)) {
    return res.status(409).json({ ok: false, error: "تم استخدام هذا الكود مسبقاً" });
  }
  u.usedMcCodes.push(code);
  u.mc = (u.mc || 0) + amount;
  saveDb();
  res.json({ ok: true, added: amount, user: publicUser(u) });
});

// شراء سكن بعملة MC
app.post("/mc/buy-skin", (req, res) => {
  const token = String(req.body.token || "");
  const skinId = String(req.body.skin || "").trim().toLowerCase();
  const email = sessions.get(token);
  if (!email || !db.users[email]) {
    return res.status(401).json({ ok: false, error: "سجّل الدخول أولاً" });
  }
  if (!(skinId in SKIN_PRICES)) {
    return res.status(400).json({ ok: false, error: "السكن غير موجود" });
  }
  const u = db.users[email];
  u.ownedSkins = Array.isArray(u.ownedSkins) ? u.ownedSkins : ["classic"];
  if (u.ownedSkins.includes(skinId)) {
    return res.json({ ok: true, alreadyOwned: true, user: publicUser(u) });
  }
  const price = SKIN_PRICES[skinId];
  if ((u.mc || 0) < price) {
    return res.status(400).json({ ok: false, error: "رصيدك غير كافٍ (السعر " + (price) + " MC)" });
  }
  u.mc = (u.mc || 0) - price;
  u.ownedSkins.push(skinId);
  saveDb();
  res.json({ ok: true, price, user: publicUser(u) });
});


// لوحة المطوّر: عرض اللاعبين وشحن عملة MC مباشرة من تطبيق Godot المرافق
const ADMIN_PIN = process.env.ADMIN_PIN || "motasem2026";

app.post("/admin/users", (req, res) => {
  const pin = String(req.body.pin || "");
  if (pin !== ADMIN_PIN) {
    return res.status(403).json({ ok: false, error: "رمز المطوّر (ADMIN_PIN) غير صحيح" });
  }
  const list = Object.values(db.users)
    .map(publicUser)
    .sort((a, b) => (b.mc - a.mc) || (b.xp - a.xp))
    .slice(0, 100);
  res.json({ ok: true, users: list });
});

app.post("/admin/mc/add", (req, res) => {
  const pin = String(req.body.pin || "");
  const email = String(req.body.email || "").trim().toLowerCase();
  const amount = parseInt(req.body.amount || 0, 10) || 0;
  if (pin !== ADMIN_PIN) {
    return res.status(403).json({ ok: false, error: "رمز المطوّر (ADMIN_PIN) غير صحيح" });
  }
  if (!email || !db.users[email]) {
    return res.status(404).json({ ok: false, error: "الحساب غير موجود — تأكد من البريد الإلكتروني" });
  }
  if (amount <= 0 || amount > 100000) {
    return res.status(400).json({ ok: false, error: "المبلغ غير صالح (1 إلى 100000)" });
  }
  const u = db.users[email];
  u.mc = (u.mc || 0) + amount;
  saveDb();
  res.json({ ok: true, added: amount, user: publicUser(u) });
});

function getRankTier(xp) {
  if (xp >= 2500) return "أسطورة FACTORY";
  if (xp >= 1200) return "ذهبي";
  if (xp >= 500) return "فضي";
  return "برونزي";
}

// قائمة التصنيفات العالمية (أعلى 1000 لاعب + الرتب)
app.get("/leaderboard", (_req, res) => {
  const list = Object.values(db.users)
    .map((u) => ({ ...publicUser(u), rankTier: getRankTier(u.xp || 0) }))
    .sort((a, b) => (b.xp - a.xp) || (b.bestStage - a.bestStage) || (b.wins - a.wins))
    .slice(0, 1000);
  res.json({ ok: true, leaderboard: list });
});

// ======================================================
// WebSocket غرف اللعب الأونلاين (12 لاعب + 3 ذكاء اصطناعي + خاين + كلمات سر)
// ======================================================
const MAX_PLAYERS = 6;
const AI_COUNT = 3;
const rooms = new Map();

app.get("/rooms", (_req, res) => {
  const list = [];
  for (const [name, room] of rooms.entries()) {
    list.push({
      name,
      players: room.clients.size,
      maxPlayers: MAX_PLAYERS,
      aiCount: AI_COUNT,
      level: room.level,
      region: room.region || "ليبيا",
      hasPassword: !!(room.password && room.password.length > 0),
      aiControlled: !!room.aiControllerId
    });
  }
  res.json({ rooms: list });
});

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

function broadcastToRoom(roomName, payload, excludeId = null) {
  const room = rooms.get(roomName);
  if (!room) return;
  const raw = JSON.stringify(payload);
  for (const [cid, info] of room.clients.entries()) {
    if (cid !== excludeId && info.ws.readyState === WebSocket.OPEN) {
      info.ws.send(raw);
    }
  }
}

function sendLobbyUpdate(roomName) {
  const room = rooms.get(roomName);
  if (!room) return;
  broadcastToRoom(roomName, {
    type: "lobby",
    players: room.clients.size,
    maxPlayers: MAX_PLAYERS,
    aiCount: AI_COUNT,
    aiControllerId: room.aiControllerId || ""
  });
}

function pickTraitorIfReady(roomName) {
  const room = rooms.get(roomName);
  if (!room || room.traitorId || room.clients.size < 2) return;
  const ids = Array.from(room.clients.keys());
  const chosen = ids[Math.floor(Math.random() * ids.length)];
  room.traitorId = chosen;
  const info = room.clients.get(chosen);
  if (info && info.ws.readyState === WebSocket.OPEN) {
    info.ws.send(JSON.stringify({
      type: "traitor",
      isTraitor: true,
      text: "سري: أنت الخاين في هذه الجولة! ساعد الروبوتات بدون ما يكشفوك!"
    }));
  }
}

wss.on("connection", (ws) => {
  let clientId = "p_" + Math.floor(Math.random() * 1000000);
  let currentRoom = null;
  let clientName = "لاعب";

  ws.send(JSON.stringify({ type: "welcome", id: clientId }));

  ws.on("message", (buffer) => {
    let msg;
    try { msg = JSON.parse(buffer.toString()); } catch { return; }

    if (msg.type === "join") {
      clientId = msg.id || clientId;
      clientName = msg.name || "لاعب";
      currentRoom = (msg.room || "main").trim() || "main";
      const reqLevel = Math.max(1, Math.min(20, parseInt(msg.level || 1, 10) || 1));
      const reqPass = String(msg.password || "").trim();
      const reqRegion = String(msg.region || "ليبيا").trim();

      if (!rooms.has(currentRoom)) {
        rooms.set(currentRoom, {
          level: reqLevel,
          password: reqPass,
          region: reqRegion,
          traitorId: "",
          aiControllerId: "",
          clients: new Map()
        });
      }
      const room = rooms.get(currentRoom);
      if (room.password && room.password !== reqPass) {
        ws.send(JSON.stringify({ type: "room_full", text: "كلمة سر الغرفة غير صحيحة" }));
        currentRoom = null;
        return;
      }
      if (!room.clients.has(clientId) && room.clients.size >= MAX_PLAYERS) {
        ws.send(JSON.stringify({ type: "room_full", text: "الغرفة ممتلئة (الحد الأقصى " + MAX_PLAYERS + " لاعبين)" }));
        currentRoom = null;
        return;
      }
      room.clients.set(clientId, { ws, name: clientName, role: String(msg.role || "runner") });

      ws.send(JSON.stringify({ type: "level", level: room.level }));
      sendLobbyUpdate(currentRoom);
      pickTraitorIfReady(currentRoom);
      broadcastToRoom(currentRoom, {
        type: "system",
        text: (clientName) + " دخل الغرفة (" + (room.clients.size) + "/" + (MAX_PLAYERS) + " — " + (room.region) + ")"
      });
    } else if (msg.type === "state" && currentRoom) {
      broadcastToRoom(currentRoom, {
        type: "state", id: clientId, name: clientName,
        x: msg.x || 0, y: msg.y || 0, z: msg.z || 0, ry: msg.ry || 0, rx: msg.rx || 0,
        skin: String(msg.skin || "classic"),
        role: String(msg.role || "runner")
      }, clientId);
    } else if (msg.type === "door" && currentRoom) {
      broadcastToRoom(currentRoom, {
        type: "door",
        id: clientId,
        name: String(msg.name || ""),
        open: Boolean(msg.open)
      }, clientId);
    } else if (msg.type === "hit" && currentRoom) {
      broadcastToRoom(currentRoom, {
        type: "hit",
        id: clientId,
        targetId: String(msg.targetId || ""),
        damage: parseInt(msg.damage || 25, 10) || 25
      }, clientId);
    } else if (msg.type === "laser" && currentRoom) {
      broadcastToRoom(currentRoom, {
        type: "laser",
        id: clientId,
        fx: msg.fx || 0, fy: msg.fy || 0, fz: msg.fz || 0,
        tx: msg.tx || 0, ty: msg.ty || 0, tz: msg.tz || 0,
        kind: String(msg.kind || "player")
      }, clientId);
    } else if (msg.type === "scream" && currentRoom) {
      broadcastToRoom(currentRoom, {
        type: "system",
        text: "صرخة في المنشأة! " + (clientName) + " تعرض للهجوم!"
      });
    } else if (msg.type === "ai_control" && currentRoom) {
      const room = rooms.get(currentRoom);
      if (!room) return;
      const take = !!msg.take;
      if (take) {
        if (!room.aiControllerId || room.aiControllerId === clientId) {
          room.aiControllerId = clientId;
          sendLobbyUpdate(currentRoom);
          broadcastToRoom(currentRoom, {
            type: "system",
            text: (clientName) + " يتحكم الآن بأحد روبوتات الذكاء الاصطناعي!"
          });
        } else {
          ws.send(JSON.stringify({
            type: "system",
            text: "لاعب آخر يتحكم بالذكاء الاصطناعي حالياً (الحد الأقصى 1 فقط)"
          }));
        }
      } else if (room.aiControllerId === clientId) {
        room.aiControllerId = "";
        sendLobbyUpdate(currentRoom);
        broadcastToRoom(currentRoom, {
          type: "system",
          text: (clientName) + " ترك التحكم بالذكاء الاصطناعي"
        });
      }
    } else if (msg.type === "ai_state" && currentRoom) {
      const room = rooms.get(currentRoom);
      if (room && room.aiControllerId === clientId) {
        broadcastToRoom(currentRoom, {
          type: "ai_state",
          id: clientId,
          x: msg.x || 0, y: msg.y || 0, z: msg.z || 0, ry: msg.ry || 0
        }, clientId);
      }
    } else if (msg.type === "chat" && currentRoom) {
      broadcastToRoom(currentRoom, {
        type: "chat", id: clientId, name: msg.name || clientName,
        text: String(msg.text || "").slice(0, 200)
      }, clientId);
    } else if (msg.type === "core" && currentRoom) {
      broadcastToRoom(currentRoom, {
        type: "core", id: clientId, core: msg.core || ""
      }, clientId);
    } else if (msg.type === "level" && currentRoom) {
      const room = rooms.get(currentRoom);
      if (room) {
        room.level = Math.max(1, Math.min(20, parseInt(msg.level || 1, 10) || 1));
        broadcastToRoom(currentRoom, { type: "level", level: room.level }, clientId);
        broadcastToRoom(currentRoom, { type: "system", text: "تم الانتقال إلى المرحلة " + (room.level) });
      }
    } else if (msg.type === "leave") {
      cleanup();
    }
  });

  function cleanup() {
    if (!currentRoom) return;
    const room = rooms.get(currentRoom);
    if (room) {
      if (room.aiControllerId === clientId) room.aiControllerId = "";
      if (room.traitorId === clientId) room.traitorId = "";
      room.clients.delete(clientId);
      broadcastToRoom(currentRoom, { type: "leave", id: clientId });
      broadcastToRoom(currentRoom, { type: "system", text: (clientName) + " غادر الغرفة" });
      sendLobbyUpdate(currentRoom);
      if (room.clients.size === 0) rooms.delete(currentRoom);
    }
    currentRoom = null;
  }
  ws.on("close", cleanup);
});

server.on("error", (err) => console.error("Server error:", err));
server.listen(PORT, "0.0.0.0", () => {
  console.log("FACTORY-7 server running on port " + PORT);
});
