import {
  Tag,
  AutoTag,
  AutoBoxes,
  AutoEvent,
  AutoEventKind,
  AutoRunState,
  AutoTagSettings,
  Clip,
  ClipDraft,
  ExportedFile,
  GameFingerprint,
  GameSession,
  Settings,
  MessageEnvelope,
  ManualClipRow,
  ManualClipsReply,
  PanelReply,
  PlaylistState,
  RinkPoint,
  RosterPlayer,
  RosterSettings,
  SavedRoster,
  VideoPlayerInfo
} from './types';

// Default fallback settings
let currentSettings: Settings = {
  defaultDurationSec: 15,
  defaultPreSec: 6,
  defaultPostSec: 6
};

let currentTags: Tag[] = [];
// Auto tagging's own tags: kept apart from currentTags so a playlist never mixes the two lists.
let currentAutoTags: AutoTag[] = [];
let currentGameId = '';
let currentSession: GameSession | null = null;
let activeVideo: HTMLVideoElement | null = null;
let isStartingClip = false;
let clipStartToken = 0;
let videoObserver: MutationObserver | null = null;

// Playback engine state
let currentClipIndex = -1;
let currentPlaylistClips: Clip[] = [];
let activeTab: 'tagGroups' | 'allClips' = 'allClips';
let isPlayingClip = false;
let clipTargetTo = 0;
let clipRafId: number | null = null;
let lastVideoCurrentTime = 0;
let waitingTimeoutId: number | null = null;

// Extend-after-pause flow
//   ended             - the video is stopped at the clip's end and stays there
//   awaitingExtendPlay - the coach played on, the same clip is still selected
//   extending         - the video is running past the clip's end
//   extendPaused      - the coach paused past the clip's end: offer "Extend Here"
type ClipPhase =
  | 'idle'
  | 'clipPlaying'
  | 'ended'
  | 'awaitingExtendPlay'
  | 'extending'
  | 'extendPaused';
let clipPhase: ClipPhase = 'idle';
let extendCandidateSec: number | null = null;
let panelNotice: string | null = null;

// The clip's end has been held: the moment the stop was applied, and the last moment the
// coach asked the video to play (a press or a click). Anything the player starts on its own
// before that is put back to stopped, so the clip really ends where its row says it does.
let endPauseAt = 0;
let coachPlayIntentAt = 0;
let ignoreNextPlay = false;

// Playlist scrolling: keep the list where the coach left it and follow the active clip
let playlistScrollTop = 0;
let lastScrolledClipIndex = -2;
let wasPanelRenderedOpen = false;

// UI State
let isPanelOpen = false;
// True once the coach presses the red X on the bar: the extension hides itself on this page and
// leaves the video to itself until Toggle Panel in the popup brings it back.
let isExtensionClosed = false;
let isTagModalOpen = false;
let isAddingNewTagInline = false;
let inlineNewTagName = '';
// The colour the coach picks for the tag they are making in the panel (empty until they pick one).
let inlineNewTagColor = '';
let pendingTagTime = 0;
let selectedTagForNewClip: Tag | null = null;
// True while the video is paused only because the coach is typing a tag's comment.
let resumeVideoAfterTag = false;
let isResolvingGame = true;
let candidateGames: Array<{ gameId: string; title: string; clipCount: number; duration: number | null }> = [];
let saveErrorMessage: string | null = null;
let lastTypedDescription = '';

// Colours a brand new tag starts on, so each new tag looks different until you pick your own.
const NEW_TAG_COLORS = [
  '#2563EB', '#0284C7', '#0D9488', '#16A34A', '#65A30D',
  '#D97706', '#EA580C', '#DC2626', '#9333EA', '#C026D3', '#4F46E5'
];

function nextNewTagColor(): string {
  return NEW_TAG_COLORS[currentTags.length % NEW_TAG_COLORS.length];
}

// Shadow DOM Container
let shadowHost: HTMLDivElement | null = null;
let shadowRoot: ShadowRoot | null = null;

// ---------- asking the background, safely ----------
//
// After Chrome reloads the extension, the copy of this script still sitting on the game page
// has no connection to the background any more: every request would be refused. Rather than
// throwing on every frame, this page stops asking and says so once, in one quiet line.

/** The one line shown when this copy of the extension can no longer reach the background. */
const RELOAD_PAGE_NOTE = 'Reload the game page so the extension can see it';

// Chosen in the builder: when the connection is gone, the game page reloads itself so the new
// copy of the extension runs without the coach reloading by hand.
const AUTO_RELOAD_TAB = true;

let contentScriptOrphaned = false;
// True once this page has reloaded itself, so it does it once and never in a circle.
let autoReloading = false;

/** True when a refused request means this copy of the extension has been cut off. */
function isContextInvalidated(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err ?? '');
  return /Extension context invalidated/i.test(text);
}

/** The line to show when something did not save: the reload note once this copy is cut off. */
function notSavedNote(fallback: string): string {
  return contentScriptOrphaned ? RELOAD_PAGE_NOTE : fallback;
}

/** The background can no longer be reached from this page: stop asking and say so once. */
function markContentOrphaned(): void {
  if (contentScriptOrphaned) return;
  contentScriptOrphaned = true;
  renderUI();
  renderTracker();
  reloadPageWhenCutOff();
}

/** Reloads the game page itself, so the new copy of the extension can see the video again. */
function reloadPageWhenCutOff(): void {
  if (!AUTO_RELOAD_TAB || autoReloading) return;
  autoReloading = true;
  window.setTimeout(() => {
    if (!contentScriptOrphaned) return;
    try {
      location.reload();
    } catch (_err) {
      // The page will not reload itself: the quiet line on screen names what to do.
      autoReloading = false;
    }
  }, 1200);
}

/**
 * One request to the background. A copy of the extension that has been reloaded gets `null`
 * back instead of an exception, and stops asking from then on.
 */
async function sendToBackground<T = unknown>(message: MessageEnvelope): Promise<T | null> {
  if (contentScriptOrphaned) return null;

  let alive = false;
  try {
    alive = Boolean(chrome.runtime && chrome.runtime.id);
  } catch (_err) {
    alive = false;
  }
  if (!alive) {
    markContentOrphaned();
    return null;
  }

  try {
    const reply = await chrome.runtime.sendMessage(message);
    return (reply ?? null) as T | null;
  } catch (err) {
    if (isContextInvalidated(err)) markContentOrphaned();
    return null;
  }
}

function formatTime(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return '0:00';
  const totalSec = Math.floor(seconds);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function clipRange(
  clip: Clip,
  tag: Tag | undefined,
  settings: Settings
): { from: number; to: number; duration: number } {
  const pre = tag ? tag.preSec : settings.defaultPreSec;
  const post = tag ? tag.postSec : settings.defaultPostSec;
  const from = Math.max(0, clip.startSec - pre);
  const defaultTo = clip.startSec + clip.durationSec + post;
  const to = clip.endSec !== undefined && clip.endSec > from ? clip.endSec : defaultTo;
  return { from, to, duration: to - from };
}

function currentClipEnd(): number | null {
  if (currentClipIndex < 0 || currentClipIndex >= currentPlaylistClips.length) return null;
  const clip = currentPlaylistClips[currentClipIndex];
  return clipRange(clip, getTagById(clip.tagId), currentSettings).to;
}

function getTagById(tagId: string): Tag | AutoTag | undefined {
  return currentTags.find((t) => t.id === tagId) ?? currentAutoTags.find((t) => t.id === tagId);
}

function getFlattenedAllClips(): Clip[] {
  if (!currentSession || !currentSession.clips) return [];
  const tagOrderMap = new Map<string, number>();
  currentTags.forEach((t) => tagOrderMap.set(t.id, t.order));
  // Auto clips sit after the manual ones, each in its own auto tag's order.
  currentAutoTags.forEach((t) => tagOrderMap.set(t.id, 1000 + t.order));

  return [...currentSession.clips].sort((a, b) => {
    const orderA = tagOrderMap.get(a.tagId) ?? 999;
    const orderB = tagOrderMap.get(b.tagId) ?? 999;
    if (orderA !== orderB) return orderA - orderB;
    return a.createdAt - b.createdAt;
  });
}

function updateCurrentPlaylist(): void {
  currentPlaylistClips = getFlattenedAllClips();
  if (currentClipIndex >= currentPlaylistClips.length) {
    currentClipIndex = currentPlaylistClips.length - 1;
  }
}

// Media element discovery

/** How long the page keeps looking for a player before it says there is none. */
const VIDEO_WAIT_MS = 3000;
// The moment the panel first asked this page about its player: a page that is still building
// its player is told apart from a page that has no player at all.
let videoWaitStartedAt = 0;

/** One video the search found, with the size it takes on screen. */
interface FoundVideo {
  video: HTMLVideoElement;
  width: number;
  height: number;
  /** True when the player sits inside a frame on the page (a box with its own document). */
  inFrame: boolean;
}

interface VideoScan {
  found: FoundVideo[];
  /** Frames from another site, whose contents the browser does not let the extension read. */
  blockedFrames: number;
}

/** Every video in one document, and inside the shadow roots the browser lets us look into. */
function videosInDocument(root: Document | ShadowRoot, depth: number): HTMLVideoElement[] {
  const found: HTMLVideoElement[] = Array.from(root.querySelectorAll('video'));
  if (depth >= 3) return found;

  for (const el of Array.from(root.querySelectorAll('*'))) {
    const shadow = el.shadowRoot;
    if (!shadow) continue;
    found.push(...videosInDocument(shadow, depth + 1));
  }

  return found;
}

/**
 * Every video the extension can reach: the page itself, open shadow roots, and one level of
 * frames that sit on the same site (a frame from another site cannot be read).
 */
function scanPageForVideos(): VideoScan {
  const found: FoundVideo[] = [];
  let blockedFrames = 0;

  const add = (video: HTMLVideoElement, inFrame: boolean): void => {
    if (found.some((f) => f.video === video)) return;
    const rect = video.getBoundingClientRect();
    found.push({
      video,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      inFrame
    });
  };

  for (const video of videosInDocument(document, 0)) add(video, false);

  for (const frame of Array.from(document.querySelectorAll('iframe'))) {
    let frameDoc: Document | null = null;
    try {
      frameDoc = frame.contentDocument;
    } catch (_err) {
      // A frame from another site cannot be read: the browser does not allow it.
      frameDoc = null;
    }
    if (!frameDoc) {
      blockedFrames++;
      continue;
    }
    for (const video of videosInDocument(frameDoc, 0)) add(video, true);
  }

  return { found, blockedFrames };
}

/** The largest player on screen wins: an advert or a background loop is never picked over it. */
function pickBestVideo(found: FoundVideo[]): FoundVideo | null {
  if (found.length === 0) return null;

  const candidates = found.filter((f) => f.width > 120 && f.height > 80);
  const pool = candidates.length > 0 ? candidates : found;

  let best: FoundVideo | null = null;
  let maxArea = -1;

  for (const f of pool) {
    const area = f.width * f.height;
    if (area > maxArea) {
      maxArea = area;
      best = f;
    }
  }

  return best;
}

function findBestVideo(): HTMLVideoElement | null {
  return pickBestVideo(scanPageForVideos().found)?.video ?? null;
}

/** Looks again for the page's player and attaches to it when one has appeared or been swapped. */
function refreshActiveVideo(): VideoScan {
  const scan = scanPageForVideos();
  const best = pickBestVideo(scan.found);
  // A player already in use is kept while it is still on the page: a clip being played is
  // never interrupted. Only a page with no player yet, or whose player has gone, gets one here.
  if (best && (!activeVideo || !activeVideo.isConnected)) {
    attachToVideo(best.video);
  }
  return scan;
}

/** What the panel's check reads back: whether a player is here and which players were found. */
function videoCheckReply(): {
  ok: boolean;
  ready: boolean;
  reason: 'none' | 'loading' | 'cross_origin';
  players: VideoPlayerInfo[];
} {
  if (videoWaitStartedAt === 0) videoWaitStartedAt = Date.now();

  const scan = refreshActiveVideo();
  const best = pickBestVideo(scan.found);
  const players: VideoPlayerInfo[] = scan.found.map((f) => ({
    width: f.width,
    height: f.height,
    picked: Boolean(best && best.video === f.video),
    inFrame: f.inFrame
  }));
  const waited = Date.now() - videoWaitStartedAt;

  if (activeVideo) {
    const hasLength = isFinite(activeVideo.duration) && activeVideo.duration > 0;
    const hasFrame = activeVideo.videoWidth > 0 || activeVideo.readyState >= 2;
    // A player that is here but still fetching its first frame is only worth waiting on for
    // a moment: after that the coach may start and the clip engine reads the length itself.
    const ready = hasLength || hasFrame || waited >= VIDEO_WAIT_MS;
    return { ok: true, ready, reason: ready ? 'none' : 'loading', players };
  }

  if (scan.blockedFrames > 0) {
    // The player is inside a frame from another site, which the browser keeps sealed off.
    return { ok: true, ready: false, reason: 'cross_origin', players };
  }

  return { ok: true, ready: false, reason: waited < VIDEO_WAIT_MS ? 'loading' : 'none', players };
}

function attachToVideo(video: HTMLVideoElement): void {
  if (activeVideo === video) return;
  activeVideo = video;

  stopClipTimer();
  clipPhase = 'idle';
  extendCandidateSec = null;

  video.addEventListener('waiting', onVideoWaiting);
  video.addEventListener('playing', onVideoPlaying);
  video.addEventListener('pause', onVideoPaused);
  video.addEventListener('loadedmetadata', onVideoMetadataLoaded);
  // Seen in capture phase so the coach's own play press is noticed even when the player
  // handles its own clicks. Never prevented: the player keeps working as it did.
  video.addEventListener('play', onVideoPlayStarted, true);

  if (videoObserver) {
    videoObserver.disconnect();
  }

  resolveGameForCurrentPage();
  renderUI();
}

function onVideoWaiting(): void {
  if (!isPlayingClip) return;
  // Buffering only delays the check: the clip's end is read from the video itself again,
  // never from a stored length, so a stall cannot move it.
  waitingTimeoutId = window.setTimeout(() => {
    if (!activeVideo || !isPlayingClip) return;
    const clipEnd = currentClipEnd();
    if (clipEnd !== null) {
      clipTargetTo = clipEnd;
    }
  }, 500);
}

/** The player's own play event: tells us the coach asked for play, or the player did. */
function onVideoPlayStarted(): void {
  if (clipPhase !== 'ended') return;
  if (coachPlayIntentAt >= endPauseAt) {
    // The coach pressed play or spacebar: the clip carries on and stays the selected one.
    ignoreNextPlay = false;
  }
}

function onVideoPlaying(): void {
  if (waitingTimeoutId) {
    clearTimeout(waitingTimeoutId);
    waitingTimeoutId = null;
  }

  if (!activeVideo) {
    renderUI();
    return;
  }

  if (clipPhase === 'ended') {
    if (ignoreNextPlay && coachPlayIntentAt < endPauseAt) {
      // Nothing the coach pressed asked for this: hold the stop at the clip's end.
      activeVideo.pause();
      return;
    }
    // The coach played on from the clip's end. The same clip stays selected until asked.
    ignoreNextPlay = false;
    clipPhase = 'awaitingExtendPlay';
  }

  if (clipPhase === 'awaitingExtendPlay') {
    const clipEnd = currentClipEnd();
    if (clipEnd === null) {
      clipPhase = 'idle';
    } else if (activeVideo.currentTime >= clipEnd - 0.75) {
      // Player kept running past the clip end: let it run until the user pauses again.
      clipPhase = 'extending';
      extendCandidateSec = null;
    } else {
      // Resume from inside the clip: run the clip to its end again.
      clipPhase = 'clipPlaying';
      isPlayingClip = true;
      clipTargetTo = clipEnd;
      lastVideoCurrentTime = activeVideo.currentTime;
      startClipTimer();
    }
  } else if (clipPhase === 'clipPlaying') {
    // Playing again after a pause inside the clip: the clip's end still holds.
    const clipEnd = currentClipEnd();
    if (clipEnd !== null) {
      clipTargetTo = clipEnd;
      isPlayingClip = true;
      startClipTimer();
    }
  } else if (clipPhase === 'extendPaused') {
    clipPhase = 'extending';
    extendCandidateSec = null;
  }

  renderUI();
}

function onVideoPaused(): void {
  // The pause that starts a clip, and the one we apply at its end, are ours.
  if (isStartingClip || clipPhase === 'ended') {
    if (!isPlayingClip) renderUI();
    return;
  }

  if (clipPhase === 'clipPlaying') {
    // The coach paused inside the clip: the end check waits until the video plays again.
    stopClipTimer();
    renderUI();
    return;
  }

  if (activeVideo && (clipPhase === 'extending' || clipPhase === 'awaitingExtendPlay')) {
    const clipEnd = currentClipEnd();
    if (clipEnd !== null && !activeVideo.ended && activeVideo.currentTime > clipEnd + 0.2) {
      // Paused past the original clip end: offer to stretch the clip to here.
      clipPhase = 'extendPaused';
      extendCandidateSec = activeVideo.currentTime;
      // Open the playlist so the Extend Here prompt on that clip is right in front of the coach.
      isPanelOpen = true;
    } else {
      clipPhase = 'idle';
    }
  }

  if (!isPlayingClip) {
    renderUI();
  }
}

function onVideoMetadataLoaded(): void {
  // Re-resolve if duration was unknown before
  if (currentSession && currentSession.fingerprint.durationRounded === null) {
    resolveGameForCurrentPage();
  }
}

function setupVideoDetection(): void {
  const initial = findBestVideo();
  if (initial) {
    attachToVideo(initial);
  } else {
    // Observe DOM changes until a video is added. The whole page is looked through at most
    // twice a second, so a big page that never holds a player is not scanned on every change.
    let lastLook = 0;
    videoObserver = new MutationObserver(() => {
      const now = Date.now();
      if (now - lastLook < 500) return;
      lastLook = now;
      const found = findBestVideo();
      if (found) {
        attachToVideo(found);
      }
    });
    if (document.body) {
      videoObserver.observe(document.body, { childList: true, subtree: true });
    }
  }

  // Re-resolve on play event in capture phase for late mounted players
  document.addEventListener(
    'play',
    (e) => {
      if (e.target instanceof HTMLVideoElement && e.target !== activeVideo) {
        attachToVideo(e.target);
      }
    },
    true
  );
}

// Fingerprint generation
function buildFingerprint(): GameFingerprint {
  const address =
    location.hostname.toLowerCase() + location.pathname.replace(/\/$/, '') + location.search;

  let durationRounded: number | null = null;
  if (activeVideo && isFinite(activeVideo.duration) && activeVideo.duration > 0) {
    durationRounded = Math.round(activeVideo.duration);
  }

  // Look for any exposed provider / game IDs in page or URL
  let providerId: string | null = null;
  const urlParams = new URLSearchParams(location.search);
  const possibleKeys = ['gameId', 'game_id', 'videoId', 'video_id', 'matchId', 'match_id', 'clipId', 'event_id'];
  for (const key of possibleKeys) {
    const val = urlParams.get(key);
    if (val) {
      providerId = val;
      break;
    }
  }

  if (!providerId) {
    const elWithGameId = document.querySelector('[data-game-id], [data-video-id], [data-match-id]');
    if (elWithGameId) {
      providerId =
        elWithGameId.getAttribute('data-game-id') ||
        elWithGameId.getAttribute('data-video-id') ||
        elWithGameId.getAttribute('data-match-id');
    }
  }

  return { address, durationRounded, providerId };
}

async function resolveGameForCurrentPage(): Promise<void> {
  isResolvingGame = true;
  renderUI();

  const fp = buildFingerprint();
  const pageTitle = document.title || 'Game Video';

  try {
    const response = await sendToBackground<{
      gameId: string;
      session: GameSession;
      candidates: Array<{ gameId: string; title: string; clipCount: number; duration: number | null }>;
    }>({
      type: 'RESOLVE_GAME',
      payload: { fingerprint: fp, title: pageTitle }
    });

    if (response && response.gameId) {
      currentGameId = response.gameId;
      currentSession = response.session;
      candidateGames = response.candidates ?? [];
      updateCurrentPlaylist();
    }
  } finally {
    isResolvingGame = false;
    renderUI();
  }
}

async function pickSavedGame(gameId: string): Promise<void> {
  const fp = buildFingerprint();
  const response = await sendToBackground<{ gameId: string; session: GameSession }>({
    type: 'PICK_GAME',
    payload: { address: fp.address, gameId }
  });

  if (response && response.gameId) {
    currentGameId = response.gameId;
    currentSession = response.session;
    candidateGames = [];
    updateCurrentPlaylist();
    renderUI();
  }
}

function startNewGameSession(): void {
  const fp = buildFingerprint();
  currentGameId = `game-${Date.now()}`;
  currentSession = {
    fingerprint: fp,
    title: document.title || 'New Game',
    clips: []
  };
  candidateGames = [];
  updateCurrentPlaylist();
  renderUI();
}

// Playback Engine
function playClipAtIndex(index: number): void {
  if (!activeVideo || !currentSession || currentPlaylistClips.length === 0) return;
  if (index < 0 || index >= currentPlaylistClips.length) return;

  currentClipIndex = index;
  const clip = currentPlaylistClips[index];
  const tag = getTagById(clip.tagId);
  const range = clipRange(clip, tag, currentSettings);

  clipPhase = 'idle';
  extendCandidateSec = null;
  panelNotice = null;
  ignoreNextPlay = false;

  stopClipTimer();
  isStartingClip = true;

  // Safety net: some players don't signal the jump, so don't wait on it forever.
  const startToken = ++clipStartToken;
  window.setTimeout(() => {
    if (clipStartToken === startToken) {
      isStartingClip = false;
    }
  }, 2000);

  activeVideo.pause();
  activeVideo.currentTime = range.from;
  lastVideoCurrentTime = range.from;
  clipTargetTo = range.to;

  // Show which clip is selected straight away, without waiting for the seek to finish.
  renderUI();

  const onSeeked = () => {
    activeVideo?.removeEventListener('seeked', onSeeked);
    if (!activeVideo) {
      isStartingClip = false;
      return;
    }

    activeVideo
      .play()
      .then(() => {
        isStartingClip = false;
        isPlayingClip = true;
        clipPhase = 'clipPlaying';
        startClipTimer();
        renderUI();
      })
      .catch((err) => {
        console.warn('Tag - Description: Video playback error', err);
        isStartingClip = false;
        isPlayingClip = false;
        clipPhase = 'idle';
        panelNotice = 'The video did not start — press play on the video player, then use the arrows.';
        renderUI();
      });
  };

  activeVideo.addEventListener('seeked', onSeeked, { once: true });
}

function startClipTimer(): void {
  stopClipTimer();

  const tick = () => {
    if (!isPlayingClip || !activeVideo) return;

    // The coach paused inside the clip: wait until the video plays again before checking.
    if (activeVideo.paused) {
      clipRafId = requestAnimationFrame(tick);
      return;
    }

    lastVideoCurrentTime = activeVideo.currentTime;

    // The clip's end, taken once per frame from the video itself: a re-seek or a buffer
    // cannot make the stop land early, and it can never fail to land.
    const clipEnd = currentClipEnd() ?? clipTargetTo;
    clipTargetTo = clipEnd;

    if (activeVideo.currentTime >= clipEnd) {
      clipPhase = 'ended';
      extendCandidateSec = null;
      endPauseAt = performance.now();
      // The player's own key handling must not undo this stop: only the coach's press can.
      ignoreNextPlay = true;
      stopClipTimer();
      activeVideo.pause();
      renderUI();
      return;
    }

    // Update progress bar
    updateProgressBar();
    clipRafId = requestAnimationFrame(tick);
  };

  clipRafId = requestAnimationFrame(tick);
}

function stopClipTimer(): void {
  if (clipRafId !== null) {
    cancelAnimationFrame(clipRafId);
    clipRafId = null;
  }
  if (waitingTimeoutId !== null) {
    clearTimeout(waitingTimeoutId);
    waitingTimeoutId = null;
  }
  isPlayingClip = false;
  isStartingClip = false;
}

function updateProgressBar(): void {
  if (!shadowRoot || currentClipIndex < 0 || currentClipIndex >= currentPlaylistClips.length) return;
  const progressFill = shadowRoot.getElementById('coach-progress-fill');
  if (!progressFill || !activeVideo) return;

  const clip = currentPlaylistClips[currentClipIndex];
  const tag = getTagById(clip.tagId);
  const range = clipRange(clip, tag, currentSettings);

  const current = Math.max(range.from, Math.min(range.to, activeVideo.currentTime));
  const progressPercent = range.duration > 0 ? ((current - range.from) / range.duration) * 100 : 0;
  progressFill.style.width = `${progressPercent}%`;
}

function playNextClip(): void {
  if (currentPlaylistClips.length === 0) return;
  const nextIdx = currentClipIndex + 1;
  if (nextIdx < currentPlaylistClips.length) {
    playClipAtIndex(nextIdx);
  }
}

function playPreviousClip(): void {
  if (currentPlaylistClips.length === 0) return;
  const prevIdx = currentClipIndex - 1;
  if (prevIdx >= 0) {
    playClipAtIndex(prevIdx);
  }
}

// Saving one game session is a single local write plus a message to the other tabs.
// It is quick, but a game with many clips can need more than a second, so wait well past it.
const SAVE_TIMEOUT_MS = 8000;

/** A save that must answer: a timeout, or a background that can no longer be reached, fails. */
function sendWithTimeout(message: MessageEnvelope, timeoutMs = SAVE_TIMEOUT_MS): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Save timeout'));
    }, timeoutMs);

    void sendToBackground(message).then((reply) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (reply === null) {
        reject(new Error('Save failed'));
        return;
      }
      resolve(reply);
    });
  });
}

