import {
  Tag,
  Settings,
  GameSession,
  MessageEnvelope,
  PanelReply,
  PlaylistClipInfo,
  PlaylistState,
  AutoTagSettings,
  Diagnostics,
  RosterPlayer,
  RosterSettings
} from './types';
import { diagnosticsLineText } from './diagnostics';

let workingTags: Tag[] = [];
let workingSettings: Settings = {
  defaultDurationSec: 15,
  defaultPreSec: 6,
  defaultPostSec: 6
};

let tagToDeleteIndex: number | null = null;

// The players on the saved roster, read from storage when the window opens.
let rosterPlayers: RosterPlayer[] = [];

// The playlist shown on the main page, read from the video page in this tab.
let playlistClips: PlaylistClipInfo[] = [];
let playlistIndex = -1;
let playlistMessage = 'Looking for the game on this tab…';
let playlistScrollTop = 0;
let lastScrolledIndex = -2;

const NO_PAGE_MESSAGE = 'This playlist works on the page with your game video — not on Chrome\'s own pages.';
const TAGGING_COLLAPSED_KEY = 'taggingListCollapsed';

const tagsListEl = document.getElementById('tags-list') as HTMLDivElement;
const defaultDurationInput = document.getElementById('default-duration') as HTMLInputElement;
const defaultPreInput = document.getElementById('default-pre') as HTMLInputElement;
const defaultPostInput = document.getElementById('default-post') as HTMLInputElement;
const addTagBtn = document.getElementById('add-tag-btn') as HTMLButtonElement;
const saveTagsBtn = document.getElementById('save-tags-btn') as HTMLButtonElement;
const resetDefaultsBtn = document.getElementById('reset-defaults-btn') as HTMLButtonElement;
const openTabBtn = document.getElementById('open-tab-btn') as HTMLButtonElement;
const closeWindowBtn = document.getElementById('close-window-btn') as HTMLButtonElement;
const toggleOverlayBtn = document.getElementById('toggle-overlay-btn') as HTMLButtonElement;
const statusBanner = document.getElementById('status-banner') as HTMLDivElement;

const mainView = document.getElementById('main-view') as HTMLDivElement;
const settingsView = document.getElementById('settings-view') as HTMLDivElement;
const settingsBtn = document.getElementById('settings-btn') as HTMLButtonElement;
const backBtn = document.getElementById('back-btn') as HTMLButtonElement;

const taggingChips = document.getElementById('tagging-chips') as HTMLDivElement;
const taggingDesc = document.getElementById('tagging-desc') as HTMLParagraphElement;
const toggleTaggingBtn = document.getElementById('toggle-tagging-btn') as HTMLButtonElement;

const playlistList = document.getElementById('playlist-list') as HTMLDivElement;
const playlistSub = document.getElementById('playlist-sub') as HTMLParagraphElement;
const clipCounter = document.getElementById('clip-counter') as HTMLSpanElement;
const prevClipBtn = document.getElementById('prev-clip-btn') as HTMLButtonElement;
const nextClipBtn = document.getElementById('next-clip-btn') as HTMLButtonElement;

const deleteDialog = document.getElementById('delete-dialog') as HTMLDialogElement;

const rosterUploadBtn = document.getElementById('roster-upload-btn') as HTMLButtonElement;
const rosterFileInput = document.getElementById('roster-file-input') as HTMLInputElement;
const rosterTeamNameInput = document.getElementById('roster-team-name') as HTMLInputElement;
const rosterTeamInput = document.getElementById('roster-team') as HTMLInputElement;
const rosterHomeInput = document.getElementById('roster-home') as HTMLInputElement;
const rosterAwayInput = document.getElementById('roster-away') as HTMLInputElement;
const rosterNumberInput = document.getElementById('roster-number') as HTMLInputElement;
const rosterNameInput = document.getElementById('roster-name') as HTMLInputElement;
const rosterPositionInput = document.getElementById('roster-position') as HTMLInputElement;
const rosterHandednessSelect = document.getElementById('roster-handedness') as HTMLSelectElement;
const rosterAddBtn = document.getElementById('roster-add-btn') as HTMLButtonElement;
const rosterList = document.getElementById('roster-list') as HTMLDivElement;
const deleteDialogDesc = document.getElementById('delete-dialog-desc') as HTMLParagraphElement;
const deleteConfirmBtn = document.getElementById('delete-confirm-btn') as HTMLButtonElement;
const deleteCancelBtn = document.getElementById('delete-cancel-btn') as HTMLButtonElement;

const autoTagBtn = document.getElementById('auto-tag-btn') as HTMLButtonElement;
const autoTagDialog = document.getElementById('auto-tag-dialog') as HTMLDialogElement;
const jerseyColourInput = document.getElementById('jersey-colour-input') as HTMLInputElement;
const jerseyColourSwatch = document.getElementById('jersey-colour-swatch') as HTMLSpanElement;
const jerseyColourValue = document.getElementById('jersey-colour-value') as HTMLSpanElement;
const directionLtrBtn = document.getElementById('direction-ltr-btn') as HTMLButtonElement;
const directionRtlBtn = document.getElementById('direction-rtl-btn') as HTMLButtonElement;
const autoCancelBtn = document.getElementById('auto-cancel-btn') as HTMLButtonElement;
const autoStartBtn = document.getElementById('auto-start-btn') as HTMLButtonElement;

const autoRinkPresetSelect = document.getElementById('auto-rink-preset') as HTMLSelectElement;
const autoTeamColourInput = document.getElementById('auto-team-colour') as HTMLInputElement;
const autoTrackerPlacementSelect = document.getElementById('auto-tracker-placement') as HTMLSelectElement;

const diagnosticsLine = document.getElementById('diagnostics-line') as HTMLParagraphElement;
const diagnosticsCopyBtn = document.getElementById('diagnostics-copy-btn') as HTMLButtonElement;
const diagnosticsClearBtn = document.getElementById('diagnostics-clear-btn') as HTMLButtonElement;

// The last problem the background ran into, shown as one line in Settings.
let diagnosticsRecord: Diagnostics | null = null;

// The tab whose video auto tagging was asked to watch.
let autoTagTabId: number | null = null;
// The 1st-period attacking direction picked in the prompt (right = Left → Right).
let promptFirstDirection: 'left' | 'right' = 'right';
// Where the tracker lives: floating on the game page, or docked in Chrome's side bar.
let trackerPlacement: 'page' | 'sidepanel' = 'page';

