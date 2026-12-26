import {
  Tag,
  Settings,
  GameSession,
  GameFingerprint,
  StorageData,
  MessageEnvelope,
  AutoTag,
  AutoTagSettings,
  AutoBoxes,
  AutoStartPayload,
  AutoEvent,
  AutoEventKind,
  AutoRunState,
  Clip,
  ClipDraft,
  SavedRoster,
  ShiftInterval,
  WorkerEvent,
  RosterPlayer,
  RosterSettings,
  ExportedFile,
  Diagnostics,
  VideoPlayerInfo
} from './types';

/** Why the panel's Start tracking cannot go just yet, as the panel's own line names it. */
type CanStartReason = 'no_video' | 'loading' | 'need_reload' | 'no_team_colour' | 'no_direction';

export const DEFAULT_SETTINGS: Settings = {
  defaultDurationSec: 15,
  defaultPreSec: 6,
  defaultPostSec: 6
};

const FO_GRAY = '#6B7280';
const SKILL_GOLD = '#D4A017';
const ID_CLIP_BLUE = '#1D4ED8';

// Colours that Skill and ID Clip had in earlier copies, so an upgrade only touches untouched tags.
const OLD_SKILL_COLOR = '#4F46E5';
const OLD_ID_CLIP_COLOR = '#C026D3';

const SCHEMA_VERSION = 4;

export const DEFAULT_TAGS: Tag[] = [
  { id: 'tag-fo', name: 'FO', color: FO_GRAY, order: 0, preSec: 6, postSec: 6 },
  { id: 'tag-bo', name: 'BO', color: '#2563EB', order: 1, preSec: 6, postSec: 6 },
  { id: 'tag-nzo', name: 'NZO', color: '#0284C7', order: 2, preSec: 6, postSec: 6 },
  { id: 'tag-rusho', name: 'Rush-O', color: '#0D9488', order: 3, preSec: 6, postSec: 6 },
  { id: 'tag-fc', name: 'FC', color: '#16A34A', order: 4, preSec: 6, postSec: 6 },
  { id: 'tag-ozp', name: 'OZP', color: '#65A30D', order: 5, preSec: 6, postSec: 6 },
  { id: 'tag-nzd', name: 'NZD', color: '#D97706', order: 6, preSec: 6, postSec: 6 },
  { id: 'tag-rushd', name: 'Rush-D', color: '#EA580C', order: 7, preSec: 6, postSec: 6 },
  { id: 'tag-dzc', name: 'DZC', color: '#DC2626', order: 8, preSec: 6, postSec: 6 },
  { id: 'tag-ind', name: 'Ind. Clip', color: '#9333EA', order: 9, preSec: 6, postSec: 6 },
  { id: 'tag-id', name: 'ID Clip', color: ID_CLIP_BLUE, order: 10, preSec: 6, postSec: 6 },
  { id: 'tag-skill', name: 'Skill', color: SKILL_GOLD, order: 11, preSec: 6, postSec: 6 }
];

// ---------- Auto tagging: its own tag list, kept apart from the manual one ----------

/**
 * Auto tags are made once, on first use, from this fixed list. None of these names
 * matches a manual tag: a shot is never filed under Skill and a faceoff never under FO.
 */
export const DEFAULT_AUTO_TAGS: AutoTag[] = [
  { id: 'autotag-exit-for', name: 'Auto - Zone Exit For', color: '#38BDF8', order: 0, origin: 'auto', preSec: 4, postSec: 8 },
  { id: 'autotag-entry-for', name: 'Auto - Zone Entry For', color: '#22D3EE', order: 1, origin: 'auto', preSec: 4, postSec: 8 },
  { id: 'autotag-exit-against', name: 'Auto - Zone Exit Against', color: '#F472B6', order: 2, origin: 'auto', preSec: 4, postSec: 8 },
  { id: 'autotag-entry-against', name: 'Auto - Zone Entry Against', color: '#FB923C', order: 3, origin: 'auto', preSec: 4, postSec: 8 },
  { id: 'autotag-shot', name: 'Auto - Shot Attempt', color: '#FACC15', order: 4, origin: 'auto', preSec: 4, postSec: 8 },
  { id: 'autotag-faceoff', name: 'Auto - Faceoff', color: '#A78BFA', order: 5, origin: 'auto', preSec: 4, postSec: 8 }
];

/** Which auto tag each kind of event is filed under, until the coach chooses another. */
export const DEFAULT_AUTO_TAG_MAP: Record<string, string> = {
  zoneExitFor: 'autotag-exit-for',
  zoneEntryFor: 'autotag-entry-for',
  zoneExitAgainst: 'autotag-exit-against',
  zoneEntryAgainst: 'autotag-entry-against',
  shotAttempt: 'autotag-shot',
  faceoffWon: 'autotag-faceoff',
  faceoffLost: 'autotag-faceoff',
  faceoffContested: 'autotag-faceoff'
};

export const DEFAULT_AUTO_SETTINGS: AutoTagSettings = {
  active: false,
  rinkPreset: 'IIHF',
  myTeamColor: '#2563EB',
  oppTeamColor: '',
  strengthOverride: 'auto',
  attackDirection: 'right',
  periodDirection: { first: 'right' },
  trackerPlacement: 'page',
  roster: '',
  fps: 8,
  mockMode: true,
  overlay: false,
  tagMap: { ...DEFAULT_AUTO_TAG_MAP },
  autoSend: false
};

const EMPTY_RUN: AutoRunState = {
  tabId: null,
  active: false,
  status: 'stopped',
  statusNote: '',
  mockMode: true,
  rateNote: '',
  dotsModel: false,
  dotsNote: '',
  events: [],
  shifts: []
};

/**
 * Brings tags saved by an earlier copy up to date: adds Faceoffs in front of BO,
 * and gives Skill its gold and ID Clip its blue unless you had already picked your own colour.
 */
