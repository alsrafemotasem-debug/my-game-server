
const { WebSocketServer, WebSocket } = require("ws");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// إعدادات الخادم
const PORT = Number(process.env.PORT || 3000);
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS || 16);
const DATA_FILE = path.join(__dirname, "accounts.json");

// بيانات الحسابات
function loadAccounts() {
    try {
        if (fs.existsSync(DATA_FILE)) {
            return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
        }
    } catch (error) {
        console.error("Account loading error:", error.message);
    }
    return {};
}

let accounts = loadAccounts();

function saveAccounts() {
    try {
        fs.writeFileSync(
            DATA_FILE,
            JSON.stringify(accounts, null, 2)
        );
    } catch (error) {
        console.error("Account saving error:", error.message);
    }
}

// بيانات اللاعبين
const sessions = new Map();
const players = new Map();

let nextGuestId = 1000;

function makeId() {
    return crypto.randomUUID();
}

function send(ws, data) {
    if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(data));
    }
}

function broadcast(data, except = null) {
    const message = JSON.stringify(data);

    for (const client of wss.clients) {
        if (
            client !== except &&
            client.readyState === WebSocket.OPEN
        ) {
            client.send(message);
        }
    }
}

function getPlayerList() {
    return Array.from(players.values()).map(player => ({
        id: player.id,
        name: player.name,
        role: player.role,
        ready: player.ready,
        position: player.position,
        rotation: player.rotation,
        health: player.health
    }));
}

// HTTP Server
const server = http.createServer((req, res) => {
    res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8"
    });

    res.end(JSON.stringify({
        status: "online",
        game: "NIGHTMARE ONLINE",
        players: players.size,
        max_players: MAX_PLAYERS
    }));
});

// WebSocket Server
const wss = new WebSocketServer({ server });

wss.on("connection", (ws) => {
    let currentPlayerId = null;

    console.log("New connection");

    send(ws, {
        type: "connected",
        success: true,
        game: "NIGHTMARE ONLINE",
        max_players: MAX_PLAYERS
    });

    ws.on("message", (raw) => {
        let data;

        try {
            data = JSON.parse(raw.toString());
        } catch {
            send(ws, {
                type: "error",
                message: "Invalid JSON"
            });
            return;
        }

        // تسجيل دخول ضيف
        if (data.type === "guest_login") {
            if (currentPlayerId) return;

            if (players.size >= MAX_PLAYERS) {
                send(ws, {
                    type: "error",
                    message: "Server is full"
                });
                return;
            }

            const id = "GUEST-" + nextGuestId++;

            const name =
                String(data.name || "Guest").trim().slice(0, 20);

            const player = {
                id,
                name: name || "Guest",
                role: "survivor",
                ready: false,
                health: 100,
                position: { x: 0, y: 0, z: 0 },
                rotation: { x: 0, y: 0, z: 0 },
                ws
            };

            players.set(id, player);
            sessions.set(id, ws);
            currentPlayerId = id;

            send(ws, {
                type: "login_success",
                id,
                name: player.name,
                role: player.role,
                players: getPlayerList()
            });

            broadcast({
                type: "player_joined",
                player: {
                    id: player.id,
                    name: player.name,
                    role: player.role
                },
                players: getPlayerList()
            }, ws);

            console.log("Player joined:", player.name);
            return;
        }

        // التأكد من تسجيل الدخول
        if (!currentPlayerId) {
            send(ws, {
                type: "error",
                message: "Please login first"
            });
            return;
        }

        const player = players.get(currentPlayerId);
        if (!player) return;

        // اختيار الدور
        if (data.type === "select_role") {
            if (
                data.role !== "survivor" &&
                data.role !== "monster"
            ) return;

            player.role = data.role;

            broadcast({
                type: "role_changed",
                id: player.id,
                role: player.role
            });

            return;
        }

        // حالة الاستعداد
        if (data.type === "ready") {
            player.ready = Boolean(data.value);

            broadcast({
                type: "player_ready",
                id: player.id,
                ready: player.ready
            });

            return;
        }

        // تحديث الحركة
        if (data.type === "move") {
            const position = data.position;
            const rotation = data.rotation;

            if (position &&
                [position.x, position.y, position.z].every(Number.isFinite)) {
                player.position = {
                    x: position.x,
                    y: position.y,
                    z: position.z
                };
            }

            if (rotation &&
                [rotation.x, rotation.y, rotation.z].every(Number.isFinite)) {
                player.rotation = {
                    x: rotation.x,
                    y: rotation.y,
                    z: rotation.z
                };
            }

            broadcast({
                type: "player_moved",
                id: player.id,
                position: player.position,
                rotation: player.rotation
            }, ws);

            return;
        }

        // إرسال رسالة
        if (data.type === "chat") {
            const message = String(data.message || "")
                .trim()
                .slice(0, 300);

            if (!message) return;

            broadcast({
                type: "chat",
                id: player.id,
                name: player.name,
                message
            });

            return;
        }

        // تحديث الصحة
        if (data.type === "health") {
            const health = Number(data.value);

            if (!Number.isFinite(health)) return;

            player.health = Math.max(0, Math.min(100, health));

            broadcast({
                type: "health",
                id: player.id,
                value: player.health
            });

            return;
        }

        // طلب قائمة اللاعبين
        if (data.type === "get_players") {
            send(ws, {
                type: "players_list",
                players: getPlayerList()
            });
            return;
        }

        // اختبار الاتصال
        if (data.type === "ping") {
            send(ws, {
                type: "pong",
                timestamp: Date.now()
            });
            return;
        }

        // مغادرة اللعبة
        if (data.type === "leave") {
            ws.close();
        }
    });

    ws.on("close", () => {
        if (!currentPlayerId) return;

        const player = players.get(currentPlayerId);

        players.delete(currentPlayerId);
        sessions.delete(currentPlayerId);

        if (player) {
            broadcast({
                type: "player_left",
                id: currentPlayerId,
                players: getPlayerList()
            });

            console.log("Player left:", player.name);
        }
    });

    ws.on("error", (error) => {
        console.error("WebSocket error:", error.message);
    });
});

// تشغيل الخادم
server.listen(PORT, "0.0.0.0", () => {
    console.log("--------------------------------");
    console.log(" NIGHTMARE ONLINE SERVER");
    console.log(" Port:", PORT);
    console.log(" Maximum players:", MAX_PLAYERS);
    console.log(" WebSocket: Ready");
    console.log("--------------------------------");
});