const CHEVRON_UP = `
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
    <polyline points="18 15 12 9 6 15"></polyline>
  </svg>
`;

const CHEVRON_DOWN = `
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
    <polyline points="6 9 12 15 18 9"></polyline>
  </svg>
`;

const PRESET_COLORS = [
  '#2563EB', '#0284C7', '#0D9488', '#16A34A', '#65A30D',
  '#D97706', '#EA580C', '#DC2626', '#9333EA', '#C026D3', '#4F46E5'
];

let taggingCollapsed = localStorage.getItem(TAGGING_COLLAPSED_KEY) === '1';

// Drag-and-drop reordering: the row being dragged, so the list can follow the pointer.
let draggedTagRow: HTMLElement | null = null;
let draggedOrderBefore = '';

function showStatus(message: string, isError = false): void {
  statusBanner.textContent = message;
  statusBanner.className = `status-banner ${isError ? 'error' : 'success'}`;
  statusBanner.style.display = 'flex';

  setTimeout(() => {
    statusBanner.style.display = 'none';
  }, 3500);
}

function formatTime(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return '0:00';
  const totalSec = Math.floor(seconds);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

// ---------- Settings view <-> main view ----------

function showView(view: 'main' | 'settings'): void {
  mainView.hidden = view !== 'main';
  settingsView.hidden = view !== 'settings';

  if (view === 'main') {
    refreshPlaylist();
  }
}

// ---------- Talking to the panel on the video page ----------

async function sendToPage(message: MessageEnvelope): Promise<PanelReply | null> {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    const reply = (await chrome.tabs.sendMessage(tab.id!, message)) as PanelReply | undefined;
    return reply ?? null;
  } catch (_err) {
    // No panel on this tab (a Chrome page, or the page has not loaded the video yet).
    return null;
  }
}

function applyPlaylistState(state: PlaylistState): void {
  playlistClips = state.clips;
  playlistIndex = state.currentClipIndex;
  playlistMessage = '';
  renderPlaylist();
}

async function refreshPlaylist(fallbackMessage = NO_PAGE_MESSAGE): Promise<void> {
  let reply = await sendToPage({ type: 'GET_PLAYLIST_STATE' });

  // The page may still be working out which game this is: ask once more before saying so.
  if (reply && reply.retry) {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const secondTry = await sendToPage({ type: 'GET_PLAYLIST_STATE' });
    if (secondTry && secondTry.ok) {
      reply = secondTry;
    }
  }

  if (!reply || !reply.ok || !reply.state) {
    playlistClips = [];
    playlistIndex = -1;
    playlistMessage = reply?.message ?? fallbackMessage;
    renderPlaylist();
    return;
  }

  applyPlaylistState(reply.state);
}

async function runPlaylistAction(message: MessageEnvelope): Promise<void> {
  const reply = await sendToPage(message);

  if (!reply) {
    playlistClips = [];
    playlistIndex = -1;
    playlistMessage = NO_PAGE_MESSAGE;
    renderPlaylist();
    return;
  }

  if (!reply.ok || !reply.state) {
    await refreshPlaylist(reply.message ?? NO_PAGE_MESSAGE);
    return;
  }

  applyPlaylistState(reply.state);
}

async function playClipAt(index: number): Promise<void> {
  await runPlaylistAction({ type: 'PLAY_CLIP_INDEX', payload: { index } });
}

async function stepClip(direction: 'up' | 'down'): Promise<void> {
  await runPlaylistAction({ type: 'STEP_CLIP', payload: { direction } });
}

// ---------- Playlist rendering ----------

function renderPlaylist(): void {
  playlistScrollTop = playlistList.scrollTop;
  playlistList.innerHTML = '';

  const count = playlistClips.length;
  playlistSub.textContent = count > 0 ? `${count} clip${count === 1 ? '' : 's'} in this game` : 'Your clips in playing order.';
  clipCounter.textContent = count > 0 ? `${playlistIndex >= 0 ? playlistIndex + 1 : 1} / ${count}` : '0 / 0';
  prevClipBtn.disabled = playlistIndex <= 0;
  nextClipBtn.disabled = count === 0 || playlistIndex >= count - 1;

  if (count === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = playlistMessage;
    playlistList.appendChild(empty);
    return;
  }

  playlistClips.forEach((clip, index) => {
    playlistList.appendChild(createPlaylistItem(clip, index));
  });

  playlistList.scrollTop = playlistScrollTop;
  scrollActiveIntoView();
}

function createPlaylistItem(clip: PlaylistClipInfo, index: number): HTMLElement {
  const tag = workingTags.find((t) => t.id === clip.tagId);
  const isActive = playlistIndex === index;

  const item = document.createElement('div');
  item.className = `playlist-item ${isActive ? 'active' : ''}`;
  item.title = 'Play this clip';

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
  meta.textContent = `${formatTime(clip.startSec)} (${formatTime(clip.from)} - ${formatTime(clip.to)})`;

  details.appendChild(title);
  details.appendChild(meta);

  item.appendChild(indexEl);
  item.appendChild(badge);
  item.appendChild(details);

  if (isActive) {
    const nowPill = document.createElement('span');
    nowPill.className = 'now-pill';
    nowPill.textContent = 'Now';
    item.appendChild(nowPill);
  }

  item.onclick = () => playClipAt(index);

  return item;
}

// Slide the clip you are on into view so it is never hidden below the list.
function scrollActiveIntoView(): void {
  if (playlistIndex === lastScrolledIndex) return;

  const activeItem = playlistList.querySelector('.playlist-item.active') as HTMLElement | null;
  if (!activeItem) {
    lastScrolledIndex = playlistIndex;
    return;
  }

  const listRect = playlistList.getBoundingClientRect();
  if (listRect.height === 0) return; // not laid out yet: try again on the next redraw

  lastScrolledIndex = playlistIndex;

  const itemRect = activeItem.getBoundingClientRect();
  if (itemRect.top < listRect.top) {
    playlistList.scrollTo({
      top: Math.max(0, playlistList.scrollTop + (itemRect.top - listRect.top) - 6),
      behavior: 'smooth'
    });
  } else if (itemRect.bottom > listRect.bottom) {
    playlistList.scrollTo({
      top: playlistList.scrollTop + (itemRect.bottom - listRect.bottom) + 6,
      behavior: 'smooth'
    });
  }
}

// ---------- Tagging List ----------

