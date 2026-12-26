import {
  AutoStartPayload,
  AutoTagSettings,
  AutoRunStatus,
  GameStateSnapshot,
  MessageEnvelope,
  ModelFileState,
  OverlayPlayerBox,
  OverlayPuckBox,
  RinkPoint,
  ShiftInterval,
  WorkerEvent
} from './types';

/**
 * The invisible page that holds the captured game tab and hands frames to the tracking worker.
 * It does no detection itself: it only opens the tab's stream, times each frame with the
 * video player's own time, and passes frames on.
 */

interface WorkerReadyMessage {
  type: 'WORKER_READY';
  mockMode: boolean;
  note: string;
  dotsModel?: boolean;
  dotsNote?: string;
}
interface WorkerEventsMessage {
  type: 'EVENTS';
  events: WorkerEvent[];
  shifts: ShiftInterval[];
}
interface WorkerDotsMessage {
  type: 'DOTS';
  dots: RinkPoint[];
}
/** The boxes the worker found on this frame, for the overlay on the game video. */
interface WorkerBoxesMessage {
  type: 'BOXES';
  timeSec: number;
  width: number;
  height: number;
  players: OverlayPlayerBox[];
  puck: OverlayPuckBox | null;
}
/** The worker's answer to a model-file retry. */
interface WorkerModelsMessage {
  type: 'MODELS_CHECKED';
  ok: boolean;
  mockMode: boolean;
  note: string;
  dotsModel: boolean;
  dotsNote: string;
  files: ModelFileState[];
  message?: string;
}
/** One short line from the worker about a frame it could not read, or an empty line to clear it. */
interface WorkerNoteMessage {
  type: 'NOTE';
  note: string;
}
/** The game state the worker is showing now, as it changes. */
interface WorkerGameStateMessage {
  type: 'GAME_STATE';
  state: GameStateSnapshot;
}
type WorkerMessage =
  | WorkerReadyMessage
  | WorkerEventsMessage
  | WorkerDotsMessage
  | WorkerModelsMessage
  | WorkerBoxesMessage
  | WorkerNoteMessage
  | WorkerGameStateMessage;

interface PlayerReading {
  ok: boolean;
  currentTime: number;
  paused: boolean;
  duration: number;
}

let worker: Worker | null = null;
let mediaStream: MediaStream | null = null;
let captureTimer: number | null = null;
let canvas: OffscreenCanvas | null = null;

let running = false;
let busy = false;
let workerReady = false;
let mockMode = true;

// The coach's Overlay Tracking choice. Off means the frames' boxes are not passed on at all.
let overlayOn = false;

// The message handler waiting for the worker's answer to a model-file retry.
let pendingModelCheck: ((reply: WorkerModelsMessage) => void) | null = null;

// Frames actually sent, to report the rate the laptop really keeps up with.
let sentTimes: number[] = [];

// The rate in use right now: it starts at the rate asked for and eases off when the laptop
// cannot keep up, so frames are dropped rather than piling up until tracking stops.
const MIN_FRAMES_PER_SEC = 2;
let framesPerSec = 8;
let skippedTicks = 0;
let captureTabId = 0;

// Once the capture has reported that it stopped, it never reports it a second time.
let stoppedReported = false;
// True from the moment the capture reported that it stopped: nothing else is sent after that,
// so a page whose worker is gone does not keep knocking on a door that is no longer there.
let stoppedSending = false;
const CAPTURE_STOPPED_NOTE =
  'Tracking stopped when its hidden capture page closed — press Start tracking to carry on.';

const captureVideo = document.getElementById('capture-video') as HTMLVideoElement;

interface StatusPayload {
  status: AutoRunStatus;
  note?: string;
  rateNote?: string;
  mockMode?: boolean;
  dotsModel?: boolean;
  dotsNote?: string;
}

/** Sends one message to the background, unless this page has stopped talking to it. */
function sendToBackground(message: MessageEnvelope): void {
  if (stoppedSending) return;
  try {
    chrome.runtime.sendMessage(message).catch(() => {
      // The coordinator is restarting: it will ask again.
    });
  } catch (_err) {
    // The extension was reloaded: nothing more can be sent from this copy.
  }
}

function sendStatus(
  status: AutoRunStatus,
  note?: string,
  rateNote?: string,
  mock?: boolean,
  dots?: { dotsModel: boolean; dotsNote: string }
): void {
  const payload: StatusPayload = { status };
  if (note !== undefined) payload.note = note;
  if (rateNote !== undefined) payload.rateNote = rateNote;
  if (mock !== undefined) payload.mockMode = mock;
  if (dots !== undefined) {
    payload.dotsModel = dots.dotsModel;
    payload.dotsNote = dots.dotsNote;
  }
  sendToBackground({ type: 'AUTO_STATUS', payload });
}

