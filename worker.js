(() => {
  // worker.ts
  var scope = self;
  var RINKS = {
    IIHF: { length: 61, width: 30, blueLine: 8.83 },
    NHL: { length: 60.96, width: 25.91, blueLine: 7.62 }
  };
  var settings = {
    rinkPreset: "IIHF",
    attackDirection: "right",
    myTeamColor: "#2563EB",
    oppTeamColor: "",
    strengthOverride: "auto",
    roster: "",
    fps: 8
  };
  var mockMode = true;
  var ready = false;
  var detecting = false;
  var DETECTION_MODELS = ["players", "puck", "rink", "jerseys"];
  var DOTS_MODEL = "dots";
  var MODEL_FILES = {
    players: "players.onnx",
    puck: "puck.onnx",
    rink: "rink.onnx",
    jerseys: "jerseys.onnx",
    dots: "new_dots.onnx"
  };
  var dotsModel = false;
  var dotsNote = "";
  var lastInit = null;
  var runtimeLoaded = false;
  var sessions = {};
  function rink() {
    return RINKS[settings.rinkPreset] ?? RINKS.IIHF;
  }
  function rosterNumbers() {
    return settings.roster.split(",").map((part) => parseInt(part.trim(), 10)).filter((n) => Number.isFinite(n) && n > 0);
  }
  function forwardSign() {
    return settings.attackDirection === "right" ? 1 : -1;
  }
  function faceoffSpots() {
    const r = rink();
    const sign = forwardSign();
    const half = r.length / 2;
    const endSpotX = half - 8;
    const sideY = 6.7;
    const leftY = settings.attackDirection === "right" ? sideY : -sideY;
    const rightY = -leftY;
    return [
      { x: 0, y: 0, label: "Center Ice" },
      { x: sign * (r.blueLine + 1.5), y: leftY, label: "NZ Offensive Blue Line Left" },
      { x: sign * (r.blueLine + 1.5), y: rightY, label: "NZ Offensive Blue Line Right" },
      { x: -sign * (r.blueLine + 1.5), y: leftY, label: "NZ Defensive Blue Line Left" },
      { x: -sign * (r.blueLine + 1.5), y: rightY, label: "NZ Defensive Blue Line Right" },
      { x: sign * endSpotX, y: leftY, label: "OZ Left" },
      { x: sign * endSpotX, y: rightY, label: "OZ Right" },
      { x: -sign * endSpotX, y: leftY, label: "DZ Left" },
      { x: -sign * endSpotX, y: rightY, label: "DZ Right" }
    ];
  }
  function nearestFaceoffSpot(x, y) {
    let best = faceoffSpots()[0];
    let bestDist = Infinity;
    for (const spot of faceoffSpots()) {
      const dist = Math.hypot(spot.x - x, spot.y - y);
      if (dist < bestDist) {
        bestDist = dist;
        best = spot;
      }
    }
    return best;
  }
  function zoneOf(x) {
    const forwardX = x * forwardSign();
    const blue = rink().blueLine;
    if (forwardX > blue)
      return "OZ";
    if (forwardX < -blue)
      return "DZ";
    return "NZ";
  }
  function locationLabelFor(x, y) {
    const zone = zoneOf(x);
    const side = y > 0 ? "Left" : "Right";
    return `${zone} ${side}`;
  }
  async function fileExists(url) {
    try {
      const reply = await fetch(url, { method: "HEAD" });
      return reply.ok;
    } catch (_err) {
      return false;
    }
  }
  function emit(events, shifts) {
    if (events.length === 0 && shifts.length === 0)
      return;
    for (const ev of events) {
      ev.rinkX = Math.round(ev.rinkX * 10) / 10;
      ev.rinkY = Math.round(ev.rinkY * 10) / 10;
    }
    scope.postMessage({ type: "EVENTS", events, shifts });
  }
  var MAX_SKATERS_PER_TEAM = 6;
  var COUNT_WINDOW_SEC = 4;
  var COUNT_HOLD_SEC = 2;
  var skaterCount = {
    mine: { active: 5, candidate: null, candidateSince: 0, samples: [] },
    opp: { active: 5, candidate: null, candidateSince: 0, samples: [] }
  };
  var EVEN_STRENGTHS = ["5v5", "4v4", "3v3"];
  var POWER_PLAY_STRENGTHS = ["5v4", "4v3", "5v3", "6v4"];
  var PENALTY_KILL_STRENGTHS = ["4v5", "3v5", "3v4", "4v6"];
  var EXTRA_ATTACKER_FOR_STRENGTHS = ["6v5"];
  var EXTRA_ATTACKER_AGAINST_STRENGTHS = ["5v6"];
  function gameStateForStrength(strength) {
    if (EVEN_STRENGTHS.includes(strength))
      return "Even Strength";
    if (POWER_PLAY_STRENGTHS.includes(strength))
      return "Power Play";
    if (PENALTY_KILL_STRENGTHS.includes(strength))
      return "Penalty Kill";
    if (EXTRA_ATTACKER_FOR_STRENGTHS.includes(strength))
      return "Extra Attacker For";
    if (EXTRA_ATTACKER_AGAINST_STRENGTHS.includes(strength))
      return "Extra Attacker Against";
    return `Other (${strength})`;
  }
  function strengthOverride() {
    const value = (settings.strengthOverride ?? "auto").trim();
    return value === "auto" || !/^\d+v\d+$/.test(value) ? "" : value;
  }
  function currentGameState() {
    const mine = skaterCount.mine.active;
    const opp = skaterCount.opp.active;
    const locked = strengthOverride();
    const strength = locked || `${mine}v${opp}`;
    return {
      mySkaters: mine,
      oppSkaters: opp,
      strength,
      gameState: gameStateForStrength(strength),
      manual: locked !== ""
    };
  }
  var lastReportedState = "";
  function reportGameState() {
    const state = currentGameState();
    const key = `${state.gameState}|${state.strength}|${state.mySkaters}|${state.oppSkaters}|${state.manual}`;
    if (key === lastReportedState)
      return;
    lastReportedState = key;
    scope.postMessage({ type: "GAME_STATE", state });
  }
  function withGameState(event) {
    const state = currentGameState();
    return {
      ...event,
      gameState: state.gameState,
      strength: state.strength,
      mySkaters: state.mySkaters,
      oppSkaters: state.oppSkaters
    };
  }
  function updateTeamCount(team, count, timeSec) {
    const capped = Math.max(0, Math.min(MAX_SKATERS_PER_TEAM, count));
    if (team.samples.some((sample) => sample.timeSec > timeSec)) {
      team.samples.length = 0;
      team.candidate = null;
    }
    team.samples.push({ timeSec, count: capped });
    while (team.samples.length > 0 && timeSec - team.samples[0].timeSec > COUNT_WINDOW_SEC) {
      team.samples.shift();
    }
    const peak = team.samples.reduce((best, sample) => Math.max(best, sample.count), 0);
    if (peak === team.active) {
      team.candidate = null;
      return;
    }
    if (team.candidate !== peak) {
      team.candidate = peak;
      team.candidateSince = timeSec;
      return;
    }
    if (timeSec - team.candidateSince >= COUNT_HOLD_SEC) {
      team.active = peak;
      team.candidate = null;
    }
  }
  function resetSkaterCounts() {
    for (const team of [skaterCount.mine, skaterCount.opp]) {
      team.samples.length = 0;
      team.candidate = null;
    }
    lastReportedState = "";
  }
  var MOCK_STRENGTH_CYCLE = ["5v5", "5v4", "4v5", "6v5"];
  var MOCK_STRENGTH_SEC = 10;
  function mockCycleGameState(timeSec) {
    const index = Math.floor(timeSec / MOCK_STRENGTH_SEC) % MOCK_STRENGTH_CYCLE.length;
    const [mine, opp] = MOCK_STRENGTH_CYCLE[index].split("v").map((part) => parseInt(part, 10));
    for (const team of [skaterCount.mine, skaterCount.opp]) {
      team.samples.length = 0;
      team.candidate = null;
    }
    skaterCount.mine.active = mine;
    skaterCount.opp.active = opp;
    reportGameState();
  }
  var MOCK_CYCLE_SEC = 600;
  var MOCK_EVENTS = [
    { offset: 22, kind: "faceoffWon", team: "for", jersey: 17, locationLabel: "Center Ice", rinkX: 0, rinkY: 0, outcome: "Faceoff Won" },
    { offset: 48, kind: "zoneEntryFor", team: "for", jersey: 12, locationLabel: "OZ Left", rinkX: 12.5, rinkY: 4.2, outcome: "Zone Entry For" },
    { offset: 71, kind: "shotAttempt", team: "for", jersey: 17, locationLabel: "OZ Left", rinkX: 15.2, rinkY: 5.8, outcome: "Shot Attempt" },
    { offset: 96, kind: "faceoffLost", team: "against", jersey: null, locationLabel: "DZ Left", rinkX: -21.5, rinkY: 6.7, outcome: "Faceoff Lost" },
    { offset: 128, kind: "zoneExitFor", team: "for", jersey: 4, locationLabel: "DZ Right", rinkX: -9.6, rinkY: -2.4, outcome: "Zone Exit For" },
    { offset: 152, kind: "zoneEntryAgainst", team: "against", jersey: null, locationLabel: "DZ Left", rinkX: -10.4, rinkY: 3.1, outcome: "Zone Entry Against" },
    { offset: 178, kind: "shotAttempt", team: "against", jersey: null, locationLabel: "DZ Right", rinkX: -13.8, rinkY: -5.2, outcome: "Shot Attempt" },
    { offset: 214, kind: "faceoffContested", team: "for", jersey: null, locationLabel: "NZ Offensive Blue Line Left", rinkX: 10.3, rinkY: 6.7, outcome: "Faceoff Contested" },
    { offset: 246, kind: "zoneEntryFor", team: "for", jersey: 23, locationLabel: "OZ Right", rinkX: 14.1, rinkY: -3.6, outcome: "Zone Entry For" },
    { offset: 271, kind: "shotAttempt", team: "for", jersey: 23, locationLabel: "OZ Right", rinkX: 16.4, rinkY: -6.1, outcome: "Shot Attempt" },
    { offset: 318, kind: "zoneExitAgainst", team: "against", jersey: null, locationLabel: "DZ Left", rinkX: -9.2, rinkY: 1.8, outcome: "Zone Exit Against" },
    { offset: 356, kind: "faceoffWon", team: "for", jersey: null, locationLabel: "OZ Right", rinkX: 22.5, rinkY: -6.7, outcome: "Faceoff Won" },
    { offset: 389, kind: "zoneExitFor", team: "for", jersey: 7, locationLabel: "DZ Left", rinkX: -10.1, rinkY: 3.9, outcome: "Zone Exit For" },
    { offset: 432, kind: "zoneEntryAgainst", team: "against", jersey: null, locationLabel: "DZ Right", rinkX: -11.2, rinkY: -2.9, outcome: "Zone Entry Against" },
    { offset: 471, kind: "shotAttempt", team: "for", jersey: 12, locationLabel: "OZ Left", rinkX: 13.6, rinkY: 2.7, outcome: "Shot Attempt" },
    { offset: 522, kind: "faceoffLost", team: "against", jersey: null, locationLabel: "NZ Defensive Blue Line Right", rinkX: -10.3, rinkY: -6.7, outcome: "Faceoff Lost" },
    { offset: 566, kind: "zoneExitFor", team: "for", jersey: 4, locationLabel: "DZ Right", rinkX: -9.8, rinkY: -4.5, outcome: "Zone Exit For" }
  ];
  var mockDone = /* @__PURE__ */ new Set();
  function mockAdvance(timeSec) {
    const events = [];
    const shifts = [];
    const cycle = Math.floor(timeSec / MOCK_CYCLE_SEC);
    for (let c = Math.max(0, cycle - 1); c <= cycle; c++) {
      const base = c * MOCK_CYCLE_SEC;
      MOCK_EVENTS.forEach((mock, index) => {
        const at = base + mock.offset;
        const key = `ev-${c}-${index}`;
        if (timeSec < at || mockDone.has(key))
          return;
        mockDone.add(key);
        const isFaceoff = mock.kind === "faceoffWon" || mock.kind === "faceoffLost" || mock.kind === "faceoffContested";
        events.push(
          withGameState({
            timeSec: at,
            kind: mock.kind,
            team: mock.team,
            jersey: mock.jersey,
            locationLabel: mock.locationLabel,
            rinkX: mock.rinkX,
            rinkY: mock.rinkY,
            outcome: mock.outcome,
            ...isFaceoff ? { faceoffSource: "rink" } : {}
          })
        );
      });
      rosterNumbers().forEach((jersey, rosterIndex) => {
        const windows = [
          { start: 60 + rosterIndex * 9, length: 42 },
          { start: 330 + rosterIndex * 9, length: 38 }
        ];
        windows.forEach((w, wIndex) => {
          const key = `shift-${c}-${rosterIndex}-${wIndex}`;
          const startSec = base + w.start;
          const endSec = startSec + w.length;
          if (timeSec < endSec || mockDone.has(key))
            return;
          mockDone.add(key);
          shifts.push({ jersey, startSec, endSec });
        });
      });
    }
    return { events, shifts };
  }
  function handleTick(timeSec, paused) {
    if (!ready || !mockMode || paused)
      return;
    mockCycleGameState(timeSec);
    const out = mockAdvance(timeSec);
    emit(out.events, out.shifts);
  }
  async function loadRuntime(payload) {
    importScripts(payload.runtimeScript);
    const ortAny = self.ort;
    if (!ortAny)
      throw new Error("The local runtime did not load.");
    ortAny.env.wasm.wasmPaths = payload.wasmPath;
    ortAny.env.wasm.numThreads = 1;
    runtimeLoaded = true;
  }
  async function loadModels(payload) {
    const ortAny = self.ort;
    const executionProviders = providerList();
    for (const name of DETECTION_MODELS) {
      const url = payload.modelUrls[name];
      if (!url)
        continue;
      sessions[name] = await ortAny.InferenceSession.create(url, { executionProviders });
      console.log(
        `Auto tagging: ${name} takes`,
        sessions[name].inputNames,
        "and gives",
        sessions[name].outputNames
      );
    }
  }
  function providerList() {
    const gpuAvailable = typeof navigator.gpu !== "undefined";
    return gpuAvailable ? ["webgpu", "wasm"] : ["wasm"];
  }
  async function loadDotsModel(payload) {
    const url = payload.modelUrls[DOTS_MODEL];
    if (!url) {
      dotsNote = "";
      return;
    }
    const ortAny = self.ort;
    try {
      sessions[DOTS_MODEL] = await ortAny.InferenceSession.create(url, {
        executionProviders: providerList()
      });
      console.log(
        `Auto tagging: ${DOTS_MODEL} takes`,
        sessions[DOTS_MODEL].inputNames,
        "and gives",
        sessions[DOTS_MODEL].outputNames
      );
      dotsModel = true;
      dotsNote = "";
    } catch (_err) {
      dotsModel = false;
      delete sessions[DOTS_MODEL];
      dotsNote = "The faceoff dots file could not be read. Faceoffs are placed from the rink layout.";
    }
  }
  async function checkModelFiles(payload) {
    const files = [];
    for (const name of [...DETECTION_MODELS, DOTS_MODEL]) {
      const url = payload.modelUrls[name] ?? "";
      const found = url ? await fileExists(url) : false;
      files.push({ name, file: MODEL_FILES[name] ?? name, found });
    }
    const isFound = (name) => files.find((f) => f.name === name)?.found === true;
    return {
      detectionModels: DETECTION_MODELS.every(isFound),
      dotsFileThere: isFound(DOTS_MODEL),
      files
    };
  }
  async function syncSessions(payload, files) {
    const ortAny = self.ort;
    const executionProviders = providerList();
    for (const name of DETECTION_MODELS) {
      const url = payload.modelUrls[name];
      const found = files.find((f) => f.name === name)?.found === true;
      if (!found || !url) {
        delete sessions[name];
        continue;
      }
      if (sessions[name])
        continue;
      sessions[name] = await ortAny.InferenceSession.create(url, { executionProviders });
      console.log(
        `Auto tagging: ${name} takes`,
        sessions[name].inputNames,
        "and gives",
        sessions[name].outputNames
      );
    }
  }
  async function retryModels() {
    const payload = lastInit;
    if (!payload) {
      return {
        ok: false,
        mockMode,
        note: "",
        dotsModel,
        dotsNote,
        files: [],
        message: "Start tracking first, then press Retry model files so the model check can run."
      };
    }
    const check = await checkModelFiles(payload);
    const wantsRealDetection = payload.settings.mockMode === false;
    if (!wantsRealDetection) {
      return {
        ok: true,
        mockMode: true,
        note: "Demo mode is on \u2014 sample data is being used",
        dotsModel,
        dotsNote,
        files: check.files
      };
    }
    const runtimeThere = await fileExists(payload.runtimeScript);
    let note = "";
    if (runtimeThere && check.detectionModels) {
      try {
        if (!runtimeLoaded)
          await loadRuntime(payload);
        await syncSessions(payload, check.files);
        mockMode = false;
        note = "Local model files loaded.";
      } catch (_err) {
        mockMode = true;
        note = "The model files could not be loaded \u2014 sample data is being used";
      }
    } else {
      for (const name of DETECTION_MODELS) {
        if (check.files.find((f) => f.name === name)?.found !== true)
          delete sessions[name];
      }
      mockMode = true;
      note = "Model files not found \u2014 sample data is being used";
    }
    if (!mockMode && check.dotsFileThere) {
      if (!sessions[DOTS_MODEL])
        await loadDotsModel(payload);
    } else if (!check.dotsFileThere) {
      delete sessions[DOTS_MODEL];
      dotsModel = false;
      dotsNote = "";
    }
    return { ok: true, mockMode, note, dotsModel, dotsNote, files: check.files };
  }
  async function init(payload) {
    lastInit = payload;
    settings = payload.settings;
    resetSkaterCounts();
    let note = "";
    mockMode = true;
    dotsModel = false;
    dotsNote = "";
    if (payload.settings && payload.settings.mockMode === false) {
      const runtimeThere = await fileExists(payload.runtimeScript);
      const checks = await Promise.all(
        DETECTION_MODELS.map((key) => {
          const url = payload.modelUrls[key];
          return url ? fileExists(url) : Promise.resolve(false);
        })
      );
      const detectionModels = checks.every((ok) => ok);
      const dotsUrl = payload.modelUrls[DOTS_MODEL] ?? "";
      const dotsFileThere = dotsUrl ? await fileExists(dotsUrl) : false;
      if (!runtimeThere || !detectionModels) {
        note = "Model files not found \u2014 sample data is being used";
      } else {
        try {
          await loadRuntime(payload);
          await loadModels(payload);
          mockMode = false;
          note = "Local model files loaded.";
        } catch (_err) {
          mockMode = true;
          note = "The model files could not be loaded \u2014 sample data is being used";
        }
      }
      if (!mockMode && dotsFileThere) {
        await loadDotsModel(payload);
      }
    } else {
      note = "Model files not found \u2014 sample data is being used";
    }
    ready = true;
    scope.postMessage({ type: "WORKER_READY", mockMode, note, dotsModel, dotsNote });
    reportGameState();
  }
  function readDetections(output, minScore = 0.25) {
    const dims = output?.dims ?? [];
    const data = output?.data;
    const boxes = [];
    if (!data || dims.length !== 3)
      return boxes;
    const rows = dims[1];
    const cols = dims[2];
    const push = (x1, y1, x2, y2, score, cls) => {
      if (score >= minScore)
        boxes.push({ x1, y1, x2, y2, score, cls });
    };
    if (cols === 6 || cols === 7) {
      for (let i = 0; i < rows; i++) {
        const o = i * cols;
        push(data[o], data[o + 1], data[o + 2], data[o + 3], data[o + 4], cols === 7 ? data[o + 6] : 0);
      }
    } else if (rows === 6 || rows === 7) {
      for (let i = 0; i < cols; i++) {
        push(
          data[i],
          data[cols + i],
          data[2 * cols + i],
          data[3 * cols + i],
          data[4 * cols + i],
          rows === 7 ? data[6 * cols + i] : 0
        );
      }
    } else if (rows > 4 && rows < 128) {
      const classCount = rows - 4;
      for (let i = 0; i < cols; i++) {
        let best = 0;
        let bestCls = 0;
        for (let c = 0; c < classCount; c++) {
          const score = data[(4 + c) * cols + i];
          if (score > best) {
            best = score;
            bestCls = c;
          }
        }
        push(data[i], data[cols + i], data[2 * cols + i], data[3 * cols + i], best, bestCls);
      }
    }
    return boxes;
  }
  function imageToTensor(image, size) {
    const out = new Float32Array(3 * size * size);
    const plane = size * size;
    const stepX = image.width / size;
    const stepY = image.height / size;
    for (let y = 0; y < size; y++) {
      const sy = Math.min(image.height - 1, Math.floor(y * stepY));
      for (let x = 0; x < size; x++) {
        const sx = Math.min(image.width - 1, Math.floor(x * stepX));
        const o = (sy * image.width + sx) * 4;
        const target = y * size + x;
        out[target] = image.data[o] / 255;
        out[plane + target] = image.data[o + 1] / 255;
        out[2 * plane + target] = image.data[o + 2] / 255;
      }
    }
    return out;
  }
  async function runModel(name, image) {
    const session = sessions[name];
    if (!session)
      return [];
    const ortAny = self.ort;
    const size = 640;
    const tensor = imageToTensor(image, size);
    const inputName = session.inputNames?.[0] ?? "images";
    if (!inputName)
      return [];
    const feeds = {};
    feeds[inputName] = new ortAny.Tensor("float32", tensor, [1, 3, size, size]);
    const results = await session.run(feeds);
    const firstOutput = results[session.outputNames?.[0] ?? Object.keys(results)[0]];
    return readDetections(firstOutput);
  }
  function toRinkX(px, width) {
    return (px / width - 0.5) * rink().length;
  }
  function toRinkY(py, height) {
    return (0.5 - py / height) * rink().width;
  }
  var DOT_TOLERANCE_M = 2;
  function acceptedDots(detections, width, height) {
    const r = rink();
    const dots = [];
    for (const box of detections) {
      const x = toRinkX((box.x1 + box.x2) / 2, width);
      const y = toRinkY((box.y1 + box.y2) / 2, height);
      if (Math.abs(x) > r.length / 2 + DOT_TOLERANCE_M)
        continue;
      if (Math.abs(y) > r.width / 2 + DOT_TOLERANCE_M)
        continue;
      dots.push({ x, y });
    }
    return dots;
  }
  function nearestDot(dots, x, y) {
    let best = null;
    let bestDist = Infinity;
    for (const dot of dots) {
      const dist = Math.hypot(dot.x - x, dot.y - y);
      if (dist < bestDist) {
        bestDist = dist;
        best = dot;
      }
    }
    return best;
  }
  var lastSentDots = [];
  var lastDotsSentAt = 0;
  function reportDots(dots) {
    const now = Date.now();
    if (now - lastDotsSentAt < 700)
      return;
    const same = dots.length === lastSentDots.length && dots.every(
      (dot, index) => Math.hypot(dot.x - lastSentDots[index].x, dot.y - lastSentDots[index].y) < 0.4
    );
    if (same)
      return;
    lastDotsSentAt = now;
    lastSentDots = dots.map((dot) => ({ x: dot.x, y: dot.y }));
    scope.postMessage({
      type: "DOTS",
      dots: dots.map((dot) => ({
        x: Math.round(dot.x * 10) / 10,
        y: Math.round(dot.y * 10) / 10
      }))
    });
  }
  function hexToRgb(hex) {
    const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
    if (!match)
      return null;
    const value = parseInt(match[1], 16);
    return { r: value >> 16 & 255, g: value >> 8 & 255, b: value & 255 };
  }
  function hueOf(colour) {
    const r = colour.r / 255;
    const g = colour.g / 255;
    const b = colour.b / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const spread = max - min;
    if (spread === 0)
      return 0;
    let hue;
    if (max === r)
      hue = (g - b) / spread % 6;
    else if (max === g)
      hue = (b - r) / spread + 2;
    else
      hue = (r - g) / spread + 4;
    hue *= 60;
    return hue < 0 ? hue + 360 : hue;
  }
  function saturationOf(colour) {
    const max = Math.max(colour.r, colour.g, colour.b);
    const min = Math.min(colour.r, colour.g, colour.b);
    return max === 0 ? 0 : (max - min) / max;
  }
  function myTeamColour() {
    const rgb = hexToRgb(settings.myTeamColor);
    if (!rgb)
      return null;
    return { hue: hueOf(rgb), saturation: saturationOf(rgb) };
  }
  function oppTeamColour() {
    const rgb = hexToRgb(settings.oppTeamColor ?? "");
    if (!rgb)
      return null;
    return { hue: hueOf(rgb), saturation: saturationOf(rgb) };
  }
  function nearColour(sample, colour) {
    if (!sample || !colour || colour.saturation < TEAM_COLOUR_MIN_SATURATION)
      return false;
    const difference = Math.abs((sample.hue - colour.hue + 540) % 360 - 180);
    return difference <= JERSEY_HUE_TOLERANCE_DEG;
  }
  function countTeamFromColour(sample) {
    if (nearColour(sample, myTeamColour()))
      return "for";
    const opp = oppTeamColour();
    if (nearColour(sample, opp))
      return "against";
    const oppIsUsable = Boolean(opp && opp.saturation >= TEAM_COLOUR_MIN_SATURATION);
    return oppIsUsable ? null : "against";
  }
  var PLAYER_CLASS_LABELS = ["skater", "goalie", "referee"];
  var NON_SKATER_WORDS = ["goalie", "goaltender", "goalkeeper", "referee", "ref", "official", "linesman"];
  function isNonSkater(box) {
    const label = (PLAYER_CLASS_LABELS[Math.round(box.cls)] ?? "skater").toLowerCase();
    return NON_SKATER_WORDS.some((word) => label.includes(word));
  }
  function torsoColour(image, box) {
    const boxWidth = box.x2 - box.x1;
    const boxHeight = box.y2 - box.y1;
    if (boxWidth < 4 || boxHeight < 8)
      return null;
    const fromX = Math.max(0, Math.round(box.x1 + boxWidth * 0.25));
    const toX = Math.min(image.width - 1, Math.round(box.x2 - boxWidth * 0.25));
    const fromY = Math.max(0, Math.round(box.y1 + boxHeight * 0.15));
    const toY = Math.min(image.height - 1, Math.round(box.y1 + boxHeight * 0.55));
    let alongHue = 0;
    let aroundHue = 0;
    let saturationSum = 0;
    let counted = 0;
    for (let y = fromY; y <= toY; y += 2) {
      for (let x = fromX; x <= toX; x += 2) {
        const offset = (y * image.width + x) * 4;
        const pixel = {
          r: image.data[offset],
          g: image.data[offset + 1],
          b: image.data[offset + 2]
        };
        const saturation = saturationOf(pixel);
        const brightness = Math.max(pixel.r, pixel.g, pixel.b);
        if (saturation < 0.22 || brightness < 40)
          continue;
        const radians = hueOf(pixel) * Math.PI / 180;
        alongHue += Math.cos(radians) * saturation;
        aroundHue += Math.sin(radians) * saturation;
        saturationSum += saturation;
        counted++;
      }
    }
    if (counted < 8)
      return null;
    let hue = Math.atan2(aroundHue, alongHue) * 180 / Math.PI;
    if (hue < 0)
      hue += 360;
    return { hue, saturation: saturationSum / counted };
  }
  var JERSEY_HUE_TOLERANCE_DEG = 30;
  var TEAM_COLOUR_MIN_SATURATION = 0.2;
  function teamFromColour(sample) {
    const mine = myTeamColour();
    if (!sample || !mine || mine.saturation < TEAM_COLOUR_MIN_SATURATION)
      return null;
    const difference = Math.abs((sample.hue - mine.hue + 540) % 360 - 180);
    return difference <= JERSEY_HUE_TOLERANCE_DEG ? "for" : "against";
  }
  function playerAtJersey(frame, jerseyBox) {
    for (const player of frame.players) {
      const inside = (player.x1 + player.x2) / 2 >= jerseyBox.x1 && (player.x1 + player.x2) / 2 <= jerseyBox.x2 && (player.y1 + player.y2) / 2 >= jerseyBox.y1 && (player.y1 + player.y2) / 2 <= jerseyBox.y2;
      if (inside)
        return player;
    }
    return null;
  }
  function countSkaters(frame) {
    const seen = { for: /* @__PURE__ */ new Set(), against: /* @__PURE__ */ new Set() };
    let mine = 0;
    let opp = 0;
    for (const player of frame.players) {
      if (isNonSkater(player))
        continue;
      const side = player.countTeam ?? null;
      if (side === null)
        continue;
      const jerseyBox = frame.jerseys.find((box) => playerAtJersey(frame, box) === player);
      const key = jerseyBox ? `#${Math.round(jerseyBox.cls)}` : "";
      if (key) {
        if (seen[side].has(key))
          continue;
        seen[side].add(key);
      }
      if (side === "for")
        mine++;
      else
        opp++;
    }
    return {
      mine: Math.min(MAX_SKATERS_PER_TEAM, mine),
      opp: Math.min(MAX_SKATERS_PER_TEAM, opp)
    };
  }
  var puckHistory = [];
  var presence = /* @__PURE__ */ new Map();
  var pendingFaceoff = null;
  function applyRules(frame, timeSec) {
    const events = [];
    const shifts = [];
    let puck = null;
    if (frame.puck.length > 0) {
      const best = frame.puck.reduce((a, b) => b.score > a.score ? b : a);
      puck = {
        x: toRinkX((best.x1 + best.x2) / 2, frame.width),
        y: toRinkY((best.y1 + best.y2) / 2, frame.height)
      };
    }
    const onIce = [];
    const myPlayers = [];
    for (const jerseyBox of frame.jerseys) {
      const jersey = Math.round(jerseyBox.cls);
      const player = playerAtJersey(frame, jerseyBox) ?? jerseyBox;
      const x = toRinkX((player.x1 + player.x2) / 2, frame.width);
      const y = toRinkY(player.y2, frame.height);
      if (rosterNumbers().includes(jersey)) {
        myPlayers.push({ jersey, x, y });
        onIce.push({ jersey, team: "for", x, y });
        continue;
      }
      onIce.push({ jersey: null, team: jerseyBox.team === "for" ? "for" : "against", x, y });
    }
    for (const player of frame.players) {
      const hasJersey = frame.jerseys.some((jerseyBox) => playerAtJersey(frame, jerseyBox) === player);
      if (hasJersey)
        continue;
      onIce.push({
        jersey: null,
        team: player.team === "for" ? "for" : "against",
        x: toRinkX((player.x1 + player.x2) / 2, frame.width),
        y: toRinkY(player.y2, frame.height)
      });
    }
    const nowPresent = new Set(myPlayers.map((p) => p.jersey));
    for (const p of myPlayers) {
      const current = presence.get(p.jersey);
      if (!current) {
        presence.set(p.jersey, { startSec: timeSec, lastSec: timeSec });
        continue;
      }
      if (timeSec - current.lastSec > 4) {
        shifts.push({ jersey: p.jersey, startSec: current.startSec, endSec: current.lastSec });
        presence.set(p.jersey, { startSec: timeSec, lastSec: timeSec });
      } else {
        current.lastSec = timeSec;
      }
    }
    for (const [jersey, current] of Array.from(presence.entries())) {
      if (!nowPresent.has(jersey) && timeSec - current.lastSec > 4) {
        shifts.push({ jersey, startSec: current.startSec, endSec: current.lastSec });
        presence.delete(jersey);
      }
    }
    let nearestJersey = null;
    let nearestTeam = "against";
    if (puck && onIce.length > 0) {
      let bestDist = Infinity;
      for (const p of onIce) {
        const dist = Math.hypot(p.x - puck.x, p.y - puck.y);
        if (dist < bestDist) {
          bestDist = dist;
          nearestJersey = p.jersey;
          nearestTeam = p.team;
        }
      }
    }
    if (puck) {
      puckHistory.push({ timeSec, x: puck.x, y: puck.y });
      while (puckHistory.length > 0 && timeSec - puckHistory[0].timeSec > 8)
        puckHistory.shift();
      if (puckHistory.length >= 2) {
        const previous = puckHistory[puckHistory.length - 2];
        const forward = forwardSign();
        const blue = rink().blueLine;
        const crossed = (line) => (previous.x - line) * (puck.x - line) < 0;
        const defensiveLine = -forward * blue;
        const offensiveLine = forward * blue;
        if (crossed(defensiveLine)) {
          const leaving = (puck.x - previous.x) * forward > 0;
          const team = nearestTeam;
          events.push(
            withGameState({
              timeSec,
              kind: leaving ? "zoneExitFor" : "zoneEntryAgainst",
              team,
              jersey: nearestJersey,
              locationLabel: locationLabelFor(puck.x, puck.y),
              rinkX: puck.x,
              rinkY: puck.y,
              outcome: leaving ? "Zone Exit For" : "Zone Entry Against"
            })
          );
        } else if (crossed(offensiveLine)) {
          const entering = (puck.x - previous.x) * forward > 0;
          const team = nearestTeam;
          events.push(
            withGameState({
              timeSec,
              kind: entering ? "zoneEntryFor" : "zoneExitAgainst",
              team,
              jersey: nearestJersey,
              locationLabel: locationLabelFor(puck.x, puck.y),
              rinkX: puck.x,
              rinkY: puck.y,
              outcome: entering ? "Zone Entry For" : "Zone Exit Against"
            })
          );
        }
        const dt = timeSec - previous.timeSec;
        if (dt > 0) {
          const speed = Math.hypot(puck.x - previous.x, puck.y - previous.y) / dt;
          const netX = forward * (rink().length / 2 - 3);
          const towardNet = (netX - puck.x) * (puck.x - previous.x) > 0;
          if (speed > 12 && towardNet && zoneOf(puck.x) === "OZ") {
            const team = nearestTeam;
            events.push(
              withGameState({
                timeSec,
                kind: "shotAttempt",
                team,
                jersey: nearestJersey,
                locationLabel: locationLabelFor(puck.x, puck.y),
                rinkX: puck.x,
                rinkY: puck.y,
                outcome: "Shot Attempt"
              })
            );
          }
        }
      }
      const sitting = puckHistory.length >= 3 && isStill(puckHistory, timeSec);
      if (sitting && !pendingFaceoff) {
        const dot = frame.dots.length > 0 ? nearestDot(frame.dots, puck.x, puck.y) : null;
        if (dot && Math.hypot(dot.x - puck.x, dot.y - puck.y) < 2.5) {
          const label = nearestFaceoffSpot(dot.x, dot.y).label;
          pendingFaceoff = {
            timeSec,
            x: dot.x,
            y: dot.y,
            label,
            jersey: nearestJersey,
            source: "dots"
          };
        } else {
          const spot = nearestFaceoffSpot(puck.x, puck.y);
          const nearSpot = Math.hypot(spot.x - puck.x, spot.y - puck.y) < 2.5;
          if (nearSpot) {
            pendingFaceoff = {
              timeSec,
              x: spot.x,
              y: spot.y,
              label: spot.label,
              jersey: nearestJersey,
              source: "rink"
            };
          }
        }
      }
    }
    if (pendingFaceoff && timeSec - pendingFaceoff.timeSec >= 2.5) {
      const after = puckHistory.find((p) => p.timeSec >= pendingFaceoff.timeSec + 2.5) ?? puckHistory[puckHistory.length - 1];
      const moved = after ? Math.hypot(after.x - pendingFaceoff.x, after.y - pendingFaceoff.y) : 0;
      let kind = "faceoffContested";
      if (moved > 1.5)
        kind = nearestTeam === "for" ? "faceoffWon" : "faceoffLost";
      events.push(
        withGameState({
          timeSec: pendingFaceoff.timeSec,
          kind,
          team: nearestTeam,
          jersey: nearestJersey,
          locationLabel: pendingFaceoff.label,
          rinkX: pendingFaceoff.x,
          rinkY: pendingFaceoff.y,
          outcome: kind === "faceoffWon" ? "Faceoff Won" : kind === "faceoffLost" ? "Faceoff Lost" : "Faceoff Contested",
          faceoffSource: pendingFaceoff.source
        })
      );
      pendingFaceoff = null;
    }
    emit(events, shifts);
  }
  function isStill(history, timeSec) {
    const recent = history.filter((p) => timeSec - p.timeSec <= 1.5);
    if (recent.length < 3)
      return false;
    const first = recent[0];
    const last = recent[recent.length - 1];
    return Math.hypot(last.x - first.x, last.y - first.y) < 0.8;
  }
  function postBoxes(frame, timeSec) {
    const players = frame.players.map((box) => ({
      x: Math.round(box.x1),
      y: Math.round(box.y1),
      w: Math.round(box.x2 - box.x1),
      h: Math.round(box.y2 - box.y1),
      team: box.team === "for" ? "mine" : box.team === "against" ? "opp" : "unknown",
      score: Math.round(box.score * 100) / 100,
      label: "player"
    }));
    let puck = null;
    if (frame.puck.length > 0) {
      const best = frame.puck.reduce((a, b) => b.score > a.score ? b : a);
      puck = {
        x: Math.round(best.x1),
        y: Math.round(best.y1),
        w: Math.round(best.x2 - best.x1),
        h: Math.round(best.y2 - best.y1),
        score: Math.round(best.score * 100) / 100
      };
    }
    scope.postMessage({
      type: "BOXES",
      timeSec,
      width: frame.width,
      height: frame.height,
      players,
      puck
    });
  }
  async function handleFrame(bitmap, timeSec, paused) {
    if (!ready || mockMode || paused || detecting) {
      bitmap.close();
      return;
    }
    detecting = true;
    try {
      const width = bitmap.width;
      const height = bitmap.height;
      const scratch = new OffscreenCanvas(width, height);
      const context = scratch.getContext("2d");
      if (!context)
        return;
      context.drawImage(bitmap, 0, 0);
      const image = context.getImageData(0, 0, width, height);
      const frame = {
        players: await runModel("players", image),
        puck: await runModel("puck", image),
        jerseys: await runModel("jerseys", image),
        dots: [],
        width,
        height
      };
      for (const box of frame.players) {
        const sample = torsoColour(image, box);
        box.team = teamFromColour(sample);
        box.countTeam = countTeamFromColour(sample);
      }
      for (const jerseyBox of frame.jerseys) {
        const player = playerAtJersey(frame, jerseyBox);
        jerseyBox.team = teamFromColour(torsoColour(image, player ?? jerseyBox));
      }
      const skaters = countSkaters(frame);
      updateTeamCount(skaterCount.mine, skaters.mine, timeSec);
      updateTeamCount(skaterCount.opp, skaters.opp, timeSec);
      reportGameState();
      if (dotsModel) {
        frame.dots = acceptedDots(await runModel(DOTS_MODEL, image), width, height);
        reportDots(frame.dots);
      }
      applyRules(frame, timeSec);
      postBoxes(frame, timeSec);
    } catch (_err) {
    } finally {
      try {
        bitmap.close();
      } catch (_err) {
      }
      detecting = false;
    }
  }
  scope.onmessage = (event) => {
    const message = event.data;
    switch (message.type) {
      case "INIT":
        init(message.payload);
        break;
      case "SETTINGS":
        settings = message.payload;
        reportGameState();
        break;
      case "CHECK_MODELS":
        retryModels().then((reply) => {
          scope.postMessage({ type: "MODELS_CHECKED", ...reply });
        }).catch(() => {
          scope.postMessage({
            type: "MODELS_CHECKED",
            ok: false,
            mockMode,
            note: "",
            dotsModel,
            dotsNote,
            files: [],
            message: "The model files could not be checked just now. Press Retry model files again."
          });
        });
        break;
      case "TICK":
        handleTick(Number(message.timeSec) || 0, message.paused === true);
        break;
      case "FRAME":
        if (message.bitmap) {
          handleFrame(message.bitmap, Number(message.timeSec) || 0, message.paused === true);
        }
        break;
      case "STOP":
        presence.clear();
        puckHistory.length = 0;
        pendingFaceoff = null;
        lastSentDots = [];
        lastDotsSentAt = 0;
        resetSkaterCounts();
        break;
      default:
        break;
    }
  };
})();