async function saveCurrentSession(): Promise<void> {
  if (!currentSession) {
    throw new Error('No session');
  }
  await sendWithTimeout({
    type: 'SAVE_SESSION',
    payload: { gameId: currentGameId, session: currentSession }
  });
}

// Stretch the selected clip so it ends where the user paused the video.
async function extendCurrentClipToPause(): Promise<void> {
  const candidate = extendCandidateSec;
  const clip = currentPlaylistClips[currentClipIndex];

  if (!currentSession || candidate === null || !clip) {
    panelNotice = 'Play on from the end of the clip, pause the video again, then choose Extend Here.';
    renderUI();
    return;
  }

  const range = clipRange(clip, getTagById(clip.tagId), currentSettings);
  clip.endSec = Math.round(Math.max(candidate, range.to) * 10) / 10;

  // Clip now ends where the video is paused, so playing on can extend it again.
  clipPhase = 'awaitingExtendPlay';
  extendCandidateSec = null;
  panelNotice = null;
  updateCurrentPlaylist();
  renderUI();

  try {
    await saveCurrentSession();
  } catch (_err) {
    panelNotice = notSavedNote('The longer clip was not saved — choose Extend Here again.');
    renderUI();
  }
}

function togglePlayPauseRaw(): void {
  if (!activeVideo) return;
  if (activeVideo.paused) {
    if (currentClipIndex >= 0 && currentClipIndex < currentPlaylistClips.length) {
      playClipAtIndex(currentClipIndex);
    } else {
      activeVideo.play().catch(() => {});
    }
  } else {
    activeVideo.pause();
    stopClipTimer();
  }
  renderUI();
}

// Keyboard shortcuts
function setupKeyboardNavigation(): void {
  window.addEventListener(
    'keydown',
    (e) => {
      // The comment box is open: every key belongs to the coach typing there.
      if (isTagModalOpen) return;

      // Closed with the red X: the arrow keys belong to the video player again.
      if (isExtensionClosed) return;

      // Don't intercept if user is typing in an input, textarea or contenteditable
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          target.getAttribute('contenteditable') === 'true')
      ) {
        return;
      }

      if (!activeVideo || !currentSession || currentPlaylistClips.length === 0) {
        return;
      }

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        playNextClip();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        playPreviousClip();
      }
    },
    true
  );

  // A press or a click the coach made: the video playing after it is the coach's wish.
  window.addEventListener(
    'keydown',
    (e) => {
      if (
        e.key === ' ' ||
        e.key === 'k' ||
        e.key === 'K' ||
        e.key === 'Enter' ||
        e.key === 'MediaPlayPause'
      ) {
        coachPlayIntentAt = performance.now();
      }
    },
    true
  );

  window.addEventListener(
    'pointerdown',
    () => {
      coachPlayIntentAt = performance.now();
    },
    true
  );
}

// While the comment box is open the page's player never sees the keys: they all stay in the
// box. Only Enter and Escape are acted on straight away, and they never reach the player.
let commentKeyGuardInstalled = false;

// What Enter and Escape do in the box right now (saving the clip, closing the box,
// or the small "new tag" row when the coach is typing a tag name there).
let tagBoxEnterAction: (() => void) | null = null;
let tagBoxEscapeAction: (() => void) | null = null;

function onCommentBoxKeydown(e: KeyboardEvent): void {
  if (!isTagModalOpen) return;

  if (e.key === 'Enter') {
    e.preventDefault();
    e.stopImmediatePropagation();
    tagBoxEnterAction?.();
    return;
  }

  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopImmediatePropagation();
    tagBoxEscapeAction?.();
    return;
  }

  // Letters, space, numbers and the text cursor keys stay in the box and never reach the
  // player's shortcuts. The box itself still gets them: propagation is all that is stopped.
  e.stopPropagation();
}

function installCommentKeyGuard(): void {
  if (commentKeyGuardInstalled) return;
  commentKeyGuardInstalled = true;
  window.addEventListener('keydown', onCommentBoxKeydown, true);
}

function removeCommentKeyGuard(): void {
  if (!commentKeyGuardInstalled) return;
  commentKeyGuardInstalled = false;
  window.removeEventListener('keydown', onCommentBoxKeydown, true);
}

// Tagging Flow
function startTaggingFlow(): void {
  if (!activeVideo) return;
  pendingTagTime = activeVideo.currentTime;

  // Pause while the comment is typed, so the coach does not miss the next moment.
  // Set to true only when the video was playing, so it carries on afterwards.
  const wasPlaying = !activeVideo.paused;
  resumeVideoAfterTag = wasPlaying;
  stopClipTimer();
  clipPhase = 'idle';
  extendCandidateSec = null;
  ignoreNextPlay = false;
  if (wasPlaying) {
    activeVideo.pause();
  }

  selectedTagForNewClip = currentTags[0] ?? null;
  // The box opens empty: the comment is the coach's own words, never the video time.
  lastTypedDescription = '';
  saveErrorMessage = null;
  isTagModalOpen = true;
  isPanelOpen = true;
  renderUI();
  focusCommentField();
}

/** Puts the cursor in the comment box so the coach can type straight away. */
function focusCommentField(): void {
  if (!shadowRoot || !isTagModalOpen) return;
  const field = shadowRoot.querySelector('.comment-input') as HTMLInputElement | null;
  field?.focus();
}

/** Gives the keyboard back to the player once the comment box is out of the way. */
function returnKeyboardToVideo(): void {
  if (!activeVideo) return;
  if (!activeVideo.hasAttribute('tabindex')) {
    activeVideo.setAttribute('tabindex', '-1');
  }
  activeVideo.focus({ preventScroll: true });
}

/** Plays the video on again when the pause was only for typing the tag's comment. */
function resumeAfterTag(): void {
  if (!resumeVideoAfterTag) return;
  resumeVideoAfterTag = false;
  if (!activeVideo) return;

  activeVideo.play().catch(() => {
    panelNotice = 'The video did not start — press play on the video player.';
    renderUI();
  });
}

/** Closes the tag box without saving: the pause we made ends, so the coach carries on watching. */
function cancelTaggingFlow(): void {
  isTagModalOpen = false;
  selectedTagForNewClip = null;
  isAddingNewTagInline = false;
  saveErrorMessage = null;
  removeCommentKeyGuard();
  resumeAfterTag();
  returnKeyboardToVideo();
  renderUI();
}

/**
 * The red X on the bar: closes the extension on this page. The bar and the playlist go away,
 * the arrow keys go back to the video player and no clip is stopped or started any more.
 */
function closeExtension(): void {
  isExtensionClosed = true;
  isPanelOpen = false;
  isTagModalOpen = false;
  isAddingNewTagInline = false;
  selectedTagForNewClip = null;
  saveErrorMessage = null;
  resumeVideoAfterTag = false;
  inlineNewTagName = '';
  inlineNewTagColor = '';
  panelNotice = null;
  clipPhase = 'idle';
  extendCandidateSec = null;
  removeCommentKeyGuard();
  stopClipTimer();
  wasPanelRenderedOpen = false;
  renderUI();
  // The tracker window and the overlay go with the bar.
  renderTracker();
}

