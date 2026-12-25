const express = require("express");
const http = require("http");
const crypto = require("crypto");
const { Server } = require("socket.io");

const PORT = Number(process.env.PORT || 3000);
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "*").split(",").map(x => x.trim());
let iceServers = [{ urls: "stun:stun.l.google.com:19302" }];
try {
  if (process.env.ICE_SERVERS_JSON) {
    const parsed = JSON.parse(process.env.ICE_SERVERS_JSON);
    if (Array.isArray(parsed) && parsed.length) iceServers = parsed;
  }
} catch (error) {
  console.error("Invalid ICE_SERVERS_JSON:", error.message);
}

const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (allowedOrigins.includes("*")) {
    res.setHeader("Access-Control-Allow-Origin", "*");
  } else if (origin && allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.get("/health", (_req, res) => res.json({ ok: true, service: "lumi-baby-signaling" }));
app.get("/config", (_req, res) => res.json({ iceServers }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: allowedOrigins.includes("*") ? "*" : allowedOrigins,
    methods: ["GET", "POST"]
  },
  transports: ["websocket", "polling"],
  pingInterval: 25000,
  pingTimeout: 20000
});

const rooms = new Map();
const socketRoom = new Map();

function makeCode() {
  // Human-readable alphabet excludes ambiguous characters.
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) code += alphabet[crypto.randomInt(alphabet.length)];
  return code;
}
function createUniqueCode() {
  let code;
  do { code = makeCode(); } while (rooms.has(code));
  return code;
}
function leaveRoom(socket) {
  const code = socketRoom.get(socket.id);
  if (!code) return;
  const room = rooms.get(code);
  socketRoom.delete(socket.id);
  socket.leave(code);
  if (!room) return;
  if (room.camera === socket.id) {
    if (room.parent) io.to(room.parent).emit("room:peer-left");
    rooms.delete(code);
  } else if (room.parent === socket.id) {
    room.parent = null;
    if (room.camera) io.to(room.camera).emit("room:peer-left");
  }
}

io.on("connection", socket => {
  socket.on("room:create", (_payload, callback) => {
    leaveRoom(socket);
    const roomCode = createUniqueCode();
    rooms.set(roomCode, { camera: socket.id, parent: null, createdAt: Date.now() });
    socketRoom.set(socket.id, roomCode);
    socket.join(roomCode);
    callback?.({ ok: true, roomCode });
  });

  socket.on("room:join", ({ roomCode, role } = {}, callback) => {
    const code = String(roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return callback?.({ ok: false, error: "Комната не найдена. Перезапустите камеру и попробуйте снова." });
    if (role !== "parent") return callback?.({ ok: false, error: "Недопустимая роль устройства." });
    if (room.parent && room.parent !== socket.id) return callback?.({ ok: false, error: "К этой камере уже подключён родитель." });
    leaveRoom(socket);
    room.parent = socket.id;
    socketRoom.set(socket.id, code);
    socket.join(code);
    callback?.({ ok: true, roomCode: code });
    io.to(room.camera).emit("room:peer-joined");
  });

  for (const eventName of ["signal:offer", "signal:answer", "signal:ice-candidate"]) {
    socket.on(eventName, payload => {
      const code = String(payload?.roomCode || "").trim().toUpperCase();
      const room = rooms.get(code);
      if (!room || socketRoom.get(socket.id) !== code) return;
      const target = room.camera === socket.id ? room.parent : room.camera;
      if (target) io.to(target).emit(eventName, payload);
    });
  }

  socket.on("room:leave", () => leaveRoom(socket));
  socket.on("disconnect", () => leaveRoom(socket));
});

// Expire abandoned camera rooms after 12 hours.
setInterval(() => {
  const cutoff = Date.now() - 12 * 60 * 60 * 1000;
  for (const [code, room] of rooms) {
    if (!room.parent && room.createdAt < cutoff) rooms.delete(code);
  }
}, 10 * 60 * 1000).unref();

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Lumi Baby signaling listening on :${PORT}`);
});