/**
 * The capture page stopped on its own: it stops cleanly, tells the tracker once, and stays
 * quiet from then on instead of reporting it again and again.
 */
function reportCaptureStopped(): void {
  if (stoppedReported || !running) return;
  stoppedReported = true;
  sendStatus('stopped', CAPTURE_STOPPED_NOTE);
  // Nothing else is sent after this: the messages stop instead of being refused in a loop.
  stoppedSending = true;
  void stop();
}

// Anything that breaks on this page while it is capturing ends the capture cleanly.
self.addEventListener('error', () => {
  reportCaptureStopped();
});
self.addEventListener('unhandledrejection', () => {
  reportCaptureStopped();
});

/** Asks the worker to look in the models folder again and waits for its answer. */
function askModelCheck(): Promise<WorkerModelsMessage | null> {
  if (!worker) return Promise.resolve(null);

  return new Promise<WorkerModelsMessage | null>((resolve) => {
    let settled = false;
    const finish = (reply: WorkerModelsMessage | null): void => {
      if (settled) return;
      settled = true;
      pendingModelCheck = null;
      resolve(reply);
    };

    pendingModelCheck = (reply) => finish(reply);
    try {
      worker?.postMessage({ type: 'CHECK_MODELS' });
    } catch (_err) {
      finish(null);
      return;
    }
    // A model file the browser cannot open should not hold the button down for ever.
    self.setTimeout(() => finish(null), 10000);
  });
}

async function askPlayerTime(tabId: number): Promise<PlayerReading | null> {
  if (stoppedSending) return null;
  try {
    const reply = (await chrome.runtime.sendMessage({
      type: 'GET_PLAYER_TIME_FOR_TAB',
      payload: { tabId }
    } as MessageEnvelope)) as PlayerReading | undefined;
    if (!reply || reply.ok !== true) return null;
    return reply;
  } catch (_err) {
    return null;
  }
}

function onWorkerMessage(event: MessageEvent): void {
  const message = event.data as WorkerMessage;

  if (message.type === 'WORKER_READY') {
    workerReady = true;
    mockMode = message.mockMode;
    sendStatus('running', message.note, '', message.mockMode, {
      dotsModel: message.dotsModel === true,
      dotsNote: message.dotsNote ?? ''
    });
    return;
  }

  if (message.type === 'MODELS_CHECKED') {
    const waiting = pendingModelCheck;
    pendingModelCheck = null;
    if (waiting) waiting(message);
    return;
  }

  if (message.type === 'DOTS') {
    sendToBackground({ type: 'AUTO_DOTS', payload: { dots: message.dots } });
    return;
  }

  if (message.type === 'NOTE') {
    // The worker could not read that frame, or is reading again: the tracker shows the line.
    sendStatus('running', message.note);
    return;
  }

  if (message.type === 'GAME_STATE') {
    // The game state changed: passed to the coordinator, which keeps it for the panel.
    sendToBackground({ type: 'AUTO_GAME_STATE', payload: message.state });
    return;
  }

  if (message.type === 'BOXES') {
    // With Overlay Tracking off nothing is drawn: the boxes are dropped here, at no cost.
    if (!overlayOn) return;
    sendToBackground({
      type: 'AUTO_BOXES_FRAME',
      payload: {
        timeSec: message.timeSec,
        width: message.width,
        height: message.height,
        players: message.players ?? [],
        puck: message.puck ?? null
      }
    });
  }

  if (message.type === 'EVENTS') {
    if (message.events.length === 0 && message.shifts.length === 0) return;
    sendToBackground({
      type: 'AUTO_EVENTS',
      payload: { events: message.events, shifts: message.shifts }
    });
  }
}

// Report the rate only when it drops well under what was asked for.
function noteRate(): void {
  const now = performance.now();
  sentTimes.push(now);
  sentTimes = sentTimes.filter((t) => now - t < 5000);
  if (sentTimes.length < 8) return;

  const span = (sentTimes[sentTimes.length - 1] - sentTimes[0]) / 1000;
  if (span <= 0) return;
  const rate = (sentTimes.length - 1) / span;
  if (rate > 0 && rate < framesPerSec * 0.75) {
    sendStatus('running', undefined, `${Math.round(rate)} frames a second in use`);
  }
}

/** Starts the capture timer again at the rate in use now. */
function scheduleCapture(): void {
  if (captureTimer !== null) self.clearInterval(captureTimer);
  const intervalMs = Math.max(60, Math.round(1000 / Math.max(1, framesPerSec)));
  captureTimer = self.setInterval(() => {
    captureTick(captureTabId).catch(() => {
      // A single unreadable frame does not stop tracking.
    });
  }, intervalMs);
}

/**
 * Fewer frames a second when the laptop cannot keep up: the frames it cannot read are dropped
 * instead of piling up, so the tracking worker is never run past what this computer can do.
 */
