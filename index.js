const express = require("express");
const http = require("http");
const WebSocket = require("ws");

const app = express();
const PORT = process.env.PORT || 3000;

// rooms: Map<roomName, Map<clientId, { ws, name }>>
const rooms = new Map();

app.get("/", (_req, res) => {
  res.json({ ok: true, status: "running", rooms: rooms.size });
});

app.get("/rooms", (_req, res) => {
  const list = [];
  for (const [name, clients] of rooms.entries()) {
    list.push({ name, players: clients.size });
  }
  res.json({ rooms: list });
});

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

function broadcastToRoom(roomName, payload, excludeId = null) {
  const clients = rooms.get(roomName);
  if (!clients) return;
  const raw = JSON.stringify(payload);
  for (const [cid, info] of clients.entries()) {
    if (cid !== excludeId && info.ws.readyState === WebSocket.OPEN) {
      info.ws.send(raw);
    }
  }
}

wss.on("connection", (ws) => {
  let clientId = "p_" + Math.floor(Math.random() * 1000000);
  let currentRoom = null;
  let clientName = "لاعب";

  ws.send(JSON.stringify({ type: "welcome", id: clientId }));

  ws.on("message", (buffer) => {
    let msg;
    try {
      msg = JSON.parse(buffer.toString());
    } catch {
      return;
    }

    if (msg.type === "join") {
      clientId = msg.id || clientId;
      clientName = msg.name || "لاعب";
      currentRoom = (msg.room || "main").trim() || "main";

      if (!rooms.has(currentRoom)) {
        rooms.set(currentRoom, new Map());
      }
      rooms.get(currentRoom).set(clientId, { ws, name: clientName });

      broadcastToRoom(currentRoom, {
        type: "system",
        text: `${clientName} دخل الغرفة`
      });
    } else if (msg.type === "state" && currentRoom) {
      broadcastToRoom(
        currentRoom,
        {
          type: "state",
          id: clientId,
          name: clientName,
          x: msg.x || 0,
          y: msg.y || 0,
          z: msg.z || 0,
          ry: msg.ry || 0
        },
        clientId
      );
    } else if (msg.type === "chat" && currentRoom) {
      broadcastToRoom(
        currentRoom,
        {
          type: "chat",
          id: clientId,
          name: msg.name || clientName,
          text: String(msg.text || "").slice(0, 200)
        },
        clientId
      );
    } else if (msg.type === "core" && currentRoom) {
      broadcastToRoom(
        currentRoom,
        {
          type: "core",
          id: clientId,
          core: msg.core || ""
        },
        clientId
      );
    } else if (msg.type === "leave") {
      cleanup();
    }
  });

  function cleanup() {
    if (!currentRoom) return;
    const clients = rooms.get(currentRoom);
    if (clients) {
      clients.delete(clientId);
      broadcastToRoom(currentRoom, { type: "leave", id: clientId });
      broadcastToRoom(currentRoom, {
        type: "system",
        text: `${clientName} غادر الغرفة`
      });
      if (clients.size === 0) {
        rooms.delete(currentRoom);
      }
    }
    currentRoom = null;
  }

  ws.on("close", cleanup);
});

server.listen(PORT, () => {
  console.log(`Game server running on port ${PORT}`);
});
