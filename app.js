
(() => {
  "use strict";

  const $ = id => document.getElementById(id);

  const PEER_OPTIONS = {
    debug: 2,
    config: {
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
      sdpSemantics: "unified-plan"
    }
  };

  const state = {
    role: "", peer: null, room: "", local: null,
    talk: null, call: null, muted: false,
    talkEnabled: false, soundCtx: null,
    soundRAF: 0, motionTimer: 0
  };

  function toast(message) {
    const el = $("toast");
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove("show"), 3500);
  }

  function log(message) {
    const list = $("eventsList");
    list.querySelector(".empty-event")?.remove();

    const item = document.createElement("div");
    item.className = "event-item";

    const dot = document.createElement("i");
    dot.className = "event-dot";

    const body = document.createElement("div");
    body.textContent = message;

    const time = document.createElement("small");
    time.textContent = new Date().toLocaleTimeString("ru-RU", {
      hour: "2-digit", minute: "2-digit"
    });

    body.appendChild(time);
    item.append(dot, body);
    list.prepend(item);

    while (list.children.length > 8) list.lastChild.remove();
  }

  function setStatus(id, message, online = false) {
    const el = $(id);
    el.textContent = "";

    const dot = document.createElement("i");
    el.append(dot, document.createTextNode(message));
    el.classList.toggle("online", online);
  }

  function setMode(value) {
    document.querySelectorAll(".mode-tab").forEach(button =>
      button.classList.toggle("active", button.dataset.mode === value)
    );
    $("parentPanel").classList.toggle("active", value === "parent");
    $("cameraPanel").classList.toggle("active", value === "camera");
  }

  function makeRoomCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    return Array.from(bytes, b => chars[b % chars.length]).join("");
  }

  function waitForPeer(peer) {
    return new Promise((resolve, reject) => {
      if (peer.open && peer.id) return resolve(peer.id);

      const timer = setTimeout(() => {
        reject(new Error("Не удалось подключиться к PeerJS за 15 секунд"));
      }, 15000);

      peer.once("open", id => {
        clearTimeout(timer);
        resolve(id);
      });

      peer.once("error", error => {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  function createPeer(id) {
    if (!window.Peer) {
      throw new Error("PeerJS не загрузился. Обновите страницу.");
    }

    const peer = id
      ? new Peer(id, PEER_OPTIONS)
      : new Peer(PEER_OPTIONS);

    state.peer = peer;

    peer.on("error", error => {
      console.error("PeerJS:", error);

      const messages = {
        "unavailable-id": "Код занят. Перезапустите камеру.",
        "peer-unavailable": "Камера не найдена. Проверьте код.",
        "network": "Проблема сети PeerJS.",
        "socket-error": "Ошибка сервера PeerJS.",
        "socket-closed": "Соединение с PeerJS закрыто."
      };

      toast(messages[error.type] || ("PeerJS: " + error.message));
      log("Ошибка PeerJS: " + error.type);
    });

    peer.on("disconnected", () => {
      log("Связь с сервером сигнализации прервана");
      if (!peer.destroyed) peer.reconnect();
    });

    return peer;
  }

  function attachRemoteStream(stream) {
    const video = $("remoteVideo");

    video.srcObject = stream;
    video.muted = state.muted;

    $("videoPlaceholder").classList.add("hidden");
    $("liveLabel").textContent = "LIVE";
    $("connectionQuality").textContent = "WebRTC · P2P";

    video.play().catch(() => {});

    setStatus("parentStatus", "Видеосвязь активна", true);
    log("Видеопоток Мирославы получен");

    startSoundMeter(stream);
    startMotionMeter(video);
  }

  function setupIncomingCalls(peer) {
    peer.on("call", call => {
      if (state.role !== "camera" || !state.local) {
        call.close();
        return;
      }

      state.call?.close();
      state.call = call;

      call.answer(state.local);

      setStatus("cameraStatus", "Соединяем с родителем", true);
      log("Родитель подключается");

      call.on("stream", stream => {
        let audio = $("talkAudio");

        if (!audio) {
          audio = document.createElement("audio");
          audio.id = "talkAudio";
          audio.autoplay = true;
          audio.playsInline = true;
          document.body.appendChild(audio);
        }

        audio.srcObject = stream;
        audio.play().catch(() => {});
      });

      call.on("close", () => {
        state.call = null;
        setStatus("cameraStatus", "Камера активна · ожидание", true);
        log("Родитель отключился");
      });

      call.on("error", error => {
        console.error(error);
        toast("Ошибка видеосвязи: " + error.message);
      });
    });
  }

  async function startCamera() {
    $("startCameraBtn").disabled = true;

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Камера доступна только через HTTPS.");
      }

      if (state.peer) await stopCamera();

      state.role = "camera";

      state.local = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });

      $("localVideo").srcObject = state.local;
      $("localVideo").play().catch(() => {});
      $("cameraPlaceholder").classList.add("hidden");

      const code = makeRoomCode();
      const peer = createPeer(code);

      setupIncomingCalls(peer);
      await waitForPeer(peer);

      state.room = code;

      $("myPeerId").textContent = code;
      $("copyCodeBtn").disabled = false;
      $("showQrBtn").disabled = false;
      $("stopCameraBtn").disabled = false;

      setStatus("cameraStatus", "Камера активна · ожидание", true);
      log("Камера запущена. Код: " + code);

      startSoundMeter(state.local);
      startMotionMeter($("localVideo"));

    } catch (error) {
      console.error(error);
      toast(error.message || "Ошибка запуска камеры");
      log(error.message || "Ошибка запуска камеры");

      state.local?.getTracks().forEach(track => track.stop());
      state.local = null;

      state.peer?.destroy();
      state.peer = null;

      $("startCameraBtn").disabled = false;
      $("localVideo").srcObject = null;
      $("cameraPlaceholder").classList.remove("hidden");
    }
  }

  async function connectParent() {
    const room = $("peerCode").value.trim().toUpperCase();

    if (!/^[A-Z0-9_-]{4,32}$/.test(room)) {
      return toast("Введите код камеры");
    }

    $("connectBtn").disabled = true;
    $("connectMessage").textContent = "Подключаемся к PeerJS…";

    try {
      if (state.peer) cleanupParent();

      state.role = "parent";
      state.room = room;

      // Микрофон родителя изначально выключен.
      state.talk = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });

      state.talk.getAudioTracks().forEach(track => {
        track.enabled = false;
      });

      const peer = createPeer();
      await waitForPeer(peer);

      const call = peer.call(room, state.talk);

      if (!call) {
        throw new Error("Не удалось создать вызов. Проверьте код.");
      }

      state.call = call;

      call.on("stream", attachRemoteStream);

      call.on("close", () => {
        setStatus("parentStatus", "Камера отключилась");
        $("videoPlaceholder").classList.remove("hidden");
        $("liveLabel").textContent = "ОЖИДАНИЕ";
        $("remoteVideo").srcObject = null;
        log("Камера отключилась");
      });

      call.on("error", error => {
        console.error(error);
        toast("Ошибка видеосвязи: " + error.message);
      });

      setStatus("parentStatus", "Вызов отправлен");
      $("connectMessage").textContent =
        "Запрос отправлен. Ожидаем видеопоток…";

      log("Вызов камеры отправлен");

    } catch (error) {
      console.error(error);
      toast(error.message || "Не удалось подключиться");
      $("connectMessage").textContent = error.message || "Ошибка";
      cleanupParent();

    } finally {
      $("connectBtn").disabled = false;
    }
  }

  function cleanupParent() {
    try { state.call?.close(); } catch {}
    try { state.peer?.destroy(); } catch {}

    state.call = null;
    state.peer = null;

    state.talk?.getTracks().forEach(track => track.stop());
    state.talk = null;
    state.talkEnabled = false;

    $("talkBtn").classList.remove("active");
    $("talkBtn").querySelector("small").textContent =
      "Нажмите для связи";

    stopMeters();
  }

  async function toggleTalk() {
    if (state.role !== "parent" || !state.call || !state.talk) {
      return toast("Сначала подключите камеру");
    }

    state.talkEnabled = !state.talkEnabled;

    state.talk.getAudioTracks().forEach(track => {
      track.enabled = state.talkEnabled;
    });

    $("talkBtn").classList.toggle("active", state.talkEnabled);
    $("talkBtn").querySelector("small").textContent =
      state.talkEnabled ? "Микрофон включён" : "Нажмите для связи";
  }

  async function stopCamera() {
    try { state.call?.close(); } catch {}
    try { state.peer?.destroy(); } catch {}

    state.call = null;
    state.peer = null;

    state.local?.getTracks().forEach(track => track.stop());
    state.local = null;
    state.room = "";

    $("localVideo").srcObject = null;
    $("cameraPlaceholder").classList.remove("hidden");
    $("myPeerId").textContent = "Сначала запустите камеру";

    $("copyCodeBtn").disabled = true;
    $("showQrBtn").disabled = true;
    $("stopCameraBtn").disabled = true;
    $("startCameraBtn").disabled = false;

    setStatus("cameraStatus", "Не запущена");
    stopMeters();
  }

  function showQr() {
    if (!state.room) return;

    $("qrCode").innerHTML = "";
    $("qrModalCode").innerHTML = "";

    const url = new URL(location.href);
    url.searchParams.set("room", state.room);

    if (window.QRCode) {
      new QRCode($("qrCode"), {
        text: url.href, width: 140, height: 140
      });

      new QRCode($("qrModalCode"), {
        text: url.href, width: 190, height: 190
      });
    }

    $("qrModalId").textContent = state.room;
    $("qrWrap").classList.remove("hidden");
    $("qrModal").classList.remove("hidden");
  }

  function startSoundMeter(stream) {
    try {
      state.soundCtx?.close();

      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;

      const context = new Audio();
      const analyser = context.createAnalyser();

      analyser.fftSize = 256;
      context.createMediaStreamSource(stream).connect(analyser);
      state.soundCtx = context;

      const data = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        analyser.getByteFrequencyData(data);

        const level = Math.min(
          100,
          Math.round(data.reduce((a,b) => a+b, 0) / data.length * 1.65)
        );

        $("soundMeter").style.width = level + "%";
        $("soundState").textContent = level > 32 ? "Активность" : "Тихо";
        $("soundActivity").textContent =
          level > 32 ? "Обнаружен звук" : "Звуковой фон спокойный";

        state.soundRAF = requestAnimationFrame(tick);
      };

      tick();
    } catch (error) {
      console.warn(error);
    }
  }

  function startMotionMeter(video) {
    clearInterval(state.motionTimer);

    let previous = null;

    const canvas = document.createElement("canvas");
    canvas.width = 80;
    canvas.height = 45;

    const context = canvas.getContext("2d", {
      willReadFrequently: true
    });

    state.motionTimer = setInterval(() => {
      if (!video.videoWidth || video.readyState < 2) return;

      try {
        context.drawImage(video, 0, 0, 80, 45);
        const frame = context.getImageData(0, 0, 80, 45).data;

        if (previous) {
          let diff = 0;

          for (let i = 0; i < frame.length; i += 16) {
            diff += Math.abs(frame[i] - previous[i]) +
              Math.abs(frame[i+1] - previous[i+1]) +
              Math.abs(frame[i+2] - previous[i+2]);
          }

          const score = Math.min(
            100,
            Math.round(diff / (frame.length / 16) / 2.3)
          );

          $("motionMeter").style.width = score + "%";
          $("motionState").textContent =
            score > 23 ? "Изменения" : "Спокойно";
          $("motionActivity").textContent =
            score > 23 ? "Изображение меняется" : "Кадр стабилен";
        }

        previous = new Uint8ClampedArray(frame);
      } catch {}
    }, 1200);
  }

  function stopMeters() {
    cancelAnimationFrame(state.soundRAF);
    state.soundCtx?.close().catch(() => {});
    state.soundCtx = null;

    clearInterval(state.motionTimer);

    $("soundMeter").style.width = "0";
    $("motionMeter").style.width = "0";
  }

  document.querySelectorAll(".mode-tab").forEach(button =>
    button.addEventListener("click", () => setMode(button.dataset.mode))
  );

  $("themeBtn").onclick = () => {
    document.body.classList.toggle("dark");
    $("themeBtn").textContent =
      document.body.classList.contains("dark") ? "☾" : "☼";
  };

  $("nightBtn").onclick = () => {
    const enabled = document.body.classList.toggle("dark");
    $("nightBtn").classList.toggle("active", enabled);
    $("nightBtn").querySelector("small").textContent =
      enabled ? "Включён" : "Мягкий экран";
  };

  $("soundBtn").onclick = () => {
    state.muted = !state.muted;
    $("remoteVideo").muted = state.muted;
    $("soundBtn").classList.toggle("active", !state.muted);
    $("soundBtn").querySelector("small").textContent =
      state.muted ? "Выключен" : "Включён";
  };

  $("fullscreenBtn").onclick = () => {
    const video = $("remoteVideo");
    if (video.requestFullscreen) video.requestFullscreen();
    else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
  };

  $("clearEventsBtn").onclick = () => {
    $("eventsList").innerHTML =
      '<div class="empty-event">История очищена.</div>';
  };

  $("startCameraBtn").onclick = startCamera;
  $("stopCameraBtn").onclick = stopCamera;
  $("connectBtn").onclick = connectParent;
  $("talkBtn").onclick = toggleTalk;
  $("showQrBtn").onclick = showQr;

  $("closeQrBtn").onclick = () =>
    $("qrModal").classList.add("hidden");

  $("qrModal").addEventListener("click", event => {
    if (event.target === $("qrModal")) {
      $("qrModal").classList.add("hidden");
    }
  });

  $("copyCodeBtn").onclick = async () => {
    try {
      await navigator.clipboard.writeText(state.room);
      toast("Код скопирован");
    } catch {
      toast("Не удалось скопировать код");
    }
  };

  const roomFromUrl =
    new URLSearchParams(location.search).get("room");

  if (roomFromUrl) {
    $("peerCode").value = roomFromUrl;
    setMode("parent");
    $("connectMessage").textContent =
      "Код комнаты получен из QR. Нажмите «Подключить».";
  }

  if ("serviceWorker" in navigator &&
      location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("./sw.js").catch(console.warn);
  }
})();