function renderTaggingChips(): void {
  taggingChips.innerHTML = '';

  if (workingTags.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'No tags yet. Open Settings to add your hockey tags.';
    taggingChips.appendChild(empty);
    return;
  }

  for (const tag of workingTags) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'tag-chip';
    chip.style.backgroundColor = tag.color;
    chip.textContent = tag.name;
    chip.title = `Tag the moment playing now as ${tag.name}`;
    chip.onclick = () => tagMomentAtNow(tag.id);
    taggingChips.appendChild(chip);
  }
}

function applyTaggingCollapsed(): void {
  taggingChips.hidden = taggingCollapsed;
  taggingDesc.hidden = taggingCollapsed;
  toggleTaggingBtn.title = taggingCollapsed ? 'Show tagging list' : 'Minimize tagging list';
  toggleTaggingBtn.innerHTML = taggingCollapsed ? CHEVRON_DOWN : CHEVRON_UP;
}

async function tagMomentAtNow(tagId: string): Promise<void> {
  const tag = workingTags.find((t) => t.id === tagId);
  const reply = await sendToPage({ type: 'TAG_MOMENT', payload: { tagId } });

  if (!reply) {
    playlistClips = [];
    playlistIndex = -1;
    playlistMessage = NO_PAGE_MESSAGE;
    renderPlaylist();
    showStatus(NO_PAGE_MESSAGE, true);
    return;
  }

  if (!reply.ok || !reply.state) {
    const problem = reply.message ?? 'That clip did not save — tap the tag again.';
    await refreshPlaylist(problem);
    showStatus(problem, true);
    return;
  }

  applyPlaylistState(reply.state);
  showStatus(`Added a ${tag ? tag.name : 'new'} clip at the moment playing now.`);
}

// ---------- Settings (tags and clip defaults) ----------

async function loadData(): Promise<void> {
  try {
    const res = (await chrome.runtime.sendMessage({ type: 'GET_TAGS' })) as {
      tags: Tag[];
      settings: Settings;
    };

    if (res && res.tags) {
      workingTags = JSON.parse(JSON.stringify(res.tags));
      if (res.settings) {
        workingSettings = { ...res.settings };
      }
      populateSettingsInputs();
      renderTagsList();
      renderTaggingChips();
      renderPlaylist();
    }
  } catch (err) {
    showStatus('Could not load your tags: ' + String(err), true);
  }
}

function populateSettingsInputs(): void {
  defaultDurationInput.value = String(workingSettings.defaultDurationSec);
  defaultPreInput.value = String(workingSettings.defaultPreSec);
  defaultPostInput.value = String(workingSettings.defaultPostSec);
}

function syncInputsToState(): void {
  workingSettings.defaultDurationSec = Math.max(1, Number(defaultDurationInput.value) || 15);
  workingSettings.defaultPreSec = Math.max(0, Number(defaultPreInput.value) || 6);
  workingSettings.defaultPostSec = Math.max(0, Number(defaultPostInput.value) || 6);

  const rows = tagsListEl.querySelectorAll('.tag-row');
  rows.forEach((row, idx) => {
    const rowId = (row as HTMLElement).dataset.tagId;
    const tag = (rowId ? workingTags.find((t) => t.id === rowId) : undefined) ?? workingTags[idx];
    if (!tag) return;
    const nameInput = row.querySelector('.tag-name-input') as HTMLInputElement | null;
    const colorInput = row.querySelector('.color-input') as HTMLInputElement | null;
    const preInput = row.querySelector('.pre-input') as HTMLInputElement | null;
    const postInput = row.querySelector('.post-input') as HTMLInputElement | null;

    if (nameInput) tag.name = nameInput.value.trim() || 'Untitled Tag';
    if (colorInput) tag.color = colorInput.value;
    if (preInput) tag.preSec = Math.max(0, Number(preInput.value) || 0);
    if (postInput) tag.postSec = Math.max(0, Number(postInput.value) || 0);
    tag.order = idx;
  });
}

// After a drag, put the tags in the order the rows now sit on screen.
function applyRowOrderToTags(): void {
  syncInputsToState();

  const rows = Array.from(tagsListEl.querySelectorAll('.tag-row')) as HTMLElement[];
  const byId = new Map(workingTags.map((t) => [t.id, t]));
  const ordered: Tag[] = [];

  for (const row of rows) {
    const tag = byId.get(row.dataset.tagId ?? '');
    if (tag) {
      ordered.push(tag);
      byId.delete(tag.id);
    }
  }
  byId.forEach((tag) => ordered.push(tag));

  workingTags = ordered;
  workingTags.forEach((tag, index) => {
    tag.order = index;
  });

  renderTagsList();
  renderTaggingChips();
  renderPlaylist();
}

