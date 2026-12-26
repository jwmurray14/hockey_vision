export interface Tag {
  id: string;
  name: string;
  color: string;
  order: number;
  preSec: number;
  postSec: number;
}

export interface Clip {
  id: string;
  tagId: string;
  description: string;
  startSec: number;
  durationSec: number;
  createdAt: number;
  /** When set, the clip plays until this video time instead of using the tag's after-buffer. */
  endSec?: number;
  /** 'auto' when auto tagging made this clip. Missing is read as a manual clip. */
  source?: 'auto';
  origin?: 'manual' | 'auto';
  rinkX?: number;
  rinkY?: number;
  locationLabel?: string;
  kind?: AutoEventKind;
  outcome?: string;
  /** How a faceoff was given its location, for review only. */
  faceoffSource?: FaceoffSource;
}

/** How a faceoff got its location: from the dots model on the ice, or from the rink layout. */
export type FaceoffSource = 'dots' | 'rink';

/** A tag auto tagging files its events under. Its own list, never mixed with your manual tags. */
export interface AutoTag {
  id: string;
  name: string;
  color: string;
  order: number;
  origin: 'auto';
  preSec: number;
  postSec: number;
}

/** The kinds of event auto tagging can mark. */
export type AutoEventKind =
  | 'zoneExitFor'
  | 'zoneEntryFor'
  | 'zoneExitAgainst'
  | 'zoneEntryAgainst'
  | 'shotAttempt'
  | 'faceoffWon'
  | 'faceoffLost'
  | 'faceoffContested';

/** One event on the auto tagging timeline. */
export interface AutoEvent {
  id: string;
  timeSec: number;
  kind: AutoEventKind;
  team: 'for' | 'against';
  jersey: number | null;
  locationLabel: string;
  rinkX: number;
  rinkY: number;
  outcome: string;
  /** Set on faceoffs: whether the spot came from the dots model or the rink layout. */
  faceoffSource?: FaceoffSource;
  /** The situation when the event happened: 'Even Strength', 'Power Play', 'Penalty Kill'… */
  gameState?: string;
  /** The strength on the ice when the event happened, for example '5v4'. */
  strength?: string;
  /** Skaters my team had on the ice, goalies and referees left out. */
  mySkaters?: number;
  /** Skaters the opponent had on the ice, goalies and referees left out. */
  oppSkaters?: number;
  /** True once the event has been saved as a clip. */
  saved: boolean;
}

/** The game state the tracking worker is showing now, on the pill and on every new event. */
export interface GameStateSnapshot {
  /** Skaters my team has on the ice, goalies and referees left out. */
  mySkaters: number;
  /** Skaters the opponent has on the ice, goalies and referees left out. */
  oppSkaters: number;
  /** 'Even Strength', 'Power Play', 'Penalty Kill', 'Extra Attacker For/Against' or 'Other (NvM)'. */
  gameState: string;
  /** The pair in use, for example '5v4': from the count, or the strength locked by hand. */
  strength: string;
  /** True when the strength was locked by hand instead of being counted. */
  manual: boolean;
}

/** One event as the tracking worker sends it, before it is given an id. */
export interface WorkerEvent {
  timeSec: number;
  kind: AutoEventKind;
  team: 'for' | 'against';
  jersey: number | null;
  locationLabel: string;
  rinkX: number;
  rinkY: number;
  outcome: string;
  faceoffSource?: FaceoffSource;
  gameState: string;
  strength: string;
  mySkaters: number;
  oppSkaters: number;
}

/** One stretch of ice time for a jersey number. */
export interface ShiftInterval {
  jersey: number;
  startSec: number;
  endSec: number;
}

/** A spot on the ice, in centred metres. */
export interface RinkPoint {
  x: number;
  y: number;
}

export interface AutoTagSettings {
  active: boolean;
  rinkPreset: 'IIHF' | 'NHL';
  myTeamColor: string;
  /** The opponent's jersey colour, so the skater count can tell the two sides apart. */
  oppTeamColor?: string;
  /** 'auto' to use the counted strength, or a strength like '5v4' locked by hand. */
  strengthOverride?: string;
  attackDirection: 'left' | 'right';
  /** Which way the team attacks in the 1st period, asked once when auto tagging starts. */
  periodDirection?: { first: 'left' | 'right' };
  /** Where the tracker lives: floating on the game page, or docked in Chrome's side bar. */
  trackerPlacement?: 'page' | 'sidepanel';
  roster: string;
  fps: number;
  mockMode: boolean;
  /** True when the live tracking overlay is drawn on the game video. Off by default. */
  overlay?: boolean;
  tagMap: Record<string, string>;
  autoSend: boolean;
}

/** One player box the tracking worker found on a frame, in the captured frame's pixels. */
export interface OverlayPlayerBox {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 'mine' for the team in the coach's colour, 'opp' for the other, 'unknown' when unreadable. */
  team: 'mine' | 'opp' | 'unknown';
  score: number;
  label: string;
}

/** The puck box the tracking worker found on a frame, in the captured frame's pixels. */
export interface OverlayPuckBox {
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
}

