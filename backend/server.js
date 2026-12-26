const express = require("express");
const http = require("http");
const crypto = require("crypto");
const { Server } = require("socket.io");

const PORT = Number(process.env.PORT || 3000);
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "https://rmasinev24.github.io")
  .split(",").map(value => value.trim()).filter(Boolean);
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
  if (!origin || allowedOrigins.includes("*")) {
    if (allowedOrigins.includes("*")) res.setHeader("Access-Control-Allow-Origin", "*");
  } else if (allowedOrigins.includes(origin)) {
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
  allowRequest: (req, callback) => {
    const origin = req.headers.origin;
    callback(null, !origin || allowedOrigins.includes("*") || allowedOrigins.includes(origin));
  },
  transports: ["websocket", "polling"],
  pingInterval: 25000,
  pingTimeout: 20000,
  maxHttpBufferSize: 256 * 1024
});

const rooms = new Map();
const socketRoom = new Map();
const joinAttempts = new Map();
const ROOM_TTL_MS = 12 * 60 * 60 * 1000;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function makeCode() {
  let code = "";
  for (let i = 0; i < 8; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return code;
}
function createUniqueCode() {
  let code;
  do { code = makeCode(); } while (rooms.has(code));
  return code;
}
function allowJoin(socket) {
  const key = socket.handshake.address || socket.id;
  const now = Date.now();
  const recent = (joinAttempts.get(key) || []).filter(time => now - time < 60_000);
  if (recent.length >= 8) return false;
  recent.push(now);
  joinAttempts.set(key, recent);
  return true;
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
    room.lastActivity = Date.now();
    if (room.camera) io.to(room.camera).emit("room:peer-left");
  }
}
function validSignal(eventName, payload) {
  if (!payload || typeof payload !== "object" || typeof payload.roomCode !== "string") return false;
  if (eventName === "signal:offer" || eventName === "signal:answer") {
    const description = payload.description;
    return !!description && typeof description.sdp === "string" &&
      description.sdp.length > 0 && description.sdp.length < 200_000 &&
      description.type === (eventName === "signal:offer" ? "offer" : "answer");
  }
  const candidate = payload.candidate;
  return candidate === null || (
    !!candidate && typeof candidate === "object" &&
    typeof candidate.candidate === "string" && candidate.candidate.length < 4096
  );
}

io.on("connection", socket => {
  socket.on("room:create", (payload = {}, callback) => {
    if (payload.role !== "camera") return callback?.({ ok: false, error: "Создать комнату может только детский блок." });
    if (!allowJoin(socket)) return callback?.({ ok: false, error: "Слишком много попыток. Подождите минуту." });
    leaveRoom(socket);
    const roomCode = createUniqueCode();
    rooms.set(roomCode, {
      camera: socket.id,
      parent: null,
      createdAt: Date.now(),
      lastActivity: Date.now()
    });
    socketRoom.set(socket.id, roomCode);
    socket.join(roomCode);
    callback?.({ ok: true, roomCode });
  });

  socket.on("room:join", ({ roomCode, role } = {}, callback) => {
    if (!allowJoin(socket)) return callback?.({ ok: false, error: "Слишком много попыток. Подождите минуту." });
    const code = String(roomCode || "").trim().toUpperCase();
    if (!/^[A-HJ-NP-Z2-9]{8}$/.test(code)) {
      return callback?.({ ok: false, error: "Введите корректный код из 8 символов." });
    }
    const room = rooms.get(code);
    if (!room) return callback?.({ ok: false, error: "Комната не найдена или срок её действия истёк." });
    if (role !== "parent") return callback?.({ ok: false, error: "Подключиться к комнате может только родительский монитор." });
    if (room.parent && room.parent !== socket.id) return callback?.({ ok: false, error: "К этой камере уже подключён родитель." });
    leaveRoom(socket);
    room.parent = socket.id;
    room.lastActivity = Date.now();
    socketRoom.set(socket.id, code);
    socket.join(code);
    callback?.({ ok: true, roomCode: code });
    io.to(room.camera).emit("room:peer-joined");
  });

  for (const eventName of ["signal:offer", "signal:answer", "signal:ice-candidate"]) {
    socket.on(eventName, payload => {
      if (!validSignal(eventName, payload)) return;
      const code = payload.roomCode.trim().toUpperCase();
      const room = rooms.get(code);
      if (!room || socketRoom.get(socket.id) !== code) return;
      const fromCamera = room.camera === socket.id;
      const fromParent = room.parent === socket.id;
      if (!fromCamera && !fromParent) return;
      if (eventName === "signal:offer" && !fromCamera) return;
      if (eventName === "signal:answer" && !fromParent) return;
      const target = fromCamera ? room.parent : room.camera;
      if (!target) return;
      room.lastActivity = Date.now();
      io.to(target).emit(eventName, payload);
    });
  }

  socket.on("room:heartbeat", ({ roomCode } = {}) => {
    const code = String(roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (room && socketRoom.get(socket.id) === code) room.lastActivity = Date.now();
  });

  socket.on("room:leave", () => leaveRoom(socket));
  socket.on("disconnect", () => leaveRoom(socket));
});

// Remove rooms that have been abandoned or left inactive.
setInterval(() => {
  const cutoff = Date.now() - ROOM_TTL_MS;
  for (const [code, room] of rooms) {
    if (room.lastActivity < cutoff) {
      if (room.camera) io.to(room.camera).emit("room:expired");
      if (room.parent) io.to(room.parent).emit("room:expired");
      rooms.delete(code);
    }
  }
  for (const [key, attempts] of joinAttempts) {
    const recent = attempts.filter(time => Date.now() - time < 60_000);
    if (recent.length) joinAttempts.set(key, recent);
    else joinAttempts.delete(key);
  }
}, 60_000).unref();

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Lumi Baby signaling listening on :${PORT}`);
});