function renderTagsList(): void {
  tagsListEl.innerHTML = '';

  if (workingTags.length === 0) {
    tagsListEl.innerHTML = '<div class="loading-state">No tags yet. Click Add Tag, or Reset to Default Tags.</div>';
    return;
  }

  workingTags.forEach((tag, index) => {
    const row = document.createElement('div');
    row.className = 'tag-row';
    row.dataset.tagId = tag.id;

    // Drag Handle: grab this to move the tag up or down the list
    const dragHandle = document.createElement('div');
    dragHandle.className = 'drag-handle';
    dragHandle.title = 'Drag to reorder this tag';
    dragHandle.draggable = true;
    dragHandle.innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
        <circle cx="9" cy="6" r="1.5"></circle>
        <circle cx="15" cy="6" r="1.5"></circle>
        <circle cx="9" cy="12" r="1.5"></circle>
        <circle cx="15" cy="12" r="1.5"></circle>
        <circle cx="9" cy="18" r="1.5"></circle>
        <circle cx="15" cy="18" r="1.5"></circle>
      </svg>
    `;
    dragHandle.addEventListener('dragstart', (event) => {
      syncInputsToState();
      draggedTagRow = row;
      draggedOrderBefore = workingTags.map((t) => t.id).join(',');
      row.classList.add('dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', tag.id);
        event.dataTransfer.setDragImage(row, 18, row.offsetHeight / 2);
      }
    });
    dragHandle.addEventListener('dragend', () => {
      row.classList.remove('dragging');
      draggedTagRow = null;
      applyRowOrderToTags();
      if (workingTags.map((t) => t.id).join(',') !== draggedOrderBefore) {
        showStatus('Tag order changed. Click Save Changes to keep it.');
      }
    });

    // Color Swatch
    const colorWrapper = document.createElement('div');
    colorWrapper.className = 'color-picker-wrapper';
    colorWrapper.style.backgroundColor = tag.color;

    const colorInput = document.createElement('input');
    colorInput.type = 'color';
    colorInput.className = 'color-input';
    colorInput.value = tag.color;
    colorInput.title = 'Pick this tag\'s colour';
    colorInput.oninput = () => {
      colorWrapper.style.backgroundColor = colorInput.value;
      tag.color = colorInput.value;
    };
    colorWrapper.appendChild(colorInput);

    // Tag Name Input
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'tag-input tag-name-input';
    nameInput.value = tag.name;
    nameInput.placeholder = 'Tag Name';
    nameInput.onchange = () => {
      tag.name = nameInput.value.trim() || 'Untitled';
    };

    // Buffer Inputs (-X / +Y)
    const bufferGroup = document.createElement('div');
    bufferGroup.className = 'buffer-inputs';

    const preField = document.createElement('div');
    preField.className = 'buffer-field';
    preField.title = 'Seconds before tagged moment';
    preField.innerHTML = `
      <span>−</span>
      <input type="number" class="pre-input" value="${tag.preSec}" min="0" max="60" />
      <span>s</span>
    `;
    const preInput = preField.querySelector('input')!;
    preInput.onchange = () => {
      tag.preSec = Math.max(0, Number(preInput.value) || 0);
    };

    const postField = document.createElement('div');
    postField.className = 'buffer-field';
    postField.title = 'Seconds after tagged moment';
    postField.innerHTML = `
      <span>+</span>
      <input type="number" class="post-input" value="${tag.postSec}" min="0" max="60" />
      <span>s</span>
    `;
    const postInput = postField.querySelector('input')!;
    postInput.onchange = () => {
      tag.postSec = Math.max(0, Number(postInput.value) || 0);
    };

    bufferGroup.appendChild(preField);
    bufferGroup.appendChild(postField);

    // Actions (Up, Down, Delete)
    const actions = document.createElement('div');
    actions.className = 'tag-actions';

    const moveUpBtn = document.createElement('button');
    moveUpBtn.className = 'icon-btn';
    moveUpBtn.title = 'Move tag up';
    moveUpBtn.disabled = index === 0;
    moveUpBtn.innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="18 15 12 9 6 15"></polyline>
      </svg>
    `;
    moveUpBtn.onclick = () => {
      syncInputsToState();
      const temp = workingTags[index];
      workingTags[index] = workingTags[index - 1];
      workingTags[index - 1] = temp;
      renderTagsList();
    };

    const moveDownBtn = document.createElement('button');
    moveDownBtn.className = 'icon-btn';
    moveDownBtn.title = 'Move tag down';
    moveDownBtn.disabled = index === workingTags.length - 1;
    moveDownBtn.innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="6 9 12 15 18 9"></polyline>
      </svg>
    `;
    moveDownBtn.onclick = () => {
      syncInputsToState();
      const temp = workingTags[index];
      workingTags[index] = workingTags[index + 1];
      workingTags[index + 1] = temp;
      renderTagsList();
    };

    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'icon-btn delete';
    deleteBtn.title = 'Delete tag';
    deleteBtn.innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="3 6 5 6 21 6"></polyline>
        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
      </svg>
    `;
    deleteBtn.onclick = () => promptDeleteTag(index);

    actions.appendChild(moveUpBtn);
    actions.appendChild(moveDownBtn);
    actions.appendChild(deleteBtn);

    row.appendChild(dragHandle);
    row.appendChild(colorWrapper);
    row.appendChild(nameInput);
    row.appendChild(bufferGroup);
    row.appendChild(actions);

    tagsListEl.appendChild(row);
  });
}

// While dragging, move the held row to wherever the pointer is and scroll the list near its edges.
tagsListEl.addEventListener('dragover', (event) => {
  if (!draggedTagRow) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';

  const listRect = tagsListEl.getBoundingClientRect();
  if (event.clientY < listRect.top + 28) {
    tagsListEl.scrollTop -= 10;
  } else if (event.clientY > listRect.bottom - 28) {
    tagsListEl.scrollTop += 10;
  }

  const rows = Array.from(tagsListEl.querySelectorAll('.tag-row')) as HTMLElement[];
  let insertBefore: HTMLElement | null = null;

  for (const row of rows) {
    if (row === draggedTagRow) continue;
    const rect = row.getBoundingClientRect();
    if (event.clientY < rect.top + rect.height / 2) {
      insertBefore = row;
      break;
    }
  }

  if (insertBefore) {
    if (draggedTagRow.nextElementSibling !== insertBefore) {
      tagsListEl.insertBefore(draggedTagRow, insertBefore);
    }
  } else if (tagsListEl.lastElementChild !== draggedTagRow) {
    tagsListEl.appendChild(draggedTagRow);
  }
});

tagsListEl.addEventListener('drop', (event) => {
  if (!draggedTagRow) return;
  event.preventDefault();
});

async function promptDeleteTag(index: number): Promise<void> {
  syncInputsToState();
  const tag = workingTags[index];
  if (!tag) return;

  tagToDeleteIndex = index;

  // Count clips using this tag across all games
  let clipCount = 0;
  try {
    const res = (await chrome.runtime.sendMessage({ type: 'GET_ALL_GAMES' })) as {
      games: Record<string, GameSession>;
    };
    if (res && res.games) {
      for (const game of Object.values(res.games)) {
        for (const clip of game.clips) {
          if (clip.tagId === tag.id) {
            clipCount++;
          }
        }
      }
    }
  } catch (err) {
    console.warn('Tag - Description: Could not fetch games for clip count', err);
  }

  if (clipCount > 0) {
    deleteDialogDesc.textContent = `This tag "${tag.name}" is currently used by ${clipCount} saved clip${
      clipCount === 1 ? '' : 's'
    }. Deleting it will reassign those clips to "Ind. Clip". Are you sure?`;
  } else {
    deleteDialogDesc.textContent = `Are you sure you want to remove the tag "${tag.name}"?`;
  }

  deleteDialog.showModal();
}

deleteConfirmBtn.onclick = () => {
  if (tagToDeleteIndex !== null && workingTags[tagToDeleteIndex]) {
    workingTags.splice(tagToDeleteIndex, 1);
    tagToDeleteIndex = null;
    deleteDialog.close();
    renderTagsList();
    renderTaggingChips();
    saveTagsToStorage();
  }
};

deleteCancelBtn.onclick = () => {
  tagToDeleteIndex = null;
  deleteDialog.close();
};