function upgradeTags(saved: Tag[]): Tag[] {
  const tags: Tag[] = saved.map((t) => ({ ...t }));
  let changed = false;

  const hasName = (name: string) => tags.some((t) => t.name.toLowerCase() === name);

  if (!hasName('fo')) {
    const foDef = DEFAULT_TAGS.find((d) => d.name === 'FO')!;
    const boIndex = tags.findIndex((t) => t.name.toLowerCase() === 'bo');
    if (boIndex >= 0) {
      tags.splice(boIndex, 0, { ...foDef });
    } else {
      tags.unshift({ ...foDef });
    }
    changed = true;
  }

  const recolors: Array<{ names: string[]; oldColor: string; newColor: string }> = [
    { names: ['skill'], oldColor: OLD_SKILL_COLOR, newColor: SKILL_GOLD },
    { names: ['id clip', 'id clips'], oldColor: OLD_ID_CLIP_COLOR, newColor: ID_CLIP_BLUE }
  ];

  for (const recolor of recolors) {
    const tag = tags.find((t) => recolor.names.includes(t.name.toLowerCase()));
    if (tag && tag.color.toLowerCase() === recolor.oldColor.toLowerCase()) {
      tag.color = recolor.newColor;
      changed = true;
    }
  }

  if (!changed) return saved;

  tags.forEach((t, index) => {
    t.order = index;
  });
  return tags;
}

async function getStorageData(): Promise<StorageData> {
  const data = await chrome.storage.local.get([
    'tags',
    'settings',
    'games',
    'addressPreferences',
    'schemaVersion',
    'autoTags',
    'autoTagSettings',
    'autoRun',
    'autoRosters',
    'rosterPlayers',
    'rosterSettings',
    'exportHistory',
    'diagnostics'
  ]);
  return data as StorageData;
}

// The run and its settings as they were last written, so the moment before Chrome stops this
// worker they can be written out whole: a restart then picks the run up instead of starting blank.
let liveRun: AutoRunState | null = null;
let liveAutoSettings: Partial<AutoTagSettings> | null = null;

async function setStorageData(patch: Partial<StorageData>): Promise<void> {
  if (patch.autoRun) liveRun = patch.autoRun;
  if (patch.autoTagSettings) liveAutoSettings = patch.autoTagSettings;
  await chrome.storage.local.set(patch);
}

/** How many background problems are remembered, the newest first. */
const PROBLEM_HISTORY_LIMIT = 5;

// The last problem, kept here as well as in storage: a worker that is stopped before the
// write lands still has it, and the panel that is already open asks for it straight away.
let lastProblem: Diagnostics | null = null;
// The last few problems, for the small lines under the newest one.
let problemHistory: Diagnostics[] = [];

/** The words of a problem, ready for the one line Settings shows. */
function problemMessage(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err ?? '');
  return text.trim() || 'The background could not finish that request.';
}

/**
 * Keeps one plain line about the last thing that went wrong in the background, with the
 * moment it happened, for the line that can be read in Settings. The record is written at
 * once, and the few problems before it are listed under it.
 */
async function noteLastProblem(message: string): Promise<void> {
  const recorded: Diagnostics = { message, at: Date.now() };
  lastProblem = recorded;
  problemHistory = [recorded, ...problemHistory].slice(0, PROBLEM_HISTORY_LIMIT);

  try {
    await setStorageData({ diagnostics: recorded });
  } catch (_err) {
    // Nothing more to do here: the copy kept above is what the panel reads.
  }

  try {
    const stored = await chrome.storage.local.get(['diagnosticsHistory']);
    const earlier = Array.isArray(stored.diagnosticsHistory)
      ? (stored.diagnosticsHistory as Diagnostics[])
      : [];
    const history = [recorded, ...earlier].slice(0, PROBLEM_HISTORY_LIMIT);
    problemHistory = history;
    await setStorageData({ diagnosticsHistory: history });
  } catch (_err) {
    // The newest problem is written already: the older ones come back with the next one.
  }
}

