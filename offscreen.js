(() => {
  // offscreen.ts
  var worker = null;
  var mediaStream = null;
  var captureTimer = null;
  var canvas = null;
  var running = false;
  var busy = false;
  var workerReady = false;
  var mockMode = true;
  var overlayOn = false;
  var pendingModelCheck = null;
  var sentTimes = [];
  var MIN_FRAMES_PER_SEC = 2;
  var framesPerSec = 8;
  var skippedTicks = 0;
  var captureTabId = 0;
  var stoppedReported = false;
  var stoppedSending = false;
  var CAPTURE_STOPPED_NOTE = "Tracking stopped when its hidden capture page closed \u2014 press Start tracking to carry on.";
  var captureVideo = document.getElementById("capture-video");
  function sendToBackground(message) {
    if (stoppedSending)
      return;
    try {
      chrome.runtime.sendMessage(message).catch(() => {
      });
    } catch (_err) {
    }
  }
  function sendStatus(status, note, rateNote, mock, dots) {
    const payload = { status };
    if (note !== void 0)
      payload.note = note;
    if (rateNote !== void 0)
      payload.rateNote = rateNote;
    if (mock !== void 0)
      payload.mockMode = mock;
    if (dots !== void 0) {
      payload.dotsModel = dots.dotsModel;
      payload.dotsNote = dots.dotsNote;
    }
    sendToBackground({ type: "AUTO_STATUS", payload });
  }
  function reportCaptureStopped() {
    if (stoppedReported || !running)
      return;
    stoppedReported = true;
    sendStatus("stopped", CAPTURE_STOPPED_NOTE);
    stoppedSending = true;
    void stop();
  }
  self.addEventListener("error", () => {
    reportCaptureStopped();
  });
  self.addEventListener("unhandledrejection", () => {
    reportCaptureStopped();
  });
  function askModelCheck() {
    if (!worker)
      return Promise.resolve(null);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (reply) => {
        if (settled)
          return;
        settled = true;
        pendingModelCheck = null;
        resolve(reply);
      };
      pendingModelCheck = (reply) => finish(reply);
      try {
        worker?.postMessage({ type: "CHECK_MODELS" });
      } catch (_err) {
        finish(null);
        return;
      }
      self.setTimeout(() => finish(null), 1e4);
    });
  }
  async function askPlayerTime(tabId) {
    if (stoppedSending)
      return null;
    try {
      const reply = await chrome.runtime.sendMessage({
        type: "GET_PLAYER_TIME_FOR_TAB",
        payload: { tabId }
      });
      if (!reply || reply.ok !== true)
        return null;
      return reply;
    } catch (_err) {
      return null;
    }
  }
  function onWorkerMessage(event) {
    const message = event.data;
    if (message.type === "WORKER_READY") {
      workerReady = true;
      mockMode = message.mockMode;
      sendStatus("running", message.note, "", message.mockMode, {
        dotsModel: message.dotsModel === true,
        dotsNote: message.dotsNote ?? ""
      });
      return;
    }
    if (message.type === "MODELS_CHECKED") {
      const waiting = pendingModelCheck;
      pendingModelCheck = null;
      if (waiting)
        waiting(message);
      return;
    }
    if (message.type === "DOTS") {
      sendToBackground({ type: "AUTO_DOTS", payload: { dots: message.dots } });
      return;
    }
    if (message.type === "NOTE") {
      sendStatus("running", message.note);
      return;
    }
    if (message.type === "GAME_STATE") {
      sendToBackground({ type: "AUTO_GAME_STATE", payload: message.state });
      return;
    }
    if (message.type === "BOXES") {
      if (!overlayOn)
        return;
      sendToBackground({
        type: "AUTO_BOXES_FRAME",
        payload: {
          timeSec: message.timeSec,
          width: message.width,
          height: message.height,
          players: message.players ?? [],
          puck: message.puck ?? null
        }
      });
    }
    if (message.type === "EVENTS") {
      if (message.events.length === 0 && message.shifts.length === 0)
        return;
      sendToBackground({
        type: "AUTO_EVENTS",
        payload: { events: message.events, shifts: message.shifts }
      });
    }
  }
  function noteRate() {
    const now = performance.now();
    sentTimes.push(now);
    sentTimes = sentTimes.filter((t) => now - t < 5e3);
    if (sentTimes.length < 8)
      return;
    const span = (sentTimes[sentTimes.length - 1] - sentTimes[0]) / 1e3;
    if (span <= 0)
      return;
    const rate = (sentTimes.length - 1) / span;
    if (rate > 0 && rate < framesPerSec * 0.75) {
      sendStatus("running", void 0, `${Math.round(rate)} frames a second in use`);
    }
  }
  function scheduleCapture() {
    if (captureTimer !== null)
      self.clearInterval(captureTimer);
    const intervalMs = Math.max(60, Math.round(1e3 / Math.max(1, framesPerSec)));
    captureTimer = self.setInterval(() => {
      captureTick(captureTabId).catch(() => {
      });
    }, intervalMs);
  }
  function easeFrameRate() {
    if (skippedTicks < 6)
      return;
    if (framesPerSec <= MIN_FRAMES_PER_SEC)
      return;
    skippedTicks = 0;
    framesPerSec = Math.max(MIN_FRAMES_PER_SEC, Math.round(framesPerSec / 2));
    scheduleCapture();
    sendStatus("running", void 0, `Using ${framesPerSec} frames a second so tracking keeps up with this laptop`);
  }
  async function captureTick(tabId) {
    if (!running)
      return;
    if (busy) {
      skippedTicks++;
      easeFrameRate();
      return;
    }
    busy = true;
    try {
      const player = await askPlayerTime(tabId);
      if (!player) {
        await stop();
        sendStatus("nopage", "This panel needs a page with a video. Open your game video, then start tracking again.");
        return;
      }
      if (player.paused) {
        worker?.postMessage({ type: "TICK", timeSec: player.currentTime, paused: true });
        return;
      }
      if (!workerReady || mockMode || !canvas) {
        worker?.postMessage({ type: "TICK", timeSec: player.currentTime, paused: false });
        return;
      }
      if (captureVideo.readyState < 2)
        return;
      const context = canvas.getContext("2d");
      if (!context)
        return;
      context.drawImage(captureVideo, 0, 0, canvas.width, canvas.height);
      const bitmap = canvas.transferToImageBitmap();
      worker?.postMessage({ type: "FRAME", bitmap, timeSec: player.currentTime, paused: false }, [bitmap]);
      noteRate();
    } catch (_err) {
    } finally {
      busy = false;
    }
  }
  async function start(payload) {
    await stop();
    mockMode = payload.settings.mockMode;
    overlayOn = payload.settings.overlay === true;
    workerReady = false;
    sentTimes = [];
    stoppedReported = false;
    stoppedSending = false;
    framesPerSec = Math.max(1, Math.round(payload.settings.fps) || 8);
    skippedTicks = 0;
    captureTabId = payload.tabId;
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: {
          mandatory: {
            chromeMediaSource: "tab",
            chromeMediaSourceId: payload.streamId
          }
        }
      });
    } catch (_err) {
      return {
        ok: false,
        message: "Chrome did not share this tab's video. Allow tab capture when Chrome asks, then start tracking again."
      };
    }
    captureVideo.srcObject = mediaStream;
    captureVideo.muted = false;
    captureVideo.volume = 1;
    captureVideo.play().catch(() => {
    });
    canvas = new OffscreenCanvas(640, 360);
    worker = new Worker(payload.workerUrl);
    worker.onmessage = onWorkerMessage;
    worker.onerror = () => {
      reportCaptureStopped();
    };
    worker.postMessage({
      type: "INIT",
      payload: {
        settings: payload.settings,
        runtimeScript: payload.runtimeScript,
        wasmPath: payload.wasmPath,
        modelUrls: payload.modelUrls
      }
    });
    running = true;
    scheduleCapture();
    return { ok: true };
  }
  async function stop() {
    running = false;
    if (captureTimer !== null) {
      self.clearInterval(captureTimer);
      captureTimer = null;
    }
    if (worker) {
      try {
        worker.postMessage({ type: "STOP" });
      } catch (_err) {
      }
      worker.terminate();
      worker = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop());
      mediaStream = null;
    }
    captureVideo.srcObject = null;
    workerReady = false;
  }
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    try {
      if (message.type === "AUTO_START") {
        start(message.payload).then(sendResponse).catch(() => {
          sendResponse({ ok: false, message: "The video did not start being watched." });
        });
        return true;
      }
      if (message.type === "AUTO_STOP") {
        stop().then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: true }));
        return true;
      }
      if (message.type === "AUTO_RETRY_MODELS") {
        askModelCheck().then((reply) => {
          if (!reply) {
            sendResponse({
              ok: false,
              message: "Start tracking first, then press Retry model files so the model check can run."
            });
            return;
          }
          sendResponse(reply);
        }).catch(() => {
          sendResponse({
            ok: false,
            message: "The model files could not be checked just now. Press Retry model files again."
          });
        });
        return true;
      }
      if (message.type === "AUTO_SETTINGS") {
        const settings = message.payload;
        mockMode = settings.mockMode;
        overlayOn = settings.overlay === true;
        try {
          worker?.postMessage({ type: "SETTINGS", payload: settings });
        } catch (_err) {
        }
        sendResponse({ ok: true });
        return void 0;
      }
      if (message.type === "AUTO_OVERLAY") {
        overlayOn = message.payload.overlay === true;
        sendResponse({ ok: true });
        return void 0;
      }
    } catch (_err) {
      sendResponse({ ok: false, message: "Tracking could not do that just now. Press the button again in a moment." });
      return void 0;
    }
    return void 0;
  });
})();