async function saveNewClip(description: string): Promise<void> {
  if (!currentSession) {
    saveErrorMessage = 'This game is still loading — press Save again in a moment.';
    renderUI();
    return;
  }
  if (!selectedTagForNewClip) {
    saveErrorMessage = 'Pick a tag, or make a new one, then press Save.';
    renderUI();
    return;
  }

  lastTypedDescription = description;
  // An empty comment is saved as an empty comment: the clip's time is kept in startSec.
  const cleanDescription = description.trim();
  const newClip: Clip = {
    id: `clip-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    tagId: selectedTagForNewClip.id,
    description: cleanDescription,
    startSec: pendingTagTime,
    durationSec: currentSettings.defaultDurationSec,
    createdAt: Date.now()
  };

  saveErrorMessage = null;

  try {
    const updatedClips = [...currentSession.clips, newClip];
    await sendWithTimeout({
      type: 'SAVE_SESSION',
      payload: {
        gameId: currentGameId,
        session: { ...currentSession, clips: updatedClips }
      }
    });

    currentSession.clips = updatedClips;
    updateCurrentPlaylist();

    // Find index of newly added clip in playlist
    const newIdx = currentPlaylistClips.findIndex((c) => c.id === newClip.id);
    if (newIdx !== -1) {
      currentClipIndex = newIdx;
    }

    isTagModalOpen = false;
    selectedTagForNewClip = null;
    isAddingNewTagInline = false;
    saveErrorMessage = null;
    removeCommentKeyGuard();
    renderUI();
    // The comment is saved: the player takes the keyboard again and the video plays on.
    returnKeyboardToVideo();
    resumeAfterTag();
  } catch (_err) {
    saveErrorMessage = notSavedNote('Could not save — try again');
    renderUI();
  }
}

async function deleteClip(clipId: string): Promise<void> {
  if (!currentSession) return;
  const selectedClip = currentPlaylistClips[currentClipIndex];
  const removedSelected = selectedClip !== undefined && selectedClip.id === clipId;

  currentSession.clips = currentSession.clips.filter((c) => c.id !== clipId);
  updateCurrentPlaylist();

  if (removedSelected) {
    clipPhase = 'idle';
    extendCandidateSec = null;
    panelNotice = null;
  }

  if (currentClipIndex >= currentPlaylistClips.length) {
    currentClipIndex = currentPlaylistClips.length - 1;
  }

  renderUI();

  await sendToBackground({
    type: 'SAVE_SESSION',
    payload: { gameId: currentGameId, session: currentSession }
  });
}

// Building Shadow DOM UI
function ensureShadowDOM(): ShadowRoot {
  if (shadowRoot) return shadowRoot;

  shadowHost = document.createElement('div');
  shadowHost.id = 'hockey-coach-clip-tagger-host';
  shadowHost.style.position = 'fixed';
  shadowHost.style.bottom = '20px';
  shadowHost.style.right = '20px';
  shadowHost.style.zIndex = '2147483647';
  shadowHost.style.fontFamily = "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif";

  document.documentElement.appendChild(shadowHost);
  shadowRoot = shadowHost.attachShadow({ mode: 'closed' });

  return shadowRoot;
}

function getShadowStyles(): string {
  return `
    @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap');

    :host {
      --bg-panel: #0F172A;
      --bg-card: #1E293B;
      --bg-card-hover: #334155;
      --border-color: #334155;
      --text-main: #F8FAFC;
      --text-muted: #94A3B8;
      --text-dim: #64748B;
      --accent: #2563EB;
      --accent-hover: #1D4ED8;
      --danger: #EF4444;
      --danger-hover: #DC2626;
      --success: #10B981;
      --radius-sm: 6px;
      --radius-md: 10px;
      --radius-lg: 14px;
      all: initial;
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
    }

    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    .widget-container {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 10px;
    }

    /* Live tracking overlay: boxes over the game video, under the panel and the bar */
    .track-overlay {
      position: fixed;
      pointer-events: none;
      overflow: hidden;
      z-index: 0;
    }

    .track-box {
      position: absolute;
      box-sizing: border-box;
      border: 2px solid var(--accent);
      border-radius: 3px;
      background: transparent;
    }

    .track-puck {
      position: absolute;
      box-sizing: border-box;
      border: 2px solid #FACC15;
      border-radius: 50%;
      background: transparent;
    }

    .track-rink-line {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 2px;
      margin-left: -1px;
      opacity: 0.85;
    }

    .track-rink-line.blue {
      background: #3B82F6;
    }

    .track-rink-line.red {
      background: #EF4444;
    }

    .track-rink-circle {
      position: absolute;
      box-sizing: border-box;
      border: 2px solid rgba(239, 68, 68, 0.75);
      border-radius: 50%;
    }

    .track-rink-dot {
      position: absolute;
      width: 8px;
      height: 8px;
      margin: -4px 0 0 -4px;
      border-radius: 50%;
      background: rgba(239, 68, 68, 0.9);
    }

    /* Floating Bottom Bar */
    .control-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      background: var(--bg-panel);
      border: 1px solid var(--border-color);
      border-radius: var(--radius-lg);
      padding: 8px 12px;
      box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5), 0 8px 10px -6px rgba(0, 0, 0, 0.4);
      backdrop-filter: blur(12px);
      user-select: none;
      position: relative;
      overflow: hidden;
    }

    .progress-bar-container {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 3px;
      background: rgba(255, 255, 255, 0.1);
    }

    /* Holds the bar so the red close button can sit on its corner. */
    .bar-wrap {
      position: relative;
      display: inline-flex;
    }

    /* Red X on the bar's top right corner: closes the extension on this page */
    .close-ext-btn {
      position: absolute;
      top: -9px;
      right: -9px;
      width: 22px;
      height: 22px;
      padding: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 2px solid var(--bg-panel);
      border-radius: 50%;
      background: var(--danger);
      color: #FFFFFF;
      cursor: pointer;
      line-height: 1;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
      transition: background 0.15s ease, transform 0.1s ease;
    }

    .close-ext-btn:hover {
      background: var(--danger-hover);
    }

    .close-ext-btn:active {
      transform: scale(0.94);
    }

    .close-ext-btn:focus-visible {
      box-shadow: 0 0 0 2px #FFFFFF;
    }

    .progress-bar-fill {
      height: 100%;
      background: var(--accent);
      width: 0%;
      transition: width 0.1s linear;
    }

    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 7px 12px;
      border: none;
      border-radius: var(--radius-sm);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s ease, transform 0.1s ease, opacity 0.15s ease;
      color: var(--text-main);
      background: var(--bg-card);
      outline: none;
      line-height: 1;
    }

    .btn:hover:not(:disabled) {
      background: var(--bg-card-hover);
    }

    .btn:active:not(:disabled) {
      transform: scale(0.97);
    }

    .btn:focus-visible {
      box-shadow: 0 0 0 2px var(--accent);
    }

    .btn:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }

    .btn-icon {
      padding: 7px;
      border-radius: var(--radius-sm);
    }

    .btn-primary {
      background: var(--accent);
      color: #FFFFFF;
    }

    .btn-primary:hover:not(:disabled) {
      background: var(--accent-hover);
    }

    .counter-pill {
      font-size: 12px;
      font-weight: 700;
      color: var(--text-muted);
      padding: 4px 8px;
      background: rgba(255, 255, 255, 0.05);
      border-radius: var(--radius-sm);
      min-width: 48px;
      text-align: center;
    }

    /* Main Playlist & Tagger Panel */
    .overlay-panel {
      width: 360px;
      max-height: 520px;
      background: var(--bg-panel);
      border: 1px solid var(--border-color);
      border-radius: var(--radius-lg);
      box-shadow: 0 20px 30px -10px rgba(0, 0, 0, 0.6);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    /* Only slide in when the panel is opened, not on every redraw of the playlist. */
    .overlay-panel.entering {
      animation: slideUp 0.2s cubic-bezier(0.16, 1, 0.3, 1);
    }

    @keyframes slideUp {
      from {
        opacity: 0;
        transform: translateY(12px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    .panel-header {
      padding: 12px 16px;
      background: #111827;
      border-bottom: 1px solid var(--border-color);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .header-info {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      margin-right: 8px;
    }

    .game-title {
      font-size: 13px;
      font-weight: 700;
      color: var(--text-main);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .game-subtitle {
      font-size: 11px;
      color: var(--text-muted);
      margin-top: 2px;
    }

    .panel-tabs {
      display: flex;
      border-bottom: 1px solid var(--border-color);
      background: rgba(15, 23, 42, 0.8);
    }

    .tab-btn {
      flex: 1;
      padding: 9px;
      text-align: center;
      font-size: 12px;
      font-weight: 600;
      color: var(--text-muted);
      background: transparent;
      border: none;
      cursor: pointer;
      border-bottom: 2px solid transparent;
      transition: all 0.15s ease;
    }

    .tab-btn.active {
      color: var(--accent);
      border-bottom-color: var(--accent);
      background: rgba(37, 99, 235, 0.08);
    }

    .panel-content {
      flex: 1;
      overflow-y: auto;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    /* Scrollbar */
    .panel-content::-webkit-scrollbar {
      width: 6px;
    }
    .panel-content::-webkit-scrollbar-thumb {
      background: #334155;
      border-radius: 3px;
    }

    /* Clip Items */
    .clip-group {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-bottom: 8px;
    }

    .group-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: var(--text-muted);
      padding: 2px 4px;
    }

    .clip-card {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      padding: 8px 10px;
      background: var(--bg-card);
      border: 1px solid var(--border-color);
      border-radius: var(--radius-md);
      cursor: pointer;
      transition: all 0.15s ease;
    }

    .clip-card:hover {
      background: var(--bg-card-hover);
      border-color: #475569;
    }

    .clip-card.active {
      border-color: var(--accent);
      background: linear-gradient(90deg, rgba(37, 99, 235, 0.4), rgba(37, 99, 235, 0.12));
      box-shadow: inset 4px 0 0 var(--accent), 0 0 0 1px rgba(37, 99, 235, 0.55);
    }

    .clip-card.active .clip-title {
      color: #FFFFFF;
      font-weight: 700;
    }

    .clip-card.active .clip-actions {
      opacity: 1;
    }

    .clip-index {
      font-size: 11px;
      font-weight: 700;
      color: var(--text-dim);
      min-width: 14px;
      text-align: right;
      flex-shrink: 0;
    }

    .clip-card.active .clip-index {
      color: #93C5FD;
    }

    .now-pill {
      flex-shrink: 0;
      font-size: 9px;
      font-weight: 800;
      letter-spacing: 0.6px;
      text-transform: uppercase;
      color: #FFFFFF;
      background: var(--accent);
      border-radius: 999px;
      padding: 3px 7px;
    }

    .clip-badge {
      font-size: 11px;
      font-weight: 700;
      padding: 3px 6px;
      border-radius: var(--radius-sm);
      color: #FFFFFF;
      flex-shrink: 0;
    }

    .clip-details {
      flex: 1;
      min-width: 0;
    }

    .clip-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-main);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .clip-meta {
      font-size: 11px;
      color: var(--text-muted);
      display: flex;
      align-items: center;
      gap: 6px;
      margin-top: 2px;
    }

    .clip-actions {
      display: flex;
      align-items: center;
      gap: 4px;
      opacity: 0.8;
    }

    .clip-card:hover .clip-actions {
      opacity: 1;
    }

    .icon-btn {
      background: transparent;
      border: none;
      color: var(--text-muted);
      padding: 4px;
      border-radius: 4px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .icon-btn:hover {
      color: var(--text-main);
      background: rgba(255, 255, 255, 0.1);
    }

    .icon-btn.delete:hover {
      color: var(--danger);
      background: rgba(239, 68, 68, 0.1);
    }

    /* Extend Here prompt */
    .clip-extend-row {
      flex-basis: 100%;
      display: flex;
      justify-content: flex-end;
    }

    .extend-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border: none;
      border-radius: var(--radius-sm);
      background: var(--success);
      color: #05261A;
      font-family: inherit;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.2px;
      line-height: 1;
      cursor: pointer;
      animation: extendPulse 1.6s ease-in-out infinite;
    }

    .extend-btn:hover {
      background: #34D399;
    }

    .extend-time {
      font-size: 11px;
      font-weight: 600;
      opacity: 0.85;
    }

    @keyframes extendPulse {
      0%, 100% {
        box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.5);
      }
      50% {
        box-shadow: 0 0 0 6px rgba(16, 185, 129, 0);
      }
    }

    .panel-notice {
      margin: 8px 12px 0 12px;
      padding: 8px 10px;
      background: rgba(245, 158, 11, 0.12);
      border: 1px solid rgba(245, 158, 11, 0.35);
      border-radius: var(--radius-sm);
      color: #FCD34D;
      font-size: 11px;
      font-weight: 600;
      line-height: 1.4;
    }

    /* Tag Picker & Description Modal */
    .tag-modal {
      display: flex;
      flex-direction: column;
      gap: 12px;
      background: #111827;
      border: 1px solid var(--border-color);
      border-radius: var(--radius-md);
      padding: 12px;
      margin-bottom: 10px;
    }

    .tag-modal-title {
      font-size: 12px;
      font-weight: 700;
      color: var(--text-main);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .tag-chips-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      max-height: 140px;
      overflow-y: auto;
      padding: 2px;
    }

    .tag-chip {
      padding: 5px 9px;
      border-radius: var(--radius-sm);
      font-size: 11px;
      font-weight: 700;
      color: #FFFFFF;
      cursor: pointer;
      border: 2px solid transparent;
      transition: transform 0.1s ease, border-color 0.15s ease;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }

    .tag-chip:hover {
      transform: translateY(-1px);
    }

    .tag-chip.selected {
      border-color: #FFFFFF;
      box-shadow: 0 0 0 2px var(--accent);
    }

    .tag-chip-buffer {
      font-size: 9px;
      opacity: 0.8;
      font-weight: 500;
    }

    .tag-input-row {
      display: flex;
      gap: 6px;
      align-items: center;
    }

    .tag-color-swatch {
      position: relative;
      width: 32px;
      height: 32px;
      border-radius: var(--radius-sm);
      overflow: hidden;
      cursor: pointer;
      flex-shrink: 0;
      border: 1px solid var(--border-color);
    }

    .tag-color-input {
      position: absolute;
      top: -9px;
      left: -9px;
      width: 50px;
      height: 50px;
      padding: 0;
      border: none;
      background: transparent;
      cursor: pointer;
    }

    .tag-desc-input {
      flex: 1;
      background: var(--bg-card);
      border: 1px solid var(--border-color);
      border-radius: var(--radius-sm);
      padding: 7px 10px;
      font-size: 12px;
      color: var(--text-main);
      outline: none;
      font-family: inherit;
    }

    .tag-desc-input:focus {
      border-color: var(--accent);
    }

    /* Candidate Game Chooser */
    .chooser-box {
      background: rgba(37, 99, 235, 0.1);
      border: 1px solid rgba(37, 99, 235, 0.3);
      border-radius: var(--radius-md);
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .chooser-title {
      font-size: 12px;
      font-weight: 700;
      color: var(--text-main);
    }

    .candidate-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 6px 8px;
      background: var(--bg-card);
      border-radius: var(--radius-sm);
      cursor: pointer;
      font-size: 12px;
      color: var(--text-main);
    }

    .candidate-row:hover {
      background: var(--bg-card-hover);
    }

    /* Empty state */
    .empty-state {
      padding: 24px 16px;
      text-align: center;
      color: var(--text-muted);
      font-size: 12px;
      line-height: 1.5;
    }
  `;
}

function renderUI(): void {
  // The coach closed the extension on this page with the red X: nothing is drawn and the
  // video is left to itself until Toggle Panel in the popup brings the bar back.
  if (isExtensionClosed) {
    removeCommentKeyGuard();
    overlayLayer = null;
    if (shadowHost) {
      shadowHost.style.display = 'none';
    }
    return;
  }

  // The page's player never gets the keys while the comment box is open, and gets them
  // straight back the moment it closes.
  if (isTagModalOpen) {
    installCommentKeyGuard();
  } else {
    removeCommentKeyGuard();
  }

  // If no video found, hide the overlay completely
  if (!activeVideo) {
    overlayLayer = null;
    if (shadowHost) {
      shadowHost.style.display = 'none';
    }
    return;
  }

  // The panel slides in only the first time it is drawn after being opened.
  const panelJustOpened = isPanelOpen && !wasPanelRenderedOpen;
  wasPanelRenderedOpen = isPanelOpen;

  const root = ensureShadowDOM();
  if (shadowHost) {
    shadowHost.style.display = 'block';
  }

  // Remember where the playlist was scrolled to, so redrawing doesn't jump it back to the top.
  const previousContent = root.getElementById('panel-content');
  if (previousContent) {
    playlistScrollTop = previousContent.scrollTop;
  }

  // Remember which field of the tag box the coach was typing in, so the redraw keeps it.
  const focusedInPanel = root.activeElement as HTMLElement | null;
  const focusedField = focusedInPanel?.classList.contains('inline-tag-input')
    ? 'inline-tag-input'
    : focusedInPanel?.classList.contains('comment-input')
      ? 'comment-input'
      : null;

  root.innerHTML = '';

  const styleEl = document.createElement('style');
  styleEl.textContent = getShadowStyles();
  root.appendChild(styleEl);

  // The live tracking overlay: its own layer over the video, under the panel and the bar.
  overlayLayer = document.createElement('div');
  overlayLayer.className = 'track-overlay';
  root.appendChild(overlayLayer);

  const container = document.createElement('div');
  container.className = 'widget-container';

  // The playlist's scrolling area, kept so its position survives the redraw.
  let playlistContent: HTMLDivElement | null = null;

  // Render Playlist & Tagger Panel if open
  if (isPanelOpen) {
    const panel = document.createElement('div');
    panel.className = `overlay-panel ${panelJustOpened ? 'entering' : ''}`;

    // Panel Header
    const header = document.createElement('div');
    header.className = 'panel-header';

    const info = document.createElement('div');
    info.className = 'header-info';

    const titleEl = document.createElement('div');
    titleEl.className = 'game-title';
    if (contentScriptOrphaned) {
      // The extension was reloaded under this page: one quiet line instead of the game name.
      titleEl.textContent = RELOAD_PAGE_NOTE;
    } else if (isResolvingGame) {
      titleEl.textContent = 'Looking up this game…';
    } else if (currentSession && currentSession.clips.length > 0) {
      titleEl.textContent = currentSession.title || 'Hockey Game';
    } else {
      titleEl.textContent = 'New game — no clips yet';
    }

    const subtitleEl = document.createElement('div');
    subtitleEl.className = 'game-subtitle';
    const clipCount = currentPlaylistClips.length;
    subtitleEl.textContent = `${clipCount} clip${clipCount === 1 ? '' : 's'} recorded`;

    info.appendChild(titleEl);
    info.appendChild(subtitleEl);

    const closeBtn = document.createElement('button');
    closeBtn.className = 'icon-btn';
    closeBtn.title = 'Close panel';
    closeBtn.innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
        <line x1="18" y1="6" x2="6" y2="18"></line>
        <line x1="6" y1="6" x2="18" y2="18"></line>
      </svg>
    `;
    closeBtn.onclick = () => {
      isPanelOpen = false;
      cancelTaggingFlow();
    };

    header.appendChild(info);
    header.appendChild(closeBtn);
    panel.appendChild(header);

    // If multiple candidate games match address
    if (candidateGames.length > 0) {
      const chooserBox = document.createElement('div');
      chooserBox.className = 'chooser-box';
      chooserBox.style.margin = '10px 12px 0 12px';

      const chooserTitle = document.createElement('div');
      chooserTitle.className = 'chooser-title';
      chooserTitle.textContent = `This address has ${candidateGames.length} saved games — pick one:`;
      chooserBox.appendChild(chooserTitle);

      for (const cand of candidateGames) {
        const row = document.createElement('div');
        row.className = 'candidate-row';
        row.innerHTML = `<span>${cand.title}</span> <span style="color:#94A3B8;font-size:11px;">${cand.clipCount} clips</span>`;
        row.onclick = () => pickSavedGame(cand.gameId);
        chooserBox.appendChild(row);
      }

      const newRow = document.createElement('div');
      newRow.className = 'candidate-row';
      newRow.style.color = '#2563EB';
      newRow.style.fontWeight = '700';
      newRow.textContent = '＋ Start a new game';
      newRow.onclick = () => startNewGameSession();
      chooserBox.appendChild(newRow);

      panel.appendChild(chooserBox);
    }

    // Tagging Modal inside panel if open
    if (isTagModalOpen) {
      const tagModal = document.createElement('div');
      tagModal.className = 'tag-modal';
      tagModal.style.margin = '10px 12px 0 12px';

      const modalTitle = document.createElement('div');
      modalTitle.className = 'tag-modal-title';
      modalTitle.textContent = `Tag at ${formatTime(pendingTagTime)}`;

      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'icon-btn';
      cancelBtn.title = 'Cancel tag';
      cancelBtn.textContent = '✕';
      cancelBtn.onclick = () => {
        cancelTaggingFlow();
      };
      modalTitle.appendChild(cancelBtn);
      tagModal.appendChild(modalTitle);

      // Chips Grid
      const chipsGrid = document.createElement('div');
      chipsGrid.className = 'tag-chips-grid';

      for (const tag of currentTags) {
        const chip = document.createElement('div');
        chip.className = `tag-chip ${selectedTagForNewClip?.id === tag.id ? 'selected' : ''}`;
        chip.style.backgroundColor = tag.color;

        const tagName = document.createElement('span');
        tagName.textContent = tag.name;

        const tagBuffer = document.createElement('span');
        tagBuffer.className = 'tag-chip-buffer';
        tagBuffer.textContent = `−${tag.preSec}s +${tag.postSec}s`;

        chip.appendChild(tagName);
        chip.appendChild(tagBuffer);

        chip.onclick = () => {
          selectedTagForNewClip = tag;
          renderUI();
          setTimeout(() => {
            const input = root.querySelector('.comment-input') as HTMLInputElement | null;
            if (input) {
              input.focus();
              // Cursor at the end: switching tags never wipes a comment already typed.
              input.setSelectionRange(input.value.length, input.value.length);
            }
          }, 50);
        };

        chipsGrid.appendChild(chip);
      }

      // "＋ New tag" chip
      const newTagChip = document.createElement('div');
      newTagChip.className = 'tag-chip';
      newTagChip.style.backgroundColor = '#1E293B';
      newTagChip.style.border = '1px dashed #64748B';
      newTagChip.innerHTML = '<span>＋ New tag</span>';
      newTagChip.onclick = () => {
        isAddingNewTagInline = !isAddingNewTagInline;
        // Start each brand new tag on the next preset colour.
        inlineNewTagColor = '';
        renderUI();
        if (isAddingNewTagInline) {
          setTimeout(() => {
            const inlineInput = root.querySelector('.inline-tag-input') as HTMLInputElement | null;
            inlineInput?.focus();
          }, 50);
        }
      };
      chipsGrid.appendChild(newTagChip);

      tagModal.appendChild(chipsGrid);

      // Inline New Tag creator if active
      if (isAddingNewTagInline) {
        const inlineRow = document.createElement('div');
        inlineRow.className = 'tag-input-row';
        inlineRow.style.marginTop = '4px';

        // Colour swatch: click it to pick this new tag's own colour.
        const chosenColor = inlineNewTagColor || nextNewTagColor();
        inlineNewTagColor = chosenColor;

        const colorWrapper = document.createElement('div');
        colorWrapper.className = 'tag-color-swatch';
        colorWrapper.style.backgroundColor = chosenColor;
        colorWrapper.title = 'Pick a colour for this new tag';

        const colorInput = document.createElement('input');
        colorInput.type = 'color';
        colorInput.className = 'tag-color-input';
        colorInput.value = chosenColor;
        colorInput.oninput = () => {
          inlineNewTagColor = colorInput.value;
          colorWrapper.style.backgroundColor = colorInput.value;
        };
        colorWrapper.appendChild(colorInput);

        const inlineInput = document.createElement('input');
        inlineInput.className = 'tag-desc-input inline-tag-input';
        inlineInput.type = 'text';
        inlineInput.placeholder = 'New tag name (e.g. Penalty Kill)';
        inlineInput.value = inlineNewTagName;
        inlineInput.oninput = () => {
          inlineNewTagName = inlineInput.value;
        };

        const addInlineBtn = document.createElement('button');
        addInlineBtn.className = 'btn btn-primary btn-sm';
        addInlineBtn.textContent = 'Add Tag';

        const doAddTag = async () => {
          const name = inlineInput.value.trim();
          if (!name) {
            inlineInput.focus();
            return;
          }

          const color = inlineNewTagColor || nextNewTagColor();
          const newTag: Tag = {
            id: `tag-${Date.now()}`,
            name,
            color,
            order: currentTags.length,
            preSec: currentSettings.defaultPreSec,
            postSec: currentSettings.defaultPostSec
          };

          currentTags.push(newTag);
          selectedTagForNewClip = newTag;
          isAddingNewTagInline = false;
          inlineNewTagName = '';
          inlineNewTagColor = '';

          await sendToBackground({
            type: 'SAVE_TAGS',
            payload: { tags: currentTags, settings: currentSettings }
          });

          renderUI();
          setTimeout(() => {
            const descInput = root.querySelector('.comment-input') as HTMLInputElement | null;
            if (descInput) {
              descInput.focus();
              descInput.setSelectionRange(descInput.value.length, descInput.value.length);
            }
          }, 50);
        };

        // Enter adds the new tag and Escape closes this small row: both are handled by the
        // key guard while the box is open, so they never reach the player.
        inlineInput.onfocus = () => {
          tagBoxEnterAction = doAddTag;
          tagBoxEscapeAction = () => {
            isAddingNewTagInline = false;
            inlineNewTagName = '';
            inlineNewTagColor = '';
            renderUI();
          };
        };

        addInlineBtn.onclick = doAddTag;

        inlineRow.appendChild(colorWrapper);
        inlineRow.appendChild(inlineInput);
        inlineRow.appendChild(addInlineBtn);
        tagModal.appendChild(inlineRow);
      }

      // Comment Input Row: opens empty with "Comment" as the hint, never a video time.
      const inputRow = document.createElement('div');
      inputRow.className = 'tag-input-row';

      const commentBoxActions = () => {
        tagBoxEnterAction = () => saveNewClip(lastTypedDescription);
        tagBoxEscapeAction = () => cancelTaggingFlow();
      };

      const descInput = document.createElement('input');
      descInput.className = 'tag-desc-input comment-input';
      descInput.type = 'text';
      descInput.placeholder = 'Comment';
      descInput.value = lastTypedDescription;
      descInput.autocomplete = 'off';

      descInput.oninput = () => {
        lastTypedDescription = descInput.value;
      };

      // Enter saves the clip and Escape closes the box; both are caught by the key guard,
      // so the video player never sees them.
      descInput.onfocus = commentBoxActions;
      commentBoxActions();

      const saveBtn = document.createElement('button');
      saveBtn.className = 'btn btn-primary';
      saveBtn.textContent = 'Save Clip';
      saveBtn.onclick = () => saveNewClip(descInput.value);

      inputRow.appendChild(descInput);
      inputRow.appendChild(saveBtn);
      tagModal.appendChild(inputRow);

      if (saveErrorMessage) {
        const errorLine = document.createElement('div');
        errorLine.style.color = '#EF4444';
        errorLine.style.fontSize = '11px';
        errorLine.style.fontWeight = '600';
        errorLine.style.marginTop = '4px';
        errorLine.textContent = saveErrorMessage;
        tagModal.appendChild(errorLine);
      }

      panel.appendChild(tagModal);
    }

    // Tabs: "Clips" (grouped by Tag) and "All Clips" (flat)
    const tabs = document.createElement('div');
    tabs.className = 'panel-tabs';

    const allClipsTab = document.createElement('button');
    allClipsTab.className = `tab-btn ${activeTab === 'allClips' ? 'active' : ''}`;
    allClipsTab.textContent = `All Clips (${currentPlaylistClips.length})`;
    allClipsTab.onclick = () => {
      activeTab = 'allClips';
      renderUI();
    };

    const tagGroupsTab = document.createElement('button');
    tagGroupsTab.className = `tab-btn ${activeTab === 'tagGroups' ? 'active' : ''}`;
    tagGroupsTab.textContent = 'By Tag';
    tagGroupsTab.onclick = () => {
      activeTab = 'tagGroups';
      renderUI();
    };

    tabs.appendChild(allClipsTab);
    tabs.appendChild(tagGroupsTab);
    panel.appendChild(tabs);

    if (panelNotice) {
      const notice = document.createElement('div');
      notice.className = 'panel-notice';
      notice.textContent = panelNotice;
      panel.appendChild(notice);
    }

    // Content area
    const content = document.createElement('div');
    content.className = 'panel-content';
    content.id = 'panel-content';

    if (currentPlaylistClips.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'No clips saved yet. Click "Tag Moment" on the bar below to capture a clip at the current video time.';
      content.appendChild(empty);
    } else if (activeTab === 'allClips') {
      // Flat All Clips list
      currentPlaylistClips.forEach((clip, index) => {
        const tag = getTagById(clip.tagId);
        const card = createClipCard(clip, tag, index);
        content.appendChild(card);
      });
    } else {
      // Grouped by Tag
      const clipsByTag = new Map<string, Clip[]>();
      for (const clip of currentPlaylistClips) {
        const list = clipsByTag.get(clip.tagId) ?? [];
        list.push(clip);
        clipsByTag.set(clip.tagId, list);
      }

      for (const tag of [...currentTags, ...currentAutoTags]) {
        const clips = clipsByTag.get(tag.id);
        if (!clips || clips.length === 0) continue;

        const group = document.createElement('div');
        group.className = 'clip-group';

        const groupHeader = document.createElement('div');
        groupHeader.className = 'group-header';
        groupHeader.style.color = tag.color;
        groupHeader.innerHTML = `<span>${tag.name}</span> <span>${clips.length}</span>`;
        group.appendChild(groupHeader);

        for (const clip of clips) {
          const globalIdx = currentPlaylistClips.findIndex((c) => c.id === clip.id);
          const card = createClipCard(clip, tag, globalIdx);
          group.appendChild(card);
        }

        content.appendChild(group);
      }
    }

    panel.appendChild(content);
    container.appendChild(panel);
    playlistContent = content;
  }

  // Floating Control Bar
  const bar = document.createElement('div');
  bar.className = 'control-bar';

  // Clip progress line
  const progressContainer = document.createElement('div');
  progressContainer.className = 'progress-bar-container';
  const progressFill = document.createElement('div');
  progressFill.id = 'coach-progress-fill';
  progressFill.className = 'progress-bar-fill';
  progressContainer.appendChild(progressFill);
  bar.appendChild(progressContainer);

  // Tag Button
  const tagBtn = document.createElement('button');
  tagBtn.className = 'btn btn-primary';
  tagBtn.title = 'Tag current moment';
  tagBtn.innerHTML = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path>
      <line x1="7" y1="7" x2="7.01" y2="7"></line>
    </svg>
    <span>Tag</span>
  `;
  tagBtn.onclick = startTaggingFlow;
  bar.appendChild(tagBtn);

  // Play / Pause
  const playBtn = document.createElement('button');
  playBtn.className = 'btn btn-icon';
  const isVideoPaused = activeVideo ? activeVideo.paused : true;
  playBtn.title = isVideoPaused ? 'Play' : 'Pause';
  playBtn.innerHTML = isVideoPaused
    ? `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>`
    : `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>`;
  playBtn.onclick = togglePlayPauseRaw;
  bar.appendChild(playBtn);

  // Up Arrow (Previous Clip)
  const prevBtn = document.createElement('button');
  prevBtn.className = 'btn btn-icon';
  prevBtn.title = 'Previous clip (Up Arrow)';
  prevBtn.disabled = currentClipIndex <= 0;
  prevBtn.innerHTML = `
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
      <polyline points="18 15 12 9 6 15"></polyline>
    </svg>
  `;
  prevBtn.onclick = playPreviousClip;
  bar.appendChild(prevBtn);

  // Down Arrow (Next Clip)
  const nextBtn = document.createElement('button');
  nextBtn.className = 'btn btn-icon';
  nextBtn.title = 'Next clip (Down Arrow)';
  nextBtn.disabled = currentClipIndex >= currentPlaylistClips.length - 1 || currentPlaylistClips.length === 0;
  nextBtn.innerHTML = `
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
      <polyline points="6 9 12 15 18 9"></polyline>
    </svg>
  `;
  nextBtn.onclick = playNextClip;
  bar.appendChild(nextBtn);

  // Counter readout
  const counter = document.createElement('div');
  counter.className = 'counter-pill';
  if (currentPlaylistClips.length === 0) {
    counter.textContent = '0 / 0';
  } else {
    const displayIndex = currentClipIndex >= 0 ? currentClipIndex + 1 : 1;
    counter.textContent = `${displayIndex} / ${currentPlaylistClips.length}`;
  }
  bar.appendChild(counter);

  // Toggle Panel button
  const togglePanelBtn = document.createElement('button');
  togglePanelBtn.className = 'btn';
  togglePanelBtn.title = isPanelOpen ? 'Collapse playlist' : 'Expand playlist';
  togglePanelBtn.innerHTML = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <line x1="8" y1="6" x2="21" y2="6"></line>
      <line x1="8" y1="12" x2="21" y2="12"></line>
      <line x1="8" y1="18" x2="21" y2="18"></line>
      <line x1="3" y1="6" x2="3.01" y2="6"></line>
      <line x1="3" y1="12" x2="3.01" y2="12"></line>
      <line x1="3" y1="18" x2="3.01" y2="18"></line>
    </svg>
    <span>Clips</span>
  `;
  togglePanelBtn.onclick = () => {
    // Collapsing the panel closes the comment box: the clip is not saved and the video plays on.
    if (isPanelOpen && isTagModalOpen) {
      isPanelOpen = false;
      cancelTaggingFlow();
      return;
    }
    isPanelOpen = !isPanelOpen;
    renderUI();
  };
  bar.appendChild(togglePanelBtn);

  // The red X on the bar's top right corner closes the extension on this page.
  const barWrap = document.createElement('div');
  barWrap.className = 'bar-wrap';
  barWrap.appendChild(bar);

  const closeExtBtn = document.createElement('button');
  closeExtBtn.className = 'close-ext-btn';
  closeExtBtn.title = 'Close this extension';
  closeExtBtn.setAttribute('aria-label', 'Close this extension');
  closeExtBtn.innerHTML = `
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round">
      <line x1="18" y1="6" x2="6" y2="18"></line>
      <line x1="6" y1="6" x2="18" y2="18"></line>
    </svg>
  `;
  closeExtBtn.onclick = closeExtension;
  barWrap.appendChild(closeExtBtn);

  container.appendChild(barWrap);
  root.appendChild(container);

  if (playlistContent) {
    restorePlaylistScroll(playlistContent);
  }

  // Put the cursor back where the coach was typing, so a redraw never interrupts a comment.
  if (focusedField && isTagModalOpen) {
    const field = root.querySelector(`.${focusedField}`) as HTMLInputElement | null;
    if (field) {
      field.focus();
      const end = field.value.length;
      field.setSelectionRange(end, end);
    }
  }

  updateProgressBar();
  drawOverlay();
}

// Keep the playlist where the coach left it, and slide the active clip into view when it changes.
function restorePlaylistScroll(content: HTMLDivElement): void {
  content.scrollTop = playlistScrollTop;

  if (currentClipIndex === lastScrolledClipIndex) return;

  const activeCard = content.querySelector('.clip-card.active') as HTMLElement | null;
  if (!activeCard) {
    lastScrolledClipIndex = currentClipIndex;
    return;
  }

  const contentRect = content.getBoundingClientRect();
  const cardRect = activeCard.getBoundingClientRect();
  if (contentRect.height === 0) return; // not laid out yet: try again on the next redraw

  lastScrolledClipIndex = currentClipIndex;

  if (cardRect.top < contentRect.top) {
    content.scrollTo({
      top: Math.max(0, content.scrollTop + (cardRect.top - contentRect.top) - 6),
      behavior: 'smooth'
    });
  } else if (cardRect.bottom > contentRect.bottom) {
    content.scrollTo({
      top: content.scrollTop + (cardRect.bottom - contentRect.bottom) + 6,
      behavior: 'smooth'
    });
  }
}

function createClipCard(clip: Clip, tag: Tag | undefined, index: number): HTMLElement {
  const card = document.createElement('div');
  const isActive = currentClipIndex === index;
  card.className = `clip-card ${isActive ? 'active' : ''}`;

  const indexEl = document.createElement('span');
  indexEl.className = 'clip-index';
  indexEl.textContent = String(index + 1);

  const badge = document.createElement('div');
  badge.className = 'clip-badge';
  badge.style.backgroundColor = tag ? tag.color : '#2563EB';
  badge.textContent = tag ? tag.name : 'Clip';

  const details = document.createElement('div');
  details.className = 'clip-details';

  const title = document.createElement('div');
  title.className = 'clip-title';
  const tagName = tag ? tag.name : 'Clip';
  const comment = (clip.description || '').trim();
  title.textContent = comment ? `${tagName} - ${comment}` : tagName;

  const meta = document.createElement('div');
  meta.className = 'clip-meta';
  const range = clipRange(clip, tag, currentSettings);
  meta.textContent = `${formatTime(clip.startSec)} (${formatTime(range.from)} - ${formatTime(range.to)})`;

  details.appendChild(title);
  details.appendChild(meta);

  const actions = document.createElement('div');
  actions.className = 'clip-actions';

  const playIcon = document.createElement('button');
  playIcon.className = 'icon-btn';
  playIcon.title = 'Play clip';
  playIcon.innerHTML = `
    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
      <polygon points="5 3 19 12 5 21 5 3"></polygon>
    </svg>
  `;
  playIcon.onclick = (e) => {
    e.stopPropagation();
    playClipAtIndex(index);
  };

  const delIcon = document.createElement('button');
  delIcon.className = 'icon-btn delete';
  delIcon.title = 'Delete clip';
  delIcon.innerHTML = `
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <polyline points="3 6 5 6 21 6"></polyline>
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
    </svg>
  `;
  delIcon.onclick = (e) => {
    e.stopPropagation();
    deleteClip(clip.id);
  };

  actions.appendChild(playIcon);
  actions.appendChild(delIcon);

  card.appendChild(indexEl);
  card.appendChild(badge);
  card.appendChild(details);

  if (isActive) {
    const nowPill = document.createElement('span');
    nowPill.className = 'now-pill';
    nowPill.textContent = 'Now';
    card.appendChild(nowPill);
  }

  card.appendChild(actions);

  // "Extend Here" prompt: only on the clip that was paused past its end
  if (currentClipIndex === index && clipPhase === 'extendPaused' && extendCandidateSec !== null) {
    const extendRow = document.createElement('div');
    extendRow.className = 'clip-extend-row';

    const extendBtn = document.createElement('button');
    extendBtn.className = 'extend-btn';
    extendBtn.title = `Extend this clip to ${formatTime(extendCandidateSec)}`;

    const extendLabel = document.createElement('span');
    extendLabel.textContent = 'Extend Here';

    const extendTime = document.createElement('span');
    extendTime.className = 'extend-time';
    extendTime.textContent = `→ ${formatTime(extendCandidateSec)}`;

    extendBtn.appendChild(extendLabel);
    extendBtn.appendChild(extendTime);
    extendBtn.onclick = (e) => {
      e.stopPropagation();
      extendCurrentClipToPause();
    };

    extendRow.appendChild(extendBtn);
    card.appendChild(extendRow);
  }

  card.onclick = () => {
    playClipAtIndex(index);
  };

  return card;
}

// Playlist as the popup shows it: the clips in playing order with their buffers applied.
function buildPlaylistState(): PlaylistState | null {
  if (!currentSession) return null;

  return {
    clips: currentPlaylistClips.map((clip) => {
      const tag = getTagById(clip.tagId);
      const range = clipRange(clip, tag, currentSettings);
      return {
        id: clip.id,
        tagId: clip.tagId,
        description: clip.description,
        startSec: clip.startSec,
        from: range.from,
        to: range.to
      };
    }),
    currentClipIndex,
    isPlaying: isPlayingClip
  };
}

function replyWithState(): PanelReply {
  const state = buildPlaylistState();
  if (!state) {
    return { ok: false, message: 'This page has no game open yet — load your game video and try again.' };
  }
  return { ok: true, state };
}

// The clips the coach tagged by hand on this game, so the spreadsheet can list them too.
function manualClipsReply(): ManualClipsReply {
  if (!currentSession) {
    return {
      ok: false,
      message: 'This page has no game open yet — reload your game video, then export again.'
    };
  }

  const autoTagIds = new Set(currentAutoTags.map((tag) => tag.id));
  const clips: ManualClipRow[] = currentSession.clips
    .filter((clip) => clip.origin !== 'auto' && clip.source !== 'auto' && !autoTagIds.has(clip.tagId))
    .map((clip) => ({
      startSec: clip.startSec,
      tagName: currentTags.find((tag) => tag.id === clip.tagId)?.name ?? 'Clip',
      description: clip.description
    }));

  return { ok: true, clips };
}

// Tag the moment playing right now with the given tag, straight from the popup's tagging list.
async function tagMomentWithTag(tagId: string): Promise<PanelReply> {
  if (!activeVideo) {
    return { ok: false, message: 'No video player found on this tab yet. Open the game video and try again.' };
  }
  if (!currentSession) {
    return { ok: false, message: 'Still looking up this game — try that tag again in a moment.' };
  }
  const tag = getTagById(tagId);
  if (!tag) {
    return { ok: false, message: 'That tag is no longer in your list. Open Settings to check your tags.' };
  }

  const momentTime = activeVideo.currentTime;
  const newClip: Clip = {
    id: `clip-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    tagId: tag.id,
    description: formatTime(momentTime),
    startSec: momentTime,
    durationSec: currentSettings.defaultDurationSec,
    createdAt: Date.now()
  };

  const updatedClips = [...currentSession.clips, newClip];
  try {
    await sendWithTimeout({
      type: 'SAVE_SESSION',
      payload: { gameId: currentGameId, session: { ...currentSession, clips: updatedClips } }
    });
  } catch (_err) {
    return { ok: false, message: notSavedNote('That clip did not save — tap the tag again.') };
  }

  currentSession.clips = updatedClips;
  updateCurrentPlaylist();

  const newIdx = currentPlaylistClips.findIndex((c) => c.id === newClip.id);
  if (newIdx !== -1) {
    currentClipIndex = newIdx;
  }
  renderUI();

  return replyWithState();
}

// Auto clips arrive already tagged by auto tagging: they are only ever saved under an auto tag,
// never under a manual one, and never moved to Ind. Clip.
async function addAutoClips(drafts: ClipDraft[]): Promise<Record<string, unknown>> {
  if (!currentSession) {
    return {
      ok: false,
      message: 'This page has no game open yet — reload your game video, then press Send to clips again.',
      savedEventIds: []
    };
  }

  const savedEventIds: string[] = [];
  const newClips: Clip[] = [];

  for (const draft of drafts) {
    const autoTag = currentAutoTags.find((t) => t.id === draft.tagId);
    if (!autoTag) continue;

    newClips.push({
      id: `clip-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      tagId: autoTag.id,
      description: draft.description,
      startSec: draft.startSec,
      durationSec: draft.durationSec,
      createdAt: Date.now(),
      source: 'auto',
      origin: 'auto',
      rinkX: draft.rinkX,
      rinkY: draft.rinkY,
      locationLabel: draft.locationLabel,
      kind: draft.kind,
      outcome: draft.outcome,
      faceoffSource: draft.faceoffSource
    });
    savedEventIds.push(draft.eventId);
  }

  if (newClips.length === 0) {
    return {
      ok: false,
      message: 'Those events have no auto tag yet, so nothing was saved to your clips.',
      savedEventIds: []
    };
  }

  const updatedClips = [...currentSession.clips, ...newClips];
  try {
    await sendWithTimeout({
      type: 'SAVE_SESSION',
      payload: { gameId: currentGameId, session: { ...currentSession, clips: updatedClips } }
    });
  } catch (_err) {
    return {
      ok: false,
      message: notSavedNote('The auto clips did not save — press Send to clips again.'),
      savedEventIds: []
    };
  }

  currentSession.clips = updatedClips;
  updateCurrentPlaylist();
  renderUI();

  return { ok: true, savedEventIds };
}

