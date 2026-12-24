const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const app = express();
app.use(express.json());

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
    bestStage: u.bestStage || 1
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
    bestStage: 1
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
      const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(accessToken)}`);
      if (r.ok) {
        const d = await r.json();
        profile = { email: d.email, username: d.name || (d.email || "GooglePlayer").split("@")[0] };
      } else {
        const r2 = await fetch(`https://www.googleapis.com/oauth2/v3/userinfo`, {
          headers: { Authorization: `Bearer ${accessToken}` }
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
        bestStage: 1
      };
      saveDb();
    }
    const token = issueToken(email);
    res.json({ ok: true, token, user: publicUser(db.users[email]) });
  } catch (e) {
    res.status(500).json({ ok: false, error: "خطأ أثناء التحقق من الحساب" });
  }
});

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
  const redirectUri = `https://${req.get("host")}/auth/callback/google`;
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
      return res.status(401).send(`<h3>فشل التحقق من حساب Google: ${tokenData.error_description || tokenData.error || ""}</h3>`);
    }
    const tokenToCopy = tokenData.id_token || tokenData.access_token;
    res.send(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>تم تسجيل الدخول</title><style>body{background:#0b1018;color:#fff;font-family:sans-serif;text-align:center;padding:30px}textarea{width:95%;height:110px;background:#151d2b;color:#6ef;border:1px solid #3af;border-radius:10px;padding:10px}button{background:#e53935;color:#fff;border:0;padding:12px 26px;border-radius:10px;font-size:16px;margin-top:12px}</style></head><body><h2>تم تسجيل الدخول بنجاح بحساب Google!</h2><p>انسخ هذا الرمز والصقه داخل خانة Token في اللعبة:</p><textarea id="t" readonly>${tokenToCopy}</textarea><br><button onclick="navigator.clipboard.writeText(document.getElementById('t').value);this.innerText='تم النسخ! ارجع للعبة'">نسخ الرمز</button></body></html>`);
  } catch {
    res.status(500).send("<h3>حدث خطأ أثناء الاتصال بـ Google</h3>");
  }
});

// تحديث XP ومستوى اللاعب ونتائجه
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
  saveDb();
  res.json({ ok: true, user: publicUser(u) });
});

// قائمة التصنيفات (أعلى 20 لاعب)
app.get("/leaderboard", (_req, res) => {
  const list = Object.values(db.users)
    .map(publicUser)
    .sort((a, b) => (b.xp - a.xp) || (b.bestStage - a.bestStage) || (b.wins - a.wins))
    .slice(0, 20);
  res.json({ ok: true, leaderboard: list });
});

// ======================================================
// WebSocket غرف اللعب الأونلاين (6 لاعبين + 2 ذكاء اصطناعي + تحكم 1 بالذكاء)
// ======================================================
const MAX_PLAYERS = 6;
const AI_COUNT = 2;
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

      if (!rooms.has(currentRoom)) {
        rooms.set(currentRoom, { level: reqLevel, aiControllerId: "", clients: new Map() });
      }
      const room = rooms.get(currentRoom);
      if (!room.clients.has(clientId) && room.clients.size >= MAX_PLAYERS) {
        ws.send(JSON.stringify({ type: "room_full", text: "الغرفة ممتلئة (الحد الأقصى 6 لاعبين)" }));
        currentRoom = null;
        return;
      }
      room.clients.set(clientId, { ws, name: clientName });

      ws.send(JSON.stringify({ type: "level", level: room.level }));
      sendLobbyUpdate(currentRoom);
      broadcastToRoom(currentRoom, {
        type: "system",
        text: `${clientName} دخل الغرفة (${room.clients.size}/${MAX_PLAYERS} — المرحلة ${room.level})`
      });
    } else if (msg.type === "state" && currentRoom) {
      broadcastToRoom(currentRoom, {
        type: "state", id: clientId, name: clientName,
        x: msg.x || 0, y: msg.y || 0, z: msg.z || 0, ry: msg.ry || 0,
        skin: String(msg.skin || "classic")
      }, clientId);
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
            text: `${clientName} يتحكم الآن بأحد روبوتات الذكاء الاصطناعي!`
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
          text: `${clientName} ترك التحكم بالذكاء الاصطناعي`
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
        broadcastToRoom(currentRoom, { type: "system", text: `تم الانتقال إلى المرحلة ${room.level}` });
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
      room.clients.delete(clientId);
      broadcastToRoom(currentRoom, { type: "leave", id: clientId });
      broadcastToRoom(currentRoom, { type: "system", text: `${clientName} غادر الغرفة` });
      sendLobbyUpdate(currentRoom);
      if (room.clients.size === 0) rooms.delete(currentRoom);
    }
    currentRoom = null;
  }
  ws.on("close", cleanup);
});

server.listen(PORT, () => {
  console.log(`FACTORY-7 server running on port ${PORT}`);
});