/** One frame's detections, sent to the game page so the overlay can draw them. Never stored. */
export interface AutoBoxes {
  tabId: number;
  timeSec: number;
  /** The size of the captured frame the boxes are measured in (640 x 360). */
  width: number;
  height: number;
  players: OverlayPlayerBox[];
  puck: OverlayPuckBox | null;
}

export interface SavedRoster {
  id: string;
  name: string;
  jerseyNumbers: string;
}

/** One player on the coach's saved roster, kept from game to game. */
export interface RosterPlayer {
  id: string;
  teamName: string;
  /** Home jersey colour as the coach typed it, e.g. "Blue" or "#2563EB". */
  homeColor: string;
  awayColor: string;
  number: string;
  name: string;
  position: string;
  /** "Left", "Right", or whatever was typed in the file. */
  handedness: string;
}

export type AutoRunStatus = 'stopped' | 'starting' | 'running' | 'nopage' | 'refused';

/** One model file the tracking worker checked in the models folder. */
export interface ModelFileState {
  /** players, puck, rink, jerseys or dots. */
  name: string;
  /** The file name in the models folder. */
  file: string;
  found: boolean;
}

/** The one saved setting for the roster: the team name the exported file name starts with. */
export interface RosterSettings {
  teamName: string;
}

/** One file the coach exported, kept so it can be downloaded again without exporting again. */
export interface ExportedFile {
  id: string;
  fileName: string;
  csv: string;
  exportedAt: number;
}

/**
 * The last problem the background worker ran into, in a few plain words and the moment it
 * happened, so the line in Settings can be read without Chrome's balloon.
 */
export interface Diagnostics {
  message: string;
  at: number;
}

/** What the tracking run has so far. Held for the run only. */
export interface AutoRunState {
  tabId: number | null;
  active: boolean;
  status: AutoRunStatus;
  statusNote: string;
  mockMode: boolean;
  rateNote: string;
  /** True when the faceoff dots model was found and read. */
  dotsModel?: boolean;
  /** Why the dots model could not be read, when it was missing or unreadable. */
  dotsNote?: string;
  /** The game state showing now, so the panel can read it when it opens. */
  gameState?: string;
  /** The strength showing now, for example '5v4'. */
  strength?: string;
  /** Skaters my team has on the ice now. */
  mySkaters?: number;
  /** Skaters the opponent has on the ice now. */
  oppSkaters?: number;
  events: AutoEvent[];
  shifts: ShiftInterval[];
}

/** One auto clip as it is handed to the game page to save. */
export interface ClipDraft {
  eventId: string;
  startSec: number;
  durationSec: number;
  tagId: string;
  description: string;
  source: 'auto';
  origin: 'auto';
  rinkX: number;
  rinkY: number;
  locationLabel: string;
  kind: AutoEventKind;
  outcome: string;
  faceoffSource?: FaceoffSource;
}

/** What the background script hands the offscreen page to start capture. */
export interface AutoStartPayload {
  streamId: string;
  tabId: number;
  settings: AutoTagSettings;
  runtimeScript: string;
  wasmPath: string;
  modelUrls: Record<string, string>;
  workerUrl: string;
}

export interface GameFingerprint {
  address: string;
  durationRounded: number | null;
  providerId: string | null;
}

export interface GameSession {
  fingerprint: GameFingerprint;
  title: string;
  clips: Clip[];
}

export interface Settings {
  defaultDurationSec: number;
  defaultPreSec: number;
  defaultPostSec: number;
}

export interface StorageData {
  tags?: Tag[];
  settings?: Settings;
  games?: Record<string, GameSession>;
  addressPreferences?: Record<string, string>;
  schemaVersion?: number;
  /** Auto tagging's own tag list, kept apart from `tags`. */
  autoTags?: AutoTag[];
  autoTagSettings?: Partial<AutoTagSettings>;
  autoRun?: AutoRunState;
  autoRosters?: SavedRoster[];
  /** The coach's players, saved once and used every game. */
  rosterPlayers?: RosterPlayer[];
  /** The team name the exported file name starts with. */
  rosterSettings?: RosterSettings;
  /** The files the coach has exported, newest first, so they can be downloaded again. */
  exportHistory?: ExportedFile[];
  /** The last problem the background worker ran into, shown in Settings. */
  diagnostics?: Diagnostics;
  /** The last few problems, newest first, so the older ones can be listed too. */
  diagnosticsHistory?: Diagnostics[];
}

/** One clip as the playlist shows it: already with the tag's buffers applied. */
export interface PlaylistClipInfo {
  id: string;
  tagId: string;
  description: string;
  startSec: number;
  from: number;
  to: number;
}

/** One clip the coach tagged by hand, as the game event spreadsheet reads it. */
export interface ManualClipRow {
  startSec: number;
  tagName: string;
  description: string;
}

/** Reply from the panel in the page when the spreadsheet asks for the hand-tagged clips. */
export interface ManualClipsReply {
  ok: boolean;
  message?: string;
  clips?: ManualClipRow[];
}

/** What the panel in the page tells the popup about its playlist. */
export interface PlaylistState {
  clips: PlaylistClipInfo[];
  currentClipIndex: number;
  isPlaying: boolean;
}

