import {
  AutoEvent,
  AutoEventKind,
  AutoRunState,
  AutoTag,
  AutoTagSettings,
  Diagnostics,
  ExportedFile,
  ManualClipRow,
  ManualClipsReply,
  MessageEnvelope,
  ModelFileState,
  RinkPoint,
  RosterPlayer,
  RosterSettings,
  SavedRoster,
  ShiftInterval,
  VideoPlayerInfo,
  WorkerEvent
} from './types';
import { diagnosticsHistoryLines, diagnosticsLineText } from './diagnostics';

const SHOT_OUTCOMES = ['Shot Attempt', 'Shot on Goal', 'Shot Blocked', 'Shot Missed', 'Goal'];
const TOI_GAP_MERGE_SEC = 4;
const TOI_MIN_SHIFT_SEC = 5;
const JUMP_BACK_SEC = 2.0;

// ---------- elements ----------

const startBtn = document.getElementById('start-btn') as HTMLButtonElement;
const startReason = document.getElementById('start-reason') as HTMLParagraphElement;
const playerListLine = document.getElementById('player-list') as HTMLParagraphElement;
const overlayToggle = document.getElementById('overlay-toggle') as HTMLInputElement;
const dockToggle = document.getElementById('dock-toggle') as HTMLInputElement;
const dockNote = document.getElementById('dock-note') as HTMLParagraphElement;
const trackerViews = document.getElementById('tracker-views') as HTMLDivElement;
const mockToggle = document.getElementById('mock-toggle') as HTMLInputElement;
const autosendToggle = document.getElementById('autosend-toggle') as HTMLInputElement;
const statusLine = document.getElementById('status-line') as HTMLParagraphElement;
const statePill = document.getElementById('state-pill') as HTMLSpanElement;
const stateRaw = document.getElementById('state-raw') as HTMLSpanElement;
const strengthOverrideSelect = document.getElementById('strength-override') as HTMLSelectElement;
const timelineFilterRow = document.getElementById('timeline-state-filter') as HTMLDivElement;
const totalsFilterRow = document.getElementById('totals-state-filter') as HTMLDivElement;
const dotsLine = document.getElementById('dots-line') as HTMLParagraphElement;
const dotsNote = document.getElementById('dots-note') as HTMLParagraphElement;
const retryModelsBtn = document.getElementById('retry-models-btn') as HTMLButtonElement;
const retryNote = document.getElementById('retry-note') as HTMLParagraphElement;
const settingsPanel = document.getElementById('settings-panel') as HTMLDivElement;
const settingsToggleBtn = document.getElementById('settings-toggle-btn') as HTMLButtonElement;
const closePanelBtn = document.getElementById('close-panel-btn') as HTMLButtonElement;

const infoRink = document.getElementById('info-rink') as HTMLParagraphElement;
const infoColour = document.getElementById('info-colour') as HTMLParagraphElement;
const infoDirection = document.getElementById('info-direction') as HTMLParagraphElement;
const infoRoster = document.getElementById('info-roster') as HTMLParagraphElement;

const diagnosticsLine = document.getElementById('diagnostics-line') as HTMLParagraphElement;
const diagnosticsCopyBtn = document.getElementById('diagnostics-copy-btn') as HTMLButtonElement;
const diagnosticsClearBtn = document.getElementById('diagnostics-clear-btn') as HTMLButtonElement;
const diagnosticsHistory = document.getElementById('diagnostics-history') as HTMLParagraphElement;
const reloadExtensionBtn = document.getElementById('reload-extension-btn') as HTMLButtonElement;

const timelineTabBtn = document.getElementById('timeline-tab-btn') as HTMLButtonElement;
const totalsTabBtn = document.getElementById('totals-tab-btn') as HTMLButtonElement;
const timelineTab = document.getElementById('timeline-tab') as HTMLElement;
const totalsTab = document.getElementById('totals-tab') as HTMLElement;

const rinkSvg = document.getElementById('rink-svg') as unknown as SVGSVGElement;
const rinkDesc = document.getElementById('rink-desc') as HTMLParagraphElement;
const mockStrip = document.getElementById('mock-strip') as HTMLDivElement;
const timelineBody = document.getElementById('timeline-body') as HTMLTableSectionElement;
const timelineEmpty = document.getElementById('timeline-empty') as HTMLDivElement;
const eventCount = document.getElementById('event-count') as HTMLSpanElement;

const totalsList = document.getElementById('totals-list') as HTMLDivElement;
const toiBody = document.getElementById('toi-body') as HTMLTableSectionElement;
const toiEmpty = document.getElementById('toi-empty') as HTMLDivElement;

const exportTimelineBtn = document.getElementById('export-timeline-btn') as HTMLButtonElement;
const exportTotalsBtn = document.getElementById('export-totals-btn') as HTMLButtonElement;
const exportToiBtn = document.getElementById('export-toi-btn') as HTMLButtonElement;
const exportTaggedBtn = document.getElementById('export-tagged-btn') as HTMLButtonElement;
const exportMessage = document.getElementById('export-message') as HTMLParagraphElement;
const exportHistoryEl = document.getElementById('export-history') as HTMLDivElement;

const statusBanner = document.getElementById('status-banner') as HTMLDivElement;

// ---------- state ----------

