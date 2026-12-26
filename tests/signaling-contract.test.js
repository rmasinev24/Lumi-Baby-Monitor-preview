const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "local-app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

test("Metered SDK is loaded before the application", () => {
  const sdk = html.indexOf("@metered-ca/realtime/dist/index.umd.js");
  const appScript = html.indexOf("local-app.js?v=1.0.25");
  assert.ok(sdk >= 0 && appScript > sdk);
});

test("Metered automatic pairing uses a publishable key and room channels", () => {
  assert.ok(!html.includes('id="meteredApiKey"'));
  assert.ok(app.includes("pk_live_"));
  assert.ok(app.includes("METERED_PUBLISHABLE_KEY"));
  assert.ok(app.includes("new MeteredPeerClass"));
  assert.ok(app.includes('peer.addStream(stream'));
  assert.ok(app.includes('peer.join("lumi-room-"+signalRoomCode)'));
  assert.ok(app.includes('peer.join("lumi-room-"+code)'));
  assert.ok(app.includes('meteredPeer.on("data"'));
  assert.ok(!app.includes('$("meteredApiKey")'));
  assert.ok(app.includes('$("signalRoomInput").value=localStorage.getItem("lumi-signal-room")||""'));
  assert.ok(app.includes('$("signalJoinRow").hidden=role!=="parent"'));
  assert.ok(app.includes('$("flipBtn").onclick=switchCamera'));
  assert.ok(app.includes('["cameraNight","parentNight"]'));
  assert.ok(app.includes('function initNightVision()'));
});

test("automatic pairing retains QR fallback and validates room codes", () => {
  assert.ok(app.includes("function createSignalRoom()"));
  assert.ok(app.includes("function joinSignalRoom()"));
  assert.ok(app.includes("function makeRoomCode()"));
  assert.ok(app.includes("^[A-HJ-NP-Z2-9]{8}$"));
  assert.ok(html.includes('id="createQrBtn"'));
  assert.ok(html.includes('id="scanBtn"'));
});
