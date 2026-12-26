# Lumi Baby Monitor — Preview 1.0.26

Preview is based on the 1.0.19 media and controls baseline. The primary repository and its `main` branch remain untouched.

## Pairing

- Camera device creates an 8-character code valid for 5 minutes.
- Parent enters the code to pair.
- Metered Realtime `SignallingClient` exchanges SDP and ICE only.
- Audio/video and controls use a direct WebRTC peer connection with `iceServers: []`; no TURN relay is configured.

## Stability fixes in 1.0.26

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