let autoTags: AutoTag[] = [];
let settings: AutoTagSettings = {
  active: false,
  rinkPreset: 'IIHF',
  myTeamColor: '#2563EB',
  oppTeamColor: '',
  strengthOverride: 'auto',
  attackDirection: 'right',
  roster: '',
  fps: 8,
  mockMode: true,
  tagMap: {},
  autoSend: false
};
let run: AutoRunState = {
  tabId: null,
  active: false,
  status: 'stopped',
  statusNote: '',
  mockMode: true,
  rateNote: '',
  events: [],
  shifts: []
};
let rosters: SavedRoster[] = [];
// The players saved in Settings, which hold the jersey numbers ice time is counted for.
let players: RosterPlayer[] = [];
// The team name the exported tagged-events file starts with, set in Settings.
let teamName = '';
// The files already exported, newest first, so any of them can be downloaded again.
let exportedFiles: ExportedFile[] = [];
let currentTabId: number | null = null;
let selectedEventId: string | null = null;
let busyStarting = false;
// The faceoff dots the dots model found on the newest frame, in centred metres.
let detectedDots: RinkPoint[] = [];
// The last problem the background ran into, shown as one line in the settings section.
let diagnosticsRecord: Diagnostics | null = null;
// The problems before it, newest first, listed in small lines under that one.
let diagnosticsHistoryRecords: Diagnostics[] = [];
// The last record this panel has read. Kept here so the line still shows after the background
// has been restarted, or when its write to storage was cut off. Cleared by Clear.
let memoryDiagnostics: Diagnostics | null = null;
// True when Start tracking got no answer from the background: the line under the button says
// to reload the extension, and the button comes back so a press works after the reload.
let backgroundUnreachable = false;

/** How long Start tracking waits for an answer before saying the background did not reply. */
const START_REPLY_TIMEOUT_MS = 4000;

/** The line under Start tracking when the background did not answer at all. */
const BACKGROUND_UNREACHABLE_TEXT = 'Start tracking could not reach the background — reload the extension';

// Why Start tracking cannot go just now, straight from the background's own check.
type CanStartReason = 'no_video' | 'loading' | 'need_reload' | 'no_team_colour' | 'no_direction' | 'offline';

let canStartOk = false;
let canStartReason: CanStartReason = 'offline';
let checkingCanStart = false;
// A check asked for while another was still out: run once more when the first answers.
let pendingCanStart = false;
// The video players the page search found, with the one the extension is using.
let videoPlayers: VideoPlayerInfo[] = [];
// True while the tab in front of the coach is a page the extension can watch at all.
let pageHasVideo = false;

/** What to set, or do, before tracking can start, in plain words. */
const CAN_START_REASONS: Record<CanStartReason, string> = {
  no_video: 'Open your game video to start tracking',
  loading: 'The video is still loading — press Start tracking again in a moment',
  need_reload: 'Reload the game page so the extension can see the video',
  no_team_colour: 'Choose your team colour in Settings',
  no_direction: 'Pick the attacking direction in the prompt',
  // The background did not answer: the button stays usable and its press says what happened.
  offline: ''
};

// ---------- small helpers ----------

