const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "local-app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

test("preview restores the original Lumi Baby 1.0.19 frontend", () => {
  assert.ok(html.includes("baby monitor · 1.0.19"));
  assert.ok(html.includes("VERSION 1.0.19"));
  assert.ok(html.includes("./local-app.js?v=1.0.19"));
  assert.ok(html.includes("./styles.css?v=1.0.19"));
  assert.ok(!html.includes("Metered"));
  assert.ok(!app.includes("Metered"));
});

test("camera controls and Night Vision are present in the 1.0.19 baseline", () => {
  for (const id of ["flipBtn", "cameraNightMode", "cameraNightBtn", "parentNightMode", "parentNightBtn", "remoteFlipBtn", "remoteQuality", "cameraMicBtn", "micBtn", "parentMicBtn"]) {
    assert.ok(html.includes('id="' + id + '"'), "missing control: " + id);
  }
  assert.ok(app.includes('$("flipBtn").onclick=switchCamera'));
  assert.ok(app.includes('["cameraNightMode","parentNightMode"]'));
  assert.ok(app.includes('["cameraNightBtn","parentNightBtn"]'));
  assert.ok(app.includes("function initNightVision()"));
});

test("QR pairing and manual SDP fallback are retained", () => {
  for (const id of ["createQrBtn", "scanBtn", "incoming", "outgoing", "applyBtn", "createBtn", "copyBtn"]) {
    assert.ok(html.includes('id="' + id + '"'), "missing pairing element: " + id);
  }
  assert.ok(app.includes("RTCPeerConnection"));
  assert.ok(app.includes("createOffer"));
  assert.ok(app.includes("createAnswer"));
});