async function ensureSeeded(): Promise<{
  tags: Tag[];
  settings: Settings;
  games: Record<string, GameSession>;
  autoTags: AutoTag[];
  autoSettings: AutoTagSettings;
  run: AutoRunState;
  rosters: SavedRoster[];
  players: RosterPlayer[];
  rosterSettings: RosterSettings;
  exportHistory: ExportedFile[];
}> {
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

  // Auto tags are created once, on first use, and never touched by the manual tag actions.
  let autoTags = data.autoTags;
  if (!autoTags || autoTags.length === 0) {
    autoTags = JSON.parse(JSON.stringify(DEFAULT_AUTO_TAGS));
    changed = true;
  }

  const savedAuto = data.autoTagSettings ?? {};
  const autoSettings: AutoTagSettings = {
    ...DEFAULT_AUTO_SETTINGS,
    ...savedAuto,
    tagMap: { ...DEFAULT_AUTO_TAG_MAP, ...(savedAuto.tagMap ?? {}) }
  };
  if (!data.autoTagSettings) changed = true;

  const run: AutoRunState = { ...EMPTY_RUN, ...(data.autoRun ?? {}) };
  if (!data.autoRun) changed = true;

  const rosters: SavedRoster[] = data.autoRosters ?? [];
  if (!data.autoRosters) changed = true;

  const players: RosterPlayer[] = (data.rosterPlayers ?? []).map((p) => ({
    id: p.id || `player-${Date.now()}`,
    teamName: p.teamName ?? '',
    homeColor: p.homeColor ?? '',
    awayColor: p.awayColor ?? '',
    number: p.number ?? '',
    name: p.name ?? '',
    position: p.position ?? '',
    handedness: p.handedness ?? ''
  }));
  if (!data.rosterSettings) changed = true;
  const rosterSettings: RosterSettings = { teamName: data.rosterSettings?.teamName ?? '' };

  if (!data.exportHistory) changed = true;
  const exportHistory: ExportedFile[] = (data.exportHistory ?? []).map((file) => ({
    id: file.id || `export-${file.exportedAt ?? Date.now()}`,
    fileName: file.fileName ?? '',
    csv: file.csv ?? '',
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

async function broadcastToAllTabs(message: MessageEnvelope): Promise<void> {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.id) {
      chrome.tabs.sendMessage(tab.id, message).catch(() => {
        // Tab might not have a content script listening
      });
    }
  }
}

chrome.runtime.onMessage.addListener((message: MessageEnvelope, sender, sendResponse) => {
  // Nothing may escape this listener: a failure is answered as a status instead of ending the
  // worker, so a slow or missing tab can never take tracking down with it.
  Promise.resolve()
    .then(() => handleMessage(message, sender))
    .then(sendResponse)
    .catch((error) => {
      void noteLastProblem('The background could not answer a request from the review panel.');
      console.warn('Tag - Description: background request problem', error);
      sendResponse({
        ok: false,
        message: 'Tracking could not do that just now. Press the button again in a moment.'
      });
    });
  return true;
});

// ---------- Auto tagging helpers ----------

/** True when this clip belongs to auto tagging: it keeps its auto tag through every manual tag change. */
function isAutoClip(clip: Clip, autoTags: AutoTag[]): boolean {
  if (clip.origin === 'auto' || clip.source === 'auto') return true;
  return autoTags.some((t) => t.id === clip.tagId);
}

async function sendToTab(tabId: number, message: MessageEnvelope): Promise<Record<string, unknown> | null> {
  try {
    const reply = (await chrome.tabs.sendMessage(tabId, message)) as Record<string, unknown> | undefined;
    return reply ?? null;
  } catch (_err) {
    // The tab has no game page listening (a Chrome page, or the page was reloaded).
    return null;
  }
}

async function askPlayerTime(
  tabId: number
): Promise<{ currentTime: number; paused: boolean; duration: number } | null> {
  let reply = await sendToTab(tabId, { type: 'GET_PLAYER_TIME' });
  if (!reply || reply.ok !== true) {
    // The player may still be putting itself together: give it a moment and ask once more.
    await new Promise((resolve) => setTimeout(resolve, 800));
    reply = await sendToTab(tabId, { type: 'GET_PLAYER_TIME' });
  }
  if (!reply || reply.ok !== true) return null;
  return {
    currentTime: Number(reply.currentTime) || 0,
    paused: reply.paused === true,
    duration: Number(reply.duration) || 0
  };
}

/** What one page answers when asked whether it has a video player it can use. */
interface VideoCheckReply {
  ok?: boolean;
  ready?: boolean;
  reason?: 'none' | 'loading' | 'cross_origin';
  players?: VideoPlayerInfo[];
}

interface VideoCheck {
  /** False when no part of the extension is running on that tab at all. */
  reachable: boolean;
  ready: boolean;
  reason: 'none' | 'loading' | 'cross_origin';
  players: VideoPlayerInfo[];
}

async function askVideoCheck(tabId: number): Promise<VideoCheck> {
  let reply: VideoCheckReply | undefined;
  try {
    reply = (await chrome.tabs.sendMessage(tabId, { type: 'CHECK_VIDEO' } as MessageEnvelope)) as
      | VideoCheckReply
      | undefined;
  } catch (_err) {
    reply = undefined;
  }

  if (!reply || reply.ok !== true) {
    // Nothing answered on that tab: a Chrome page, a page opened before the extension was
    // added, or a page still running an older copy of it. Reloading the page covers the last two.
    return { reachable: false, ready: false, reason: 'none', players: [] };
  }

  const reason = reply.reason;
  const players = Array.isArray(reply.players) ? (reply.players as VideoPlayerInfo[]) : [];
  return {
    reachable: true,
    ready: reply.ready === true,
    reason: reason === 'none' || reason === 'cross_origin' ? reason : 'loading',
    players
  };
}

/** True while the hidden capture page is open. A refusal here is read as "not open". */
async function offscreenIsOpen(): Promise<boolean> {
  try {
    return await chrome.offscreen.hasDocument();
  } catch (_err) {
    return false;
  }
}

async function ensureOffscreenDocument(): Promise<void> {
  // The hidden page may still be closing from the last run: one is never opened on top of it.
  if (await offscreenIsOpen()) return;
  try {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: [chrome.offscreen.Reason.USER_MEDIA, chrome.offscreen.Reason.WORKERS],
      justification: 'Watch the game tab video and run the local tracking worker while the review panel is open.'
    });
  } catch (err) {
    // Something else opened it a moment ago: what matters is that it is open now.
    if (await offscreenIsOpen()) return;
    await noteLastProblem('The hidden capture page could not be opened, so the game video could not be watched.');
    throw err;
  }
}

async function sendToOffscreen(message: MessageEnvelope): Promise<Record<string, unknown> | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const reply = (await chrome.runtime.sendMessage(message)) as Record<string, unknown> | undefined;
      return reply ?? null;
    } catch (_err) {
      // The hidden page may still be opening: give it a moment and try again.
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  return null;
}

function broadcastRun(run: AutoRunState): void {
  chrome.runtime
    .sendMessage({ type: 'AUTO_STATE_UPDATED', payload: { run } } as MessageEnvelope)
    .catch(() => {
      // No review panel open right now: it reads the run when it opens.
    });
}

/** Tells the review panel the run was picked up again after Chrome restarted the background. */
function broadcastResumed(run: AutoRunState): void {
  chrome.runtime
    .sendMessage({ type: 'AUTO_STATE_UPDATED', payload: { run, resumed: true } } as MessageEnvelope)
    .catch(() => {
      // No review panel open right now: it reads the run when it opens.
    });
}

/**
 * Ends a run whose game tab or game page has gone. Nothing is kept running for a page that
 * is no longer there, so the panel's Start tracking button is never held down by it.
 */
async function endDeadRun(run: AutoRunState, autoSettings: AutoTagSettings): Promise<void> {
  const stopped: AutoRunState = { ...run, active: false, status: 'stopped', statusNote: '' };
  await setStorageData({ autoRun: stopped, autoTagSettings: { ...autoSettings, active: false } });
  broadcastRun(stopped);
  try {
    if (await offscreenIsOpen()) {
      await sendToOffscreen({ type: 'AUTO_STOP' });
    }
  } catch (_err) {
    // The hidden page is not open: there is nothing left to stop.
  }
}

/** Clears a saved run whose tab has been closed, so it cannot hold the button down. */
async function clearStaleRun(): Promise<void> {
  const data = await getStorageData();
  const savedRun: AutoRunState = { ...EMPTY_RUN, ...(data.autoRun ?? {}) };

  if (savedRun.active && savedRun.tabId !== null) {
    const tab = await chrome.tabs.get(savedRun.tabId).catch(() => null);
    if (!tab) {
      const savedSettings = data.autoTagSettings ?? {};
      const autoSettings: AutoTagSettings = {
        ...DEFAULT_AUTO_SETTINGS,
        ...savedSettings,
        tagMap: { ...DEFAULT_AUTO_TAG_MAP, ...(savedSettings.tagMap ?? {}) }
      };
      await endDeadRun(savedRun, autoSettings);
    }
  }
}