function formatTime(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function formatMillis(seconds: number): string {
  return `${formatTime(seconds)}`;
}

function parseRoster(text: string): number[] {
  return text
    .split(',')
    .map((part) => parseInt(part.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
}

function kindTitle(kind: AutoEventKind): string {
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

function autoTagFor(kind: AutoEventKind): AutoTag | undefined {
  const tagId = settings.tagMap[kind];
  return autoTags.find((tag) => tag.id === tagId);
}

function teamLabel(team: 'for' | 'against'): string {
  return team === 'for' ? 'My Team' : 'Opponent';
}

function showBanner(message: string, isProblem = false): void {
  statusBanner.textContent = message;
  statusBanner.className = `status-banner ${isProblem ? 'error' : 'success'}`;
  statusBanner.style.display = 'flex';
  setTimeout(() => {
    statusBanner.style.display = 'none';
  }, 4000);
}

async function ask<T>(message: MessageEnvelope): Promise<T | null> {
  try {
    return (await chrome.runtime.sendMessage(message)) as T;
  } catch (_err) {
    return null;
  }
}

// ---------- loading and saving ----------

interface AutoStateReply {
  autoTags: AutoTag[];
  autoSettings: AutoTagSettings;
  run: AutoRunState;
  rosters: SavedRoster[];
  rosterSettings?: RosterSettings;
  exportHistory?: ExportedFile[];
}

async function loadState(): Promise<void> {
  const reply = await ask<AutoStateReply>({ type: 'GET_AUTO_STATE' });
  if (!reply) {
    statusLine.textContent = 'The extension is waking up. Close and reopen this panel if nothing appears.';
    statusLine.classList.add('warn');
    return;
  }

  autoTags = reply.autoTags ?? [];
  settings = { ...settings, ...reply.autoSettings, tagMap: reply.autoSettings?.tagMap ?? {} };
  run = reply.run ?? run;
  rosters = reply.rosters ?? [];
  teamName = reply.rosterSettings?.teamName ?? '';
  exportedFiles = reply.exportHistory ?? [];

  // The jersey numbers come from the players saved in Settings.
  const rosterReply = await ask<{ ok?: boolean; players?: RosterPlayer[] }>({ type: 'GET_ROSTER' });
  players = rosterReply?.players ?? [];

  renderAll();
  renderExportHistory();
}

async function updateSettings(patch: Partial<AutoTagSettings>): Promise<void> {
  settings = { ...settings, ...patch };
  const reply = await ask<{ ok?: boolean; autoSettings?: AutoTagSettings }>({
    type: 'SET_AUTO_SETTINGS',
    payload: patch
  });
  if (reply && reply.autoSettings) {
    settings = { ...settings, ...reply.autoSettings };
  }
  renderControl();
}

// ---------- the answers, read from Settings ----------

/** The jersey numbers ice time is counted for: your saved players' numbers, else the saved roster. */
function rosterNumbers(): number[] {
  const fromPlayers = players
    .map((player) => parseInt(player.number.replace(/[^0-9]/g, ''), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (fromPlayers.length > 0) return Array.from(new Set(fromPlayers));
  const saved = rosters[0]?.jerseyNumbers ?? settings.roster;
  return parseRoster(saved ?? '');
}

function directionText(): string {
  const first = settings.periodDirection?.first ?? settings.attackDirection;
  return first === 'left' ? 'Right → Left' : 'Left → Right';
}

/** The read-only lines: what auto tagging uses, all of it set in Settings. */
function renderInfoLines(): void {
  mockToggle.checked = settings.mockMode;
  autosendToggle.checked = settings.autoSend;

  infoRink.textContent = `Rink size: ${settings.rinkPreset === 'NHL' ? 'NHL (200 ft x 85 ft)' : 'IIHF (61 m x 30 m)'}`;
  infoColour.textContent = `My team colour: ${(settings.myTeamColor || '#2563EB').toUpperCase()}`;
  infoDirection.textContent = `Attacking in the 1st period: ${directionText()}`;

  const numbers = rosterNumbers();
  const name = teamName.trim();
  if (numbers.length === 0) {
    infoRoster.textContent = 'Roster: no jersey numbers saved yet — add your players in Settings.';
  } else {
    infoRoster.textContent = `Roster: ${name ? `${name} — ` : ''}${numbers.join(', ')}`;
  }
}

// ---------- the last problem the background ran into ----------

/** The one line in Settings: what the background last had a problem with, and when. */
function renderDiagnostics(waiting = false): void {
  diagnosticsLine.textContent = diagnosticsLineText(diagnosticsRecord, waiting);
  const hasRecord = !waiting && diagnosticsRecord !== null;
  diagnosticsCopyBtn.disabled = !hasRecord;
  diagnosticsClearBtn.disabled = !hasRecord;
}

async function loadDiagnostics(): Promise<void> {
  const reply = await ask<{ ok?: boolean; diagnostics?: Diagnostics | null }>({ type: 'GET_DIAGNOSTICS' });

  if (!reply || reply.ok !== true) {
    diagnosticsRecord = null;
    renderDiagnostics(true);
    return;
  }

  diagnosticsRecord = reply.diagnostics ?? null;
  renderDiagnostics();
}

async function clearDiagnostics(): Promise<void> {
  diagnosticsClearBtn.disabled = true;

  const reply = await ask<{ ok?: boolean }>({ type: 'CLEAR_DIAGNOSTICS' });

  if (!reply || reply.ok !== true) {
    renderDiagnostics();
    showBanner('That line did not clear just now. Press Clear again in a moment.', true);
    return;
  }

  diagnosticsRecord = null;
  renderDiagnostics();
}

async function copyDiagnostics(): Promise<void> {
  if (!diagnosticsRecord) return;

  try {
    await navigator.clipboard.writeText(diagnosticsRecord.message);
    showBanner('Copied. You can paste it into a message now.');
  } catch (_err) {
    showBanner('The message was not copied. Select the line and copy it by hand.', true);
  }
}

// ---------- rendering ----------

function renderAll(): void {
  renderControl();
  renderInfoLines();
  renderTimeline();
  renderRink();
  renderTotals();
  renderToi();
}

function statusText(): string {
  if (!pageHasVideo && !run.active) {
    return 'This doesn\'t work on Chrome\'s own pages. Open your game video in a normal tab, then press Start tracking.';
  }
  if (run.status === 'starting') return run.statusNote || 'Getting the video…';
  if (run.status === 'nopage') {
    return run.statusNote || 'This panel needs a page with a video. Open your game video, then start tracking.';
  }
  if (run.status === 'refused') {
    return (
      run.statusNote ||
      'Chrome did not share this tab\'s video. Allow tab capture when Chrome asks, then start tracking again.'
    );
  }
  if (run.status === 'running') {
    const base = run.mockMode
      ? 'Model files not found — sample data is being used'
      : `Local model files loaded. Faceoff dots: ${run.dotsModel === true ? 'model' : 'rink layout'}.`;
    return run.rateNote ? `${base} ${run.rateNote}` : base;
  }
  if (run.events.length > 0) return 'Tracking is off. Your last events are still listed below.';
  return 'Tracking is off. Press Start tracking to watch the game video.';
}

/** The one line under Start tracking that names what to do next, when there is something. */
function renderStartReason(): void {
  const line = canStartOk ? '' : CAN_START_REASONS[canStartReason];
  if (run.active || !pageHasVideo || !line) {
    startReason.hidden = true;
    startReason.textContent = '';
    return;
  }
  startReason.hidden = false;
  startReason.textContent = line;
}

/** The players the page search found, so the coach can see which one the extension picked. */
function renderPlayerList(): void {
  if (videoPlayers.length === 0) {
    playerListLine.hidden = true;
    playerListLine.textContent = '';
    return;
  }

  const parts = videoPlayers.map((player) => {
    const size = `${player.width} × ${player.height}`;
    if (player.picked) return `${size} (in use${player.inFrame ? ', inside a frame' : ''})`;
    return player.inFrame ? `${size} (inside a frame)` : size;
  });

  playerListLine.hidden = false;
  playerListLine.textContent = `Video players found: ${parts.join(' · ')}`;
}

/** Asks the background whether this tab's player is ready, so the one line names the right thing. */
async function checkCanStart(): Promise<void> {
  if (checkingCanStart) {
    pendingCanStart = true;
    return;
  }
  checkingCanStart = true;

  const reply = await ask<{
    ok?: boolean;
    reason?: CanStartReason;
    tabId?: number | null;
    players?: VideoPlayerInfo[];
  }>({ type: 'CHECK_CAN_START' });

  checkingCanStart = false;

  if (!reply) {
    // The background did not answer: the button stays usable and a press says what happened.
    canStartOk = true;
    canStartReason = 'offline';
  } else if (reply.ok === true) {
    canStartOk = true;
    canStartReason = 'offline';
  } else {
    canStartOk = false;
    canStartReason = reply.reason ?? 'no_video';
  }

  videoPlayers = reply?.players ?? [];
  // The tab the check looked at is the one Start tracking will use.
  if (reply?.tabId !== undefined && reply?.tabId !== null) currentTabId = reply.tabId;

  renderControl();

  if (pendingCanStart) {
    pendingCanStart = false;
    void checkCanStart();
  }
}

function renderControl(): void {
  if (busyStarting) {
    startBtn.textContent = 'Getting the video…';
    startBtn.disabled = true;
  } else {
    startBtn.textContent = run.active ? 'Stop tracking' : 'Start tracking';
    // A page whose player is still loading can be started from: the press looks again.
    const waitingOnPlayer = canStartReason === 'loading';
    startBtn.disabled = !run.active && (!pageHasVideo || (!canStartOk && !waitingOnPlayer));
  }

  renderStartReason();
  renderPlayerList();

  const text = statusText();
  statusLine.textContent = text;
  statusLine.classList.toggle(
    'warn',
    (!pageHasVideo && !run.active) || (run.status !== 'running' && run.status !== 'stopped')
  );

  const dotsReason = run.dotsNote ?? '';
  dotsLine.hidden = !run.active;
  if (run.dotsModel === true) {
    dotsLine.textContent = 'Faceoff dots: model';
  } else if (dotsReason) {
    dotsLine.textContent = 'Faceoff dots: rink layout — file could not be read';
  } else {
    dotsLine.textContent = 'Faceoff dots: rink layout';
  }
  dotsNote.hidden = !(run.active && dotsReason.length > 0);
  dotsNote.textContent = dotsReason;

  mockStrip.hidden = !(run.active && run.mockMode);
}

function visibleEvents(): AutoEvent[] {
  // An event with no auto tag chosen yet waits out of sight until one is picked.
  return run.events.filter((ev) => Boolean(autoTagFor(ev.kind)));
}

function renderTimeline(): void {
  const events = visibleEvents();
  timelineBody.innerHTML = '';
  eventCount.textContent = `${events.length} event${events.length === 1 ? '' : 's'}`;
  timelineEmpty.hidden = events.length > 0;

  for (const ev of events) {
    const tr = document.createElement('tr');
    if (ev.id === selectedEventId) tr.className = 'selected';
    tr.onclick = () => {
      jumpToEvent(ev);
    };

    const tag = autoTagFor(ev.kind);

    const timeCell = document.createElement('td');
    timeCell.textContent = formatTime(ev.timeSec);

    const eventCell = document.createElement('td');
    const swatch = document.createElement('span');
    swatch.className = 'event-swatch';
    swatch.style.backgroundColor = tag ? tag.color : '#64748B';
    eventCell.appendChild(swatch);
    const eventLabel = document.createElement('span');
    eventLabel.textContent = kindTitle(ev.kind);
    eventCell.appendChild(eventLabel);

    if (ev.kind === 'shotAttempt') {
      const select = document.createElement('select');
      select.className = 'outcome-select';
      select.title = 'Set the shot outcome';
      for (const outcome of SHOT_OUTCOMES) {
        const option = document.createElement('option');
        option.value = outcome;
        option.textContent = outcome;
        select.appendChild(option);
      }
      select.value = SHOT_OUTCOMES.includes(ev.outcome) ? ev.outcome : 'Shot Attempt';
      select.onchange = () => {
        setOutcome(ev.id, select.value);
      };
      select.onclick = (event) => event.stopPropagation();
      const wrap = document.createElement('div');
      wrap.appendChild(select);
      eventCell.appendChild(wrap);
    }

    const teamCell = document.createElement('td');
    teamCell.textContent = teamLabel(ev.team);

    const jerseyCell = document.createElement('td');
    jerseyCell.textContent = ev.jersey === null ? '—' : String(ev.jersey);

    const locationCell = document.createElement('td');
    if (ev.faceoffSource === 'dots') {
      const dot = document.createElement('span');
      dot.className = 'faceoff-dot';
      dot.title = 'Snapped to a faceoff dot the model found on the ice';
      locationCell.appendChild(dot);
    }
    locationCell.appendChild(document.createTextNode(ev.locationLabel || '—'));

    const xCell = document.createElement('td');
    xCell.textContent = ev.rinkX.toFixed(1);

    const yCell = document.createElement('td');
    yCell.textContent = ev.rinkY.toFixed(1);

    const sendCell = document.createElement('td');
    const sendBtn = document.createElement('button');
    sendBtn.className = 'btn-send';
    sendBtn.textContent = ev.saved ? 'Sent' : 'Send to clips';
    sendBtn.disabled = ev.saved;
    sendBtn.title = ev.saved ? 'Already in your clips' : 'Add this event to your auto tags playlist';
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

function renderRink(): void {
  rinkSvg.innerHTML = '';
  const preset = settings.rinkPreset === 'NHL' ? { length: 60.96, width: 25.91, blue: 7.62 } : { length: 61, width: 30, blue: 8.83 };
  const halfL = preset.length / 2;
  const halfW = preset.width / 2;
  rinkSvg.setAttribute('viewBox', `${-halfL - 2} ${-halfW - 2} ${preset.length + 4} ${preset.width + 4}`);

  const ns = 'http://www.w3.org/2000/svg';
  const add = (name: string, attrs: Record<string, string | number>): SVGElement => {
    const el = document.createElementNS(ns, name);
    for (const [key, value] of Object.entries(attrs)) {
      el.setAttribute(key, String(value));
    }
    rinkSvg.appendChild(el);
    return el;
  };

  add('rect', {
    x: -halfL,
    y: -halfW,
    width: preset.length,
    height: preset.width,
    rx: halfW * 0.35,
    ry: halfW * 0.35,
    class: 'rink-board'
  });
  add('line', { x1: 0, y1: -halfW, x2: 0, y2: halfW, class: 'rink-line red' });
  add('line', { x1: -preset.blue, y1: -halfW, x2: -preset.blue, y2: halfW, class: 'rink-line blue' });
  add('line', { x1: preset.blue, y1: -halfW, x2: preset.blue, y2: halfW, class: 'rink-line blue' });
  add('circle', { cx: 0, cy: 0, r: 4.5, class: 'rink-circle' });
  add('circle', { cx: 0, cy: 0, r: 0.4, class: 'rink-dot' });

  // The faceoff dots the dots model found on the newest frame, before a drop is snapped to one.
  for (const dot of detectedDots) {
    add('circle', { cx: dot.x, cy: -dot.y, r: 0.7, class: 'model-dot' });
  }

  const events = visibleEvents();
  rinkDesc.textContent =
    events.length > 0
      ? 'Where the events happened on the ice. Choose a row to highlight its mark.'
      : 'No events yet. Press Start tracking to see where events happen.';

  for (const ev of events) {
    const tag = autoTagFor(ev.kind);
    const marker = document.createElementNS(ns, 'circle');
    marker.setAttribute('cx', String(ev.rinkX));
    marker.setAttribute('cy', String(-ev.rinkY));
    marker.setAttribute('r', ev.id === selectedEventId ? '1.1' : '0.8');
    marker.setAttribute('class', `event-marker${ev.id === selectedEventId ? ' selected' : ''}`);
    marker.setAttribute('fill', tag ? tag.color : '#64748B');

    const title = document.createElementNS(ns, 'title');
    title.textContent = `${formatTime(ev.timeSec)} ${kindTitle(ev.kind)}${ev.locationLabel ? ` — ${ev.locationLabel}` : ''}`;
    marker.appendChild(title);

    marker.addEventListener('click', () => {
      jumpToEvent(ev);
    });
    rinkSvg.appendChild(marker);
  }
}

function countKind(kind: AutoEventKind): number {
  return run.events.filter((ev) => ev.kind === kind).length;
}

function countShots(team: 'for' | 'against', outcome: string): number {
  return run.events.filter(
    (ev) => ev.kind === 'shotAttempt' && ev.team === team && ev.outcome === outcome
  ).length;
}

function renderTotals(): void {
  totalsList.innerHTML = '';

  const addGroup = (title: string): void => {
    const group = document.createElement('div');
    group.className = 'totals-group';
    group.textContent = title;
    totalsList.appendChild(group);
  };

  const addRow = (label: string, value: number | string): void => {
    const row = document.createElement('div');
    row.className = 'total-row';
    const labelEl = document.createElement('span');
    labelEl.textContent = label;
    const valueEl = document.createElement('span');
    valueEl.className = 'total-value';
    valueEl.textContent = String(value);
    row.appendChild(labelEl);
    row.appendChild(valueEl);
    totalsList.appendChild(row);
  };

  addGroup('Zone Exits');
  addRow('Zone Exits For', countKind('zoneExitFor'));
  addRow('Zone Exits Against', countKind('zoneExitAgainst'));

  addGroup('Zone Entries');
  addRow('Zone Entries For', countKind('zoneEntryFor'));
  addRow('Zone Entries Against', countKind('zoneEntryAgainst'));

  addGroup('Shot Attempts');
  for (const outcome of SHOT_OUTCOMES) {
    addRow(`Shot Attempts For — ${outcome}`, countShots('for', outcome));
    addRow(`Shot Attempts Against — ${outcome}`, countShots('against', outcome));
  }

  addGroup('Faceoffs');
  addRow('Faceoffs Won', countKind('faceoffWon'));
  addRow('Faceoffs Lost', countKind('faceoffLost'));
  addRow('Faceoffs Contested', countKind('faceoffContested'));

  const hasEvents = run.events.length > 0;
  // The two event files also carry the clips tagged by hand on the game page,
  // which cannot be counted from here, so these buttons stay ready.
  exportTimelineBtn.disabled = false;
  exportTotalsBtn.disabled = !hasEvents;
  exportToiBtn.disabled = false;
  exportTaggedBtn.disabled = false;
}

interface ToiRow {
  jersey: number;
  shifts: number;
  totalSec: number;
  avgSec: number;
}

function computeToi(): ToiRow[] {
  const numbers = rosterNumbers();
  const rows: ToiRow[] = [];

  for (const jersey of numbers) {
    const raw: ShiftInterval[] = run.shifts
      .filter((s) => s.jersey === jersey)
      .sort((a, b) => a.startSec - b.startSec);

    // Gaps under 4 seconds belong to the same shift.
    const merged: Array<{ startSec: number; endSec: number }> = [];
    for (const shift of raw) {
      const last = merged[merged.length - 1];
      if (last && shift.startSec - last.endSec <= TOI_GAP_MERGE_SEC) {
        last.endSec = Math.max(last.endSec, shift.endSec);
      } else {
        merged.push({ startSec: shift.startSec, endSec: shift.endSec });
      }
    }

    // Runs under 5 seconds are stray detections, not shifts.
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

function renderToi(): void {
  const rows = computeToi();
  toiBody.innerHTML = '';
  toiEmpty.hidden = rows.length > 0;

  if (rows.length === 0) {
    toiEmpty.textContent = 'No jersey numbers saved yet — add your players in Settings to see ice time here.';
    return;
  }

  for (const row of rows) {
    const tr = document.createElement('tr');
    const cells = [
      String(row.jersey),
      String(row.shifts),
      formatMillis(row.totalSec),
      row.avgSec > 0 ? row.avgSec.toFixed(1) : '0.0'
    ];
    for (const value of cells) {
      const td = document.createElement('td');
      td.textContent = value;
      tr.appendChild(td);
    }
    toiBody.appendChild(tr);
  }
}

// ---------- actions ----------

/** A short line naming each model file and whether the models folder has it now. */
function modelFilesLine(files: ModelFileState[]): string {
  if (files.length === 0) return '';
  const parts = files.map((file) => `${file.file} ${file.found ? 'found' : 'not found'}`);
  return `Model files: ${parts.join(' · ')}.`;
}

async function retryModelFiles(): Promise<void> {
  retryModelsBtn.disabled = true;
  retryNote.hidden = false;
  retryNote.textContent = 'Checking model files…';

  const reply = await ask<{ ok?: boolean; message?: string; files?: ModelFileState[]; run?: AutoRunState }>({
    type: 'RETRY_MODELS'
  });

  retryModelsBtn.disabled = false;

  if (!reply || reply.ok !== true) {
    retryNote.textContent =
      reply?.message || 'The model files could not be checked just now. Press Retry model files again.';
    return;
  }

  if (reply.run) run = reply.run;
  retryNote.textContent = modelFilesLine(reply.files ?? []);
  renderControl();
}

async function startTracking(): Promise<void> {
  if (currentTabId === null) {
    showBanner('Open your game video in this window, then start tracking again.', true);
    return;
  }

  busyStarting = true;
  renderControl();

  const reply = await ask<{ ok?: boolean; message?: string; run?: AutoRunState }>({
    type: 'START_AUTO_TAG',
    payload: { tabId: currentTabId }
  });

  busyStarting = false;

  if (!reply || reply.ok !== true) {
    if (reply?.run) run = reply.run;
    renderControl();
    showBanner(
      reply?.message || 'The video did not start being watched. Open your game video, then start tracking again.',
      true
    );
    return;
  }

  if (reply.run) run = reply.run;
  renderControl();
}

async function stopTracking(): Promise<void> {
  if (currentTabId === null) {
    showBanner('Open your game video in this window, then stop tracking again.', true);
    return;
  }

  // Write through the events the coach has not sent yet, then stop.
  const pending = await ask<{ ok?: boolean; savedCount?: number; message?: string }>({
    type: 'SAVE_PENDING_EVENTS',
    payload: { tabId: currentTabId }
  });

  await ask<{ ok?: boolean; run?: AutoRunState }>({ type: 'STOP_AUTO_TAG' });

  if (pending && pending.savedCount && pending.savedCount > 0) {
    showBanner(`Saved ${pending.savedCount} more event${pending.savedCount === 1 ? '' : 's'} to your clips.`);
  } else if (pending && pending.ok === false && pending.message) {
    showBanner(pending.message, true);
  }
}

async function jumpToEvent(ev: AutoEvent): Promise<void> {
  selectedEventId = ev.id;
  renderTimeline();
  renderRink();

  if (currentTabId === null) {
    showBanner('Open the game video in this window, then click the row again.', true);
    return;
  }

  try {
    const reply = (await chrome.tabs.sendMessage(currentTabId, {
      type: 'JUMP_TO',
      payload: { timeSec: Math.max(0, ev.timeSec - JUMP_BACK_SEC) }
    } as MessageEnvelope)) as { ok?: boolean; message?: string } | undefined;

    if (reply && reply.ok === false) {
      showBanner(reply.message || 'The video could not be moved to that moment.', true);
    }
  } catch (_err) {
    showBanner('Open the game video in this window, then click the row again.', true);
  }
}

async function setOutcome(eventId: string, outcome: string): Promise<void> {
  const reply = await ask<{ ok?: boolean; run?: AutoRunState }>({
    type: 'SET_EVENT_OUTCOME',
    payload: { eventId, outcome }
  });

  if (!reply || reply.ok !== true) {
    showBanner('The shot outcome did not save. Choose it again.', true);
    return;
  }

  if (reply.run) run = reply.run;
  renderTimeline();
  renderTotals();
  renderRink();
}

async function sendEventToClips(eventId: string): Promise<void> {
  const reply = await ask<{ ok?: boolean; message?: string; savedCount?: number; run?: AutoRunState }>({
    type: 'SAVE_AUTO_EVENT',
    payload: { eventId }
  });

  if (reply?.run) run = reply.run;
  renderAll();

  if (!reply || reply.ok !== true) {
    showBanner(reply?.message || 'The event did not reach your clips. Reload the game page and try again.', true);
    return;
  }

  if (reply.message) {
    showBanner(reply.message, true);
    return;
  }

  showBanner('Added the event to your auto clips.');
}

// ---------- spreadsheet files ----------

function csvValue(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function toCsv(rows: string[][]): string {
  return `${rows.map((row) => row.map(csvValue).join(',')).join('\r\n')}\r\n`;
}

function downloadCsv(fileName: string, csv: string): void {
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function saveCsv(fileName: string, rows: string[][]): void {
  try {
    downloadCsv(fileName, toCsv(rows));
    exportMessage.textContent = `Saved ${fileName} to your downloads.`;
  } catch (_err) {
    exportMessage.textContent = `Could not save ${fileName}. Press the button again to try once more.`;
  }
}

/** The clips the coach tagged by hand on the game page, read for the event spreadsheets. */
async function fetchManualClips(): Promise<{ clips: ManualClipRow[]; note: string }> {
  const missing = 'Open the game video in this window to include the clips you tagged by hand.';
  const tabId = run.tabId ?? currentTabId;
  if (tabId === null) return { clips: [], note: missing };

  try {
    const reply = (await chrome.tabs.sendMessage(tabId, { type: 'GET_MANUAL_CLIPS' } as MessageEnvelope)) as
      | ManualClipsReply
      | undefined;
    if (!reply || reply.ok !== true) {
      return { clips: [], note: reply?.message || missing };
    }
    return { clips: reply.clips ?? [], note: '' };
  } catch (_err) {
    return { clips: [], note: missing };
  }
}

/** Adds the line about hand-tagged clips when they could not be read from the game page. */
function noteMissingManual(note: string): void {
  if (!note) return;
  exportMessage.textContent = `${exportMessage.textContent} ${note}`;
}

/** Which model a faceoff was snapped by, in the words the spreadsheet uses. */
function faceoffSourceLabel(ev: AutoEvent): string {
  if (ev.faceoffSource === 'dots') return 'Dots model';
  if (ev.faceoffSource === 'rink') return 'Rink layout';
  return '';
}

function eventRows(manualClips: ManualClipRow[]): string[][] {
  const rows: string[][] = [
    ['Time', 'Event', 'Team', 'Jersey #', 'Location', 'X', 'Y', 'Faceoff Source', 'Source']
  ];

  // Auto events and clips tagged by hand, together in the order they happened in the video.
  const entries: Array<{ timeSec: number; row: string[] }> = [];

  for (const ev of visibleEvents()) {
    entries.push({
      timeSec: ev.timeSec,
      row: [
        formatTime(ev.timeSec),
        ev.kind === 'shotAttempt' ? ev.outcome : kindTitle(ev.kind),
        teamLabel(ev.team),
        ev.jersey === null ? '' : String(ev.jersey),
        ev.locationLabel,
        ev.rinkX.toFixed(1),
        ev.rinkY.toFixed(1),
        faceoffSourceLabel(ev),
        'Auto'
      ]
    });
  }

  for (const clip of manualClips) {
    entries.push({
      timeSec: clip.startSec,
      row: [
        formatTime(clip.startSec),
        `${clip.tagName} — ${clip.description}`,
        '',
        '',
        '',
        '',
        '',
        '',
        'Manual'
      ]
    });
  }

  entries.sort((a, b) => a.timeSec - b.timeSec);
  for (const entry of entries) rows.push(entry.row);
  return rows;
}

const NO_EVENTS_LINE =
  'There are no tagged events to export yet. Start tracking or tag a moment, then press the export button again.';

async function exportTimeline(): Promise<void> {
  const manual = await fetchManualClips();
  if (visibleEvents().length === 0 && manual.clips.length === 0) {
    exportMessage.textContent = manual.note || NO_EVENTS_LINE;
    return;
  }
  saveCsv('game_event_timeline.csv', eventRows(manual.clips));
  noteMissingManual(manual.note);
}

/** The characters a file name cannot hold. */
const FILE_NAME_BAD_CHARS = /[\\/:*?"<>|]/g;

/** The date of the export, written month-day-year with hyphens, in the browser's own time. */
function exportDateStamp(date: Date): string {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return `${month < 10 ? '0' : ''}${month}-${day < 10 ? '0' : ''}${day}-${date.getFullYear()}`;
}

function taggedFileName(): string {
  const start = teamName.replace(FILE_NAME_BAD_CHARS, '').trim() || 'Team';
  return `${start} - ${exportDateStamp(new Date())}.csv`;
}

async function exportTaggedEvents(): Promise<void> {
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

/** Keeps the file just exported so it can be downloaded again without exporting again. */
async function rememberExport(fileName: string, csv: string): Promise<void> {
  const reply = await ask<{ ok?: boolean; exports?: ExportedFile[] }>({
    type: 'SAVE_EXPORT_HISTORY',
    payload: { fileName, csv }
  });
  if (reply?.exports) {
    exportedFiles = reply.exports;
    renderExportHistory();
  }
}

function renderExportHistory(): void {
  exportHistoryEl.innerHTML = '';

  if (exportedFiles.length === 0) {
    exportHistoryEl.hidden = true;
    return;
  }

  exportHistoryEl.hidden = false;

  const title = document.createElement('div');
  title.className = 'export-history-title';
  title.textContent = 'Files you have exported';
  exportHistoryEl.appendChild(title);

  for (const file of exportedFiles) {
    const row = document.createElement('div');
    row.className = 'export-history-row';

    const name = document.createElement('span');
    name.className = 'export-history-name';
    name.textContent = file.fileName;

    const againBtn = document.createElement('button');
    againBtn.className = 'btn btn-subtle btn-sm';
    againBtn.textContent = 'Download again';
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

function exportTotals(): void {
  const rows: string[][] = [['Category', 'Value']];
  rows.push(['Zone Exits For', String(countKind('zoneExitFor'))]);
  rows.push(['Zone Exits Against', String(countKind('zoneExitAgainst'))]);
  rows.push(['Zone Entries For', String(countKind('zoneEntryFor'))]);
  rows.push(['Zone Entries Against', String(countKind('zoneEntryAgainst'))]);
  for (const outcome of SHOT_OUTCOMES) {
    rows.push([`Shot Attempts For — ${outcome}`, String(countShots('for', outcome))]);
    rows.push([`Shot Attempts Against — ${outcome}`, String(countShots('against', outcome))]);
  }
  rows.push(['Faceoffs Won', String(countKind('faceoffWon'))]);
  rows.push(['Faceoffs Lost', String(countKind('faceoffLost'))]);
  rows.push(['Faceoffs Contested', String(countKind('faceoffContested'))]);
  saveCsv('game_totals_summary.csv', rows);
}

function exportToi(): void {
  const rows: string[][] = [['Jersey #', 'Shifts', 'TOI (MM:SS)', 'Avg Shift (s)']];
  for (const row of computeToi()) {
    rows.push([
      String(row.jersey),
      String(row.shifts),
      formatMillis(row.totalSec),
      row.avgSec > 0 ? row.avgSec.toFixed(1) : '0.0'
    ]);
  }
  saveCsv('my_team_toi_shifts.csv', rows);
}

// ---------- wiring ----------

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
  timelineTabBtn.classList.add('active');
  totalsTabBtn.classList.remove('active');
  timelineTab.hidden = false;
  totalsTab.hidden = true;
};

totalsTabBtn.onclick = () => {
  totalsTabBtn.classList.add('active');
  timelineTabBtn.classList.remove('active');
  totalsTab.hidden = false;
  timelineTab.hidden = true;
  // Ice time is recomputed each time the tab is shown.
  renderToi();
  renderTotals();
};

settingsToggleBtn.onclick = () => {
  settingsPanel.hidden = !settingsPanel.hidden;
  settingsToggleBtn.title = settingsPanel.hidden ? 'Show the tracking settings' : 'Hide the tracking settings';
};

/** The red X: closes the side panel this page is shown in. */
async function closeSidePanel(): Promise<void> {
  const sidePanelApi = chrome.sidePanel as unknown as {
    close?: (options: { windowId?: number }) => Promise<void>;
  };

  // Chrome 141 and later can close the panel straight away.
  if (typeof sidePanelApi.close === 'function') {
    try {
      const win = await chrome.windows.getCurrent();
      await sidePanelApi.close({ windowId: win.id! });
      return;
    } catch (_err) {
      // Not available in this Chrome: fall through to closing the panel window itself.
    }
  }

  window.close();

  // Still on screen after a moment: say what to do instead of doing nothing.
  setTimeout(() => {
    if (document.visibilityState === 'visible') {
      showBanner('Close this panel with the X at the top of Chrome\'s side bar.', true);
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

// A new problem written by the background shows up in this line without reopening the panel.
chrome.storage.onChanged.addListener((changes) => {
  if (!changes.diagnostics) return;
  diagnosticsRecord = (changes.diagnostics.newValue as Diagnostics | undefined) ?? null;
  renderDiagnostics();
});

chrome.runtime.onMessage.addListener((message: MessageEnvelope) => {
  if (message.type === 'AUTO_STATE_UPDATED') {
    run = message.payload.run;
    if (!run.active) detectedDots = [];
    renderAll();
  }
  if (message.type === 'AUTO_DOTS_UPDATED') {
    detectedDots = message.payload.dots ?? [];
    renderRink();
  }
  return undefined;
});

/** Reads which tab is in front of the coach, so the check looks at the page they are watching. */
async function readActiveTab(): Promise<void> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  currentTabId = tab?.id ?? null;
  // Chrome's own pages cannot be watched by any extension: only a web address can hold a video.
  pageHasVideo = /^https?:\/\//i.test(tab?.url ?? '');
}

/** The tab in front changed or the page reloaded: the line is worked out again. */
async function recheckCurrentTab(): Promise<void> {
  await readActiveTab();
  renderAll();
  await checkCanStart();
}

chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (tabId === currentTabId && info.status === 'complete') {
    void recheckCurrentTab();
  }
});

chrome.tabs.onActivated.addListener(() => {
  void recheckCurrentTab();
});

async function boot(): Promise<void> {
  await readActiveTab();
  await loadState();
  await loadDiagnostics();
  await checkCanStart();
}

boot();