// ---------- Auto tagging tracker window (bottom right, above the bar) ----------
//
// The tracker is its own floated element in its own shadow root, sitting just above the bar.
// Whether it is open, minimised or closed lives here in page memory only: closing the window
// never stops the live tracking, which runs in the background whatever this window shows.

// The overlay as it was agreed: the rink's blue lines and faceoff spots are drawn with the
// boxes, and the boxes carry no class or score text.
const OVERLAY_RINK_MARKS = true;

const TRACKER_SHOT_OUTCOMES = ['Shot Attempt', 'Shot on Goal', 'Shot Blocked', 'Shot Missed', 'Goal'];
const TRACKER_TOI_GAP_MERGE_SEC = 4;
const TRACKER_TOI_MIN_SHIFT_SEC = 5;
const TRACKER_JUMP_BACK_SEC = 2.0;
const TRACKER_NO_EVENTS_LINE =
  'There are no tagged events to export yet. Start tracking or tag a moment, then press the export button again.';
const TRACKER_FILE_NAME_BAD_CHARS = /[\\/:*?"<>|]/g;
const TRACKER_STORAGE_KEYS = [
  'autoTags',
  'autoTagSettings',
  'autoRun',
  'autoRosters',
  'rosterPlayers',
  'rosterSettings',
  'exportHistory'
];

const DEFAULT_AUTO_TAG_MAP: Record<string, string> = {
  zoneExitFor: 'autotag-exit-for',
  zoneEntryFor: 'autotag-entry-for',
  zoneExitAgainst: 'autotag-exit-against',
  zoneEntryAgainst: 'autotag-entry-against',
  shotAttempt: 'autotag-shot',
  faceoffWon: 'autotag-faceoff',
  faceoffLost: 'autotag-faceoff',
  faceoffContested: 'autotag-faceoff'
};

let trackerShadowHost: HTMLDivElement | null = null;
let trackerShadowRoot: ShadowRoot | null = null;

let trackerAutoTags: AutoTag[] = [];
let trackerSettings: AutoTagSettings = {
  active: false,
  rinkPreset: 'IIHF',
  myTeamColor: '#2563EB',
  attackDirection: 'right',
  periodDirection: { first: 'right' },
  trackerPlacement: 'page',
  roster: '',
  fps: 8,
  mockMode: true,
  tagMap: { ...DEFAULT_AUTO_TAG_MAP },
  autoSend: false
};
let trackerRun: AutoRunState = {
  tabId: null,
  active: false,
  status: 'stopped',
  statusNote: '',
  mockMode: true,
  rateNote: '',
  events: [],
  shifts: []
};
let trackerRosters: SavedRoster[] = [];
let trackerPlayers: RosterPlayer[] = [];
let trackerTeamName = '';
let trackerExports: ExportedFile[] = [];
let trackerDots: RinkPoint[] = [];
let trackerTab: 'timeline' | 'totals' = 'timeline';
let trackerState: 'open' | 'minimised' | 'closed' = 'closed';
let trackerSelectedEventId: string | null = null;
let trackerNotice: string | null = null;
let trackerExportMessage = '';

// ---------- the live tracking overlay ----------
//
// One layer inside the page's shadow root, sized every frame to the video player and sitting
// under the extension's panel and bar. It takes no click (pointer-events: none), so the
// player's own controls work as they did. The boxes are one frame's detections, read-only,
// and are replaced on the next frame: nothing here is ever stored.

let overlayLayer: HTMLDivElement | null = null;
let overlayBoxes: AutoBoxes | null = null;

function overlayLeft(px: number, frameWidth: number): string {
  return `${((px / frameWidth) * 100).toFixed(2)}%`;
}

function overlayTop(px: number, frameHeight: number): string {
  return `${((px / frameHeight) * 100).toFixed(2)}%`;
}

/** The rink's lines and faceoff spots, at the same scale the tracking worker reads the ice at. */
function drawOverlayRink(layer: HTMLDivElement): void {
  const preset =
    trackerSettings.rinkPreset === 'NHL'
      ? { length: 60.96, width: 25.91, blue: 7.62 }
      : { length: 61, width: 30, blue: 8.83 };

  const toLeft = (rinkX: number): string => `${((rinkX / preset.length + 0.5) * 100).toFixed(2)}%`;
  const toTop = (rinkY: number): string => `${((0.5 - rinkY / preset.width) * 100).toFixed(2)}%`;

  const addLine = (rinkX: number, colourClass: string): void => {
    const line = document.createElement('div');
    line.className = `track-rink-line ${colourClass}`;
    line.style.left = toLeft(rinkX);
    layer.appendChild(line);
  };
  addLine(-preset.blue, 'blue');
  addLine(0, 'red');
  addLine(preset.blue, 'blue');

  const circle = document.createElement('div');
  circle.className = 'track-rink-circle';
  circle.style.left = toLeft(-4.5);
  circle.style.top = toTop(4.5);
  circle.style.width = `${((9 / preset.length) * 100).toFixed(2)}%`;
  circle.style.height = `${((9 / preset.width) * 100).toFixed(2)}%`;
  layer.appendChild(circle);

  // The nine faceoff spots, placed the way the worker places them.
  const attacksRight = trackerSettings.attackDirection === 'right';
  const sign = attacksRight ? 1 : -1;
  const sideY = 6.7;
  const leftY = attacksRight ? sideY : -sideY;
  const rightY = -leftY;
  const endX = preset.length / 2 - 8;
  const spots: Array<[number, number]> = [
    [0, 0],
    [sign * (preset.blue + 1.5), leftY],
    [sign * (preset.blue + 1.5), rightY],
    [-sign * (preset.blue + 1.5), leftY],
    [-sign * (preset.blue + 1.5), rightY],
    [sign * endX, leftY],
    [sign * endX, rightY],
    [-sign * endX, leftY],
    [-sign * endX, rightY]
  ];

  for (const [x, y] of spots) {
    const dot = document.createElement('div');
    dot.className = 'track-rink-dot';
    dot.style.left = toLeft(x);
    dot.style.top = toTop(y);
    layer.appendChild(dot);
  }
}

/** Draws the newest frame's boxes, or nothing at all when there is nothing to draw. */
function drawOverlay(): void {
  const layer = overlayLayer;
  if (!layer) return;
  layer.innerHTML = '';

  if (isExtensionClosed || !activeVideo || !overlayBoxes) return;

  const rect = activeVideo.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return;

  layer.style.left = `${rect.left}px`;
  layer.style.top = `${rect.top}px`;
  layer.style.width = `${rect.width}px`;
  layer.style.height = `${rect.height}px`;

  if (OVERLAY_RINK_MARKS) {
    drawOverlayRink(layer);
  }

  const boxes = overlayBoxes;
  const frameWidth = boxes.width > 0 ? boxes.width : 640;
  const frameHeight = boxes.height > 0 ? boxes.height : 360;
  const myColour = trackerSettings.myTeamColor || '#2563EB';

  for (const box of boxes.players) {
    const el = document.createElement('div');
    el.className = 'track-box';
    el.style.borderColor = box.team === 'mine' ? myColour : box.team === 'opp' ? '#F97316' : '#94A3B8';
    el.style.left = overlayLeft(box.x, frameWidth);
    el.style.top = overlayTop(box.y, frameHeight);
    el.style.width = `${((box.w / frameWidth) * 100).toFixed(2)}%`;
    el.style.height = `${((box.h / frameHeight) * 100).toFixed(2)}%`;
    layer.appendChild(el);
  }

  if (boxes.puck) {
    const puck = document.createElement('div');
    puck.className = 'track-puck';
    puck.style.left = overlayLeft(boxes.puck.x, frameWidth);
    puck.style.top = overlayTop(boxes.puck.y, frameHeight);
    puck.style.width = `${((boxes.puck.w / frameWidth) * 100).toFixed(2)}%`;
    puck.style.height = `${((boxes.puck.h / frameHeight) * 100).toFixed(2)}%`;
    layer.appendChild(puck);
  }
}


// ---------- reading the auto tagging state ----------

function mergeTrackerSettings(saved: Partial<AutoTagSettings> | undefined): AutoTagSettings {
  const next = saved ?? {};
  return {
    ...trackerSettings,
    ...next,
    tagMap: { ...DEFAULT_AUTO_TAG_MAP, ...(next.tagMap ?? {}) }
  };
}

function mergeTrackerRun(saved: AutoRunState | undefined): AutoRunState {
  const next: Partial<AutoRunState> = saved ?? {};
  return {
    ...trackerRun,
    ...next,
    events: next.events ?? trackerRun.events,
    shifts: next.shifts ?? trackerRun.shifts
  };
}

/** Reads the settings, the run, the roster and the exports straight out of the extension's storage. */
async function loadTrackerState(): Promise<void> {
  try {
    const data = (await chrome.storage.local.get(TRACKER_STORAGE_KEYS)) as Record<string, unknown>;
    applyTrackerStorage(data, false);
  } catch (_err) {
    trackerNotice = 'The auto tagging state could not be read just now. Reload the game page to see it again.';
  }
}

function applyTrackerStorage(data: Record<string, unknown>, live: boolean): void {
  const hadButton = needsTrackerButton();

  if (Array.isArray(data.autoTags)) trackerAutoTags = data.autoTags as AutoTag[];
  if (data.autoTagSettings) trackerSettings = mergeTrackerSettings(data.autoTagSettings as Partial<AutoTagSettings>);
  if (Array.isArray(data.autoRosters)) trackerRosters = data.autoRosters as SavedRoster[];
  if (Array.isArray(data.rosterPlayers)) trackerPlayers = data.rosterPlayers as RosterPlayer[];
  if (data.rosterSettings) trackerTeamName = (data.rosterSettings as RosterSettings).teamName ?? '';
  if (Array.isArray(data.exportHistory)) trackerExports = data.exportHistory as ExportedFile[];

  if (data.autoRun) {
    const next = mergeTrackerRun(data.autoRun as AutoRunState);
    // Tracking just started: the window comes back so the events can be seen arriving.
    if (next.active && !trackerRun.active) {
      trackerState = 'open';
      // Where it belongs is asked before the window is drawn, so it never flashes on the
      // page for a moment when the coach keeps the tracker in the side bar.
      if (trackerSettings.trackerPlacement === 'sidepanel') placementPending = true;
    }
    if (!next.active) trackerDots = [];
    trackerRun = next;
  }

  // Tracking off, or the overlay switched off: the boxes go straight away.
  if (!trackerRun.active || trackerSettings.overlay !== true) overlayBoxes = null;

  if (!live) return;

  if ((data.autoRun && trackerRun.active) || data.autoTagSettings) {
    void refreshTrackerPlacement();
  }

  renderTracker();
  if (hadButton !== needsTrackerButton()) renderUI();
  drawOverlay();
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  const data: Record<string, unknown> = {};
  let touched = false;
  for (const key of TRACKER_STORAGE_KEYS) {
    if (changes[key]) {
      data[key] = changes[key].newValue;
      touched = true;
    }
  }
  if (touched) applyTrackerStorage(data, true);
});