/** Everything the hidden capture page needs to start watching a game tab. */
function startPayload(streamId: string, tabId: number, settings: AutoTagSettings): AutoStartPayload {
  return {
    streamId,
    tabId,
    settings,
    runtimeScript: chrome.runtime.getURL('lib/ort.webgpu.min.js'),
    wasmPath: chrome.runtime.getURL('lib/'),
    modelUrls: {
      players: chrome.runtime.getURL('models/players.onnx'),
      puck: chrome.runtime.getURL('models/puck.onnx'),
      rink: chrome.runtime.getURL('models/rink.onnx'),
      jerseys: chrome.runtime.getURL('models/jerseys.onnx'),
      dots: chrome.runtime.getURL('models/new_dots.onnx')
    },
    workerUrl: chrome.runtime.getURL('worker.js')
  };
}

/** Starts watching the game tab again, for a run that was going before the background restarted. */
async function restartCapture(tabId: number, settings: AutoTagSettings): Promise<boolean> {
  let streamId = '';
  try {
    await ensureOffscreenDocument();
    streamId = await new Promise<string>((resolve, reject) => {
      chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id?: string) => {
        if (chrome.runtime.lastError || !id) {
          reject(new Error('The tab did not share its video'));
          return;
        }
        resolve(id);
      });
    });
  } catch (_err) {
    return false;
  }

  const started = await sendToOffscreen({ type: 'AUTO_START', payload: startPayload(streamId, tabId, settings) });
  return Boolean(started && started.ok);
}

/**
 * Picks things up where they were left when Chrome restarts the background worker: a run that
 * was going carries on when the game page is still there, and a hidden capture page that
 * outlived the restart is adopted rather than a second one being opened beside it.
 */