addTagBtn.onclick = () => {
  syncInputsToState();
  const randomColor = PRESET_COLORS[workingTags.length % PRESET_COLORS.length];
  const newTag: Tag = {
    id: `tag-${Date.now()}`,
    name: 'New Tag',
    color: randomColor,
    order: workingTags.length,
    preSec: workingSettings.defaultPreSec,
    postSec: workingSettings.defaultPostSec
  };

  workingTags.push(newTag);
  renderTagsList();
  renderTaggingChips();

  setTimeout(() => {
    const rows = tagsListEl.querySelectorAll('.tag-name-input');
    const lastInput = rows[rows.length - 1] as HTMLInputElement | undefined;
    lastInput?.focus();
    lastInput?.select();
  }, 50);
};

async function saveTagsToStorage(): Promise<void> {
  syncInputsToState();

  try {
    saveTagsBtn.disabled = true;
    saveTagsBtn.textContent = 'Saving…';

    const res = (await chrome.runtime.sendMessage({
      type: 'SAVE_TAGS',
      payload: { tags: workingTags, settings: workingSettings }
    })) as { success: boolean; tags: Tag[]; settings: Settings };

    if (res && res.success) {
      workingTags = res.tags;
      workingSettings = res.settings;
      renderTagsList();
      renderTaggingChips();
      renderPlaylist();
      showStatus('Tags and buffer settings saved.');
    } else {
      showStatus('Could not save tags. Try again.', true);
    }
  } catch (err) {
    showStatus('Could not save your tags: ' + String(err), true);
  } finally {
    saveTagsBtn.disabled = false;
    saveTagsBtn.textContent = 'Save Changes';
  }
}

saveTagsBtn.onclick = () => {
  saveTagsToStorage();
};

resetDefaultsBtn.onclick = async () => {
  const sure = confirm(
    'Reset your tags back to the original hockey list (FO, BO, NZO, Rush-O, FC, OZP, NZD, Rush-D, DZC, Ind. Clip, ID Clip, Skill)?\n\n' +
    'Your own tags, and any name, colour or buffer changes you made, will be replaced. Clips filed under your own tags move to Ind. Clip.'
  );
  if (!sure) return;

  try {
    resetDefaultsBtn.disabled = true;
    const res = (await chrome.runtime.sendMessage({ type: 'RESET_DEFAULT_TAGS' })) as {
      success: boolean;
      tags: Tag[];
    };

    if (res && res.success) {
      workingTags = res.tags;
      renderTagsList();
      renderTaggingChips();
      renderPlaylist();
      showStatus('Tags reset to the default hockey list.');
    } else {
      showStatus('Your tags were not reset just now — click Reset to Default Tags to try again.', true);
    }
  } catch (_err) {
    showStatus('Your tags were not reset just now — click Reset to Default Tags to try again.', true);
  } finally {
    resetDefaultsBtn.disabled = false;
  }
};

openTabBtn.onclick = () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') });
};

/** The red X: closes this window, or the tab when the extension is open in a full page. */
async function closeExtensionWindow(): Promise<void> {
  try {
    const tab = await chrome.tabs.getCurrent();
    if (tab && tab.id !== undefined) {
      // This page is a tab of its own: closing the tab closes the extension.
      await chrome.tabs.remove(tab.id);
      return;
    }
  } catch (_err) {
    // Fall through to the plain window close below.
  }

  window.close();

  // Still on screen after a moment: say how to close it instead of doing nothing.
  setTimeout(() => {
    if (document.visibilityState === 'visible') {
      showStatus('This window did not close by itself. Close it with the X at the top of Chrome.', true);
    }
  }, 400);
}

closeWindowBtn.onclick = () => {
  closeExtensionWindow();
};

toggleOverlayBtn.onclick = async () => {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  try {
    await chrome.tabs.sendMessage(tab.id!, { type: 'TOGGLE_OVERLAY' } as MessageEnvelope);
  } catch (_err) {
    showStatus('No video player detected on the active tab.', true);
  }
};

settingsBtn.onclick = () => showView('settings');
backBtn.onclick = () => showView('main');

toggleTaggingBtn.onclick = () => {
  taggingCollapsed = !taggingCollapsed;
  localStorage.setItem(TAGGING_COLLAPSED_KEY, taggingCollapsed ? '1' : '0');
  applyTaggingCollapsed();
};

prevClipBtn.onclick = () => stepClip('up');
nextClipBtn.onclick = () => stepClip('down');

// ---------- Roster: saved players ----------

interface RosterReply {
  ok?: boolean;
  message?: string;
  players?: RosterPlayer[];
  added?: number;
  updated?: number;
  rosterSettings?: RosterSettings;
}

// The team name is saved shortly after typing stops, so it is kept without a Save button.
let teamNameTimer: number | null = null;

async function saveRosterTeamName(teamName: string): Promise<void> {
  try {
    const reply = (await chrome.runtime.sendMessage({
      type: 'SET_ROSTER_TEAM_NAME',
      payload: { teamName }
    } as MessageEnvelope)) as { ok?: boolean } | undefined;

    if (!reply || reply.ok !== true) {
      showStatus('Your team name did not save. Type it again to keep it for your next export.', true);
    }
  } catch (_err) {
    showStatus('Your team name did not save. Type it again to keep it for your next export.', true);
  }
}

const TRASH_ICON = `
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
    <polyline points="3 6 5 6 21 6"></polyline>
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
  </svg>
`;

function normalizeHandedness(value: string): string {
  const text = value.trim();
  const lower = text.toLowerCase();
  if (lower.startsWith('l')) return 'Left';
  if (lower.startsWith('r')) return 'Right';
  return text;
}

function playerNumberValue(number: string): number {
  const digits = number.replace(/[^0-9]/g, '');
  return digits ? parseInt(digits, 10) : 999;
}

async function loadRoster(): Promise<void> {
  try {
    const reply = (await chrome.runtime.sendMessage({ type: 'GET_ROSTER' } as MessageEnvelope)) as
      | RosterReply
      | undefined;

    if (reply && reply.players) {
      rosterPlayers = reply.players;
      if (reply.rosterSettings) {
        rosterTeamNameInput.value = reply.rosterSettings.teamName ?? '';
      }
      renderRosterList();
      return;
    }

    rosterList.innerHTML =
      '<div class="empty-state">Your roster could not be read just now. Close and reopen this window to see it.</div>';
  } catch (_err) {
    rosterList.innerHTML =
      '<div class="empty-state">Your roster could not be read just now. Close and reopen this window to see it.</div>';
  }
}