// ---------- what the tracker knows ----------

// True while Chrome's side bar is open with the tracker docked in it. The floating window then
// stays away, so the coach never has two trackers on screen at once.
let sideBarDocked = false;
// True while the answer about where the tracker belongs is on its way back.
let placementPending = false;

function trackerDocked(): boolean {
  return trackerSettings.trackerPlacement === 'sidepanel' && sideBarDocked;
}

function trackerWindowVisible(): boolean {
  if (trackerState === 'closed' || placementPending) return false;
  return !trackerDocked();
}

/** Asks the background where the tracker goes: in an open side bar, or in the floating window. */
async function refreshTrackerPlacement(): Promise<void> {
  // A page that can no longer reach the extension keeps the controls as they were.
  if (contentScriptOrphaned) return;

  const reply = await sendToBackground<{ placement?: string }>({
    type: 'GET_TRACKER_PLACEMENT'
  });
  // No answer: the floating window is the safe place to show it.
  const docked = reply?.placement === 'docked';

  if (docked === sideBarDocked && !placementPending) return;

  const hadButton = needsTrackerButton();
  sideBarDocked = docked;
  placementPending = false;
  renderTracker();
  if (hadButton !== needsTrackerButton()) renderUI();
}

/** The small Auto Tagging button on the bar: shown while there is something to look at. */
function needsTrackerButton(): boolean {
  if (trackerDocked() || trackerState !== 'closed') return false;
  return trackerRun.active || trackerRun.events.length > 0;
}