async function resumeAfterRestart(): Promise<void> {
  const data = await getStorageData();
  const savedRun: AutoRunState = { ...EMPTY_RUN, ...(data.autoRun ?? {}) };
  const savedSettings = data.autoTagSettings ?? {};
  const autoSettings: AutoTagSettings = {
    ...DEFAULT_AUTO_SETTINGS,
    ...savedSettings,
    tagMap: { ...DEFAULT_AUTO_TAG_MAP, ...(savedSettings.tagMap ?? {}) }
  };

  const docOpen = await offscreenIsOpen();

  if (!savedRun.active || savedRun.tabId === null) {
    // Nobody is tracking: a capture page that outlived the restart is told to stop.
    if (docOpen) {
      const again = await getStorageData();
      if (!(again.autoRun ?? {}).active) {
        await sendToOffscreen({ type: 'AUTO_STOP' });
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

  const running: AutoTagSettings = { ...autoSettings, active: true };

  if (docOpen) {
    // The hidden page is still watching: it is adopted and handed the settings it should use.
    await sendToOffscreen({ type: 'AUTO_SETTINGS', payload: running });
    await sendToOffscreen({ type: 'AUTO_OVERLAY', payload: { overlay: running.overlay === true } });
    broadcastResumed(savedRun);
    return;
  }

  if (await restartCapture(savedRun.tabId, running)) {
    broadcastResumed(savedRun);
    return;
  }

  // It could not start again on its own: the run ends here so Start tracking is usable again.
  const stopped: AutoRunState = {
    ...savedRun,
    active: false,
    status: 'stopped',
    statusNote: 'Tracking stopped when Chrome restarted the extension — press Start tracking to carry on.'
  };
  await setStorageData({ autoRun: stopped, autoTagSettings: { ...autoSettings, active: false } });
  await noteLastProblem('Tracking could not start watching the game video again after Chrome restarted the extension.');
  broadcastRun(stopped);
}

/** True while Chrome's side panel for this extension is open in any window. */
async function sidePanelIsOpen(): Promise<boolean> {
  const runtimeApi = chrome.runtime as unknown as {
    getContexts?: (filter: unknown) => Promise<Array<{ documentUrl?: string }>>;
  };
  if (typeof runtimeApi.getContexts !== 'function') return false;
  try {
    const contexts = await runtimeApi.getContexts({ contextTypes: ['SIDE_PANEL'] });
    const panelUrl = chrome.runtime.getURL('sidepanel.html');
    return contexts.some((context) => (context.documentUrl ?? '').split('?')[0] === panelUrl);
  } catch (_err) {
    return false;
  }
}

void resumeAfterRestart();

chrome.tabs.onRemoved.addListener(() => {
  void clearStaleRun();
});

// Chrome's last moment with this worker before it is stopped: the run and its settings are
// written out whole, so the restart that follows picks the run up instead of starting blank.
chrome.runtime.onSuspend.addListener(() => {
  const patch: Partial<StorageData> = {};
  if (liveRun) patch.autoRun = liveRun;
  if (liveAutoSettings) patch.autoTagSettings = liveAutoSettings;
  // The last problem goes with them: a worker stopped mid-way still leaves it behind.
  if (lastProblem) patch.diagnostics = lastProblem;
  if (problemHistory.length > 0) patch.diagnosticsHistory = problemHistory;
  if (!patch.autoRun && !patch.autoTagSettings && !patch.diagnostics && !patch.diagnosticsHistory) return;
  chrome.storage.local.set(patch).catch(() => {
    // Nothing more can be done at this moment; the run is already saved from every change.
  });
});

function eventTitle(kind: AutoEventKind): string {
  switch (kind) {
    case 'zoneExitFor':
      return 'Zone Exit For';
    case 'zoneEntryFor':
      return 'Zone Entry For';
    case 'zoneExitAgainst':
      return 'Zone Exit Against';
    case 'zoneEntryAgainst':
      return 'Zone Entry Against';
    case 'shotAttempt':
      return 'Shot Attempt';
    case 'faceoffWon':
      return 'Faceoff Won';
    case 'faceoffLost':
      return 'Faceoff Lost';
    case 'faceoffContested':
      return 'Faceoff Contested';
  }
}

function buildEventDescription(ev: AutoEvent): string {
  const parts: string[] = [ev.kind === 'shotAttempt' ? ev.outcome : eventTitle(ev.kind)];
  if (ev.jersey !== null) parts.push(`#${ev.jersey}`);
  if (ev.locationLabel) parts.push(ev.locationLabel);
  // The situation the event happened in, so the playlist row reads "… — Power Play (5v4)".
  if (ev.gameState) parts.push(ev.strength ? `${ev.gameState} (${ev.strength})` : ev.gameState);
  return parts.join(' — ');
}

/** Sends the chosen events to the game page as auto clips and marks the ones the page saved. */
async function saveEventsForRun(
  tabId: number,
  eventIds: string[]
): Promise<{ ok: boolean; message?: string; savedCount?: number; run?: AutoRunState }> {
  const data = await getStorageData();
  const run: AutoRunState = { ...EMPTY_RUN, ...(data.autoRun ?? {}) };
  const autoTags = data.autoTags ?? [];
  const autoSettings: AutoTagSettings = {
    ...DEFAULT_AUTO_SETTINGS,
    ...(data.autoTagSettings ?? {}),
    tagMap: { ...DEFAULT_AUTO_TAG_MAP, ...((data.autoTagSettings ?? {}).tagMap ?? {}) }
  };
  const settings = data.settings ?? DEFAULT_SETTINGS;

  const drafts: ClipDraft[] = [];
  for (const ev of run.events) {
    if (!eventIds.includes(ev.id) || ev.saved) continue;
    const tagId = autoSettings.tagMap[ev.kind];
    const tag = autoTags.find((t) => t.id === tagId);
    // No auto tag chosen for this kind yet: leave the event waiting instead of guessing one.
    if (!tag) continue;

    drafts.push({
      eventId: ev.id,
      startSec: ev.timeSec,
      durationSec: settings.defaultDurationSec,
      tagId: tag.id,
      description: buildEventDescription(ev),
      source: 'auto',
      origin: 'auto',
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

  const reply = await sendToTab(tabId, { type: 'ADD_CLIPS', payload: drafts });
  if (!reply || reply.ok !== true) {
    return {
      ok: false,
      message:
        (reply && typeof reply.message === 'string' ? reply.message : '') ||
        'The events did not reach your clip list. Reload the game page, then press Send to clips again.',
      run
    };
  }

  const savedFromPage = new Set<string>(
    Array.isArray(reply.savedEventIds) ? (reply.savedEventIds as string[]) : []
  );
  const next: AutoRunState = {
    ...run,
    events: run.events.map((ev) => (savedFromPage.has(ev.id) ? { ...ev, saved: true } : ev))
  };
  await setStorageData({ autoRun: next });
  broadcastRun(next);

  const refused = drafts.length - savedFromPage.size;
  return {
    ok: true,
    savedCount: savedFromPage.size,
    message:
      refused > 0
        ? 'Some events have no auto tag yet, so they were not sent to your clips.'
        : undefined,
    run: next
  };
}
/** Two rows on the roster are the same player when they share a team and a jersey number. */
function playerKey(player: RosterPlayer): string {
  const digits = player.number.replace(/[^0-9]/g, '');
  const number = digits ? String(parseInt(digits, 10)) : player.number.trim().toLowerCase();
  return `${player.teamName.trim().toLowerCase()}|${number}`;
}

function cleanPlayer(player: RosterPlayer): RosterPlayer {
  return {
    id: player.id ?? '',
    teamName: player.teamName.trim(),
    homeColor: player.homeColor.trim(),
    awayColor: player.awayColor.trim(),
    number: player.number.trim(),
    name: player.name.trim(),
    position: player.position.trim(),
    handedness: player.handedness.trim()
  };
}

/**
 * Start tracking, from the panel's press to the hidden page watching the game tab. Anything
 * that goes wrong here is caught by the handler, which writes it down before answering.
 */
async function startAutoTagRun(tabId: number, autoSettings: AutoTagSettings): Promise<unknown> {
  const player = await askPlayerTime(tabId);

  if (!player) {
    const noPage: AutoRunState = {
      ...EMPTY_RUN,
      tabId,
      status: 'nopage',
      statusNote: 'This panel needs a page with a video. Open your game video, then start tracking.',
      mockMode: autoSettings.mockMode
    };
    await setStorageData({ autoRun: noPage, autoTagSettings: { ...autoSettings, active: false } });
    broadcastRun(noPage);
    return { ok: false, message: noPage.statusNote, run: noPage };
  }

  const nextSettings: AutoTagSettings = { ...autoSettings, active: true };
  const starting: AutoRunState = {
    ...EMPTY_RUN,
    tabId,
    active: true,
    status: 'starting',
    statusNote: 'Getting the video…',
    mockMode: nextSettings.mockMode
  };
  await setStorageData({ autoTagSettings: nextSettings, autoRun: starting });
  broadcastRun(starting);

  let streamId = '';
  try {
    await ensureOffscreenDocument();
    streamId = await new Promise<string>((resolve, reject) => {
      chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id?: string) => {
        if (chrome.runtime.lastError || !id) {
          reject(new Error(chrome.runtime.lastError?.message ?? 'The tab did not share its video'));
          return;
        }
        resolve(id);
      });
    });
  } catch (_err) {
    const refused: AutoRunState = {
      ...starting,
      active: false,
      status: 'refused',
      statusNote: 'Chrome did not share this tab\'s video. Allow tab capture when Chrome asks, then start tracking again.'
    };
    await setStorageData({ autoRun: refused, autoTagSettings: { ...nextSettings, active: false } });
    await noteLastProblem(refused.statusNote);
    broadcastRun(refused);
    return { ok: false, message: refused.statusNote, run: refused };
  }

  const payload: AutoStartPayload = startPayload(streamId, tabId, nextSettings);

  const started = await sendToOffscreen({ type: 'AUTO_START', payload });
  if (!started || !started.ok) {
    const problem: AutoRunState = {
      ...starting,
      active: false,
      status: 'refused',
      statusNote: 'The video did not start being watched. Allow tab capture when Chrome asks, then start tracking again.'
    };
    await setStorageData({ autoRun: problem, autoTagSettings: { ...nextSettings, active: false } });
    await noteLastProblem(problem.statusNote);
    broadcastRun(problem);
    return { ok: false, message: problem.statusNote, run: problem };
  }

  return { ok: true, run: starting };
}

async function handleMessage(message: MessageEnvelope, _sender: chrome.runtime.MessageSender): Promise<unknown> {
  const { tags, settings, games, autoTags, autoSettings, run, rosters, players, rosterSettings, exportHistory } =
    await ensureSeeded();
  const data = await getStorageData();
  const addressPreferences = data.addressPreferences ?? {};

  // A game page that has just loaded means the page that was being tracked has gone: that run
  // ends here, so the panel is never left waiting on a page that is no longer there.
  if (
    message.type === 'GET_TAGS' &&
    _sender.tab?.id !== undefined &&
    run.active &&
    run.tabId === _sender.tab.id
  ) {
    await endDeadRun(run, autoSettings);
  }

  switch (message.type) {
    case 'GET_TAGS': {
      return { tags, settings };
    }

    case 'SAVE_TAGS': {
      const newTags = message.payload.tags;
      const newSettings = message.payload.settings ?? settings;

      // Validate tags
      const sanitizedTags: Tag[] = newTags.map((t, index) => ({
        id: t.id || `tag-${Date.now()}-${index}`,
        name: t.name.trim() || 'Untitled Tag',
        color: t.color || '#2563EB',
        order: index,
        preSec: Math.max(0, Number(t.preSec) || 0),
        postSec: Math.max(0, Number(t.postSec) || 0)
      }));

      // Reassign clips referencing deleted tags — never an auto clip, which keeps its own auto tag.
      const currentTagIds = new Set(sanitizedTags.map((t) => t.id));
      const fallbackTag = sanitizedTags.find((t) => t.name.toLowerCase().includes('ind')) ?? sanitizedTags[0];
      let gamesModified = false;

      if (fallbackTag) {
        for (const gameId of Object.keys(games)) {
          const game = games[gameId];
          for (const clip of game.clips) {
            if (isAutoClip(clip, autoTags)) continue;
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
        ...(gamesModified ? { games } : {})
      });

      broadcastToAllTabs({
        type: 'TAGS_UPDATED',
        payload: { tags: sanitizedTags, settings: newSettings }
      });

      return { success: true, tags: sanitizedTags, settings: newSettings };
    }

    case 'RESET_DEFAULT_TAGS': {
      // Put the whole tag list back to the original hockey tags.
      const resetTags: Tag[] = JSON.parse(JSON.stringify(DEFAULT_TAGS));
      const defaultIds = new Set(resetTags.map((t) => t.id));
      const fallbackTag = resetTags.find((t) => t.name === 'Ind. Clip') ?? resetTags[0];

      // Clips filed under a manual tag that no longer exists move to Ind. Clip.
      // Auto clips keep their auto tag: the manual reset never touches them.
      let gamesModified = false;
      for (const gameId of Object.keys(games)) {
        for (const clip of games[gameId].clips) {
          if (isAutoClip(clip, autoTags)) continue;
          if (!defaultIds.has(clip.tagId)) {
            clip.tagId = fallbackTag.id;
            gamesModified = true;
          }
        }
      }

      await setStorageData({
        tags: resetTags,
        ...(gamesModified ? { games } : {})
      });

      broadcastToAllTabs({
        type: 'TAGS_UPDATED',
        payload: { tags: resetTags, settings }
      });

      return { success: true, tags: resetTags };
    }

    case 'RESOLVE_GAME': {
      const fp = message.payload.fingerprint;
      const pageTitle = message.payload.title || 'Untitled Game';

      // Check address preferences first
      const preferredGameId = addressPreferences[fp.address];
      if (preferredGameId && games[preferredGameId]) {
        return {
          gameId: preferredGameId,
          session: games[preferredGameId],
          candidates: []
        };
      }

      // Collect matching candidates
      const exactMatches: Array<{ gameId: string; session: GameSession }> = [];
      const addressMatches: Array<{ gameId: string; session: GameSession }> = [];

      for (const [gameId, game] of Object.entries(games)) {
        const gFp = game.fingerprint;

        // 1. Provider ID match
        if (fp.providerId && gFp.providerId && fp.providerId === gFp.providerId) {
          exactMatches.push({ gameId, session: game });
          continue;
        }

        // 2. Address match
        if (fp.address === gFp.address) {
          const durationDiff =
            fp.durationRounded !== null && gFp.durationRounded !== null
              ? Math.abs(fp.durationRounded - gFp.durationRounded)
              : 0;

          if (durationDiff <= 2) {
            exactMatches.push({ gameId, session: game });
          } else {
            // Address matches but duration differs by > 2 sec: treated as separate game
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
        // Different duration on same address: offer candidates or start fresh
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

      // New game session (not saved until first clip)
      const newGameId = `game-${Date.now()}`;
      const newSession: GameSession = {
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

    case 'PICK_GAME': {
      const { address, gameId } = message.payload;
      addressPreferences[address] = gameId;
      await setStorageData({ addressPreferences });

      const session = games[gameId] ?? {
        fingerprint: { address, durationRounded: null, providerId: null },
        title: 'New Game',
        clips: []
      };

      return { gameId, session };
    }

    case 'SAVE_SESSION': {
      const { gameId, session } = message.payload;
      games[gameId] = session;
      await setStorageData({ games });

      broadcastToAllTabs({
        type: 'SESSION_UPDATED',
        payload: { gameId, session }
      });

      return { success: true };
    }

    case 'GET_ALL_GAMES': {
      return { games };
    }

    // ---------- Auto tagging ----------

    case 'GET_AUTO_STATE': {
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

    case 'RETRY_MODELS': {
      // The models are read by the tracking worker, so the check needs the hidden page that holds it.
      if (!(await offscreenIsOpen())) {
        return {
          ok: false,
          message: 'Start tracking first, then press Retry model files so the model check can run.',
          run
        };
      }

      const reply = await sendToOffscreen({ type: 'AUTO_RETRY_MODELS' });
      if (!reply || reply.ok !== true) {
        return {
          ok: false,
          message:
            (reply && typeof reply.message === 'string' && reply.message) ||
            'The model files could not be checked just now. Press Retry model files again.',
          run
        };
      }

      const next: AutoRunState = {
        ...run,
        mockMode: reply.mockMode === true,
        dotsModel: reply.dotsModel === true,
        dotsNote: typeof reply.dotsNote === 'string' ? reply.dotsNote : ''
      };
      await setStorageData({ autoRun: next });
      broadcastRun(next);
      return { ok: true, files: reply.files ?? [], run: next };
    }

    case 'GET_PLAYER_TIME_FOR_TAB': {
      const player = await askPlayerTime(message.payload.tabId);
      if (!player) {
        return {
          ok: false,
          message: 'This panel needs a page with a video. Open your game video, then start tracking again.'
        };
      }
      return { ok: true, ...player };
    }

    case 'GET_AUTO_TAGS': {
      return { autoTags };
    }

    case 'SET_AUTO_SETTINGS': {
      const next: AutoTagSettings = {
        ...autoSettings,
        ...message.payload,
        tagMap: { ...autoSettings.tagMap, ...(message.payload.tagMap ?? {}) }
      };
      await setStorageData({ autoTagSettings: next });
      if (!next.active) {
        // Nothing to tell the worker about while tracking is off.
      } else {
        sendToOffscreen({ type: 'AUTO_SETTINGS', payload: next });
      }
      // The overlay choice reaches the hidden page that watches the frames, when it is open.
      if (message.payload.overlay !== undefined) {
        try {
          if (await offscreenIsOpen()) {
            await sendToOffscreen({ type: 'AUTO_OVERLAY', payload: { overlay: next.overlay === true } });
          }
        } catch (_err) {
          // Tracking is not running: the choice is saved and used when it starts.
        }
      }
      return { ok: true, autoSettings: next };
    }

    case 'CHECK_CAN_START': {
      // The panel asks this on every redraw, so Start tracking is pressable as soon as
      // the game video, the team colour and the 1st-period direction are all there.
      try {
        const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
        const activeTabId = activeTabs[0]?.id;
        if (activeTabId === undefined) {
          return { ok: false, reason: 'need_reload', tabId: null, players: [] };
        }

        let check = await askVideoCheck(activeTabId);
        if (check.reachable && !check.ready && check.reason === 'loading') {
          // A page that builds its player a second or two after loading is not a page without
          // a video: wait a moment and ask once more before saying anything.
          await new Promise((resolve) => setTimeout(resolve, 1000));
          check = await askVideoCheck(activeTabId);
        }

        if (!check.reachable) {
          return { ok: false, reason: 'need_reload', tabId: activeTabId, players: [] };
        }

        if (!check.ready) {
          // 'cross_origin' means the player is in a frame the browser seals off: only a reload
          // of the page (or opening the video in its own tab) lets the extension reach it.
          const reason: CanStartReason =
            check.reason === 'cross_origin' ? 'need_reload' : check.reason === 'loading' ? 'loading' : 'no_video';
          return { ok: false, reason, tabId: activeTabId, players: check.players };
        }

        if (!(autoSettings.myTeamColor ?? '').trim()) {
          return { ok: false, reason: 'no_team_colour', tabId: activeTabId, players: check.players };
        }

        const first = autoSettings.periodDirection?.first;
        if (first !== 'left' && first !== 'right') {
          return { ok: false, reason: 'no_direction', tabId: activeTabId, players: check.players };
        }

        return { ok: true, tabId: activeTabId, players: check.players };
      } catch (err) {
        // The check itself did not finish: kept for the line in Settings.
        await noteLastProblem('The check on your game video did not finish.');
        console.warn('Tag - Description: video check problem', err);
        return { ok: false, reason: 'need_reload', tabId: null, players: [] };
      }
    }

    case 'GET_TRACKER_PLACEMENT': {
      // Docked means the side bar is open and the coach chose to keep the tracker there.
      const wantsSideBar = autoSettings.trackerPlacement === 'sidepanel';
      const open = wantsSideBar ? await sidePanelIsOpen() : false;
      return { ok: true, placement: open ? 'docked' : 'floating' };
    }


    case 'START_AUTO_TAG': {
      // The popup sends the tab it was opened on; the tracker window in the page asks for its own tab.
      const tabId = message.payload?.tabId ?? _sender.tab?.id;
      if (tabId === undefined) {
        return {
          ok: false,
          message: 'Open your game video, then start auto tagging again.'
        };
      }

      try {
        return await startAutoTagRun(tabId, autoSettings);
      } catch (err) {
        // The problem is written down before the answer goes back, so the line in Settings
        // names what actually went wrong instead of showing an empty line.
        const failed: AutoRunState = {
          ...run,
          active: false,
          status: 'refused',
          statusNote: 'The video did not start being watched. Open your game video, then press Start tracking again.'
        };
        await noteLastProblem(problemMessage(err));
        try {
          await setStorageData({ autoRun: failed, autoTagSettings: { ...autoSettings, active: false } });
          broadcastRun(failed);
        } catch (_err) {
          // Storage is not answering either: the answer below still reaches the panel.
        }
        console.warn('Tag - Description: start tracking problem', err);
        return { ok: false, message: failed.statusNote, run: failed };
      }
    }

    case 'STOP_AUTO_TAG': {
      await sendToOffscreen({ type: 'AUTO_STOP' });
      const stopped: AutoRunState = { ...run, active: false, status: 'stopped', statusNote: '' };
      await setStorageData({ autoRun: stopped, autoTagSettings: { ...autoSettings, active: false } });
      broadcastRun(stopped);
      return { ok: true, run: stopped };
    }

    case 'AUTO_STATUS': {
      const incoming = message.payload;
      if (incoming.status === 'stopped' && incoming.note) {
        // The hidden capture page stopped on its own: kept as the last problem for Settings.
        await noteLastProblem(incoming.note);
      }
      const next: AutoRunState = {
        ...run,
        status: incoming.status,
        statusNote: incoming.note ?? run.statusNote,
        mockMode: incoming.mockMode ?? run.mockMode,
        rateNote: incoming.rateNote ?? run.rateNote,
        dotsModel: incoming.dotsModel ?? run.dotsModel,
        dotsNote: incoming.dotsNote ?? run.dotsNote,
        active: incoming.status === 'running' || incoming.status === 'starting'
      };
      await setStorageData({ autoRun: next });
      broadcastRun(next);
      return { ok: true, run: next };
    }

    case 'AUTO_BOXES_FRAME': {
      // One frame's detections: passed straight to the game page so the overlay can draw them.
      // Never stored: the next frame replaces them.
      if (!run.active || run.tabId === null) return { ok: true };
      const payload = message.payload;
      const boxes: AutoBoxes = {
        tabId: run.tabId,
        timeSec: payload.timeSec,
        width: payload.width,
        height: payload.height,
        players: payload.players ?? [],
        puck: payload.puck ?? null
      };
      chrome.tabs.sendMessage(run.tabId, { type: 'AUTO_BOXES', payload: boxes } as MessageEnvelope).catch(() => {
        // The game page is not listening right now.
      });
      return { ok: true };
    }

    case 'AUTO_GAME_STATE': {
      // The game state the tracking worker is showing now: kept on the run so the panel reads
      // it when it opens, and passed on to whatever panel is open.
      const incoming = message.payload;
      const next: AutoRunState = {
        ...run,
        gameState: incoming.gameState,
        strength: incoming.strength,
        mySkaters: incoming.mySkaters,
        oppSkaters: incoming.oppSkaters
      };
      if (
        run.gameState === next.gameState &&
        run.strength === next.strength &&
        run.mySkaters === next.mySkaters &&
        run.oppSkaters === next.oppSkaters
      ) {
        return { ok: true, run };
      }
      await setStorageData({ autoRun: next });
      broadcastRun(next);
      return { ok: true, run: next };
    }

    case 'AUTO_DOTS': {
      // The dots found on the newest frame: shown on the rink view while tracking runs.
      if (!run.active) return { ok: true };
      const dots = message.payload.dots ?? [];
      chrome.runtime
        .sendMessage({ type: 'AUTO_DOTS_UPDATED', payload: { dots } } as MessageEnvelope)
        .catch(() => {
          // No review panel open right now.
        });
      if (run.tabId !== null) {
        chrome.tabs
          .sendMessage(run.tabId, { type: 'AUTO_DOTS_UPDATED', payload: { dots } } as MessageEnvelope)
          .catch(() => {
            // The tracker window is not in the game page right now.
          });
      }
      return { ok: true };
    }

    case 'AUTO_EVENTS': {
      const incoming = message.payload;
      const added: AutoEvent[] = incoming.events.map((ev: WorkerEvent, index: number) => ({
        ...ev,
        id: `auto-${Date.now()}-${run.events.length + index}`,
        saved: false
      }));
      const next: AutoRunState = {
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

    case 'SET_EVENT_OUTCOME': {
      const next: AutoRunState = {
        ...run,
        events: run.events.map((ev) =>
          ev.id === message.payload.eventId ? { ...ev, outcome: message.payload.outcome } : ev
        )
      };
      await setStorageData({ autoRun: next });
      broadcastRun(next);
      return { ok: true, run: next };
    }

    case 'SAVE_AUTO_EVENT': {
      if (run.tabId === null) {
        return {
          ok: false,
          message: 'Open the game video, start tracking, then send this event to your clips.',
          run
        };
      }
      return saveEventsForRun(run.tabId, [message.payload.eventId]);
    }

    case 'SAVE_PENDING_EVENTS': {
      const waiting = run.events.filter((ev) => !ev.saved).map((ev) => ev.id);
      if (waiting.length === 0) return { ok: true, savedCount: 0, run };
      const tabId = run.tabId ?? message.payload.tabId;
      return saveEventsForRun(tabId, waiting);
    }

    case 'SAVE_AUTO_ROSTER': {
      const name = message.payload.name.trim();
      const jerseyNumbers = message.payload.jerseyNumbers.trim();
      if (!name || !jerseyNumbers) {
        return {
          ok: false,
          message: 'Type your team name and its jersey numbers to save this roster.',
          rosters
        };
      }
      const existing = rosters.find((r) => r.name.toLowerCase() === name.toLowerCase());
      const nextRosters: SavedRoster[] = existing
        ? rosters.map((r) => (r.id === existing.id ? { ...r, jerseyNumbers } : r))
        : [...rosters, { id: `roster-${Date.now()}`, name, jerseyNumbers }];
      await setStorageData({ autoRosters: nextRosters });
      return { ok: true, rosters: nextRosters };
    }

    case 'DELETE_AUTO_ROSTER': {
      const nextRosters = rosters.filter((r) => r.id !== message.payload.id);
      await setStorageData({ autoRosters: nextRosters });
      return { ok: true, rosters: nextRosters };
    }

    case 'GET_ROSTER': {
      return { ok: true, players, rosterSettings };
    }

    case 'SET_ROSTER_TEAM_NAME': {
      const next: RosterSettings = { ...rosterSettings, teamName: message.payload.teamName };
      await setStorageData({ rosterSettings: next });
      return { ok: true, rosterSettings: next };
    }

    case 'GET_EXPORT_HISTORY': {
      return { ok: true, exports: exportHistory };
    }

    case 'GET_DIAGNOSTICS': {
      // The one line Settings shows: the last problem the background ran into, with its time,
      // and the few before it. A worker that was stopped before its write landed still
      // answers from the copy it keeps in memory.
      const storedHistory: Diagnostics[] = Array.isArray(data.diagnosticsHistory)
        ? data.diagnosticsHistory
        : [];
      const record = data.diagnostics ?? lastProblem ?? null;
      const history = storedHistory.length > 0
        ? storedHistory
        : problemHistory.length > 0
          ? problemHistory
          : record
            ? [record]
            : [];
      return { ok: true, diagnostics: record, history };
    }

    case 'CLEAR_DIAGNOSTICS': {
      // The coach has read the line: it is emptied until the next problem writes a new one.
      lastProblem = null;
      problemHistory = [];
      await chrome.storage.local.remove(['diagnostics', 'diagnosticsHistory']);
      return { ok: true };
    }

    case 'SAVE_EXPORT_HISTORY': {
      const entry: ExportedFile = {
        id: `export-${Date.now()}`,
        fileName: message.payload.fileName,
        csv: message.payload.csv,
        exportedAt: Date.now()
      };
      // The latest dozen files stay within reach, the rest fall off the list.
      const next = [entry, ...exportHistory].slice(0, 12);
      await setStorageData({ exportHistory: next });
      return { ok: true, exports: next };
    }

    case 'ADD_ROSTER_PLAYERS': {
      const incoming = message.payload.players.map(cleanPlayer);
      if (incoming.length === 0) {
        return {
          ok: false,
          message: 'No players came through. Each row needs a team name, a player number and a player name.',
          players
        };
      }

      const next: RosterPlayer[] = [...players];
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

    case 'DELETE_ROSTER_PLAYER': {
      const next = players.filter((p) => p.id !== message.payload.id);
      await setStorageData({ rosterPlayers: next });
      return { ok: true, players: next };
    }

    default:
      return { error: 'Unknown message type' };
  }
}
