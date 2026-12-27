# Lumi Baby Monitor — Preview 1.0.33

Preview is based on the 1.0.19 media and controls baseline. The primary repository and its `main` branch remain untouched.

## Pairing

- Camera device creates an 8-character code valid for 5 minutes.
- Parent enters the code to pair.
- Metered Realtime `SignallingClient` exchanges SDP and ICE only.
- Audio/video and controls use a direct WebRTC peer connection with `iceServers: []`; no TURN relay is configured.

## Stability fixes in 1.0.33

- Camera controls now use equal-height vertical tiles with centered icons, titles and descriptions; the flashlight tile is centered beneath the first row.

- iOS inline preview video is kept in normal layout flow instead of being absolutely positioned, while the night-vision canvas and toolbar remain overlays.
- Night Vision now starts disabled; automatic brightness processing only runs after the user explicitly selects Auto.

- Inline preview now follows the actual camera stream aspect ratio instead of forcing portrait feeds into a landscape box.
- PiP can be requested for either local child-camera preview or the remote parent-monitor stream, using WebKit presentation mode on iOS Safari where available.

- Fixed a temporal-dead-zone error in `waitForVideoDimensions`: the timeout can no longer invoke `finish` before it is initialized.

- Rebuilt the HTML from the clean 1.0.19 baseline to remove duplicate/placeholder pairing markup.
- Restored the Metered Realtime SDK script before the app script.
- Stabilized inline video sizing on iOS Safari and after fullscreen transitions.
- Reworked camera control layout to prevent overflow on narrow screens.
- Kept the flashlight control visible when a live camera track exists; actual support is tested when toggled because some Safari versions omit the torch capability from `getCapabilities()`.

## Validation

```bash
node --test tests/*.test.js
node --check local-app.js
node --check backend/server.js
node --check sw.js
```

Preview: https://rmasinev24.github.io/Lumi-Baby-Monitor-preview/


## Cloudflare Realtime SFU preview backend

A dedicated Worker backend is deployed separately from the GitHub Pages app:

- Worker: https://lumi-baby-sfu-preview.rmasinev24.workers.dev
- Health endpoint: https://lumi-baby-sfu-preview.rmasinev24.workers.dev/health
- SFU App ID and App Secret are stored as Worker secrets by GitHub Actions; they are never shipped to browser assets.
- Pairing-room state is isolated per temporary 8-character pairing code in a Durable Object.
- Metered remains the pairing/signaling service. The browser-side SFU fallback is a separate integration step and is not enabled yet.

Required GitHub Actions configuration:
- Secrets: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_SFU_APP_SECRET
- Variable: CLOUDFLARE_SFU_APP_ID


## Cloudflare pairing state fix in 1.0.33

A successful local connection to the Cloudflare SFU no longer hides the pairing code or marks the devices as paired. The code remains visible until remote media from the second device is received; then pairing is completed and the code is invalidated. The five-minute expiry remains active while waiting for the second device.


## Preview 1.0.33 — unified setup panel

The role selector, transport choice, device start/stop controls, and pairing code input/generation are grouped into one setup panel above the video preview. Video preview and role-specific camera/monitor controls remain in their existing panel. This is a layout-only reorganization; existing element IDs and event handlers are retained.


## Preview 1.0.33 — compact setup

The setup panel is more compact and uses plain-language labels for connection choices, with higher-contrast text and simplified start/stop and pairing controls.


## Preview 1.0.33 — final setup polish

Removed the decorative top stripe, made the connection icon square, simplified connection guidance for everyday users, and centered the stop icon.


## Preview 1.0.33 — role labels and controls

Renamed the camera role to “Детская камера”, updated its video heading to “Видео с детской камеры”, gave role buttons square icon tiles matching the connection-method icons, and fixed the stop button icon alignment with fixed-size flex centering.