function trackerAutoTagFor(kind: AutoEventKind): AutoTag | undefined {
  const tagId = trackerSettings.tagMap[kind];
  return trackerAutoTags.find((tag) => tag.id === tagId);
}

function trackerVisibleEvents(): AutoEvent[] {
  return trackerRun.events.filter((ev) => Boolean(trackerAutoTagFor(ev.kind)));
}

function trackerKindTitle(kind: AutoEventKind): string {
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

function trackerTeamLabel(team: 'for' | 'against'): string {
  return team === 'for' ? 'My Team' : 'Opponent';
}

function parseJerseyNumbers(text: string): number[] {
  return text
    .split(',')
    .map((part) => parseInt(part.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
}

/** Jersey numbers from the players saved in Settings, falling back to the saved roster. */
function trackerRosterNumbers(): number[] {
  const fromPlayers = trackerPlayers
    .map((player) => parseInt(player.number.replace(/[^0-9]/g, ''), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (fromPlayers.length > 0) return Array.from(new Set(fromPlayers));
  const saved = trackerRosters[0]?.jerseyNumbers ?? trackerSettings.roster;
  return parseJerseyNumbers(saved ?? '');
}

function trackerDirectionText(): string {
  const first = trackerSettings.periodDirection?.first ?? trackerSettings.attackDirection;
  return first === 'left' ? 'Right → Left' : 'Left → Right';
}

function trackerStatusText(): string {
  // A page the reloaded extension can no longer reach says what to do instead of asking again.
  if (contentScriptOrphaned) return RELOAD_PAGE_NOTE;
  if (trackerRun.status === 'starting') return trackerRun.statusNote || 'Getting the video…';
  if (trackerRun.status === 'nopage') {
    return 'Open your game video, then start auto tagging again.';
  }
  if (trackerRun.status === 'refused') {
    return 'Chrome did not share this tab\'s video. Allow tab capture when Chrome asks, then start tracking again.';
  }
  if (trackerRun.status === 'running') {
    const base = trackerRun.mockMode
      ? 'Sample events are being used — the model files are not in this copy.'
      : `Faceoff dots: ${trackerRun.dotsModel === true ? 'model' : 'rink layout'}.`;
    return trackerRun.rateNote ? `${base} ${trackerRun.rateNote}` : base;
  }
  if (trackerRun.events.length > 0) return 'Tracking is off. Your last events are still here.';
  return 'Tracking is off. Press Start tracking to watch the game video.';
}

// ---------- drawing the tracker window ----------

function ensureTrackerShadow(): ShadowRoot {
  if (trackerShadowRoot) return trackerShadowRoot;

  trackerShadowHost = document.createElement('div');
  trackerShadowHost.id = 'hockey-coach-auto-tag-host';
  trackerShadowHost.style.position = 'fixed';
  trackerShadowHost.style.right = '20px';
  trackerShadowHost.style.bottom = '90px';
  trackerShadowHost.style.zIndex = '2147483647';
  document.documentElement.appendChild(trackerShadowHost);
  trackerShadowRoot = trackerShadowHost.attachShadow({ mode: 'closed' });
  return trackerShadowRoot;
}

/** Keeps the tracker just above the bar, whatever height the bar or the playlist has. */
function updateTrackerPosition(): void {
  if (!trackerShadowHost) return;
  const hostHeight = shadowHost ? shadowHost.getBoundingClientRect().height : 0;
  trackerShadowHost.style.bottom = `${20 + Math.round(hostHeight) + 10}px`;
}

function hideTrackerWindow(): void {
  if (trackerShadowHost) trackerShadowHost.style.display = 'none';
}

function renderTracker(): void {
  if (isExtensionClosed || !activeVideo || !trackerWindowVisible()) {
    hideTrackerWindow();
    return;
  }

  const root = ensureTrackerShadow();
  if (trackerShadowHost) trackerShadowHost.style.display = 'block';

  root.innerHTML = '';
  const styleEl = document.createElement('style');
  styleEl.textContent = getTrackerStyles();
  root.appendChild(styleEl);
  root.appendChild(buildTrackerWindow());
  updateTrackerPosition();
}

function getTrackerStyles(): string {
  return `
    :host {
      all: initial;
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
    }

    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    .tracker {
      width: 400px;
      max-width: calc(100vw - 40px);
      display: flex;
      flex-direction: column;
      background: #0F172A;
      border: 1px solid #334155;
      border-radius: 14px;
      box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5), 0 8px 10px -6px rgba(0, 0, 0, 0.4);
      overflow: hidden;
      color: #F8FAFC;
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
    }

    .tracker-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 10px;
      background: #1E293B;
      border-bottom: 1px solid #334155;
      user-select: none;
    }

    .tracker-title {
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.02em;
      color: #F8FAFC;
    }

    .tracker-head-btns {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      flex-wrap: wrap;
      gap: 6px;
    }

    .tracker-dock {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 10px;
      font-weight: 600;
      color: #94A3B8;
      cursor: pointer;
      white-space: nowrap;
    }

    .tracker-dock input {
      width: 11px;
      height: 11px;
      margin: 0;
      accent-color: #2563EB;
      cursor: pointer;
    }

    .tracker-mini-btn {
      font-family: inherit;
      font-size: 11px;
      font-weight: 700;
      padding: 5px 9px;
      border-radius: 6px;
      border: 1px solid #334155;
      background: #2563EB;
      color: #FFFFFF;
      cursor: pointer;
    }

    .tracker-mini-btn:hover {
      background: #1D4ED8;
    }

    .tracker-icon-btn {
      width: 24px;
      height: 24px;
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid #334155;
      color: #94A3B8;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
    }

    .tracker-icon-btn:hover {
      color: #F8FAFC;
      border-color: #475569;
    }

    .tracker-icon-btn.tracker-close-btn {
      background: #EF4444;
      border-color: #EF4444;
      color: #FFFFFF;
    }

    .tracker-icon-btn.tracker-close-btn:hover {
      background: #DC2626;
      border-color: #DC2626;
    }

    .tracker-body {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 10px;
      max-height: 60vh;
      overflow-y: auto;
    }

    .tracker-body::-webkit-scrollbar,
    .tracker-scroll::-webkit-scrollbar {
      width: 6px;
      height: 6px;
    }

    .tracker-body::-webkit-scrollbar-thumb,
    .tracker-scroll::-webkit-scrollbar-thumb {
      background: #334155;
      border-radius: 3px;
    }

    .tracker-status {
      font-size: 11px;
      color: #94A3B8;
      padding: 6px 8px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid #334155;
      border-radius: 6px;
    }

    .tracker-info {
      display: flex;
      flex-direction: column;
      gap: 3px;
      padding: 6px 8px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid #334155;
      border-radius: 6px;
    }

    .tracker-info-row {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 10px;
      color: #94A3B8;
    }

    .tracker-info-label {
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #64748B;
      min-width: 96px;
    }

    .tracker-swatch {
      width: 10px;
      height: 10px;
      border-radius: 3px;
      border: 1px solid #334155;
      display: inline-block;
      flex-shrink: 0;
    }

    .tracker-tabs {
      display: flex;
      gap: 4px;
      background: rgba(255, 255, 255, 0.04);
      border-radius: 10px;
      padding: 3px;
    }

    .tracker-tab-btn {
      flex: 1;
      font-family: inherit;
      font-size: 11px;
      font-weight: 700;
      color: #94A3B8;
      background: transparent;
      border: none;
      border-radius: 6px;
      padding: 6px 4px;
      cursor: pointer;
    }

    .tracker-tab-btn.active {
      background: #2563EB;
      color: #FFFFFF;
    }

    .tracker-rink {
      background: #1E293B;
      border: 1px solid #334155;
      border-radius: 10px;
      padding: 6px;
    }

    .rink-svg {
      width: 100%;
      height: auto;
      display: block;
    }

    .rink-board {
      fill: #0F172A;
      stroke: #475569;
      stroke-width: 0.5;
    }

    .rink-line {
      stroke: #475569;
      stroke-width: 0.35;
    }

    .rink-line.red {
      stroke: #B91C1C;
    }

    .rink-line.blue {
      stroke: #2563EB;
      stroke-width: 0.6;
    }

    .rink-circle {
      fill: none;
      stroke: #B91C1C;
      stroke-width: 0.3;
      opacity: 0.6;
    }

    .rink-dot {
      fill: #B91C1C;
    }

    .rink-direction {
      fill: #94A3B8;
      font-size: 2.4px;
      font-family: inherit;
    }

    .model-dot {
      fill: none;
      stroke: #38BDF8;
      stroke-width: 0.4;
      opacity: 0.85;
    }

    .event-marker {
      stroke: #0B1120;
      stroke-width: 0.3;
      cursor: pointer;
    }

    .event-marker.selected {
      stroke: #F8FAFC;
      stroke-width: 0.6;
    }

    .tracker-tab-body {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .tracker-empty {
      font-size: 11px;
      color: #94A3B8;
      padding: 10px;
      text-align: center;
      border: 1px dashed #334155;
      border-radius: 10px;
    }

    .tracker-scroll {
      max-height: 190px;
      overflow: auto;
      border: 1px solid #334155;
      border-radius: 10px;
    }

    .tracker-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
      white-space: nowrap;
    }

    .tracker-table th {
      position: sticky;
      top: 0;
      background: #0F172A;
      color: #64748B;
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      text-align: left;
      padding: 7px 8px;
      border-bottom: 1px solid #334155;
    }

    .tracker-table td {
      padding: 7px 8px;
      border-bottom: 1px solid rgba(51, 65, 85, 0.6);
      color: #F8FAFC;
    }

    .tracker-table tbody tr {
      cursor: pointer;
    }

    .tracker-table tbody tr:hover {
      background: #283548;
    }

    .tracker-table tbody tr.selected {
      background: rgba(37, 99, 235, 0.22);
    }

    .tracker-table tbody tr:last-child td {
      border-bottom: none;
    }

    .tracker-event-swatch {
      display: inline-block;
      width: 8px;
      height: 8px;
      border-radius: 2px;
      margin-right: 6px;
      vertical-align: middle;
    }

    .tracker-faceoff-dot {
      display: inline-block;
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #38BDF8;
      margin-right: 5px;
      vertical-align: middle;
    }

    .tracker-outcome-select {
      font-family: inherit;
      font-size: 10px;
      font-weight: 700;
      color: #F8FAFC;
      background: #0F172A;
      border: 1px solid #334155;
      border-radius: 6px;
      padding: 3px 5px;
      margin-left: 6px;
    }

    .tracker-send-btn {
      font-size: 10px;
      padding: 4px 8px;
      font-weight: 700;
      border-radius: 6px;
      border: 1px solid #334155;
      background: rgba(255, 255, 255, 0.06);
      color: #94A3B8;
      cursor: pointer;
      font-family: inherit;
      white-space: nowrap;
    }

    .tracker-send-btn:hover:not(:disabled) {
      color: #F8FAFC;
      border-color: #475569;
    }

    .tracker-send-btn:disabled {
      opacity: 0.5;
      cursor: default;
    }

    .tracker-mock-strip {
      font-size: 10px;
      font-weight: 600;
      color: #FCD34D;
      background: rgba(120, 53, 15, 0.3);
      border: 1px solid #78350F;
      border-radius: 6px;
      padding: 6px 8px;
    }

    .tracker-totals {
      display: flex;
      flex-direction: column;
      gap: 3px;
    }

    .tracker-totals-group {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #64748B;
      margin-top: 6px;
    }

    .tracker-totals-group:first-child {
      margin-top: 0;
    }

    .tracker-total-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-size: 11px;
      padding: 4px 8px;
      background: #0F172A;
      border: 1px solid #334155;
      border-radius: 6px;
    }

    .tracker-total-value {
      font-weight: 700;
    }

    .tracker-section-title {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #64748B;
    }

    .tracker-btn {
      font-family: inherit;
      font-size: 11px;
      font-weight: 700;
      padding: 6px 10px;
      border-radius: 6px;
      border: 1px solid #334155;
      background: rgba(255, 255, 255, 0.06);
      color: #94A3B8;
      cursor: pointer;
    }

    .tracker-btn:hover:not(:disabled) {
      color: #F8FAFC;
      border-color: #475569;
    }

    .tracker-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .tracker-btn.tracker-btn-primary {
      background: #2563EB;
      border-color: #2563EB;
      color: #FFFFFF;
    }

    .tracker-btn.tracker-btn-primary:hover:not(:disabled) {
      background: #1D4ED8;
    }

    .tracker-btn-row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }

    .tracker-notice {
      font-size: 11px;
      color: #94A3B8;
    }

    .tracker-history-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;
      padding: 5px 8px;
      background: #0F172A;
      border: 1px solid #334155;
      border-radius: 6px;
    }

    .tracker-history-name {
      color: #F8FAFC;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  `;
}

function buildTrackerWindow(): HTMLElement {
  const win = document.createElement('div');
  win.className = 'tracker';

  const header = document.createElement('div');
  header.className = 'tracker-header';

  const title = document.createElement('span');
  title.className = 'tracker-title';
  title.textContent = 'Auto Tagging';
  header.appendChild(title);

  const headBtns = document.createElement('div');
  headBtns.className = 'tracker-head-btns';

  // Docks the tracker in Chrome's side bar so it can sit beside the game instead of over it.
  const dockLabel = document.createElement('label');
  dockLabel.className = 'tracker-dock';
  dockLabel.title = 'Keep the tracker in Chrome\'s side bar instead of this window';

  const dockInput = document.createElement('input');
  dockInput.type = 'checkbox';
  dockInput.checked = trackerSettings.trackerPlacement === 'sidepanel';
  dockInput.onchange = () => {
    setTrackerPlacement(dockInput.checked ? 'sidepanel' : 'page');
  };

  const dockText = document.createElement('span');
  dockText.textContent = 'Dock in side panel';

  dockLabel.appendChild(dockInput);
  dockLabel.appendChild(dockText);
  headBtns.appendChild(dockLabel);

  if (!trackerRun.active) {
    const startBtn = document.createElement('button');
    startBtn.className = 'tracker-mini-btn';
    startBtn.textContent = 'Start tracking';
    startBtn.title = 'Start watching the game video';
    startBtn.onclick = () => {
      trackerStartTracking();
    };
    headBtns.appendChild(startBtn);
  }

  const minBtn = document.createElement('button');
  minBtn.className = 'tracker-icon-btn';
  minBtn.title = trackerState === 'minimised' ? 'Open the tracker' : 'Minimise the tracker';
  minBtn.setAttribute('aria-label', minBtn.title);
  minBtn.innerHTML =
    trackerState === 'minimised'
      ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"></polyline></svg>'
      : '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="18 15 12 9 6 15"></polyline></svg>';
  minBtn.onclick = () => {
    trackerState = trackerState === 'minimised' ? 'open' : 'minimised';
    renderTracker();
    returnKeyboardToVideo();
  };
  headBtns.appendChild(minBtn);

  const closeBtn = document.createElement('button');
  closeBtn.className = 'tracker-icon-btn tracker-close-btn';
  closeBtn.title = 'Close the tracker window — tracking keeps going';
  closeBtn.setAttribute('aria-label', 'Close the tracker window');
  closeBtn.innerHTML =
    '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
  closeBtn.onclick = () => {
    trackerState = 'closed';
    trackerNotice = null;
    renderTracker();
    renderUI();
    returnKeyboardToVideo();
  };
  headBtns.appendChild(closeBtn);

  header.appendChild(headBtns);
  win.appendChild(header);

  if (trackerState === 'minimised') return win;

  const body = document.createElement('div');
  body.className = 'tracker-body';

  const status = document.createElement('p');
  status.className = 'tracker-status';
  status.textContent = trackerStatusText();
  body.appendChild(status);

  body.appendChild(buildTrackerInfo());

  const tabs = document.createElement('div');
  tabs.className = 'tracker-tabs';
  const addTab = (label: string, key: 'timeline' | 'totals'): void => {
    const btn = document.createElement('button');
    btn.className = `tracker-tab-btn ${trackerTab === key ? 'active' : ''}`;
    btn.textContent = label;
    btn.onclick = () => {
      trackerTab = key;
      renderTracker();
    };
    tabs.appendChild(btn);
  };
  addTab('Game Event Timeline', 'timeline');
  addTab('Totals & My Team TOI', 'totals');
  body.appendChild(tabs);

  body.appendChild(buildTrackerRink());
  body.appendChild(trackerTab === 'timeline' ? buildTrackerTimeline() : buildTrackerTotals());

  if (trackerNotice) {
    const notice = document.createElement('p');
    notice.className = 'tracker-notice';
    notice.textContent = trackerNotice;
    body.appendChild(notice);
  }

  win.appendChild(body);
  return win;
}

/** The read-only lines: rink size, team colour, direction and roster, all read from Settings. */
function buildTrackerInfo(): HTMLElement {
  const box = document.createElement('div');
  box.className = 'tracker-info';

  const addRow = (label: string, value: string, swatch?: string): void => {
    const line = document.createElement('div');
    line.className = 'tracker-info-row';

    const labelEl = document.createElement('span');
    labelEl.className = 'tracker-info-label';
    labelEl.textContent = label;
    line.appendChild(labelEl);

    if (swatch) {
      const dot = document.createElement('span');
      dot.className = 'tracker-swatch';
      dot.style.backgroundColor = swatch;
      line.appendChild(dot);
    }

    const valueEl = document.createElement('span');
    valueEl.textContent = value;
    line.appendChild(valueEl);

    box.appendChild(line);
  };

  const colour = trackerSettings.myTeamColor || '#2563EB';
  addRow('Rink size', trackerSettings.rinkPreset === 'NHL' ? 'NHL (200 ft x 85 ft)' : 'IIHF (61 m x 30 m)');
  addRow('Team colour', colour.toUpperCase(), colour);
  addRow('Attacking', `1st period: ${trackerDirectionText()}`);

  const numbers = trackerRosterNumbers();
  const name = trackerTeamName.trim();
  addRow(
    'Roster',
    numbers.length > 0
      ? `${name ? `${name} — ` : ''}${numbers.join(', ')}`
      : 'No jersey numbers saved yet — add your players in Settings.'
  );

  return box;
}

function buildTrackerRink(): HTMLElement {
  const card = document.createElement('div');
  card.className = 'tracker-rink';

  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg') as SVGSVGElement;
  svg.setAttribute('class', 'rink-svg');
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');

  const preset =
    trackerSettings.rinkPreset === 'NHL'
      ? { length: 60.96, width: 25.91, blue: 7.62 }
      : { length: 61, width: 30, blue: 8.83 };
  const halfL = preset.length / 2;
  const halfW = preset.width / 2;
  svg.setAttribute('viewBox', `${-halfL - 2} ${-halfW - 2} ${preset.length + 4} ${preset.width + 4}`);

  const add = (name: string, attrs: Record<string, string | number>): SVGElement => {
    const el = document.createElementNS(ns, name) as SVGElement;
    Object.entries(attrs).forEach(([key, value]) => {
      el.setAttribute(key, String(value));
    });
    svg.appendChild(el);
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

  // Which way my team attacks, labelled on the side it attacks towards.
  const attacksRight = (trackerSettings.periodDirection?.first ?? trackerSettings.attackDirection) === 'right';
  const direction = add('text', {
    x: attacksRight ? halfL - 1.5 : -halfL + 1.5,
    y: -halfW + 2.8,
    class: 'rink-direction',
    'text-anchor': attacksRight ? 'end' : 'start'
  });
  direction.textContent = attacksRight ? 'My team attacks →' : '← My team attacks';

  // The faceoff dots the dots model found on the newest frame.
  for (const dot of trackerDots) {
    add('circle', { cx: dot.x, cy: -dot.y, r: 0.7, class: 'model-dot' });
  }

  for (const ev of trackerVisibleEvents()) {
    const tag = trackerAutoTagFor(ev.kind);
    const marker = add('circle', {
      cx: ev.rinkX,
      cy: -ev.rinkY,
      r: ev.id === trackerSelectedEventId ? 1.1 : 0.8,
      class: `event-marker${ev.id === trackerSelectedEventId ? ' selected' : ''}`,
      fill: tag ? tag.color : '#64748B'
    });

    const title = document.createElementNS(ns, 'title');
    title.textContent = `${formatTime(ev.timeSec)} ${trackerKindTitle(ev.kind)}${
      ev.locationLabel ? ` — ${ev.locationLabel}` : ''
    }`;
    marker.appendChild(title);

    marker.addEventListener('click', () => {
      trackerJumpToEvent(ev);
    });
  }

  card.appendChild(svg);
  return card;
}

function buildTrackerTimeline(): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'tracker-tab-body';

  const events = trackerVisibleEvents();

  if (events.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'tracker-empty';
    empty.textContent = 'No events yet. Start tracking to fill the timeline from your game video.';
    wrap.appendChild(empty);
    return wrap;
  }

  const scroll = document.createElement('div');
  scroll.className = 'tracker-scroll';

  const table = document.createElement('table');
  table.className = 'tracker-table';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const label of ['Time', 'Event', 'Team', 'Jersey #', 'Location', 'X', 'Y', '']) {
    const th = document.createElement('th');
    th.textContent = label;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');

  for (const ev of events) {
    const tr = document.createElement('tr');
    if (ev.id === trackerSelectedEventId) tr.className = 'selected';
    tr.onclick = () => {
      trackerJumpToEvent(ev);
    };

    const tag = trackerAutoTagFor(ev.kind);

    const timeCell = document.createElement('td');
    timeCell.textContent = formatTime(ev.timeSec);
    tr.appendChild(timeCell);

    const eventCell = document.createElement('td');
    const swatch = document.createElement('span');
    swatch.className = 'tracker-event-swatch';
    swatch.style.backgroundColor = tag ? tag.color : '#64748B';
    eventCell.appendChild(swatch);
    eventCell.appendChild(document.createTextNode(trackerKindTitle(ev.kind)));

    if (ev.kind === 'shotAttempt') {
      const select = document.createElement('select');
      select.className = 'tracker-outcome-select';
      select.title = 'Set the shot outcome';
      for (const outcome of TRACKER_SHOT_OUTCOMES) {
        const option = document.createElement('option');
        option.value = outcome;
        option.textContent = outcome;
        select.appendChild(option);
      }
      select.value = TRACKER_SHOT_OUTCOMES.includes(ev.outcome) ? ev.outcome : 'Shot Attempt';
      select.onchange = () => {
        trackerSetOutcome(ev.id, select.value);
      };
      select.onclick = (event) => event.stopPropagation();
      eventCell.appendChild(select);
    }
    tr.appendChild(eventCell);

    const teamCell = document.createElement('td');
    teamCell.textContent = trackerTeamLabel(ev.team);
    tr.appendChild(teamCell);

    const jerseyCell = document.createElement('td');
    jerseyCell.textContent = ev.jersey === null ? '—' : String(ev.jersey);
    tr.appendChild(jerseyCell);

    const locationCell = document.createElement('td');
    if (ev.faceoffSource === 'dots') {
      const dot = document.createElement('span');
      dot.className = 'tracker-faceoff-dot';
      dot.title = 'Snapped to a faceoff dot the model found on the ice';
      locationCell.appendChild(dot);
    }
    locationCell.appendChild(document.createTextNode(ev.locationLabel || '—'));
    tr.appendChild(locationCell);

    const xCell = document.createElement('td');
    xCell.textContent = ev.rinkX.toFixed(1);
    tr.appendChild(xCell);

    const yCell = document.createElement('td');
    yCell.textContent = ev.rinkY.toFixed(1);
    tr.appendChild(yCell);

    const sendCell = document.createElement('td');
    const sendBtn = document.createElement('button');
    sendBtn.className = 'tracker-send-btn';
    sendBtn.textContent = ev.saved ? 'Sent' : 'Send to clips';
    sendBtn.disabled = ev.saved;
    sendBtn.title = ev.saved ? 'Already in your clips' : 'Add this event to your auto tags playlist';
    sendBtn.onclick = (event) => {
      event.stopPropagation();
      trackerSendEvent(ev.id);
    };
    sendCell.appendChild(sendBtn);
    tr.appendChild(sendCell);

    tbody.appendChild(tr);
  }

  table.appendChild(tbody);
  scroll.appendChild(table);
  wrap.appendChild(scroll);

  if (trackerRun.active && trackerRun.mockMode) {
    const strip = document.createElement('p');
    strip.className = 'tracker-mock-strip';
    strip.textContent = 'These events are sample data. Add the model files to your copy to detect real events.';
    wrap.appendChild(strip);
  }

  return wrap;
}

function trackerCountKind(kind: AutoEventKind): number {
  return trackerRun.events.filter((ev) => ev.kind === kind).length;
}

function trackerCountShots(team: 'for' | 'against', outcome: string): number {
  return trackerRun.events.filter(
    (ev) => ev.kind === 'shotAttempt' && ev.team === team && ev.outcome === outcome
  ).length;
}

interface TrackerToiRow {
  jersey: number;
  shifts: number;
  totalSec: number;
  avgSec: number;
}

/** Ice time per jersey number, counted from the shift data the same way as before. */
function trackerComputeToi(): TrackerToiRow[] {
  const rows: TrackerToiRow[] = [];

  for (const jersey of trackerRosterNumbers()) {
    const raw = trackerRun.shifts
      .filter((shift) => shift.jersey === jersey)
      .sort((a, b) => a.startSec - b.startSec);

    // Gaps under 4 seconds belong to the same shift.
    const merged: Array<{ startSec: number; endSec: number }> = [];
    for (const shift of raw) {
      const last = merged[merged.length - 1];
      if (last && shift.startSec - last.endSec <= TRACKER_TOI_GAP_MERGE_SEC) {
        last.endSec = Math.max(last.endSec, shift.endSec);
      } else {
        merged.push({ startSec: shift.startSec, endSec: shift.endSec });
      }
    }

    // Runs under 5 seconds are stray detections, not shifts.
    const kept = merged.filter((m) => m.endSec - m.startSec >= TRACKER_TOI_MIN_SHIFT_SEC);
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

function buildTrackerTotals(): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'tracker-tab-body';

  // Team totals
  const totalsBox = document.createElement('div');
  totalsBox.className = 'tracker-totals';

  const addGroup = (label: string): void => {
    const group = document.createElement('div');
    group.className = 'tracker-totals-group';
    group.textContent = label;
    totalsBox.appendChild(group);
  };

  const addRow = (label: string, value: number | string): void => {
    const row = document.createElement('div');
    row.className = 'tracker-total-row';
    const labelEl = document.createElement('span');
    labelEl.textContent = label;
    const valueEl = document.createElement('span');
    valueEl.className = 'tracker-total-value';
    valueEl.textContent = String(value);
    row.appendChild(labelEl);
    row.appendChild(valueEl);
    totalsBox.appendChild(row);
  };

  addGroup('Zone Exits');
  addRow('Zone Exits For', trackerCountKind('zoneExitFor'));
  addRow('Zone Exits Against', trackerCountKind('zoneExitAgainst'));

  addGroup('Zone Entries');
  addRow('Zone Entries For', trackerCountKind('zoneEntryFor'));
  addRow('Zone Entries Against', trackerCountKind('zoneEntryAgainst'));

  addGroup('Shot Attempts');
  for (const outcome of TRACKER_SHOT_OUTCOMES) {
    addRow(`Shot Attempts For — ${outcome}`, trackerCountShots('for', outcome));
    addRow(`Shot Attempts Against — ${outcome}`, trackerCountShots('against', outcome));
  }

  addGroup('Faceoffs');
  addRow('Faceoffs Won', trackerCountKind('faceoffWon'));
  addRow('Faceoffs Lost', trackerCountKind('faceoffLost'));
  addRow('Faceoffs Contested', trackerCountKind('faceoffContested'));

  wrap.appendChild(totalsBox);

  // My team time on ice
  const toiTitle = document.createElement('div');
  toiTitle.className = 'tracker-section-title';
  toiTitle.textContent = 'My Team Player — active ice time';
  wrap.appendChild(toiTitle);

  const toiRows = trackerComputeToi();
  if (toiRows.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'tracker-empty';
    empty.textContent = 'No jersey numbers saved yet — add your players in Settings to see ice time here.';
    wrap.appendChild(empty);
  } else {
    const scroll = document.createElement('div');
    scroll.className = 'tracker-scroll';
    const table = document.createElement('table');
    table.className = 'tracker-table';

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const label of ['Jersey #', 'Shifts', 'TOI (MM:SS)', 'Avg Shift (s)']) {
      const th = document.createElement('th');
      th.textContent = label;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const row of toiRows) {
      const tr = document.createElement('tr');
      const cells = [
        String(row.jersey),
        String(row.shifts),
        formatTime(row.totalSec),
        row.avgSec > 0 ? row.avgSec.toFixed(1) : '0.0'
      ];
      for (const value of cells) {
        const td = document.createElement('td');
        td.textContent = value;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    scroll.appendChild(table);
    wrap.appendChild(scroll);
  }

  // Save the spreadsheets
  const exportTitle = document.createElement('div');
  exportTitle.className = 'tracker-section-title';
  exportTitle.textContent = 'Save Spreadsheets';
  wrap.appendChild(exportTitle);

  const buttonRow = document.createElement('div');
  buttonRow.className = 'tracker-btn-row';

  const taggedBtn = document.createElement('button');
  taggedBtn.className = 'tracker-btn tracker-btn-primary';
  taggedBtn.textContent = 'Export Tagged Events';
  taggedBtn.title = 'Save the tagged events as one file named after your team and today\'s date';
  taggedBtn.onclick = () => {
    trackerExportTaggedEvents();
  };
  buttonRow.appendChild(taggedBtn);

  const timelineBtn = document.createElement('button');
  timelineBtn.className = 'tracker-btn';
  timelineBtn.textContent = 'game_event_timeline.csv';
  timelineBtn.onclick = () => {
    trackerExportTimeline();
  };
  buttonRow.appendChild(timelineBtn);

  const totalsBtn = document.createElement('button');
  totalsBtn.className = 'tracker-btn';
  totalsBtn.textContent = 'game_totals_summary.csv';
  totalsBtn.disabled = trackerRun.events.length === 0;
  totalsBtn.onclick = () => {
    trackerExportTotals();
  };
  buttonRow.appendChild(totalsBtn);

  const toiBtn = document.createElement('button');
  toiBtn.className = 'tracker-btn';
  toiBtn.textContent = 'my_team_toi_shifts.csv';
  toiBtn.onclick = () => {
    trackerExportToi();
  };
  buttonRow.appendChild(toiBtn);

  wrap.appendChild(buttonRow);

  const message = document.createElement('p');
  message.className = 'tracker-notice';
  message.textContent = trackerExportMessage;
  wrap.appendChild(message);

  for (const file of trackerExports) {
    const row = document.createElement('div');
    row.className = 'tracker-history-row';

    const name = document.createElement('span');
    name.className = 'tracker-history-name';
    name.textContent = file.fileName;

    const againBtn = document.createElement('button');
    againBtn.className = 'tracker-btn';
    againBtn.textContent = 'Download again';
    againBtn.title = `Save ${file.fileName} to your downloads again`;
    againBtn.onclick = () => {
      trackerSaveCsv(file.fileName, null, file.csv);
    };

    row.appendChild(name);
    row.appendChild(againBtn);
    wrap.appendChild(row);
  }

  return wrap;
}

// ---------- what the tracker does ----------

/** Saves where the tracker lives: docked in the side bar, or floating on the game page. */
async function setTrackerPlacement(placement: 'page' | 'sidepanel'): Promise<void> {
  trackerSettings = { ...trackerSettings, trackerPlacement: placement };

  if (placement === 'sidepanel') {
    // Asked before the window is redrawn: in an open side bar the floating window steps aside.
    placementPending = true;
  }

  const saved = await sendToBackground({
    type: 'SET_AUTO_SETTINGS',
    payload: { trackerPlacement: placement }
  });
  if (saved === null) {
    trackerNotice = notSavedNote('The tracker placement did not save. Choose it again.');
  }

  await refreshTrackerPlacement();
  renderTracker();
  renderUI();
}

/** Jumps the game video to a moment and stops any clip that was playing. */
function jumpVideoTo(timeSec: number): void {
  if (!activeVideo) return;

  stopClipTimer();
  clipPhase = 'idle';
  extendCandidateSec = null;
  panelNotice = null;
  isStartingClip = true;
  window.setTimeout(() => {
    isStartingClip = false;
  }, 600);
  activeVideo.pause();
  activeVideo.currentTime = Math.max(0, timeSec);
  renderUI();
}

function trackerJumpToEvent(ev: AutoEvent): void {
  trackerSelectedEventId = ev.id;

  if (!activeVideo) {
    trackerNotice = 'Open the game video in this window, then click the row again.';
    renderTracker();
    return;
  }

  trackerNotice = null;
  jumpVideoTo(Math.max(0, ev.timeSec - TRACKER_JUMP_BACK_SEC));
  renderTracker();
}

async function trackerStartTracking(): Promise<void> {
  trackerNotice = 'Getting the video…';
  renderTracker();

  const reply = await sendToBackground<{ ok?: boolean; message?: string }>({
    type: 'START_AUTO_TAG',
    payload: {}
  });

  trackerNotice =
    reply && reply.ok === true
      ? null
      : reply?.message ||
        notSavedNote(
          'The video did not start being watched. Open your game video, then press Start tracking again.'
        );

  renderTracker();
}

async function trackerSetOutcome(eventId: string, outcome: string): Promise<void> {
  const reply = await sendToBackground<{ ok?: boolean }>({
    type: 'SET_EVENT_OUTCOME',
    payload: { eventId, outcome }
  });

  trackerNotice =
    reply && reply.ok === true ? null : notSavedNote('The shot outcome did not save. Choose it again.');

  renderTracker();
}

async function trackerSendEvent(eventId: string): Promise<void> {
  const reply = await sendToBackground<{ ok?: boolean; message?: string }>({
    type: 'SAVE_AUTO_EVENT',
    payload: { eventId }
  });

  if (!reply || reply.ok !== true) {
    trackerNotice =
      reply?.message || notSavedNote('The event did not reach your clips. Reload the game page and try again.');
  } else if (reply.message) {
    trackerNotice = reply.message;
  } else {
    trackerNotice = 'Added the event to your auto clips.';
  }

  renderTracker();
}

// ---------- spreadsheets from the tracker ----------

function csvValue(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function toCsv(rows: string[][]): string {
  return `${rows.map((row) => row.map(csvValue).join(',')).join('\r\n')}\r\n`;
}

/** Saves a file through a data link, so it needs no permission beyond this page. */
function downloadCsvFile(fileName: string, csv: string): void {
  const link = document.createElement('a');
  link.href = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
  link.download = fileName;
  link.style.display = 'none';
  (document.body ?? document.documentElement).appendChild(link);
  link.click();
  link.remove();
}

/**
 * Saves one spreadsheet. A ready csv is written as it is; otherwise the rows are written out.
 * A null rows means the caller already has the csv text.
 */
function trackerSaveCsv(fileName: string, rows: string[][] | null, readyCsv?: string): void {
  const csv = readyCsv ?? toCsv(rows ?? []);
  try {
    downloadCsvFile(fileName, csv);
    trackerExportMessage = `Saved ${fileName} to your downloads.`;
  } catch (_err) {
    trackerExportMessage = `Could not save ${fileName}. Press the button again to try once more.`;
  }
  renderTracker();
}

/** Which model a faceoff was snapped by, in the words the spreadsheet uses. */
function trackerFaceoffSourceLabel(ev: AutoEvent): string {
  if (ev.faceoffSource === 'dots') return 'Dots model';
  if (ev.faceoffSource === 'rink') return 'Rink layout';
  return '';
}

/** The auto events and the clips tagged by hand, together in the order they happened. */
function trackerEventRows(): string[][] {
  const rows: string[][] = [
    ['Time', 'Event', 'Team', 'Jersey #', 'Location', 'X', 'Y', 'Faceoff Source', 'Source']
  ];
  const entries: Array<{ timeSec: number; row: string[] }> = [];

  for (const ev of trackerVisibleEvents()) {
    entries.push({
      timeSec: ev.timeSec,
      row: [
        formatTime(ev.timeSec),
        ev.kind === 'shotAttempt' ? ev.outcome : trackerKindTitle(ev.kind),
        trackerTeamLabel(ev.team),
        ev.jersey === null ? '' : String(ev.jersey),
        ev.locationLabel,
        ev.rinkX.toFixed(1),
        ev.rinkY.toFixed(1),
        trackerFaceoffSourceLabel(ev),
        'Auto'
      ]
    });
  }

  const autoTagIds = new Set(currentAutoTags.map((tag) => tag.id));
  if (currentSession) {
    for (const clip of currentSession.clips) {
      if (clip.origin === 'auto' || clip.source === 'auto' || autoTagIds.has(clip.tagId)) continue;
      const tagName = currentTags.find((tag) => tag.id === clip.tagId)?.name ?? 'Clip';
      entries.push({
        timeSec: clip.startSec,
        row: [
          formatTime(clip.startSec),
          `${tagName} — ${clip.description}`,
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
  }

  entries.sort((a, b) => a.timeSec - b.timeSec);
  for (const entry of entries) rows.push(entry.row);
  return rows;
}

function trackerExportTimeline(): void {
  const rows = trackerEventRows();
  if (rows.length <= 1) {
    trackerExportMessage = TRACKER_NO_EVENTS_LINE;
    renderTracker();
    return;
  }
  trackerSaveCsv('game_event_timeline.csv', rows);
}

function trackerExportTotals(): void {
  const rows: string[][] = [['Category', 'Value']];
  rows.push(['Zone Exits For', String(trackerCountKind('zoneExitFor'))]);
  rows.push(['Zone Exits Against', String(trackerCountKind('zoneExitAgainst'))]);
  rows.push(['Zone Entries For', String(trackerCountKind('zoneEntryFor'))]);
  rows.push(['Zone Entries Against', String(trackerCountKind('zoneEntryAgainst'))]);
  for (const outcome of TRACKER_SHOT_OUTCOMES) {
    rows.push([`Shot Attempts For — ${outcome}`, String(trackerCountShots('for', outcome))]);
    rows.push([`Shot Attempts Against — ${outcome}`, String(trackerCountShots('against', outcome))]);
  }
  rows.push(['Faceoffs Won', String(trackerCountKind('faceoffWon'))]);
  rows.push(['Faceoffs Lost', String(trackerCountKind('faceoffLost'))]);
  rows.push(['Faceoffs Contested', String(trackerCountKind('faceoffContested'))]);
  trackerSaveCsv('game_totals_summary.csv', rows);
}

function trackerExportToi(): void {
  const rows: string[][] = [['Jersey #', 'Shifts', 'TOI (MM:SS)', 'Avg Shift (s)']];
  for (const row of trackerComputeToi()) {
    rows.push([
      String(row.jersey),
      String(row.shifts),
      formatTime(row.totalSec),
      row.avgSec > 0 ? row.avgSec.toFixed(1) : '0.0'
    ]);
  }
  trackerSaveCsv('my_team_toi_shifts.csv', rows);
}

/** The date of the export, written month-day-year with hyphens, in the browser's own time. */
function trackerDateStamp(date: Date): string {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return `${month < 10 ? '0' : ''}${month}-${day < 10 ? '0' : ''}${day}-${date.getFullYear()}`;
}

function trackerTaggedFileName(): string {
  const start = trackerTeamName.replace(TRACKER_FILE_NAME_BAD_CHARS, '').trim() || 'Team';
  return `${start} - ${trackerDateStamp(new Date())}.csv`;
}

async function trackerExportTaggedEvents(): Promise<void> {
  const rows = trackerEventRows();
  if (rows.length <= 1) {
    trackerExportMessage = TRACKER_NO_EVENTS_LINE;
    renderTracker();
    return;
  }

  const csv = toCsv(rows);
  const fileName = trackerTaggedFileName();

  try {
    downloadCsvFile(fileName, csv);
    trackerExportMessage = `Saved ${fileName} to your downloads.`;
  } catch (_err) {
    trackerExportMessage = `Could not save ${fileName}. Press the button again to try once more.`;
    renderTracker();
    return;
  }

  // Kept so the same file can be downloaded again without exporting again.
  const kept = await sendToBackground<{ ok?: boolean; exports?: ExportedFile[] }>({
    type: 'SAVE_EXPORT_HISTORY',
    payload: { fileName, csv }
  });
  if (kept?.exports) trackerExports = kept.exports;

  renderTracker();
}

// Runtime listeners for synced changes
chrome.runtime.onMessage.addListener((message: MessageEnvelope, _sender, sendResponse) => {
  if (message.type === 'TOGGLE_OVERLAY') {
    if (isExtensionClosed) {
      // Bring the extension back on this page after the red X closed it.
      isExtensionClosed = false;
      isPanelOpen = true;
    } else {
      isPanelOpen = !isPanelOpen;
    }
    renderUI();
  } else if (message.type === 'TAGS_UPDATED') {
    currentTags = message.payload.tags;
    if (message.payload.settings) {
      currentSettings = message.payload.settings;
    }
    updateCurrentPlaylist();
    renderUI();
  } else if (message.type === 'SESSION_UPDATED') {
    if (message.payload.gameId === currentGameId) {
      currentSession = message.payload.session;
      updateCurrentPlaylist();
      renderUI();
    }
  } else if (message.type === 'GET_PLAYLIST_STATE') {
    if (isResolvingGame) {
      sendResponse({
        ok: false,
        retry: true,
        message: 'Still looking up this game — open this again in a moment.'
      } as PanelReply);
    } else if (!activeVideo) {
      sendResponse({
        ok: false,
        message: 'No video player found on this tab yet. Open the game video and its playlist shows here.'
      } as PanelReply);
    } else {
      sendResponse(replyWithState());
    }
  } else if (message.type === 'PLAY_CLIP_INDEX') {
    const index = message.payload.index;
    if (index < 0 || index >= currentPlaylistClips.length) {
      sendResponse({ ok: false, message: 'The playlist changed — reopen this to refresh it.' } as PanelReply);
    } else {
      playClipAtIndex(index);
      sendResponse(replyWithState());
    }
  } else if (message.type === 'STEP_CLIP') {
    if (currentPlaylistClips.length === 0) {
      sendResponse({ ok: false, message: 'No clips in the playlist yet. Tap a tag to make the first one.' } as PanelReply);
    } else {
      if (message.payload.direction === 'up') {
        playPreviousClip();
      } else {
        playNextClip();
      }
      sendResponse(replyWithState());
    }
  } else if (message.type === 'GET_MANUAL_CLIPS') {
    sendResponse(manualClipsReply());
  } else if (message.type === 'TAG_MOMENT') {
    tagMomentWithTag(message.payload.tagId).then(sendResponse);
    return true;
  } else if (message.type === 'AUTO_TAGS_UPDATED') {
    currentAutoTags = message.payload.autoTags;
    updateCurrentPlaylist();
    renderUI();
  } else if (message.type === 'CHECK_VIDEO') {
    sendResponse(videoCheckReply());
  } else if (message.type === 'GET_PLAYER_TIME') {
    refreshActiveVideo();
    if (!activeVideo) {
      sendResponse({
        ok: false,
        message: 'No video player found on this tab yet. Open the game video and try again.'
      });
    } else {
      sendResponse({
        ok: true,
        currentTime: activeVideo.currentTime,
        paused: activeVideo.paused,
        duration: isFinite(activeVideo.duration) ? activeVideo.duration : 0
      });
    }
  } else if (message.type === 'JUMP_TO') {
    if (!activeVideo) {
      sendResponse({
        ok: false,
        message: 'No video player found on this tab yet. Open the game video and try again.'
      });
    } else {
      jumpVideoTo(Math.max(0, message.payload.timeSec));
      sendResponse({ ok: true });
    }
  } else if (message.type === 'AUTO_DOTS_UPDATED') {
    // The dots the dots model found on the newest frame, for the rink in the tracker window.
    trackerDots = message.payload?.dots ?? [];
    renderTracker();
  } else if (message.type === 'AUTO_BOXES') {
    // One frame's detections: drawn straight away, replacing the frame before it.
    overlayBoxes = message.payload;
    drawOverlay();
  } else if (message.type === 'ADD_CLIPS') {
    addAutoClips(message.payload).then(sendResponse);
    return true;
  }
  return undefined;
});

// Initial boot
async function init(): Promise<void> {
  const res = await sendToBackground<{ tags: Tag[]; settings: Settings }>({ type: 'GET_TAGS' });
  if (res && res.tags) {
    currentTags = res.tags;
    if (res.settings) {
      currentSettings = res.settings;
    }
  }

  const autoRes = await sendToBackground<{ autoTags?: AutoTag[] }>({ type: 'GET_AUTO_TAGS' });
  if (autoRes && autoRes.autoTags) {
    currentAutoTags = autoRes.autoTags;
  }

  setupVideoDetection();
  setupKeyboardNavigation();

  // What auto tagging already has saved, so this page knows the tracker's placement and
  // whether the overlay is switched on before anything arrives.
  await loadTrackerState();
  await refreshTrackerPlacement();

  // Chrome's side bar can be opened or closed at any time: while the coach keeps the tracker
  // there and tracking runs, this page checks now and then which placement should be showing.
  window.setInterval(() => {
    if (trackerRun.active && trackerSettings.trackerPlacement === 'sidepanel') {
      void refreshTrackerPlacement();
    }
  }, 4000);

  // Chrome can hand the connection back to this copy a little later: the quiet line goes away
  // and the page asks about the game again, without the coach reloading anything.
  window.setInterval(() => {
    if (!contentScriptOrphaned) return;
    let alive = false;
    try {
      alive = Boolean(chrome.runtime && chrome.runtime.id);
    } catch (_err) {
      alive = false;
    }
    if (!alive) return;
    contentScriptOrphaned = false;
    void resolveGameForCurrentPage();
    renderTracker();
  }, 30000);
}

init();