function renderRosterList(): void {
  rosterList.innerHTML = '';

  if (rosterPlayers.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'No players saved yet. Press CSV Upload, or add a player above.';
    rosterList.appendChild(empty);
    return;
  }

  interface TeamGroup {
    teamName: string;
    homeColor: string;
    awayColor: string;
    players: RosterPlayer[];
  }

  const groups = new Map<string, TeamGroup>();

  for (const player of rosterPlayers) {
    const key = player.teamName.trim().toLowerCase();
    const group = groups.get(key) ?? {
      teamName: player.teamName,
      homeColor: player.homeColor,
      awayColor: player.awayColor,
      players: []
    };
    if (!group.homeColor && player.homeColor) group.homeColor = player.homeColor;
    if (!group.awayColor && player.awayColor) group.awayColor = player.awayColor;
    group.players.push(player);
    groups.set(key, group);
  }

  const ordered = Array.from(groups.values()).sort((a, b) => a.teamName.localeCompare(b.teamName));

  for (const group of ordered) {
    const teamBox = document.createElement('div');
    teamBox.className = 'roster-team';

    const head = document.createElement('div');
    head.className = 'roster-team-head';

    const teamNameEl = document.createElement('span');
    teamNameEl.className = 'roster-team-name';
    teamNameEl.textContent = group.teamName || 'Team not named';
    head.appendChild(teamNameEl);

    const colours: string[] = [];
    if (group.homeColor) colours.push(`Home: ${group.homeColor}`);
    if (group.awayColor) colours.push(`Away: ${group.awayColor}`);
    if (colours.length > 0) {
      const coloursEl = document.createElement('span');
      coloursEl.className = 'roster-team-colours';
      coloursEl.textContent = colours.join(' · ');
      head.appendChild(coloursEl);
    }

    teamBox.appendChild(head);

    group.players
      .slice()
      .sort((a, b) => playerNumberValue(a.number) - playerNumberValue(b.number) || a.name.localeCompare(b.name))
      .forEach((player) => teamBox.appendChild(createRosterPlayerRow(player)));

    rosterList.appendChild(teamBox);
  }
}

function createRosterPlayerRow(player: RosterPlayer): HTMLElement {
  const row = document.createElement('div');
  row.className = 'roster-player-row';

  const numberEl = document.createElement('span');
  numberEl.className = 'roster-number';
  numberEl.textContent = `#${player.number}`;

  const nameEl = document.createElement('span');
  nameEl.className = 'roster-player-name';
  nameEl.textContent = player.name;

  const metaEl = document.createElement('span');
  metaEl.className = 'roster-player-meta';
  metaEl.textContent = [player.position, player.handedness].filter((part) => part).join(' · ');

  const deleteBtn = document.createElement('button');
  deleteBtn.className = 'icon-btn delete';
  deleteBtn.title = 'Remove this player from the roster';
  deleteBtn.innerHTML = TRASH_ICON;
  deleteBtn.onclick = () => removeRosterPlayer(player);

  row.appendChild(numberEl);
  row.appendChild(nameEl);
  row.appendChild(metaEl);
  row.appendChild(deleteBtn);

  return row;
}

async function addPlayersToRoster(
  players: RosterPlayer[],
  doneMessage: (added: number, updated: number) => string
): Promise<void> {
  try {
    const reply = (await chrome.runtime.sendMessage({
      type: 'ADD_ROSTER_PLAYERS',
      payload: { players }
    } as MessageEnvelope)) as RosterReply | undefined;

    if (!reply || reply.ok !== true) {
      showStatus(reply?.message || 'Those players were not saved. Try again.', true);
      return;
    }

    if (reply.players) rosterPlayers = reply.players;
    renderRosterList();
    showStatus(doneMessage(reply.added ?? 0, reply.updated ?? 0));
  } catch (_err) {
    showStatus('Those players were not saved. Try again.', true);
  }
}

async function removeRosterPlayer(player: RosterPlayer): Promise<void> {
  try {
    const reply = (await chrome.runtime.sendMessage({
      type: 'DELETE_ROSTER_PLAYER',
      payload: { id: player.id }
    } as MessageEnvelope)) as RosterReply | undefined;

    if (!reply || reply.ok !== true) {
      showStatus('That player is still on your roster. Press the remove button again to take them off.', true);
      return;
    }

    if (reply.players) rosterPlayers = reply.players;
    renderRosterList();
    showStatus(`Removed #${player.number} ${player.name} from your roster.`);
  } catch (_err) {
    showStatus('That player is still on your roster. Press the remove button again to take them off.', true);
  }
}

// Reads a CSV file the coach uploaded. Quoted fields, commas inside names and Windows line endings all work.
function parseCsvText(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '');
  const firstLine = source.split(/\r?\n/)[0] ?? '';

  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  for (const ch of firstLine) {
    if (ch in counts) counts[ch]++;
  }
  let delimiter = ',';
  for (const ch of [',', ';', '\t']) {
    if (counts[ch] > counts[delimiter]) delimiter = ch;
  }

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let index = 0;

  while (index < source.length) {
    const ch = source[index];

    if (inQuotes) {
      if (ch === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index++;
        continue;
      }
      field += ch;
      index++;
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      index++;
      continue;
    }

    if (ch === delimiter) {
      row.push(field);
      field = '';
      index++;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && source[index + 1] === '\n') index++;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
      index++;
      continue;
    }

    field += ch;
    index++;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ''));
}

// Which column of the file holds each roster field.
const ROSTER_HEADER_TESTS: Array<(cell: string) => boolean> = [
  (cell) => /team/i.test(cell), // team name
  (cell) => /home/i.test(cell), // home jersey colour
  (cell) => /away|visit|road/i.test(cell), // away jersey colour
  (cell) => /number|no\.|num|#|jersey/i.test(cell) && !/team|home|away|visit|road/i.test(cell), // player number
  (cell) => /name/i.test(cell) && !/team/i.test(cell), // player name
  (cell) => /pos/i.test(cell), // position
  (cell) => /hand|shoot|shot/i.test(cell) // handedness
];

interface RosterColumns {
  teamName: number;
  homeColor: number;
  awayColor: number;
  number: number;
  name: number;
  position: number;
  handedness: number;
}

