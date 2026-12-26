(() => {
  // background.ts
  var DEFAULT_SETTINGS = {
    defaultDurationSec: 15,
    defaultPreSec: 6,
    defaultPostSec: 6
  };
  var FO_GRAY = "#6B7280";
  var SKILL_GOLD = "#D4A017";
  var ID_CLIP_BLUE = "#1D4ED8";
  var OLD_SKILL_COLOR = "#4F46E5";
  var OLD_ID_CLIP_COLOR = "#C026D3";
  var SCHEMA_VERSION = 4;
  var DEFAULT_TAGS = [
    { id: "tag-fo", name: "FO", color: FO_GRAY, order: 0, preSec: 6, postSec: 6 },
    { id: "tag-bo", name: "BO", color: "#2563EB", order: 1, preSec: 6, postSec: 6 },
    { id: "tag-nzo", name: "NZO", color: "#0284C7", order: 2, preSec: 6, postSec: 6 },
    { id: "tag-rusho", name: "Rush-O", color: "#0D9488", order: 3, preSec: 6, postSec: 6 },
    { id: "tag-fc", name: "FC", color: "#16A34A", order: 4, preSec: 6, postSec: 6 },
    { id: "tag-ozp", name: "OZP", color: "#65A30D", order: 5, preSec: 6, postSec: 6 },
    { id: "tag-nzd", name: "NZD", color: "#D97706", order: 6, preSec: 6, postSec: 6 },
    { id: "tag-rushd", name: "Rush-D", color: "#EA580C", order: 7, preSec: 6, postSec: 6 },
    { id: "tag-dzc", name: "DZC", color: "#DC2626", order: 8, preSec: 6, postSec: 6 },
    { id: "tag-ind", name: "Ind. Clip", color: "#9333EA", order: 9, preSec: 6, postSec: 6 },
    { id: "tag-id", name: "ID Clip", color: ID_CLIP_BLUE, order: 10, preSec: 6, postSec: 6 },
    { id: "tag-skill", name: "Skill", color: SKILL_GOLD, order: 11, preSec: 6, postSec: 6 }
  ];
  var DEFAULT_AUTO_TAGS = [
    { id: "autotag-exit-for", name: "Auto - Zone Exit For", color: "#38BDF8", order: 0, origin: "auto", preSec: 4, postSec: 8 },
    { id: "autotag-entry-for", name: "Auto - Zone Entry For", color: "#22D3EE", order: 1, origin: "auto", preSec: 4, postSec: 8 },
    { id: "autotag-exit-against", name: "Auto - Zone Exit Against", color: "#F472B6", order: 2, origin: "auto", preSec: 4, postSec: 8 },
    { id: "autotag-entry-against", name: "Auto - Zone Entry Against", color: "#FB923C", order: 3, origin: "auto", preSec: 4, postSec: 8 },
    { id: "autotag-shot", name: "Auto - Shot Attempt", color: "#FACC15", order: 4, origin: "auto", preSec: 4, postSec: 8 },
    { id: "autotag-faceoff", name: "Auto - Faceoff", color: "#A78BFA", order: 5, origin: "auto", preSec: 4, postSec: 8 }
  ];
  var DEFAULT_AUTO_TAG_MAP = {
    zoneExitFor: "autotag-exit-for",
    zoneEntryFor: "autotag-entry-for",
    zoneExitAgainst: "autotag-exit-against",
    zoneEntryAgainst: "autotag-entry-against",
    shotAttempt: "autotag-shot",
    faceoffWon: "autotag-faceoff",
    faceoffLost: "autotag-faceoff",
    faceoffContested: "autotag-faceoff"
  };
  var DEFAULT_AUTO_SETTINGS = {
    active: false,
    rinkPreset: "IIHF",
    myTeamColor: "#2563EB",
    oppTeamColor: "",
    strengthOverride: "auto",
    attackDirection: "right",
    periodDirection: { first: "right" },
    trackerPlacement: "page",
    roster: "",
    fps: 8,
    mockMode: true,
    overlay: false,
    tagMap: { ...DEFAULT_AUTO_TAG_MAP },
    autoSend: false
  };
  var EMPTY_RUN = {
    tabId: null,
    active: false,
    status: "stopped",
    statusNote: "",
    mockMode: true,
    rateNote: "",
    dotsModel: false,
    dotsNote: "",
    events: [],
    shifts: []
  };
  function upgradeTags(saved) {
    const tags = saved.map((t) => ({ ...t }));
    let changed = false;
    const hasName = (name) => tags.some((t) => t.name.toLowerCase() === name);
    if (!hasName("fo")) {
      const foDef = DEFAULT_TAGS.find((d) => d.name === "FO");
      const boIndex = tags.findIndex((t) => t.name.toLowerCase() === "bo");
      if (boIndex >= 0) {
        tags.splice(boIndex, 0, { ...foDef });
      } else {
        tags.unshift({ ...foDef });
      }
      changed = true;
    }
    const recolors = [
      { names: ["skill"], oldColor: OLD_SKILL_COLOR, newColor: SKILL_GOLD },
      { names: ["id clip", "id clips"], oldColor: OLD_ID_CLIP_COLOR, newColor: ID_CLIP_BLUE }
    ];
    for (const recolor of recolors) {
      const tag = tags.find((t) => recolor.names.includes(t.name.toLowerCase()));
      if (tag && tag.color.toLowerCase() === recolor.oldColor.toLowerCase()) {
        tag.color = recolor.newColor;
        changed = true;
      }
    }
    if (!changed)
      return saved;
    tags.forEach((t, index) => {
      t.order = index;
    });
    return tags;
  }
  async function getStorageData() {
    const data = await chrome.storage.local.get([
      "tags",
      "settings",
      "games",
      "addressPreferences",
      "schemaVersion",
      "autoTags",
      "autoTagSettings",
      "autoRun",
      "autoRosters",
      "rosterPlayers",
      "rosterSettings",
      "exportHistory",
      "diagnostics"
    ]);
    return data;
  }
  var liveRun = null;
  var liveAutoSettings = null;
  async function setStorageData(patch) {
    if (patch.autoRun)
      liveRun = patch.autoRun;
    if (patch.autoTagSettings)
      liveAutoSettings = patch.autoTagSettings;
    await chrome.storage.local.set(patch);
  }
  var PROBLEM_HISTORY_LIMIT = 5;
  var lastProblem = null;
  var problemHistory = [];
  function problemMessage(err) {
    const text = err instanceof Error ? err.message : String(err ?? "");
    return text.trim() || "The background could not finish that request.";
  }
  async function noteLastProblem(message) {
    const recorded = { message, at: Date.now() };
    lastProblem = recorded;
    problemHistory = [recorded, ...problemHistory].slice(0, PROBLEM_HISTORY_LIMIT);
    try {
      await setStorageData({ diagnostics: recorded });
    } catch (_err) {
    }
    try {
      const stored = await chrome.storage.local.get(["diagnosticsHistory"]);
      const earlier = Array.isArray(stored.diagnosticsHistory) ? stored.diagnosticsHistory : [];
      const history = [recorded, ...earlier].slice(0, PROBLEM_HISTORY_LIMIT);
      problemHistory = history;
      await setStorageData({ diagnosticsHistory: history });
    } catch (_err) {
    }
  }
  async function ensureSeeded() {
    const data = await getStorageData();
    let tags = data.tags;
    let settings = data.settings;
    const games = data.games ?? {};
    let changed = false;
    const schemaVersion = data.schemaVersion ?? 1;
    if (!tags || tags.length === 0) {
      tags = JSON.parse(JSON.stringify(DEFAULT_TAGS));
      changed = true;
    } else if (schemaVersion < SCHEMA_VERSION) {
      const upgraded = upgradeTags(tags);
      if (upgraded !== tags) {
        tags = upgraded;
        changed = true;
      }
    }
    if (!settings) {
      settings = { ...DEFAULT_SETTINGS };
      changed = true;
    }
    let autoTags = data.autoTags;
    if (!autoTags || autoTags.length === 0) {
      autoTags = JSON.parse(JSON.stringify(DEFAULT_AUTO_TAGS));
      changed = true;
    }
    const savedAuto = data.autoTagSettings ?? {};
    const autoSettings = {
      ...DEFAULT_AUTO_SETTINGS,
      ...savedAuto,
      tagMap: { ...DEFAULT_AUTO_TAG_MAP, ...savedAuto.tagMap ?? {} }
    };
    if (!data.autoTagSettings)
      changed = true;
    const run = { ...EMPTY_RUN, ...data.autoRun ?? {} };
    if (!data.autoRun)
      changed = true;
    const rosters = data.autoRosters ?? [];
    if (!data.autoRosters)
      changed = true;
    const players = (data.rosterPlayers ?? []).map((p) => ({
      id: p.id || `player-${Date.now()}`,
      teamName: p.teamName ?? "",
      homeColor: p.homeColor ?? "",
      awayColor: p.awayColor ?? "",
      number: p.number ?? "",
      name: p.name ?? "",
      position: p.position ?? "",
      handedness: p.handedness ?? ""
    }));
    if (!data.rosterSettings)
      changed = true;
    const rosterSettings = { teamName: data.rosterSettings?.teamName ?? "" };
    if (!data.exportHistory)
      changed = true;
    const exportHistory = (data.exportHistory ?? []).map((file) => ({
      id: file.id || `export-${file.exportedAt ?? Date.now()}`,
      fileName: file.fileName ?? "",
      csv: file.csv ?? "",
      exportedAt: file.exportedAt ?? Date.now()
    }));
    if (changed || schemaVersion < SCHEMA_VERSION) {
      await setStorageData({
        tags,
        settings,
        games,
        schemaVersion: SCHEMA_VERSION,
        autoTags,
        autoTagSettings: autoSettings,
        autoRun: run,
        autoRosters: rosters,
        rosterPlayers: players,
        rosterSettings,
        exportHistory
      });
    }
    return { tags, settings, games, autoTags, autoSettings, run, rosters, players, rosterSettings, exportHistory };
  }
  chrome.runtime.onInstalled.addListener(() => {
    ensureSeeded();
  });
  async function broadcastToAllTabs(message) {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, message).catch(() => {
        });
      }
    }
  }
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    Promise.resolve().then(() => handleMessage(message, sender)).then(sendResponse).catch((error) => {
      void noteLastProblem("The background could not answer a request from the review panel.");
      console.warn("Tag - Description: background request problem", error);
      sendResponse({
        ok: false,
        message: "Tracking could not do that just now. Press the button again in a moment."
      });
    });
    return true;
  });
  function isAutoClip(clip, autoTags) {
    if (clip.origin === "auto" || clip.source === "auto")
      return true;
    return autoTags.some((t) => t.id === clip.tagId);
  }
  async function sendToTab(tabId, message) {
    try {
      const reply = await chrome.tabs.sendMessage(tabId, message);
      return reply ?? null;
    } catch (_err) {
      return null;
    }
  }
  async function askPlayerTime(tabId) {
    let reply = await sendToTab(tabId, { type: "GET_PLAYER_TIME" });
    if (!reply || reply.ok !== true) {
      await new Promise((resolve) => setTimeout(resolve, 800));
      reply = await sendToTab(tabId, { type: "GET_PLAYER_TIME" });
    }
    if (!reply || reply.ok !== true)
      return null;
    return {
      currentTime: Number(reply.currentTime) || 0,
      paused: reply.paused === true,
      duration: Number(reply.duration) || 0
    };
  }
  async function askVideoCheck(tabId) {
    let reply;
    try {
      reply = await chrome.tabs.sendMessage(tabId, { type: "CHECK_VIDEO" });
    } catch (_err) {
      reply = void 0;
    }
    if (!reply || reply.ok !== true) {
      return { reachable: false, ready: false, reason: "none", players: [] };
    }
    const reason = reply.reason;
    const players = Array.isArray(reply.players) ? reply.players : [];
    return {
      reachable: true,
      ready: reply.ready === true,
      reason: reason === "none" || reason === "cross_origin" ? reason : "loading",
      players
    };
  }
  async function offscreenIsOpen() {
    try {
      return await chrome.offscreen.hasDocument();
    } catch (_err) {
      return false;
    }
  }
  async function ensureOffscreenDocument() {
    if (await offscreenIsOpen())
      return;
    try {
      await chrome.offscreen.createDocument({
        url: "offscreen.html",
        reasons: [chrome.offscreen.Reason.USER_MEDIA, chrome.offscreen.Reason.WORKERS],
        justification: "Watch the game tab video and run the local tracking worker while the review panel is open."
      });
    } catch (err) {
      if (await offscreenIsOpen())
        return;
      await noteLastProblem("The hidden capture page could not be opened, so the game video could not be watched.");
      throw err;
    }
  }
  async function sendToOffscreen(message) {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const reply = await chrome.runtime.sendMessage(message);
        return reply ?? null;
      } catch (_err) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    return null;
  }
  function broadcastRun(run) {
    chrome.runtime.sendMessage({ type: "AUTO_STATE_UPDATED", payload: { run } }).catch(() => {
    });
  }
  function broadcastResumed(run) {
    chrome.runtime.sendMessage({ type: "AUTO_STATE_UPDATED", payload: { run, resumed: true } }).catch(() => {
    });
  }
  async function endDeadRun(run, autoSettings) {
    const stopped = { ...run, active: false, status: "stopped", statusNote: "" };
    await setStorageData({ autoRun: stopped, autoTagSettings: { ...autoSettings, active: false } });
    broadcastRun(stopped);
    try {
      if (await offscreenIsOpen()) {
        await sendToOffscreen({ type: "AUTO_STOP" });
      }
    } catch (_err) {
    }
  }
  async function clearStaleRun() {
    const data = await getStorageData();
    const savedRun = { ...EMPTY_RUN, ...data.autoRun ?? {} };
    if (savedRun.active && savedRun.tabId !== null) {
      const tab = await chrome.tabs.get(savedRun.tabId).catch(() => null);
      if (!tab) {
        const savedSettings = data.autoTagSettings ?? {};
        const autoSettings = {
          ...DEFAULT_AUTO_SETTINGS,
          ...savedSettings,
          tagMap: { ...DEFAULT_AUTO_TAG_MAP, ...savedSettings.tagMap ?? {} }
        };
        await endDeadRun(savedRun, autoSettings);
      }
    }
  }
  function startPayload(streamId, tabId, settings) {
    return {
      streamId,
      tabId,
      settings,
      runtimeScript: chrome.runtime.getURL("lib/ort.webgpu.min.js"),
      wasmPath: chrome.runtime.getURL("lib/"),
      modelUrls: {
        players: chrome.runtime.getURL("models/players.onnx"),
        puck: chrome.runtime.getURL("models/puck.onnx"),
        rink: chrome.runtime.getURL("models/rink.onnx"),
        jerseys: chrome.runtime.getURL("models/jerseys.onnx"),
        dots: chrome.runtime.getURL("models/new_dots.onnx")
      },
      workerUrl: chrome.runtime.getURL("worker.js")
    };
  }
  async function restartCapture(tabId, settings) {
    let streamId = "";
    try {
      await ensureOffscreenDocument();
      streamId = await new Promise((resolve, reject) => {
        chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
          if (chrome.runtime.lastError || !id) {
            reject(new Error("The tab did not share its video"));
            return;
          }
          resolve(id);
        });
      });
    } catch (_err) {
      return false;
    }
    const started = await sendToOffscreen({ type: "AUTO_START", payload: startPayload(streamId, tabId, settings) });
    return Boolean(started && started.ok);
  }
  async function resumeAfterRestart() {
    const data = await getStorageData();
    const savedRun = { ...EMPTY_RUN, ...data.autoRun ?? {} };
    const savedSettings = data.autoTagSettings ?? {};
    const autoSettings = {
      ...DEFAULT_AUTO_SETTINGS,
      ...savedSettings,
      tagMap: { ...DEFAULT_AUTO_TAG_MAP, ...savedSettings.tagMap ?? {} }
    };
    const docOpen = await offscreenIsOpen();
    if (!savedRun.active || savedRun.tabId === null) {
      if (docOpen) {
        const again = await getStorageData();
        if (!(again.autoRun ?? {}).active) {
          await sendToOffscreen({ type: "AUTO_STOP" });
        }
      }
      return;
    }
    const tab = await chrome.tabs.get(savedRun.tabId).catch(() => null);
    const player = tab ? await askPlayerTime(savedRun.tabId) : null;
    if (!player) {
      await endDeadRun(savedRun, autoSettings);
      return;
    }
    const running = { ...autoSettings, active: true };
    if (docOpen) {
      await sendToOffscreen({ type: "AUTO_SETTINGS", payload: running });
      await sendToOffscreen({ type: "AUTO_OVERLAY", payload: { overlay: running.overlay === true } });
      broadcastResumed(savedRun);
      return;
    }
    if (await restartCapture(savedRun.tabId, running)) {
      broadcastResumed(savedRun);
      return;
    }
    const stopped = {
      ...savedRun,
      active: false,
      status: "stopped",
      statusNote: "Tracking stopped when Chrome restarted the extension \u2014 press Start tracking to carry on."
    };
    await setStorageData({ autoRun: stopped, autoTagSettings: { ...autoSettings, active: false } });
    await noteLastProblem("Tracking could not start watching the game video again after Chrome restarted the extension.");
    broadcastRun(stopped);
  }
  async function sidePanelIsOpen() {
    const runtimeApi = chrome.runtime;
    if (typeof runtimeApi.getContexts !== "function")
      return false;
    try {
      const contexts = await runtimeApi.getContexts({ contextTypes: ["SIDE_PANEL"] });
      const panelUrl = chrome.runtime.getURL("sidepanel.html");
      return contexts.some((context) => (context.documentUrl ?? "").split("?")[0] === panelUrl);
    } catch (_err) {
      return false;
    }
  }
  void resumeAfterRestart();
  chrome.tabs.onRemoved.addListener(() => {
    void clearStaleRun();
  });
  chrome.runtime.onSuspend.addListener(() => {
    const patch = {};
    if (liveRun)
      patch.autoRun = liveRun;
    if (liveAutoSettings)
      patch.autoTagSettings = liveAutoSettings;
    if (lastProblem)
      patch.diagnostics = lastProblem;
    if (problemHistory.length > 0)
      patch.diagnosticsHistory = problemHistory;
    if (!patch.autoRun && !patch.autoTagSettings && !patch.diagnostics && !patch.diagnosticsHistory)
      return;
    chrome.storage.local.set(patch).catch(() => {
    });
  });
  function eventTitle(kind) {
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
  function buildEventDescription(ev) {
    const parts = [ev.kind === "shotAttempt" ? ev.outcome : eventTitle(ev.kind)];
    if (ev.jersey !== null)
      parts.push(`#${ev.jersey}`);
    if (ev.locationLabel)
      parts.push(ev.locationLabel);
    if (ev.gameState)
      parts.push(ev.strength ? `${ev.gameState} (${ev.strength})` : ev.gameState);
    return parts.join(" \u2014 ");
  }
  async function saveEventsForRun(tabId, eventIds) {
    const data = await getStorageData();
    const run = { ...EMPTY_RUN, ...data.autoRun ?? {} };
    const autoTags = data.autoTags ?? [];
    const autoSettings = {
      ...DEFAULT_AUTO_SETTINGS,
      ...data.autoTagSettings ?? {},
      tagMap: { ...DEFAULT_AUTO_TAG_MAP, ...(data.autoTagSettings ?? {}).tagMap ?? {} }
    };
    const settings = data.settings ?? DEFAULT_SETTINGS;
    const drafts = [];
    for (const ev of run.events) {
      if (!eventIds.includes(ev.id) || ev.saved)
        continue;
      const tagId = autoSettings.tagMap[ev.kind];
      const tag = autoTags.find((t) => t.id === tagId);
      if (!tag)
        continue;
      drafts.push({
        eventId: ev.id,
        startSec: ev.timeSec,
        durationSec: settings.defaultDurationSec,
        tagId: tag.id,
        description: buildEventDescription(ev),
        source: "auto",
        origin: "auto",
        rinkX: ev.rinkX,
        rinkY: ev.rinkY,
        locationLabel: ev.locationLabel,
        kind: ev.kind,
        outcome: ev.outcome,
        faceoffSource: ev.faceoffSource
      });
    }
    if (drafts.length === 0) {
      return { ok: true, savedCount: 0, run };
    }
    const reply = await sendToTab(tabId, { type: "ADD_CLIPS", payload: drafts });
    if (!reply || reply.ok !== true) {
      return {
        ok: false,
        message: (reply && typeof reply.message === "string" ? reply.message : "") || "The events did not reach your clip list. Reload the game page, then press Send to clips again.",
        run
      };
    }
    const savedFromPage = new Set(
      Array.isArray(reply.savedEventIds) ? reply.savedEventIds : []
    );
    const next = {
      ...run,
      events: run.events.map((ev) => savedFromPage.has(ev.id) ? { ...ev, saved: true } : ev)
    };
    await setStorageData({ autoRun: next });
    broadcastRun(next);
    const refused = drafts.length - savedFromPage.size;
    return {
      ok: true,
      savedCount: savedFromPage.size,
      message: refused > 0 ? "Some events have no auto tag yet, so they were not sent to your clips." : void 0,
      run: next
    };
  }
  function playerKey(player) {
    const digits = player.number.replace(/[^0-9]/g, "");
    const number = digits ? String(parseInt(digits, 10)) : player.number.trim().toLowerCase();
    return `${player.teamName.trim().toLowerCase()}|${number}`;
  }
  function cleanPlayer(player) {
    return {
      id: player.id ?? "",
      teamName: player.teamName.trim(),
      homeColor: player.homeColor.trim(),
      awayColor: player.awayColor.trim(),
      number: player.number.trim(),
      name: player.name.trim(),
      position: player.position.trim(),
      handedness: player.handedness.trim()
    };
  }
  async function startAutoTagRun(tabId, autoSettings) {
    const player = await askPlayerTime(tabId);
    if (!player) {
      const noPage = {
        ...EMPTY_RUN,
        tabId,
        status: "nopage",
        statusNote: "This panel needs a page with a video. Open your game video, then start tracking.",
        mockMode: autoSettings.mockMode
      };
      await setStorageData({ autoRun: noPage, autoTagSettings: { ...autoSettings, active: false } });
      broadcastRun(noPage);
      return { ok: false, message: noPage.statusNote, run: noPage };
    }
    const nextSettings = { ...autoSettings, active: true };
    const starting = {
      ...EMPTY_RUN,
      tabId,
      active: true,
      status: "starting",
      statusNote: "Getting the video\u2026",
      mockMode: nextSettings.mockMode
    };
    await setStorageData({ autoTagSettings: nextSettings, autoRun: starting });
    broadcastRun(starting);
    let streamId = "";
    try {
      await ensureOffscreenDocument();
      streamId = await new Promise((resolve, reject) => {
        chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
          if (chrome.runtime.lastError || !id) {
            reject(new Error(chrome.runtime.lastError?.message ?? "The tab did not share its video"));
            return;
          }
          resolve(id);
        });
      });
    } catch (_err) {
      const refused = {
        ...starting,
        active: false,
        status: "refused",
        statusNote: "Chrome did not share this tab's video. Allow tab capture when Chrome asks, then start tracking again."
      };
      await setStorageData({ autoRun: refused, autoTagSettings: { ...nextSettings, active: false } });
      await noteLastProblem(refused.statusNote);
      broadcastRun(refused);
      return { ok: false, message: refused.statusNote, run: refused };
    }
    const payload = startPayload(streamId, tabId, nextSettings);
    const started = await sendToOffscreen({ type: "AUTO_START", payload });
    if (!started || !started.ok) {
      const problem = {
        ...starting,
        active: false,
        status: "refused",
        statusNote: "The video did not start being watched. Allow tab capture when Chrome asks, then start tracking again."
      };
      await setStorageData({ autoRun: problem, autoTagSettings: { ...nextSettings, active: false } });
      await noteLastProblem(problem.statusNote);
      broadcastRun(problem);
      return { ok: false, message: problem.statusNote, run: problem };
    }
    return { ok: true, run: starting };
  }
  async function handleMessage(message, _sender) {
    const { tags, settings, games, autoTags, autoSettings, run, rosters, players, rosterSettings, exportHistory } = await ensureSeeded();
    const data = await getStorageData();
    const addressPreferences = data.addressPreferences ?? {};
    if (message.type === "GET_TAGS" && _sender.tab?.id !== void 0 && run.active && run.tabId === _sender.tab.id) {
      await endDeadRun(run, autoSettings);
    }
    switch (message.type) {
      case "GET_TAGS": {
        return { tags, settings };
      }
      case "SAVE_TAGS": {
        const newTags = message.payload.tags;
        const newSettings = message.payload.settings ?? settings;
        const sanitizedTags = newTags.map((t, index) => ({
          id: t.id || `tag-${Date.now()}-${index}`,
          name: t.name.trim() || "Untitled Tag",
          color: t.color || "#2563EB",
          order: index,
          preSec: Math.max(0, Number(t.preSec) || 0),
          postSec: Math.max(0, Number(t.postSec) || 0)
        }));
        const currentTagIds = new Set(sanitizedTags.map((t) => t.id));
        const fallbackTag = sanitizedTags.find((t) => t.name.toLowerCase().includes("ind")) ?? sanitizedTags[0];
        let gamesModified = false;
        if (fallbackTag) {
          for (const gameId of Object.keys(games)) {
            const game = games[gameId];
            for (const clip of game.clips) {
              if (isAutoClip(clip, autoTags))
                continue;
              if (!currentTagIds.has(clip.tagId)) {
                clip.tagId = fallbackTag.id;
                gamesModified = true;
              }
            }
          }
        }
        await setStorageData({
          tags: sanitizedTags,
          settings: newSettings,
          ...gamesModified ? { games } : {}
        });
        broadcastToAllTabs({
          type: "TAGS_UPDATED",
          payload: { tags: sanitizedTags, settings: newSettings }
        });
        return { success: true, tags: sanitizedTags, settings: newSettings };
      }
      case "RESET_DEFAULT_TAGS": {
        const resetTags = JSON.parse(JSON.stringify(DEFAULT_TAGS));
        const defaultIds = new Set(resetTags.map((t) => t.id));
        const fallbackTag = resetTags.find((t) => t.name === "Ind. Clip") ?? resetTags[0];
        let gamesModified = false;
        for (const gameId of Object.keys(games)) {
          for (const clip of games[gameId].clips) {
            if (isAutoClip(clip, autoTags))
              continue;
            if (!defaultIds.has(clip.tagId)) {
              clip.tagId = fallbackTag.id;
              gamesModified = true;
            }
          }
        }
        await setStorageData({
          tags: resetTags,
          ...gamesModified ? { games } : {}
        });
        broadcastToAllTabs({
          type: "TAGS_UPDATED",
          payload: { tags: resetTags, settings }
        });
        return { success: true, tags: resetTags };
      }
      case "RESOLVE_GAME": {
        const fp = message.payload.fingerprint;
        const pageTitle = message.payload.title || "Untitled Game";
        const preferredGameId = addressPreferences[fp.address];
        if (preferredGameId && games[preferredGameId]) {
          return {
            gameId: preferredGameId,
            session: games[preferredGameId],
            candidates: []
          };
        }
        const exactMatches = [];
        const addressMatches = [];
        for (const [gameId, game] of Object.entries(games)) {
          const gFp = game.fingerprint;
          if (fp.providerId && gFp.providerId && fp.providerId === gFp.providerId) {
            exactMatches.push({ gameId, session: game });
            continue;
          }
          if (fp.address === gFp.address) {
            const durationDiff = fp.durationRounded !== null && gFp.durationRounded !== null ? Math.abs(fp.durationRounded - gFp.durationRounded) : 0;
            if (durationDiff <= 2) {
              exactMatches.push({ gameId, session: game });
            } else {
              addressMatches.push({ gameId, session: game });
            }
          }
        }
        if (exactMatches.length === 1) {
          return {
            gameId: exactMatches[0].gameId,
            session: exactMatches[0].session,
            candidates: []
          };
        }
        if (exactMatches.length > 1) {
          return {
            gameId: exactMatches[0].gameId,
            session: exactMatches[0].session,
            candidates: exactMatches.map((m) => ({
              gameId: m.gameId,
              title: m.session.title,
              clipCount: m.session.clips.length,
              duration: m.session.fingerprint.durationRounded
            }))
          };
        }
        if (addressMatches.length > 0) {
          return {
            gameId: `game-${Date.now()}`,
            session: {
              fingerprint: fp,
              title: pageTitle,
              clips: []
            },
            candidates: addressMatches.map((m) => ({
              gameId: m.gameId,
              title: m.session.title,
              clipCount: m.session.clips.length,
              duration: m.session.fingerprint.durationRounded
            }))
          };
        }
        const newGameId = `game-${Date.now()}`;
        const newSession = {
          fingerprint: fp,
          title: pageTitle,
          clips: []
        };
        return {
          gameId: newGameId,
          session: newSession,
          candidates: []
        };
      }
      case "PICK_GAME": {
        const { address, gameId } = message.payload;
        addressPreferences[address] = gameId;
        await setStorageData({ addressPreferences });
        const session = games[gameId] ?? {
          fingerprint: { address, durationRounded: null, providerId: null },
          title: "New Game",
          clips: []
        };
        return { gameId, session };
      }
      case "SAVE_SESSION": {
        const { gameId, session } = message.payload;
        games[gameId] = session;
        await setStorageData({ games });
        broadcastToAllTabs({
          type: "SESSION_UPDATED",
          payload: { gameId, session }
        });
        return { success: true };
      }
      case "GET_ALL_GAMES": {
        return { games };
      }
      case "GET_AUTO_STATE": {
        return {
          autoTags,
          autoSettings,
          run,
          rosters,
          defaultDurationSec: settings.defaultDurationSec,
          rosterSettings,
          exportHistory
        };
      }
      case "RETRY_MODELS": {
        if (!await offscreenIsOpen()) {
          return {
            ok: false,
            message: "Start tracking first, then press Retry model files so the model check can run.",
            run
          };
        }
        const reply = await sendToOffscreen({ type: "AUTO_RETRY_MODELS" });
        if (!reply || reply.ok !== true) {
          return {
            ok: false,
            message: reply && typeof reply.message === "string" && reply.message || "The model files could not be checked just now. Press Retry model files again.",
            run
          };
        }
        const next = {
          ...run,
          mockMode: reply.mockMode === true,
          dotsModel: reply.dotsModel === true,
          dotsNote: typeof reply.dotsNote === "string" ? reply.dotsNote : ""
        };
        await setStorageData({ autoRun: next });
        broadcastRun(next);
        return { ok: true, files: reply.files ?? [], run: next };
      }
      case "GET_PLAYER_TIME_FOR_TAB": {
        const player = await askPlayerTime(message.payload.tabId);
        if (!player) {
          return {
            ok: false,
            message: "This panel needs a page with a video. Open your game video, then start tracking again."
          };
        }
        return { ok: true, ...player };
      }
      case "GET_AUTO_TAGS": {
        return { autoTags };
      }
      case "SET_AUTO_SETTINGS": {
        const next = {
          ...autoSettings,
          ...message.payload,
          tagMap: { ...autoSettings.tagMap, ...message.payload.tagMap ?? {} }
        };
        await setStorageData({ autoTagSettings: next });
        if (!next.active) {
        } else {
          sendToOffscreen({ type: "AUTO_SETTINGS", payload: next });
        }
        if (message.payload.overlay !== void 0) {
          try {
            if (await offscreenIsOpen()) {
              await sendToOffscreen({ type: "AUTO_OVERLAY", payload: { overlay: next.overlay === true } });
            }
          } catch (_err) {
          }
        }
        return { ok: true, autoSettings: next };
      }
      case "CHECK_CAN_START": {
        try {
          const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
          const activeTabId = activeTabs[0]?.id;
          if (activeTabId === void 0) {
            return { ok: false, reason: "need_reload", tabId: null, players: [] };
          }
          let check = await askVideoCheck(activeTabId);
          if (check.reachable && !check.ready && check.reason === "loading") {
            await new Promise((resolve) => setTimeout(resolve, 1e3));
            check = await askVideoCheck(activeTabId);
          }
          if (!check.reachable) {
            return { ok: false, reason: "need_reload", tabId: activeTabId, players: [] };
          }
          if (!check.ready) {
            const reason = check.reason === "cross_origin" ? "need_reload" : check.reason === "loading" ? "loading" : "no_video";
            return { ok: false, reason, tabId: activeTabId, players: check.players };
          }
          if (!(autoSettings.myTeamColor ?? "").trim()) {
            return { ok: false, reason: "no_team_colour", tabId: activeTabId, players: check.players };
          }
          const first = autoSettings.periodDirection?.first;
          if (first !== "left" && first !== "right") {
            return { ok: false, reason: "no_direction", tabId: activeTabId, players: check.players };
          }
          return { ok: true, tabId: activeTabId, players: check.players };
        } catch (err) {
          await noteLastProblem("The check on your game video did not finish.");
          console.warn("Tag - Description: video check problem", err);
          return { ok: false, reason: "need_reload", tabId: null, players: [] };
        }
      }
      case "GET_TRACKER_PLACEMENT": {
        const wantsSideBar = autoSettings.trackerPlacement === "sidepanel";
        const open = wantsSideBar ? await sidePanelIsOpen() : false;
        return { ok: true, placement: open ? "docked" : "floating" };
      }
      case "START_AUTO_TAG": {
        const tabId = message.payload?.tabId ?? _sender.tab?.id;
        if (tabId === void 0) {
          return {
            ok: false,
            message: "Open your game video, then start auto tagging again."
          };
        }
        try {
          return await startAutoTagRun(tabId, autoSettings);
        } catch (err) {
          const failed = {
            ...run,
            active: false,
            status: "refused",
            statusNote: "The video did not start being watched. Open your game video, then press Start tracking again."
          };
          await noteLastProblem(problemMessage(err));
          try {
            await setStorageData({ autoRun: failed, autoTagSettings: { ...autoSettings, active: false } });
            broadcastRun(failed);
          } catch (_err) {
          }
          console.warn("Tag - Description: start tracking problem", err);
          return { ok: false, message: failed.statusNote, run: failed };
        }
      }
      case "STOP_AUTO_TAG": {
        await sendToOffscreen({ type: "AUTO_STOP" });
        const stopped = { ...run, active: false, status: "stopped", statusNote: "" };
        await setStorageData({ autoRun: stopped, autoTagSettings: { ...autoSettings, active: false } });
        broadcastRun(stopped);
        return { ok: true, run: stopped };
      }
      case "AUTO_STATUS": {
        const incoming = message.payload;
        if (incoming.status === "stopped" && incoming.note) {
          await noteLastProblem(incoming.note);
        }
        const next = {
          ...run,
          status: incoming.status,
          statusNote: incoming.note ?? run.statusNote,
          mockMode: incoming.mockMode ?? run.mockMode,
          rateNote: incoming.rateNote ?? run.rateNote,
          dotsModel: incoming.dotsModel ?? run.dotsModel,
          dotsNote: incoming.dotsNote ?? run.dotsNote,
          active: incoming.status === "running" || incoming.status === "starting"
        };
        await setStorageData({ autoRun: next });
        broadcastRun(next);
        return { ok: true, run: next };
      }
      case "AUTO_BOXES_FRAME": {
        if (!run.active || run.tabId === null)
          return { ok: true };
        const payload = message.payload;
        const boxes = {
          tabId: run.tabId,
          timeSec: payload.timeSec,
          width: payload.width,
          height: payload.height,
          players: payload.players ?? [],
          puck: payload.puck ?? null
        };
        chrome.tabs.sendMessage(run.tabId, { type: "AUTO_BOXES", payload: boxes }).catch(() => {
        });
        return { ok: true };
      }
      case "AUTO_GAME_STATE": {
        const incoming = message.payload;
        const next = {
          ...run,
          gameState: incoming.gameState,
          strength: incoming.strength,
          mySkaters: incoming.mySkaters,
          oppSkaters: incoming.oppSkaters
        };
        if (run.gameState === next.gameState && run.strength === next.strength && run.mySkaters === next.mySkaters && run.oppSkaters === next.oppSkaters) {
          return { ok: true, run };
        }
        await setStorageData({ autoRun: next });
        broadcastRun(next);
        return { ok: true, run: next };
      }
      case "AUTO_DOTS": {
        if (!run.active)
          return { ok: true };
        const dots = message.payload.dots ?? [];
        chrome.runtime.sendMessage({ type: "AUTO_DOTS_UPDATED", payload: { dots } }).catch(() => {
        });
        if (run.tabId !== null) {
          chrome.tabs.sendMessage(run.tabId, { type: "AUTO_DOTS_UPDATED", payload: { dots } }).catch(() => {
          });
        }
        return { ok: true };
      }
      case "AUTO_EVENTS": {
        const incoming = message.payload;
        const added = incoming.events.map((ev, index) => ({
          ...ev,
          id: `auto-${Date.now()}-${run.events.length + index}`,
          saved: false
        }));
        const next = {
          ...run,
          events: [...run.events, ...added],
          shifts: [...run.shifts, ...incoming.shifts]
        };
        await setStorageData({ autoRun: next });
        broadcastRun(next);
        if (autoSettings.autoSend && added.length > 0 && next.tabId !== null) {
          await saveEventsForRun(next.tabId, added.map((e) => e.id));
        }
        return { ok: true };
      }
      case "SET_EVENT_OUTCOME": {
        const next = {
          ...run,
          events: run.events.map(
            (ev) => ev.id === message.payload.eventId ? { ...ev, outcome: message.payload.outcome } : ev
          )
        };
        await setStorageData({ autoRun: next });
        broadcastRun(next);
        return { ok: true, run: next };
      }
      case "SAVE_AUTO_EVENT": {
        if (run.tabId === null) {
          return {
            ok: false,
            message: "Open the game video, start tracking, then send this event to your clips.",
            run
          };
        }
        return saveEventsForRun(run.tabId, [message.payload.eventId]);
      }
      case "SAVE_PENDING_EVENTS": {
        const waiting = run.events.filter((ev) => !ev.saved).map((ev) => ev.id);
        if (waiting.length === 0)
          return { ok: true, savedCount: 0, run };
        const tabId = run.tabId ?? message.payload.tabId;
        return saveEventsForRun(tabId, waiting);
      }
      case "SAVE_AUTO_ROSTER": {
        const name = message.payload.name.trim();
        const jerseyNumbers = message.payload.jerseyNumbers.trim();
        if (!name || !jerseyNumbers) {
          return {
            ok: false,
            message: "Type your team name and its jersey numbers to save this roster.",
            rosters
          };
        }
        const existing = rosters.find((r) => r.name.toLowerCase() === name.toLowerCase());
        const nextRosters = existing ? rosters.map((r) => r.id === existing.id ? { ...r, jerseyNumbers } : r) : [...rosters, { id: `roster-${Date.now()}`, name, jerseyNumbers }];
        await setStorageData({ autoRosters: nextRosters });
        return { ok: true, rosters: nextRosters };
      }
      case "DELETE_AUTO_ROSTER": {
        const nextRosters = rosters.filter((r) => r.id !== message.payload.id);
        await setStorageData({ autoRosters: nextRosters });
        return { ok: true, rosters: nextRosters };
      }
      case "GET_ROSTER": {
        return { ok: true, players, rosterSettings };
      }
      case "SET_ROSTER_TEAM_NAME": {
        const next = { ...rosterSettings, teamName: message.payload.teamName };
        await setStorageData({ rosterSettings: next });
        return { ok: true, rosterSettings: next };
      }
      case "GET_EXPORT_HISTORY": {
        return { ok: true, exports: exportHistory };
      }
      case "GET_DIAGNOSTICS": {
        const storedHistory = Array.isArray(data.diagnosticsHistory) ? data.diagnosticsHistory : [];
        const record = data.diagnostics ?? lastProblem ?? null;
        const history = storedHistory.length > 0 ? storedHistory : problemHistory.length > 0 ? problemHistory : record ? [record] : [];
        return { ok: true, diagnostics: record, history };
      }
      case "CLEAR_DIAGNOSTICS": {
        lastProblem = null;
        problemHistory = [];
        await chrome.storage.local.remove(["diagnostics", "diagnosticsHistory"]);
        return { ok: true };
      }
      case "SAVE_EXPORT_HISTORY": {
        const entry = {
          id: `export-${Date.now()}`,
          fileName: message.payload.fileName,
          csv: message.payload.csv,
          exportedAt: Date.now()
        };
        const next = [entry, ...exportHistory].slice(0, 12);
        await setStorageData({ exportHistory: next });
        return { ok: true, exports: next };
      }
      case "ADD_ROSTER_PLAYERS": {
        const incoming = message.payload.players.map(cleanPlayer);
        if (incoming.length === 0) {
          return {
            ok: false,
            message: "No players came through. Each row needs a team name, a player number and a player name.",
            players
          };
        }
        const next = [...players];
        let added = 0;
        let updated = 0;
        for (const player of incoming) {
          const key = playerKey(player);
          const existingIndex = next.findIndex((p) => playerKey(p) === key);
          if (existingIndex >= 0) {
            next[existingIndex] = { ...player, id: next[existingIndex].id };
            updated++;
          } else {
            next.push({ ...player, id: `player-${Date.now()}-${next.length}` });
            added++;
          }
        }
        await setStorageData({ rosterPlayers: next });
        return { ok: true, players: next, added, updated };
      }
      case "DELETE_ROSTER_PLAYER": {
        const next = players.filter((p) => p.id !== message.payload.id);
        await setStorageData({ rosterPlayers: next });
        return { ok: true, players: next };
      }
      default:
        return { error: "Unknown message type" };
    }
  }
})();