/** Reply from the panel in the page. */
export interface PanelReply {
  ok: boolean;
  message?: string;
  state?: PlaylistState;
  /** True when the page is still working out which game is open, so it is worth asking again. */
  retry?: boolean;
}

/** One video player the page search found, so the panel can show which one is in use. */
export interface VideoPlayerInfo {
  width: number;
  height: number;
  /** True for the player the extension attached itself to. */
  picked: boolean;
  /** True when the player sits inside a frame on the page. */
  inFrame: boolean;
}

export type MessageEnvelope =
  | { type: 'GET_TAGS' }
  | { type: 'SAVE_TAGS'; payload: { tags: Tag[]; settings?: Settings } }
  | { type: 'RESET_DEFAULT_TAGS' }
  | { type: 'RESOLVE_GAME'; payload: { fingerprint: GameFingerprint; title?: string } }
  | { type: 'PICK_GAME'; payload: { address: string; gameId: string } }
  | { type: 'SAVE_SESSION'; payload: { gameId: string; session: GameSession } }
  | { type: 'GET_ALL_GAMES' }
  | { type: 'TOGGLE_OVERLAY' }
  | { type: 'TAGS_UPDATED'; payload: { tags: Tag[]; settings: Settings } }
  | { type: 'SESSION_UPDATED'; payload: { gameId: string; session: GameSession } }
  | { type: 'GET_PLAYLIST_STATE' }
  | { type: 'GET_MANUAL_CLIPS' }
  | { type: 'PLAY_CLIP_INDEX'; payload: { index: number } }
  | { type: 'STEP_CLIP'; payload: { direction: 'up' | 'down' } }
  | { type: 'TAG_MOMENT'; payload: { tagId: string } }
  | { type: 'GET_PLAYER_TIME' }
  | { type: 'JUMP_TO'; payload: { timeSec: number } }
  | { type: 'ADD_CLIPS'; payload: ClipDraft[] }
  | { type: 'GET_AUTO_TAGS' }
  | { type: 'AUTO_TAGS_UPDATED'; payload: { autoTags: AutoTag[] } }
  | { type: 'GET_AUTO_STATE' }
  | { type: 'SET_AUTO_SETTINGS'; payload: Partial<AutoTagSettings> }
  | { type: 'START_AUTO_TAG'; payload: { tabId?: number } }
  | { type: 'STOP_AUTO_TAG' }
  | { type: 'AUTO_START'; payload: AutoStartPayload }
  | { type: 'AUTO_STOP' }
  | { type: 'AUTO_SETTINGS'; payload: AutoTagSettings }
  | { type: 'AUTO_EVENTS'; payload: { events: WorkerEvent[]; shifts: ShiftInterval[] } }
  | { type: 'AUTO_STATUS'; payload: { status: AutoRunStatus; note?: string; mockMode?: boolean; rateNote?: string; dotsModel?: boolean; dotsNote?: string } }
  | { type: 'AUTO_GAME_STATE'; payload: GameStateSnapshot }
  | { type: 'AUTO_DOTS'; payload: { dots: RinkPoint[] } }
  | { type: 'AUTO_DOTS_UPDATED'; payload: { dots: RinkPoint[] } }
  | { type: 'AUTO_STATE_UPDATED'; payload: { run: AutoRunState; resumed?: boolean } }
  | { type: 'GET_PLAYER_TIME_FOR_TAB'; payload: { tabId: number } }
  | { type: 'CHECK_CAN_START' }
  | { type: 'CHECK_VIDEO' }
  | { type: 'GET_TRACKER_PLACEMENT' }
  | { type: 'AUTO_OVERLAY'; payload: { overlay: boolean } }
  | { type: 'AUTO_BOXES'; payload: AutoBoxes }
  | { type: 'AUTO_BOXES_FRAME'; payload: { timeSec: number; width: number; height: number; players: OverlayPlayerBox[]; puck: OverlayPuckBox | null } }
  | { type: 'SET_EVENT_OUTCOME'; payload: { eventId: string; outcome: string } }
  | { type: 'SAVE_AUTO_EVENT'; payload: { eventId: string } }
  | { type: 'SAVE_PENDING_EVENTS'; payload: { tabId: number } }
  | { type: 'SAVE_AUTO_ROSTER'; payload: { name: string; jerseyNumbers: string } }
  | { type: 'DELETE_AUTO_ROSTER'; payload: { id: string } }
  | { type: 'GET_ROSTER' }
  | { type: 'SET_ROSTER_TEAM_NAME'; payload: { teamName: string } }
  | { type: 'RETRY_MODELS' }
  | { type: 'AUTO_RETRY_MODELS' }
  | { type: 'GET_DIAGNOSTICS' }
  | { type: 'CLEAR_DIAGNOSTICS' }
  | { type: 'GET_EXPORT_HISTORY' }
  | { type: 'SAVE_EXPORT_HISTORY'; payload: { fileName: string; csv: string } }
  | { type: 'ADD_ROSTER_PLAYERS'; payload: { players: RosterPlayer[] } }
  | { type: 'DELETE_ROSTER_PLAYER'; payload: { id: string } };