function mapRosterColumns(header: string[]): { columns: RosterColumns; matched: number } {
  const picks: Array<number | undefined> = ROSTER_HEADER_TESTS.map(() => undefined);
  let matched = 0;

  header.forEach((cell, index) => {
    for (let field = 0; field < ROSTER_HEADER_TESTS.length; field++) {
      if (picks[field] === undefined && ROSTER_HEADER_TESTS[field](cell)) {
        picks[field] = index;
        matched++;
        return;
      }
    }
  });

  return {
    columns: {
      teamName: picks[0] ?? 0,
      homeColor: picks[1] ?? 1,
      awayColor: picks[2] ?? 2,
      number: picks[3] ?? 3,
      name: picks[4] ?? 4,
      position: picks[5] ?? 5,
      handedness: picks[6] ?? 6
    },
    matched
  };
}

function rosterPlayersFromCsv(text: string): { players: RosterPlayer[]; skipped: number } {
  const rows = parseCsvText(text);
  if (rows.length === 0) return { players: [], skipped: 0 };

  const map = mapRosterColumns(rows[0]);
  const hasHeader = map.matched >= 3;
  const columns: RosterColumns = hasHeader
    ? map.columns
    : { teamName: 0, homeColor: 1, awayColor: 2, number: 3, name: 4, position: 5, handedness: 6 };
  const dataRows = hasHeader ? rows.slice(1) : rows;

  const players: RosterPlayer[] = [];
  let skipped = 0;

  for (const row of dataRows) {
    const at = (column: number): string => (row[column] ?? '').trim();
    const player: RosterPlayer = {
      id: '',
      teamName: at(columns.teamName),
      homeColor: at(columns.homeColor),
      awayColor: at(columns.awayColor),
      number: at(columns.number).replace(/^#/, ''),
      name: at(columns.name),
      position: at(columns.position),
      handedness: normalizeHandedness(at(columns.handedness))
    };

    if (!player.teamName || !player.number || !player.name) {
      skipped++;
      continue;
    }
    players.push(player);
  }

  return { players, skipped };
}

async function importRosterFile(file: File): Promise<void> {
  if (!/\.csv$/i.test(file.name)) {
    showStatus('That file is not a CSV. In your spreadsheet choose Save As or Export, pick CSV, then upload that file.', true);
    return;
  }

  let text = '';
  try {
    text = await file.text();
  } catch (_err) {
    showStatus('That file could not be read. Save it again as a CSV, then upload it once more.', true);
    return;
  }

  const { players, skipped } = rosterPlayersFromCsv(text);

  if (players.length === 0) {
    showStatus(
      'No players were found in that file. Each row needs a team name, a player number and a player name.',
      true
    );
    return;
  }

  await addPlayersToRoster(players, (added, updated) => {
    const saved = `Uploaded ${players.length} player${players.length === 1 ? '' : 's'}: ${added} new, ${updated} updated.`;
    if (skipped === 0) return saved;
    return `${saved} ${skipped} row${skipped === 1 ? '' : 's'} had no team name, number or name, so ${
      skipped === 1 ? 'it was' : 'they were'
    } left out.`;
  });
}

rosterUploadBtn.onclick = () => {
  rosterFileInput.click();
};

rosterFileInput.onchange = () => {
  const file = rosterFileInput.files?.[0];
  if (file) {
    importRosterFile(file);
  }
  // Clear the choice so the same file can be uploaded again if it is edited.
  rosterFileInput.value = '';
};

rosterAddBtn.onclick = () => {
  const player: RosterPlayer = {
    id: '',
    teamName: rosterTeamInput.value.trim(),
    homeColor: rosterHomeInput.value.trim(),
    awayColor: rosterAwayInput.value.trim(),
    number: rosterNumberInput.value.trim().replace(/^#/, ''),
    name: rosterNameInput.value.trim(),
    position: rosterPositionInput.value.trim(),
    handedness: rosterHandednessSelect.value
  };

  if (!player.teamName || !player.number || !player.name) {
    showStatus('Add the team name, player number and player name to save this player.', true);
    return;
  }

  addPlayersToRoster([player], (added, updated) =>
    updated > 0
      ? `Updated #${player.number} ${player.name} on your roster.`
      : `Added #${player.number} ${player.name} to your roster.`
  );

  // Keep the team and its colours filled in, so the rest of the team is quick to add.
  rosterNumberInput.value = '';
  rosterNameInput.value = '';
  rosterPositionInput.value = '';
  rosterHandednessSelect.value = '';
  rosterNumberInput.focus();
};

// ---------- Auto tagging ----------

interface AutoStateReply {
  autoSettings?: AutoTagSettings;
}

/** The swatch and the hex text follow the colour picked in the prompt. */
function paintColourPreview(): void {
  const colour = jerseyColourInput.value;
  jerseyColourSwatch.style.backgroundColor = colour;
  jerseyColourValue.textContent = colour.toUpperCase();
}

function paintDirectionButtons(): void {
  directionLtrBtn.classList.toggle('active', promptFirstDirection === 'right');
  directionRtlBtn.classList.toggle('active', promptFirstDirection === 'left');
}

/** Fills the Settings card with what was saved last time. */
function applyAutoSettingsToForm(saved?: AutoTagSettings): void {
  if (!saved) return;
  if (saved.rinkPreset) autoRinkPresetSelect.value = saved.rinkPreset === 'NHL' ? 'NHL' : 'IIHF';
  if (saved.myTeamColor) autoTeamColourInput.value = saved.myTeamColor;
  trackerPlacement = saved.trackerPlacement === 'sidepanel' ? 'sidepanel' : 'page';
  autoTrackerPlacementSelect.value = trackerPlacement;
}

async function openAutoTagPrompt(): Promise<void> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  autoTagTabId = tabs[0].id!;

  try {
    const reply = (await chrome.runtime.sendMessage({ type: 'GET_AUTO_STATE' } as MessageEnvelope)) as
      | AutoStateReply
      | undefined;
    const saved = reply?.autoSettings;
    if (saved?.myTeamColor) jerseyColourInput.value = saved.myTeamColor;
    promptFirstDirection = saved?.periodDirection?.first ?? saved?.attackDirection ?? 'right';
    applyAutoSettingsToForm(saved);
  } catch (_err) {
    showStatus('Your last answers could not be read. Pick them to carry on.', true);
  }

  paintColourPreview();
  paintDirectionButtons();

  if (!autoTagDialog.open) autoTagDialog.showModal();
}

async function startAutoTagging(
  tabId: number,
  colour: string,
  firstDirection: 'left' | 'right',
  placement: 'page' | 'sidepanel'
): Promise<void> {
  try {
    const saved = (await chrome.runtime.sendMessage({
      type: 'SET_AUTO_SETTINGS',
      payload: {
        myTeamColor: colour,
        attackDirection: firstDirection,
        periodDirection: { first: firstDirection },
        trackerPlacement: placement
      }
    } as MessageEnvelope)) as { ok?: boolean } | undefined;

    if (!saved || saved.ok !== true) {
      showStatus('Your answers did not save. Press Start auto tagging to try again.', true);
      return;
    }

    const started = (await chrome.runtime.sendMessage({
      type: 'START_AUTO_TAG',
      payload: { tabId }
    } as MessageEnvelope)) as { ok?: boolean; message?: string } | undefined;

    if (!started || started.ok !== true) {
      showStatus(
        started?.message ||
          'The video did not start being watched. Open your game video, then press Start auto tagging again.',
        true
      );
      return;
    }

    showStatus(
      placement === 'sidepanel'
        ? 'Auto tagging is on. The tracker is in the side bar beside the game.'
        : 'Auto tagging is on. The tracker window is at the bottom right of the game.'
    );
  } catch (_err) {
    showStatus('Auto tagging did not start. Press Start auto tagging to try again.', true);
  }
}

autoTagBtn.onclick = () => {
  openAutoTagPrompt();
};

jerseyColourInput.oninput = () => {
  paintColourPreview();
};

directionLtrBtn.onclick = () => {
  promptFirstDirection = 'right';
  paintDirectionButtons();
};

directionRtlBtn.onclick = () => {
  promptFirstDirection = 'left';
  paintDirectionButtons();
};

autoCancelBtn.onclick = () => {
  autoTagDialog.close();
};

autoStartBtn.onclick = async () => {
  const colour = jerseyColourInput.value;
  const first = promptFirstDirection;
  const placement = trackerPlacement;
  autoTagDialog.close();

  const tabId = autoTagTabId;
  if (tabId === null) {
    showStatus('Open your game video, then press Start auto tagging again.', true);
    return;
  }

  // Docked in Chrome's side bar: the panel opens straight away, while this click still counts.
  if (placement === 'sidepanel') {
    try {
      await chrome.sidePanel.open({ tabId });
    } catch (_err) {
      showStatus(
        'The side bar did not open beside the game. Open it from Chrome\'s side panel menu, then the tracker shows there.',
        true
      );
    }
  }

  await startAutoTagging(tabId, colour, first, placement);
};

// ---------- Auto tagging settings: rink size, team colour, where the tracker shows ----------

async function loadAutoSettings(): Promise<void> {
  try {
    const reply = (await chrome.runtime.sendMessage({ type: 'GET_AUTO_STATE' } as MessageEnvelope)) as
      | AutoStateReply
      | undefined;

    if (reply?.autoSettings) {
      applyAutoSettingsToForm(reply.autoSettings);
      return;
    }

    showStatus('Your auto tagging settings could not be read just now. Close and reopen this window to see them.', true);
  } catch (_err) {
    showStatus('Your auto tagging settings could not be read just now. Close and reopen this window to see them.', true);
  }
}

async function saveAutoSettings(patch: Partial<AutoTagSettings>, done: string): Promise<void> {
  try {
    const reply = (await chrome.runtime.sendMessage({
      type: 'SET_AUTO_SETTINGS',
      payload: patch
    } as MessageEnvelope)) as { ok?: boolean } | undefined;

    if (!reply || reply.ok !== true) {
      showStatus('That setting did not save. Choose it again to keep it for your next game.', true);
      return;
    }

    showStatus(done);
  } catch (_err) {
    showStatus('That setting did not save. Choose it again to keep it for your next game.', true);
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
  let reply: { ok?: boolean; diagnostics?: Diagnostics | null } | undefined;

  try {
    reply = (await chrome.runtime.sendMessage({ type: 'GET_DIAGNOSTICS' } as MessageEnvelope)) as
      | { ok?: boolean; diagnostics?: Diagnostics | null }
      | undefined;
  } catch (_err) {
    reply = undefined;
  }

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

  let cleared = false;
  try {
    const reply = (await chrome.runtime.sendMessage({ type: 'CLEAR_DIAGNOSTICS' } as MessageEnvelope)) as
      | { ok?: boolean }
      | undefined;
    cleared = reply?.ok === true;
  } catch (_err) {
    cleared = false;
  }

  if (!cleared) {
    renderDiagnostics();
    showStatus('That line did not clear just now. Press Clear again in a moment.', true);
    return;
  }

  diagnosticsRecord = null;
  renderDiagnostics();
}

async function copyDiagnostics(): Promise<void> {
  if (!diagnosticsRecord) return;

  try {
    await navigator.clipboard.writeText(diagnosticsRecord.message);
    showStatus('Copied. You can paste it into a message now.');
  } catch (_err) {
    showStatus('The message was not copied. Select the line and copy it by hand.', true);
  }
}

diagnosticsClearBtn.onclick = () => {
  clearDiagnostics();
};

diagnosticsCopyBtn.onclick = () => {
  copyDiagnostics();
};

autoRinkPresetSelect.onchange = () => {
  saveAutoSettings({ rinkPreset: autoRinkPresetSelect.value === 'NHL' ? 'NHL' : 'IIHF' }, 'Rink size saved.');
};

autoTeamColourInput.oninput = () => {
  saveAutoSettings({ myTeamColor: autoTeamColourInput.value }, 'Team colour saved.');
};

autoTrackerPlacementSelect.onchange = () => {
  trackerPlacement = autoTrackerPlacementSelect.value === 'sidepanel' ? 'sidepanel' : 'page';
  saveAutoSettings(
    { trackerPlacement },
    trackerPlacement === 'sidepanel'
      ? 'The tracker shows in Chrome\'s side bar from now on.'
      : 'The tracker shows in the bottom right of the game page from now on.'
  );
};

// Listen for storage changes from other tabs
chrome.storage.onChanged.addListener((changes) => {
  if (changes.tags && changes.tags.newValue) {
    workingTags = JSON.parse(JSON.stringify(changes.tags.newValue));
    renderTagsList();
    renderTaggingChips();
    renderPlaylist();
  }
  if (changes.settings && changes.settings.newValue) {
    workingSettings = { ...changes.settings.newValue };
    populateSettingsInputs();
  }
  if (changes.diagnostics) {
    diagnosticsRecord = (changes.diagnostics.newValue as Diagnostics | undefined) ?? null;
    renderDiagnostics();
  }
});

applyTaggingCollapsed();
loadData();
loadRoster();
loadAutoSettings();
loadDiagnostics();
refreshPlaylist();
