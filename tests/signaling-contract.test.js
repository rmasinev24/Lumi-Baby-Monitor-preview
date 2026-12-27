const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "local-app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

test("preview retains the 1.0.19 camera/media feature baseline", () => {
  assert.ok(html.includes("baby monitor · 1.0.33"));
  assert.ok(html.includes("VERSION 1.0.33"));
  assert.ok(html.includes("./local-app.js?v=1.0.33"));
  assert.ok(html.includes("./styles.css?v=1.0.33"));
  for (const id of ["flipBtn", "cameraNightMode", "cameraNightBtn", "parentNightMode", "parentNightBtn", "remoteFlipBtn", "remoteQuality", "cameraMicBtn", "micBtn", "parentMicBtn"]) {
    assert.ok(html.includes('id="' + id + '"'), "missing control: " + id);
  }
  assert.ok(app.includes("function initNightVision()"));
  assert.ok(app.includes("frame.style.aspectRatio=\"16 / 9\""));
  assert.ok(app.includes("video.setAttribute(\"webkit-playsinline\",\"\")"));
  const waitDimensions = app.slice(app.indexOf("function waitForVideoDimensions(video)"), app.indexOf("async function switchCamera()"));
  assert.ok(waitDimensions.indexOf("const finish=") < waitDimensions.indexOf("timer=setTimeout(finish"), "finish must be initialized before the timer can call it");
  assert.ok(app.includes("frame.classList.toggle(\"portrait\",portrait)"), "preview must detect portrait camera feeds");
  assert.ok(app.includes("frame.style.aspectRatio=w>0&&h>0?`${w} / ${h}`:\"16 / 9\""), "preview aspect ratio must follow the actual stream");
  assert.ok(!app.includes('if(role!=="parent"){status("PiP доступен'), "PiP must not be restricted to the parent role");
  assert.ok(app.includes("preview.webkitSetPresentationMode"), "iOS Safari PiP path must remain available");
  assert.ok(app.includes('manualStop=false,nightVisionMode="off"'), "night vision must default to off");
  assert.ok(app.includes('$("cameraNightMode").value="off";$("parentNightMode").value="off";'), "night vision controls must initialize as off");
  assert.ok(app.includes("video.muted=true"), "local camera preview must remain muted for inline autoplay");
});


test("Cloudflare SFU is exposed as a separate selectable connection mode", () => {
  assert.ok(html.includes('id="transportDirectBtn"'));
  assert.ok(html.includes('id="transportCloudflareBtn"'));
  assert.ok(app.includes('const CLOUDFLARE_WORKER_URL='));
  assert.ok(app.includes('function setTransportMode(mode)'));
  assert.ok(app.includes('function setupCloudflareMedia()'));
  assert.ok(app.includes('"/api/publish"') || app.includes('cloudflareRequest("/api/publish"'));
  assert.ok(app.includes('cloudflareRequest("/api/subscribe"'));
  assert.ok(app.includes('cloudflareRequest("/api/renegotiate"'));
});

test("Metered SignallingClient exchanges SDP and ICE while WebRTC media remains direct", () => {
  assert.ok(html.includes("@metered-ca/realtime@1.2.1/dist/index.umd.js"));
  assert.ok(html.includes('id="createCodeBtn"'));
  assert.ok(html.includes('id="pairCodeInput"'));
  assert.ok(app.includes("new sdk.SignallingClient({apiKey:METERED_PUBLISHABLE_KEY})"));
  assert.ok(app.includes('pc=new RTCPeerConnection({iceServers:[]})'));
  assert.ok(app.includes('type:"ice-candidate"'));
  assert.ok(app.includes("signalClient&&signalChannel&&pc?.connectionState!==\"connected\""));
  assert.ok(app.includes('type:"offer"'));
  assert.ok(app.includes('type:"answer"'));
  assert.ok(!app.includes("new sdk.MeteredPeer"));
});

test("temporary code expires after five minutes and is invalidated after pairing", () => {
  assert.ok(app.includes("const PAIR_CODE_TTL_MS=5*60*1000"));
  assert.ok(app.includes("function expirePairCode()"));
  assert.ok(app.includes("function pairingCompleted()"));
  assert.ok(app.includes("Some iOS Safari versions omit the torch capability"));
  assert.ok(app.includes("const available=role===\"camera\"&&!!track&&track.readyState===\"live\""));
  assert.ok(app.includes('"lumi-room-"+code'));
  assert.ok(html.includes('id="scanBtn" hidden'));
});


test("Cloudflare pairing is not marked complete by the local SFU connection alone", () => {
  const setup = app.slice(app.indexOf("async function setupCloudflareMedia()"), app.indexOf("const METERED_PUBLISHABLE_KEY"));
  assert.match(setup, /peer\.ontrack=.*cloudflarePaired=true;pairingCompleted\(\)/);
  assert.match(setup, /Ожидаем второе устройство/);
  assert.doesNotMatch(setup, /if\(peer\.connectionState==="connected"\)\{pairingCompleted\(\)/);
});


test("1.0.33 presents role, transport, start/stop and pairing in one setup card", () => {
  const setupStart = html.indexOf('id="setupCard"');
  const videoStart = html.indexOf('id="videoTitle"');
  assert.ok(setupStart > 0 && setupStart < videoStart, "setup card must precede the video panel");
  const setupEnd = html.indexOf('</section>', setupStart);
  const setup = html.slice(setupStart, videoStart);
  for (const id of ["roleTitle", "transportDirectBtn", "transportCloudflareBtn", "startBtn", "stopBtn", "pairCard", "createCodeBtn", "connectCodeBtn", "status"]) assert.ok(setup.includes('id="' + id + '"'), "setup card missing " + id);
  assert.ok(!html.slice(videoStart).includes('id="startBtn"'), "start action must not be duplicated in video panel");
  assert.ok(html.includes('id="preview"') && html.includes('id="cameraControls"') && html.includes('id="parentControls"'));
});


test("1.0.33 uses square role icons and child camera naming", () => {
  assert.match(html, /class="role-icon"/);
  assert.match(html, /data-role="camera"[\s\S]*?Детская камера/);
  assert.match(html, /id="videoTitle">Видео с детской камеры/);
  assert.match(app, /role==="camera"\?"Детская камера"/);
  assert.match(app, /videoTitle"\)\.textContent=role==="camera"\?"Видео с детской камеры"/);
});