function easeFrameRate(): void {
  if (skippedTicks < 6) return;
  if (framesPerSec <= MIN_FRAMES_PER_SEC) return;
  skippedTicks = 0;
  framesPerSec = Math.max(MIN_FRAMES_PER_SEC, Math.round(framesPerSec / 2));
  scheduleCapture();
  sendStatus('running', undefined, `Using ${framesPerSec} frames a second so tracking keeps up with this laptop`);
}

async function captureTick(tabId: number): Promise<void> {
  if (!running) return;

  // A frame is used once: if the last one is still being read, this one is dropped, not queued.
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
      sendStatus('nopage', 'This panel needs a page with a video. Open your game video, then start tracking again.');
      return;
    }

    // Tracking waits while the coach has the game paused: no false ice time.
    if (player.paused) {
      worker?.postMessage({ type: 'TICK', timeSec: player.currentTime, paused: true });
      return;
    }

    if (!workerReady || mockMode || !canvas) {
      worker?.postMessage({ type: 'TICK', timeSec: player.currentTime, paused: false });
      return;
    }

    if (captureVideo.readyState < 2) return;

    const context = canvas.getContext('2d');
    if (!context) return;

    context.drawImage(captureVideo, 0, 0, canvas.width, canvas.height);
    const bitmap = canvas.transferToImageBitmap();
    worker?.postMessage({ type: 'FRAME', bitmap, timeSec: player.currentTime, paused: false }, [bitmap]);
    noteRate();
  } catch (_err) {
    // A single unreadable frame does not stop tracking.
  } finally {
    busy = false;
  }
}

async function start(payload: AutoStartPayload): Promise<{ ok: boolean; message?: string }> {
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
          chromeMediaSource: 'tab',
          chromeMediaSourceId: payload.streamId
        }
      } as unknown as MediaTrackConstraints
    });
  } catch (_err) {
    return {
      ok: false,
      message: 'Chrome did not share this tab\'s video. Allow tab capture when Chrome asks, then start tracking again.'
    };
  }

  captureVideo.srcObject = mediaStream;
  captureVideo.muted = false;
  captureVideo.volume = 1;
  // Playing the captured stream keeps the game audible while it is being watched.
  captureVideo.play().catch(() => {
    // Some pages hold autoplay back; the tab itself keeps playing.
  });

  canvas = new OffscreenCanvas(640, 360);

  worker = new Worker(payload.workerUrl);
  worker.onmessage = onWorkerMessage;
  // A worker that dies takes the capture with it, cleanly and with one plain line.
  worker.onerror = () => {
    reportCaptureStopped();
  };
  worker.postMessage({
    type: 'INIT',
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

async function stop(): Promise<void> {
  running = false;

  if (captureTimer !== null) {
    self.clearInterval(captureTimer);
    captureTimer = null;
  }

  if (worker) {
    try {
      worker.postMessage({ type: 'STOP' });
    } catch (_err) {
      // The worker is already gone.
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

chrome.runtime.onMessage.addListener((message: MessageEnvelope, _sender, sendResponse) => {
  // Nothing may escape this listener either: a request this page cannot answer is replied to
  // as a plain status, so the capture is never taken down by a stray message.
  try {
    if (message.type === 'AUTO_START') {
      start(message.payload)
        .then(sendResponse)
        .catch(() => {
          sendResponse({ ok: false, message: 'The video did not start being watched.' });
        });
      return true;
    }

    if (message.type === 'AUTO_STOP') {
      stop()
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: true }));
      return true;
    }

    if (message.type === 'AUTO_RETRY_MODELS') {
      askModelCheck()
        .then((reply) => {
          if (!reply) {
            sendResponse({
              ok: false,
              message: 'Start tracking first, then press Retry model files so the model check can run.'
            });
            return;
          }
          sendResponse(reply);
        })
        .catch(() => {
          sendResponse({
            ok: false,
            message: 'The model files could not be checked just now. Press Retry model files again.'
          });
        });
      return true;
    }

    if (message.type === 'AUTO_SETTINGS') {
      const settings: AutoTagSettings = message.payload;
      mockMode = settings.mockMode;
      overlayOn = settings.overlay === true;
      try {
        worker?.postMessage({ type: 'SETTINGS', payload: settings });
      } catch (_err) {
        // The worker is on its way out: the settings arrive again when it starts.
      }
      sendResponse({ ok: true });
      return undefined;
    }

    if (message.type === 'AUTO_OVERLAY') {
      overlayOn = message.payload.overlay === true;
      sendResponse({ ok: true });
      return undefined;
    }
  } catch (_err) {
    sendResponse({ ok: false, message: 'Tracking could not do that just now. Press the button again in a moment.' });
    return undefined;
  }

  return undefined;
});
