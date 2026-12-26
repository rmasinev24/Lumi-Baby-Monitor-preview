const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "local-app.js"), "utf8");
const server = fs.readFileSync(path.join(root, "backend", "server.js"), "utf8");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

test("frontend and backend share the automatic pairing event contract", () => {
  for (const eventName of ["room:create", "room:join", "room:peer-joined", "room:heartbeat", "signal:offer", "signal:answer", "signal:ice-candidate"]) {
    assert.ok(app.includes('"'+eventName+'"'), "frontend missing "+eventName);
    assert.ok(server.includes('"'+eventName+'"'), "backend missing "+eventName);
  }
});

test("automatic pairing keeps QR fallback and validates 8-character room codes", () => {
  assert.ok(app.includes("function createSignalRoom()"));
  assert.ok(app.includes("function joinSignalRoom()"));
  assert.ok(html.includes('id="createQrBtn"'));
  assert.ok(server.includes("^[A-HJ-NP-Z2-9]{8}$"));
});

test("Socket.IO client is loaded before the application", () => {
  assert.ok(html.indexOf("socket.io/4.8.1/socket.io.min.js") < html.indexOf("local-app.js?v=1.0.20"));
});
