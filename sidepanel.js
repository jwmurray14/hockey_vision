(() => {
  // diagnostics.ts
  var NO_DIAGNOSTICS_TEXT = "No background errors recorded";
  var WAITING_DIAGNOSTICS_TEXT = "Waiting for the background to answer";
  function diagnosticsTimeText(at) {
    const when = new Date(at);
    if (isNaN(when.getTime()))
      return "";
    return when.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }
  function diagnosticsLineText(record, waiting = false) {
    if (waiting)
      return WAITING_DIAGNOSTICS_TEXT;
    if (!record || !record.message)
      return NO_DIAGNOSTICS_TEXT;
    return `Last background error \u2014 ${diagnosticsTimeText(record.at)}: ${record.message}`;
  }

  // sidepanel.ts
  var SHOT_OUTCOMES = ["Shot Attempt", "Shot on Goal", "Shot Blocked", "Shot Missed", "Goal"];
  var TOI_GAP_MERGE_SEC = 4;
  var TOI_MIN_SHIFT_SEC = 5;
  var JUMP_BACK_SEC = 2;
  var startBtn = document.getElementById("start-btn");
  var startReason = document.getElementById("start-reason");
  var playerListLine = document.getElementById("player-list");
  var overlayToggle = document.getElementById("overlay-toggle");
  var dockToggle = document.getElementById("dock-toggle");
  var dockNote = document.getElementById("dock-note");
  var trackerViews = document.getElementById("tracker-views");
  var mockToggle = document.getElementById("mock-toggle");
  var autosendToggle = document.getElementById("autosend-toggle");
  var statusLine = document.getElementById("status-line");
  var statePill = document.getElementById("state-pill");
  var stateRaw = document.getElementById("state-raw");
  var strengthOverrideSelect = document.getElementById("strength-override");
  var timelineFilterRow = document.getElementById("timeline-state-filter");
  var totalsFilterRow = document.getElementById("totals-state-filter");
  var dotsLine = document.getElementById("dots-line");
  var dotsNote = document.getElementById("dots-note");
  var retryModelsBtn = document.getElementById("retry-models-btn");
  var retryNote = document.getElementById("retry-note");
  var settingsPanel = document.getElementById("settings-panel");
  var settingsToggleBtn = document.getElementById("settings-toggle-btn");
  var closePanelBtn = document.getElementById("close-panel-btn");
  var infoRink = document.getElementById("info-rink");
  var infoColour = document.getElementById("info-colour");
  var infoDirection = document.getElementById("info-direction");
  var infoRoster = document.getElementById("info-roster");
  var diagnosticsLine = document.getElementById("diagnostics-line");
  var diagnosticsCopyBtn = document.getElementById("diagnostics-copy-btn");
  var diagnosticsClearBtn = document.getElementById("diagnostics-clear-btn");
  var diagnosticsHistory = document.getElementById("diagnostics-history");
  var reloadExtensionBtn = document.getElementById("reload-extension-btn");
  var timelineTabBtn = document.getElementById("timeline-tab-btn");
  var totalsTabBtn = document.getElementById("totals-tab-btn");
  var timelineTab = document.getElementById("timeline-tab");
  var totalsTab = document.getElementById("totals-tab");
  var rinkSvg = document.getElementById("rink-svg");
  var rinkDesc = document.getElementById("rink-desc");
  var mockStrip = document.getElementById("mock-strip");
  var timelineBody = document.getElementById("timeline-body");
  var timelineEmpty = document.getElementById("timeline-empty");
  var eventCount = document.getElementById("event-count");
  var totalsList = document.getElementById("totals-list");
  var toiBody = document.getElementById("toi-body");
  var toiEmpty = document.getElementById("toi-empty");
  var exportTimelineBtn = document.getElementById("export-timeline-btn");
  var exportTotalsBtn = document.getElementById("export-totals-btn");
  var exportToiBtn = document.getElementById("export-toi-btn");
  var exportTaggedBtn = document.getElementById("export-tagged-btn");
  var exportMessage = document.getElementById("export-message");
  var exportHistoryEl = document.getElementById("export-history");
  var statusBanner = document.getElementById("status-banner");
  var autoTags = [];
  var settings = {
    active: false,
    rinkPreset: "IIHF",
    myTeamColor: "#2563EB",
    oppTeamColor: "",
    strengthOverride: "auto",
    attackDirection: "right",
    roster: "",
    fps: 8,
    mockMode: true,
    tagMap: {},
    autoSend: false
  };
  var run = {
    tabId: null,
    active: false,
    status: "stopped",
    statusNote: "",
    mockMode: true,
    rateNote: "",
    events: [],
    shifts: []
  };
  var rosters = [];
  var players = [];
  var teamName = "";
  var exportedFiles = [];
  var currentTabId = null;
  var selectedEventId = null;
  var busyStarting = false;
  var detectedDots = [];
  var diagnosticsRecord = null;
  var canStartOk = false;
  var canStartReason = "offline";
  var checkingCanStart = false;
  var pendingCanStart = false;
  var videoPlayers = [];
  var pageHasVideo = false;
  var CAN_START_REASONS = {
    no_video: "Open your game video to start tracking",
    loading: "The video is still loading \u2014 press Start tracking again in a moment",
    need_reload: "Reload the game page so the extension can see the video",
    no_team_colour: "Choose your team colour in Settings",
    no_direction: "Pick the attacking direction in the prompt",
    // The background did not answer: the button stays usable and its press says what happened.
    offline: ""
  };
  function formatTime(seconds) {
    if (!isFinite(seconds) || seconds < 0)
      return "0:00";
    const total = Math.floor(seconds);
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
  }
  function formatMillis(seconds) {
    return `${formatTime(seconds)}`;
  }
  function parseRoster(text) {
    return text.split(",").map((part) => parseInt(part.trim(), 10)).filter((n) => Number.isFinite(n) && n > 0);
  }
  function kindTitle(kind) {
    switch (kind) {
      case "zoneExitFor":
        return "Zone Exit For";
      case "zoneEntryFor":
        return "Zone Entry For";
      case "zoneExitAgainst":
        return "Zone Exit Against";
      case "zoneEntryAgainst":
        return "Zone Entry Against";
      case "shotAttempt":
        return "Shot Attempt";
      case "faceoffWon":
        return "Faceoff Won";
      case "faceoffLost":
        return "Faceoff Lost";
      case "faceoffContested":
        return "Faceoff Contested";
    }
  }
  function autoTagFor(kind) {
    const tagId = settings.tagMap[kind];
    return autoTags.find((tag) => tag.id === tagId);
  }
  function teamLabel(team) {
    return team === "for" ? "My Team" : "Opponent";
  }
  function showBanner(message, isProblem = false) {
    statusBanner.textContent = message;
    statusBanner.className = `status-banner ${isProblem ? "error" : "success"}`;
    statusBanner.style.display = "flex";
    setTimeout(() => {
      statusBanner.style.display = "none";
    }, 4e3);
  }
  async function ask(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (_err) {
      return null;
    }
  }
  async function loadState() {
    const reply = await ask({ type: "GET_AUTO_STATE" });
    if (!reply) {
      statusLine.textContent = "The extension is waking up. Close and reopen this panel if nothing appears.";
      statusLine.classList.add("warn");
      return;
    }
    autoTags = reply.autoTags ?? [];
    settings = { ...settings, ...reply.autoSettings, tagMap: reply.autoSettings?.tagMap ?? {} };
    run = reply.run ?? run;
    rosters = reply.rosters ?? [];
    teamName = reply.rosterSettings?.teamName ?? "";
    exportedFiles = reply.exportHistory ?? [];
    const rosterReply = await ask({ type: "GET_ROSTER" });
    players = rosterReply?.players ?? [];
    renderAll();
    renderExportHistory();
  }
  async function updateSettings(patch) {
    settings = { ...settings, ...patch };
    const reply = await ask({
      type: "SET_AUTO_SETTINGS",
      payload: patch
    });
    if (reply && reply.autoSettings) {
      settings = { ...settings, ...reply.autoSettings };
    }
    renderControl();
  }
  function rosterNumbers() {
    const fromPlayers = players.map((player) => parseInt(player.number.replace(/[^0-9]/g, ""), 10)).filter((n) => Number.isFinite(n) && n > 0);
    if (fromPlayers.length > 0)
      return Array.from(new Set(fromPlayers));
    const saved = rosters[0]?.jerseyNumbers ?? settings.roster;
    return parseRoster(saved ?? "");
  }
  function directionText() {
    const first = settings.periodDirection?.first ?? settings.attackDirection;
    return first === "left" ? "Right \u2192 Left" : "Left \u2192 Right";
  }
  function renderInfoLines() {
    mockToggle.checked = settings.mockMode;
    autosendToggle.checked = settings.autoSend;
    infoRink.textContent = `Rink size: ${settings.rinkPreset === "NHL" ? "NHL (200 ft x 85 ft)" : "IIHF (61 m x 30 m)"}`;
    infoColour.textContent = `My team colour: ${(settings.myTeamColor || "#2563EB").toUpperCase()}`;
    infoDirection.textContent = `Attacking in the 1st period: ${directionText()}`;
    const numbers = rosterNumbers();
    const name = teamName.trim();
    if (numbers.length === 0) {
      infoRoster.textContent = "Roster: no jersey numbers saved yet \u2014 add your players in Settings.";
    } else {
      infoRoster.textContent = `Roster: ${name ? `${name} \u2014 ` : ""}${numbers.join(", ")}`;
    }
  }
  function renderDiagnostics(waiting = false) {
    diagnosticsLine.textContent = diagnosticsLineText(diagnosticsRecord, waiting);
    const hasRecord = !waiting && diagnosticsRecord !== null;
    diagnosticsCopyBtn.disabled = !hasRecord;
    diagnosticsClearBtn.disabled = !hasRecord;
  }
  async function loadDiagnostics() {
    const reply = await ask({ type: "GET_DIAGNOSTICS" });
    if (!reply || reply.ok !== true) {
      diagnosticsRecord = null;
      renderDiagnostics(true);
      return;
    }
    diagnosticsRecord = reply.diagnostics ?? null;
    renderDiagnostics();
  }
  async function clearDiagnostics() {
    diagnosticsClearBtn.disabled = true;
    const reply = await ask({ type: "CLEAR_DIAGNOSTICS" });
    if (!reply || reply.ok !== true) {
      renderDiagnostics();
      showBanner("That line did not clear just now. Press Clear again in a moment.", true);
      return;
    }
    diagnosticsRecord = null;
    renderDiagnostics();
  }
  async function copyDiagnostics() {
    if (!diagnosticsRecord)
      return;
    try {
      await navigator.clipboard.writeText(diagnosticsRecord.message);
      showBanner("Copied. You can paste it into a message now.");
    } catch (_err) {
      showBanner("The message was not copied. Select the line and copy it by hand.", true);
    }
  }
  function renderAll() {
    renderControl();
    renderInfoLines();
    renderTimeline();
    renderRink();
    renderTotals();
    renderToi();
  }
  function statusText() {
    if (!pageHasVideo && !run.active) {
      return "This doesn't work on Chrome's own pages. Open your game video in a normal tab, then press Start tracking.";
    }
    if (run.status === "starting")
      return run.statusNote || "Getting the video\u2026";
    if (run.status === "nopage") {
      return run.statusNote || "This panel needs a page with a video. Open your game video, then start tracking.";
    }
    if (run.status === "refused") {
      return run.statusNote || "Chrome did not share this tab's video. Allow tab capture when Chrome asks, then start tracking again.";
    }
    if (run.status === "running") {
      const base = run.mockMode ? "Model files not found \u2014 sample data is being used" : `Local model files loaded. Faceoff dots: ${run.dotsModel === true ? "model" : "rink layout"}.`;
      return run.rateNote ? `${base} ${run.rateNote}` : base;
    }
    if (run.events.length > 0)
      return "Tracking is off. Your last events are still listed below.";
    return "Tracking is off. Press Start tracking to watch the game video.";
  }
  function renderStartReason() {
    const line = canStartOk ? "" : CAN_START_REASONS[canStartReason];
    if (run.active || !pageHasVideo || !line) {
      startReason.hidden = true;
      startReason.textContent = "";
      return;
    }
    startReason.hidden = false;
    startReason.textContent = line;
  }
  function renderPlayerList() {
    if (videoPlayers.length === 0) {
      playerListLine.hidden = true;
      playerListLine.textContent = "";
      return;
    }
    const parts = videoPlayers.map((player) => {
      const size = `${player.width} \xD7 ${player.height}`;
      if (player.picked)
        return `${size} (in use${player.inFrame ? ", inside a frame" : ""})`;
      return player.inFrame ? `${size} (inside a frame)` : size;
    });
    playerListLine.hidden = false;
    playerListLine.textContent = `Video players found: ${parts.join(" \xB7 ")}`;
  }
  async function checkCanStart() {
    if (checkingCanStart) {
      pendingCanStart = true;
      return;
    }
    checkingCanStart = true;
    const reply = await ask({ type: "CHECK_CAN_START" });
    checkingCanStart = false;
    if (!reply) {
      canStartOk = true;
      canStartReason = "offline";
    } else if (reply.ok === true) {
      canStartOk = true;
      canStartReason = "offline";
    } else {
      canStartOk = false;
      canStartReason = reply.reason ?? "no_video";
    }
    videoPlayers = reply?.players ?? [];
    if (reply?.tabId !== void 0 && reply?.tabId !== null)
      currentTabId = reply.tabId;
    renderControl();
    if (pendingCanStart) {
      pendingCanStart = false;
      void checkCanStart();
    }
  }
  function renderControl() {
    if (busyStarting) {
      startBtn.textContent = "Getting the video\u2026";
      startBtn.disabled = true;
    } else {
      startBtn.textContent = run.active ? "Stop tracking" : "Start tracking";
      const waitingOnPlayer = canStartReason === "loading";
      startBtn.disabled = !run.active && (!pageHasVideo || !canStartOk && !waitingOnPlayer);
    }
    renderStartReason();
    renderPlayerList();
    const text = statusText();
    statusLine.textContent = text;
    statusLine.classList.toggle(
      "warn",
      !pageHasVideo && !run.active || run.status !== "running" && run.status !== "stopped"
    );
    const dotsReason = run.dotsNote ?? "";
    dotsLine.hidden = !run.active;
    if (run.dotsModel === true) {
      dotsLine.textContent = "Faceoff dots: model";
    } else if (dotsReason) {
      dotsLine.textContent = "Faceoff dots: rink layout \u2014 file could not be read";
    } else {
      dotsLine.textContent = "Faceoff dots: rink layout";
    }
    dotsNote.hidden = !(run.active && dotsReason.length > 0);
    dotsNote.textContent = dotsReason;
    mockStrip.hidden = !(run.active && run.mockMode);
  }
  function visibleEvents() {
    return run.events.filter((ev) => Boolean(autoTagFor(ev.kind)));
  }
  function renderTimeline() {
    const events = visibleEvents();
    timelineBody.innerHTML = "";
    eventCount.textContent = `${events.length} event${events.length === 1 ? "" : "s"}`;
    timelineEmpty.hidden = events.length > 0;
    for (const ev of events) {
      const tr = document.createElement("tr");
      if (ev.id === selectedEventId)
        tr.className = "selected";
      tr.onclick = () => {
        jumpToEvent(ev);
      };
      const tag = autoTagFor(ev.kind);
      const timeCell = document.createElement("td");
      timeCell.textContent = formatTime(ev.timeSec);
      const eventCell = document.createElement("td");
      const swatch = document.createElement("span");
      swatch.className = "event-swatch";
      swatch.style.backgroundColor = tag ? tag.color : "#64748B";
      eventCell.appendChild(swatch);
      const eventLabel = document.createElement("span");
      eventLabel.textContent = kindTitle(ev.kind);
      eventCell.appendChild(eventLabel);
      if (ev.kind === "shotAttempt") {
        const select = document.createElement("select");
        select.className = "outcome-select";
        select.title = "Set the shot outcome";
        for (const outcome of SHOT_OUTCOMES) {
          const option = document.createElement("option");
          option.value = outcome;
          option.textContent = outcome;
          select.appendChild(option);
        }
        select.value = SHOT_OUTCOMES.includes(ev.outcome) ? ev.outcome : "Shot Attempt";
        select.onchange = () => {
          setOutcome(ev.id, select.value);
        };
        select.onclick = (event) => event.stopPropagation();
        const wrap = document.createElement("div");
        wrap.appendChild(select);
        eventCell.appendChild(wrap);
      }
      const teamCell = document.createElement("td");
      teamCell.textContent = teamLabel(ev.team);
      const jerseyCell = document.createElement("td");
      jerseyCell.textContent = ev.jersey === null ? "\u2014" : String(ev.jersey);
      const locationCell = document.createElement("td");
      if (ev.faceoffSource === "dots") {
        const dot = document.createElement("span");
        dot.className = "faceoff-dot";
        dot.title = "Snapped to a faceoff dot the model found on the ice";
        locationCell.appendChild(dot);
      }
      locationCell.appendChild(document.createTextNode(ev.locationLabel || "\u2014"));
      const xCell = document.createElement("td");
      xCell.textContent = ev.rinkX.toFixed(1);
      const yCell = document.createElement("td");
      yCell.textContent = ev.rinkY.toFixed(1);
      const sendCell = document.createElement("td");
      const sendBtn = document.createElement("button");
      sendBtn.className = "btn-send";
      sendBtn.textContent = ev.saved ? "Sent" : "Send to clips";
      sendBtn.disabled = ev.saved;
      sendBtn.title = ev.saved ? "Already in your clips" : "Add this event to your auto tags playlist";
      sendBtn.onclick = (event) => {
        event.stopPropagation();
        sendEventToClips(ev.id);
      };
      sendCell.appendChild(sendBtn);
      tr.appendChild(timeCell);
      tr.appendChild(eventCell);
      tr.appendChild(teamCell);
      tr.appendChild(jerseyCell);
      tr.appendChild(locationCell);
      tr.appendChild(xCell);
      tr.appendChild(yCell);
      tr.appendChild(sendCell);
      timelineBody.appendChild(tr);
    }
  }
  function renderRink() {
    rinkSvg.innerHTML = "";
    const preset = settings.rinkPreset === "NHL" ? { length: 60.96, width: 25.91, blue: 7.62 } : { length: 61, width: 30, blue: 8.83 };
    const halfL = preset.length / 2;
    const halfW = preset.width / 2;
    rinkSvg.setAttribute("viewBox", `${-halfL - 2} ${-halfW - 2} ${preset.length + 4} ${preset.width + 4}`);
    const ns = "http://www.w3.org/2000/svg";
    const add = (name, attrs) => {
      const el = document.createElementNS(ns, name);
      for (const [key, value] of Object.entries(attrs)) {
        el.setAttribute(key, String(value));
      }
      rinkSvg.appendChild(el);
      return el;
    };
    add("rect", {
      x: -halfL,
      y: -halfW,
      width: preset.length,
      height: preset.width,
      rx: halfW * 0.35,
      ry: halfW * 0.35,
      class: "rink-board"
    });
    add("line", { x1: 0, y1: -halfW, x2: 0, y2: halfW, class: "rink-line red" });
    add("line", { x1: -preset.blue, y1: -halfW, x2: -preset.blue, y2: halfW, class: "rink-line blue" });
    add("line", { x1: preset.blue, y1: -halfW, x2: preset.blue, y2: halfW, class: "rink-line blue" });
    add("circle", { cx: 0, cy: 0, r: 4.5, class: "rink-circle" });
    add("circle", { cx: 0, cy: 0, r: 0.4, class: "rink-dot" });
    for (const dot of detectedDots) {
      add("circle", { cx: dot.x, cy: -dot.y, r: 0.7, class: "model-dot" });
    }
    const events = visibleEvents();
    rinkDesc.textContent = events.length > 0 ? "Where the events happened on the ice. Choose a row to highlight its mark." : "No events yet. Press Start tracking to see where events happen.";
    for (const ev of events) {
      const tag = autoTagFor(ev.kind);
      const marker = document.createElementNS(ns, "circle");
      marker.setAttribute("cx", String(ev.rinkX));
      marker.setAttribute("cy", String(-ev.rinkY));
      marker.setAttribute("r", ev.id === selectedEventId ? "1.1" : "0.8");
      marker.setAttribute("class", `event-marker${ev.id === selectedEventId ? " selected" : ""}`);
      marker.setAttribute("fill", tag ? tag.color : "#64748B");
      const title = document.createElementNS(ns, "title");
      title.textContent = `${formatTime(ev.timeSec)} ${kindTitle(ev.kind)}${ev.locationLabel ? ` \u2014 ${ev.locationLabel}` : ""}`;
      marker.appendChild(title);
      marker.addEventListener("click", () => {
        jumpToEvent(ev);
      });
      rinkSvg.appendChild(marker);
    }
  }
  function countKind(kind) {
    return run.events.filter((ev) => ev.kind === kind).length;
  }
  function countShots(team, outcome) {
    return run.events.filter(
      (ev) => ev.kind === "shotAttempt" && ev.team === team && ev.outcome === outcome
    ).length;
  }
  function renderTotals() {
    totalsList.innerHTML = "";
    const addGroup = (title) => {
      const group = document.createElement("div");
      group.className = "totals-group";
      group.textContent = title;
      totalsList.appendChild(group);
    };
    const addRow = (label, value) => {
      const row = document.createElement("div");
      row.className = "total-row";
      const labelEl = document.createElement("span");
      labelEl.textContent = label;
      const valueEl = document.createElement("span");
      valueEl.className = "total-value";
      valueEl.textContent = String(value);
      row.appendChild(labelEl);
      row.appendChild(valueEl);
      totalsList.appendChild(row);
    };
    addGroup("Zone Exits");
    addRow("Zone Exits For", countKind("zoneExitFor"));
    addRow("Zone Exits Against", countKind("zoneExitAgainst"));
    addGroup("Zone Entries");
    addRow("Zone Entries For", countKind("zoneEntryFor"));
    addRow("Zone Entries Against", countKind("zoneEntryAgainst"));
    addGroup("Shot Attempts");
    for (const outcome of SHOT_OUTCOMES) {
      addRow(`Shot Attempts For \u2014 ${outcome}`, countShots("for", outcome));
      addRow(`Shot Attempts Against \u2014 ${outcome}`, countShots("against", outcome));
    }
    addGroup("Faceoffs");
    addRow("Faceoffs Won", countKind("faceoffWon"));
    addRow("Faceoffs Lost", countKind("faceoffLost"));
    addRow("Faceoffs Contested", countKind("faceoffContested"));
    const hasEvents = run.events.length > 0;
    exportTimelineBtn.disabled = false;
    exportTotalsBtn.disabled = !hasEvents;
    exportToiBtn.disabled = false;
    exportTaggedBtn.disabled = false;
  }
  function computeToi() {
    const numbers = rosterNumbers();
    const rows = [];
    for (const jersey of numbers) {
      const raw = run.shifts.filter((s) => s.jersey === jersey).sort((a, b) => a.startSec - b.startSec);
      const merged = [];
      for (const shift of raw) {
        const last = merged[merged.length - 1];
        if (last && shift.startSec - last.endSec <= TOI_GAP_MERGE_SEC) {
          last.endSec = Math.max(last.endSec, shift.endSec);
        } else {
          merged.push({ startSec: shift.startSec, endSec: shift.endSec });
        }
      }
      const kept = merged.filter((m) => m.endSec - m.startSec >= TOI_MIN_SHIFT_SEC);
      const total = kept.reduce((sum, m) => sum + (m.endSec - m.startSec), 0);
      rows.push({
        jersey,
        shifts: kept.length,
        totalSec: total,
        avgSec: kept.length > 0 ? total / kept.length : 0
      });
    }
    return rows;
  }
  function renderToi() {
    const rows = computeToi();
    toiBody.innerHTML = "";
    toiEmpty.hidden = rows.length > 0;
    if (rows.length === 0) {
      toiEmpty.textContent = "No jersey numbers saved yet \u2014 add your players in Settings to see ice time here.";
      return;
    }
    for (const row of rows) {
      const tr = document.createElement("tr");
      const cells = [
        String(row.jersey),
        String(row.shifts),
        formatMillis(row.totalSec),
        row.avgSec > 0 ? row.avgSec.toFixed(1) : "0.0"
      ];
      for (const value of cells) {
        const td = document.createElement("td");
        td.textContent = value;
        tr.appendChild(td);
      }
      toiBody.appendChild(tr);
    }
  }
  function modelFilesLine(files) {
    if (files.length === 0)
      return "";
    const parts = files.map((file) => `${file.file} ${file.found ? "found" : "not found"}`);
    return `Model files: ${parts.join(" \xB7 ")}.`;
  }
  async function retryModelFiles() {
    retryModelsBtn.disabled = true;
    retryNote.hidden = false;
    retryNote.textContent = "Checking model files\u2026";
    const reply = await ask({
      type: "RETRY_MODELS"
    });
    retryModelsBtn.disabled = false;
    if (!reply || reply.ok !== true) {
      retryNote.textContent = reply?.message || "The model files could not be checked just now. Press Retry model files again.";
      return;
    }
    if (reply.run)
      run = reply.run;
    retryNote.textContent = modelFilesLine(reply.files ?? []);
    renderControl();
  }
  async function startTracking() {
    if (currentTabId === null) {
      showBanner("Open your game video in this window, then start tracking again.", true);
      return;
    }
    busyStarting = true;
    renderControl();
    const reply = await ask({
      type: "START_AUTO_TAG",
      payload: { tabId: currentTabId }
    });
    busyStarting = false;
    if (!reply || reply.ok !== true) {
      if (reply?.run)
        run = reply.run;
      renderControl();
      showBanner(
        reply?.message || "The video did not start being watched. Open your game video, then start tracking again.",
        true
      );
      return;
    }
    if (reply.run)
      run = reply.run;
    renderControl();
  }
  async function stopTracking() {
    if (currentTabId === null) {
      showBanner("Open your game video in this window, then stop tracking again.", true);
      return;
    }
    const pending = await ask({
      type: "SAVE_PENDING_EVENTS",
      payload: { tabId: currentTabId }
    });
    await ask({ type: "STOP_AUTO_TAG" });
    if (pending && pending.savedCount && pending.savedCount > 0) {
      showBanner(`Saved ${pending.savedCount} more event${pending.savedCount === 1 ? "" : "s"} to your clips.`);
    } else if (pending && pending.ok === false && pending.message) {
      showBanner(pending.message, true);
    }
  }
  async function jumpToEvent(ev) {
    selectedEventId = ev.id;
    renderTimeline();
    renderRink();
    if (currentTabId === null) {
      showBanner("Open the game video in this window, then click the row again.", true);
      return;
    }
    try {
      const reply = await chrome.tabs.sendMessage(currentTabId, {
        type: "JUMP_TO",
        payload: { timeSec: Math.max(0, ev.timeSec - JUMP_BACK_SEC) }
      });
      if (reply && reply.ok === false) {
        showBanner(reply.message || "The video could not be moved to that moment.", true);
      }
    } catch (_err) {
      showBanner("Open the game video in this window, then click the row again.", true);
    }
  }
  async function setOutcome(eventId, outcome) {
    const reply = await ask({
      type: "SET_EVENT_OUTCOME",
      payload: { eventId, outcome }
    });
    if (!reply || reply.ok !== true) {
      showBanner("The shot outcome did not save. Choose it again.", true);
      return;
    }
    if (reply.run)
      run = reply.run;
    renderTimeline();
    renderTotals();
    renderRink();
  }
  async function sendEventToClips(eventId) {
    const reply = await ask({
      type: "SAVE_AUTO_EVENT",
      payload: { eventId }
    });
    if (reply?.run)
      run = reply.run;
    renderAll();
    if (!reply || reply.ok !== true) {
      showBanner(reply?.message || "The event did not reach your clips. Reload the game page and try again.", true);
      return;
    }
    if (reply.message) {
      showBanner(reply.message, true);
      return;
    }
    showBanner("Added the event to your auto clips.");
  }
  function csvValue(value) {
    if (/[",\r\n]/.test(value))
      return `"${value.replace(/"/g, '""')}"`;
    return value;
  }
  function toCsv(rows) {
    return `${rows.map((row) => row.map(csvValue).join(",")).join("\r\n")}\r
`;
  }
  function downloadCsv(fileName, csv) {
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4e3);
  }
  function saveCsv(fileName, rows) {
    try {
      downloadCsv(fileName, toCsv(rows));
      exportMessage.textContent = `Saved ${fileName} to your downloads.`;
    } catch (_err) {
      exportMessage.textContent = `Could not save ${fileName}. Press the button again to try once more.`;
    }
  }
  async function fetchManualClips() {
    const missing = "Open the game video in this window to include the clips you tagged by hand.";
    const tabId = run.tabId ?? currentTabId;
    if (tabId === null)
      return { clips: [], note: missing };
    try {
      const reply = await chrome.tabs.sendMessage(tabId, { type: "GET_MANUAL_CLIPS" });
      if (!reply || reply.ok !== true) {
        return { clips: [], note: reply?.message || missing };
      }
      return { clips: reply.clips ?? [], note: "" };
    } catch (_err) {
      return { clips: [], note: missing };
    }
  }
  function noteMissingManual(note) {
    if (!note)
      return;
    exportMessage.textContent = `${exportMessage.textContent} ${note}`;
  }
  function faceoffSourceLabel(ev) {
    if (ev.faceoffSource === "dots")
      return "Dots model";
    if (ev.faceoffSource === "rink")
      return "Rink layout";
    return "";
  }
  function eventRows(manualClips) {
    const rows = [
      ["Time", "Event", "Team", "Jersey #", "Location", "X", "Y", "Faceoff Source", "Source"]
    ];
    const entries = [];
    for (const ev of visibleEvents()) {
      entries.push({
        timeSec: ev.timeSec,
        row: [
          formatTime(ev.timeSec),
          ev.kind === "shotAttempt" ? ev.outcome : kindTitle(ev.kind),
          teamLabel(ev.team),
          ev.jersey === null ? "" : String(ev.jersey),
          ev.locationLabel,
          ev.rinkX.toFixed(1),
          ev.rinkY.toFixed(1),
          faceoffSourceLabel(ev),
          "Auto"
        ]
      });
    }
    for (const clip of manualClips) {
      entries.push({
        timeSec: clip.startSec,
        row: [
          formatTime(clip.startSec),
          `${clip.tagName} \u2014 ${clip.description}`,
          "",
          "",
          "",
          "",
          "",
          "",
          "Manual"
        ]
      });
    }
    entries.sort((a, b) => a.timeSec - b.timeSec);
    for (const entry of entries)
      rows.push(entry.row);
    return rows;
  }
  var NO_EVENTS_LINE = "There are no tagged events to export yet. Start tracking or tag a moment, then press the export button again.";
  async function exportTimeline() {
    const manual = await fetchManualClips();
    if (visibleEvents().length === 0 && manual.clips.length === 0) {
      exportMessage.textContent = manual.note || NO_EVENTS_LINE;
      return;
    }
    saveCsv("game_event_timeline.csv", eventRows(manual.clips));
    noteMissingManual(manual.note);
  }
  var FILE_NAME_BAD_CHARS = /[\\/:*?"<>|]/g;
  function exportDateStamp(date) {
    const month = date.getMonth() + 1;
    const day = date.getDate();
    return `${month < 10 ? "0" : ""}${month}-${day < 10 ? "0" : ""}${day}-${date.getFullYear()}`;
  }
  function taggedFileName() {
    const start = teamName.replace(FILE_NAME_BAD_CHARS, "").trim() || "Team";
    return `${start} - ${exportDateStamp(/* @__PURE__ */ new Date())}.csv`;
  }
  async function exportTaggedEvents() {
    const manual = await fetchManualClips();
    if (visibleEvents().length === 0 && manual.clips.length === 0) {
      exportMessage.textContent = manual.note || NO_EVENTS_LINE;
      return;
    }
    const csv = toCsv(eventRows(manual.clips));
    const fileName = taggedFileName();
    try {
      downloadCsv(fileName, csv);
      exportMessage.textContent = `Saved ${fileName} to your downloads.`;
    } catch (_err) {
      exportMessage.textContent = `Could not save ${fileName}. Press the button again to try once more.`;
      return;
    }
    noteMissingManual(manual.note);
    rememberExport(fileName, csv);
  }
  async function rememberExport(fileName, csv) {
    const reply = await ask({
      type: "SAVE_EXPORT_HISTORY",
      payload: { fileName, csv }
    });
    if (reply?.exports) {
      exportedFiles = reply.exports;
      renderExportHistory();
    }
  }
  function renderExportHistory() {
    exportHistoryEl.innerHTML = "";
    if (exportedFiles.length === 0) {
      exportHistoryEl.hidden = true;
      return;
    }
    exportHistoryEl.hidden = false;
    const title = document.createElement("div");
    title.className = "export-history-title";
    title.textContent = "Files you have exported";
    exportHistoryEl.appendChild(title);
    for (const file of exportedFiles) {
      const row = document.createElement("div");
      row.className = "export-history-row";
      const name = document.createElement("span");
      name.className = "export-history-name";
      name.textContent = file.fileName;
      const againBtn = document.createElement("button");
      againBtn.className = "btn btn-subtle btn-sm";
      againBtn.textContent = "Download again";
      againBtn.title = `Save ${file.fileName} to your downloads again`;
      againBtn.onclick = () => {
        try {
          downloadCsv(file.fileName, file.csv);
          exportMessage.textContent = `Saved ${file.fileName} to your downloads.`;
        } catch (_err) {
          exportMessage.textContent = `Could not save ${file.fileName}. Press Download again to try once more.`;
        }
      };
      row.appendChild(name);
      row.appendChild(againBtn);
      exportHistoryEl.appendChild(row);
    }
  }
  function exportTotals() {
    const rows = [["Category", "Value"]];
    rows.push(["Zone Exits For", String(countKind("zoneExitFor"))]);
    rows.push(["Zone Exits Against", String(countKind("zoneExitAgainst"))]);
    rows.push(["Zone Entries For", String(countKind("zoneEntryFor"))]);
    rows.push(["Zone Entries Against", String(countKind("zoneEntryAgainst"))]);
    for (const outcome of SHOT_OUTCOMES) {
      rows.push([`Shot Attempts For \u2014 ${outcome}`, String(countShots("for", outcome))]);
      rows.push([`Shot Attempts Against \u2014 ${outcome}`, String(countShots("against", outcome))]);
    }
    rows.push(["Faceoffs Won", String(countKind("faceoffWon"))]);
    rows.push(["Faceoffs Lost", String(countKind("faceoffLost"))]);
    rows.push(["Faceoffs Contested", String(countKind("faceoffContested"))]);
    saveCsv("game_totals_summary.csv", rows);
  }
  function exportToi() {
    const rows = [["Jersey #", "Shifts", "TOI (MM:SS)", "Avg Shift (s)"]];
    for (const row of computeToi()) {
      rows.push([
        String(row.jersey),
        String(row.shifts),
        formatMillis(row.totalSec),
        row.avgSec > 0 ? row.avgSec.toFixed(1) : "0.0"
      ]);
    }
    saveCsv("my_team_toi_shifts.csv", rows);
  }
  startBtn.onclick = () => {
    if (run.active) {
      stopTracking();
    } else {
      startTracking();
    }
  };
  mockToggle.onchange = () => {
    updateSettings({ mockMode: mockToggle.checked });
  };
  autosendToggle.onchange = () => {
    updateSettings({ autoSend: autosendToggle.checked });
  };
  timelineTabBtn.onclick = () => {
    timelineTabBtn.classList.add("active");
    totalsTabBtn.classList.remove("active");
    timelineTab.hidden = false;
    totalsTab.hidden = true;
  };
  totalsTabBtn.onclick = () => {
    totalsTabBtn.classList.add("active");
    timelineTabBtn.classList.remove("active");
    totalsTab.hidden = false;
    timelineTab.hidden = true;
    renderToi();
    renderTotals();
  };
  settingsToggleBtn.onclick = () => {
    settingsPanel.hidden = !settingsPanel.hidden;
    settingsToggleBtn.title = settingsPanel.hidden ? "Show the tracking settings" : "Hide the tracking settings";
  };
  async function closeSidePanel() {
    const sidePanelApi = chrome.sidePanel;
    if (typeof sidePanelApi.close === "function") {
      try {
        const win = await chrome.windows.getCurrent();
        await sidePanelApi.close({ windowId: win.id });
        return;
      } catch (_err) {
      }
    }
    window.close();
    setTimeout(() => {
      if (document.visibilityState === "visible") {
        showBanner("Close this panel with the X at the top of Chrome's side bar.", true);
      }
    }, 400);
  }
  closePanelBtn.onclick = () => {
    closeSidePanel();
  };
  exportTimelineBtn.onclick = exportTimeline;
  exportTotalsBtn.onclick = exportTotals;
  exportToiBtn.onclick = exportToi;
  exportTaggedBtn.onclick = exportTaggedEvents;
  retryModelsBtn.onclick = () => {
    retryModelFiles();
  };
  diagnosticsClearBtn.onclick = () => {
    clearDiagnostics();
  };
  diagnosticsCopyBtn.onclick = () => {
    copyDiagnostics();
  };
  chrome.storage.onChanged.addListener((changes) => {
    if (!changes.diagnostics)
      return;
    diagnosticsRecord = changes.diagnostics.newValue ?? null;
    renderDiagnostics();
  });
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === "AUTO_STATE_UPDATED") {
      run = message.payload.run;
      if (!run.active)
        detectedDots = [];
      renderAll();
    }
    if (message.type === "AUTO_DOTS_UPDATED") {
      detectedDots = message.payload.dots ?? [];
      renderRink();
    }
    return void 0;
  });
  async function readActiveTab() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    currentTabId = tab?.id ?? null;
    pageHasVideo = /^https?:\/\//i.test(tab?.url ?? "");
  }
  async function recheckCurrentTab() {
    await readActiveTab();
    renderAll();
    await checkCanStart();
  }
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (tabId === currentTabId && info.status === "complete") {
      void recheckCurrentTab();
    }
  });
  chrome.tabs.onActivated.addListener(() => {
    void recheckCurrentTab();
  });
  async function boot() {
    await readActiveTab();
    await loadState();
    await loadDiagnostics();
    await checkCanStart();
  }
  boot();
})();
