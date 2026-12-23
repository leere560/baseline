/**
 * app.js — Baseline UI controller, 4 comparison modes, 3-point landmark auto-alignment,
 * saved comparisons, local PNG compositor export, touch/pointer gestures, and privacy shield.
 * Zero network calls.
 */

import { extractPhotoMetadata } from './exif.js';
import {
  LANDMARK_KEYS,
  LANDMARK_META,
  getContainedRect,
  alignTransformCss,
  imagePointToViewport,
  viewportPointToImage,
  computeAutoAlignment,
  renderComparisonPng,
} from './align.js';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSetting,
  loadAllPhotos,
  savePhotoRecord,
  deletePhotoRecord,
  clearAllPhotos,
  loadAllComparisons,
  saveComparisonRecord,
  deleteComparisonRecord,
  clearAllComparisons,
  processImageBlob,
  requestPersistentStorage,
  getStorageInfo,
  buildBackupBlob,
  parseBackupFile,
} from './db.js';

const MS_DAY = 86400000;
const APP_VERSION = 'v7';
const LOUPE_SIZE = 112;
const LOUPE_ZOOM = 2.5;
const DEG2RAD = Math.PI / 180;

let swRegistration = null;

const state = {
  photos: [],
  comparisons: [],
  settings: { ...DEFAULT_SETTINGS },
  mode: 'side', // 'side' | 'slider' | 'overlay' | 'strip'
  poseFilter: 'all', // 'all' | 'front' | 'side' | 'back'
  slotAId: null,
  slotBId: null,
  activePickerSlot: 'b',
  activePreset: null,
  alignOpen: false,
  alignMode: 'points', // 'points' | 'manual'
  alignTarget: 'a', // 'a' | 'b' | 'both'
  activeLandmark: 'head', // 'head' | 'shoulder' | 'waist'
  markingNextSlot: 'a', // 'a' | 'b'
  sliderPos: 50,
  sliderHorizontal: false,
  overlayOpacity: 50,
  blinkTimer: null,
  blinkState: true,
  stripCadence: 'monthly', // 'monthly' | 'weekly' | 'all'
  stripCols: 4,
  drawerTab: 'photos', // 'photos' | 'saved'
  libraryGroupBy: 'month', // 'month' | 'week' | 'flat'
  librarySelectMode: false,
  selectedIds: new Set(),
  editingPhotoId: null,
  editPose: 'other',
  privacyBlurred: false,
  clearConfirmTimer: null,
  clearConfirmArmed: false,
  swReady: false,
  updateAvailable: false,
};

// Object URL cache to prevent leaks and flicker
const urlCache = new Map(); // id -> { fullUrl, thumbUrl }

function getUrls(photo) {
  if (!photo) return { fullUrl: '', thumbUrl: '' };
  let entry = urlCache.get(photo.id);
  if (!entry) {
    const fullUrl = photo.blob ? URL.createObjectURL(photo.blob) : '';
    const thumbUrl = photo.thumbBlob ? URL.createObjectURL(photo.thumbBlob) : fullUrl;
    entry = { fullUrl, thumbUrl };
    urlCache.set(photo.id, entry);
  }
  return entry;
}

function revokeUrls(id) {
  const entry = urlCache.get(id);
  if (!entry) return;
  if (entry.fullUrl) URL.revokeObjectURL(entry.fullUrl);
  if (entry.thumbUrl && entry.thumbUrl !== entry.fullUrl) {
    URL.revokeObjectURL(entry.thumbUrl);
  }
  urlCache.delete(id);
}

function revokeAllUrls() {
  for (const id of [...urlCache.keys()]) revokeUrls(id);
}

// DOM Helpers
const $ = (id) => document.getElementById(id);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const els = {
  fileInput: $('file-input'),
  backupImportInput: $('backup-import-input'),
  metaThemeColor: $('meta-theme-color'),
  privacyStatusBtn: $('privacy-status-btn'),
  privacyStatusLabel: $('privacy-status-label'),
  desktopModeNav: $('desktop-mode-nav'),
  mobileModeBar: $('mobile-mode-bar'),
  addPhotosBtn: $('add-photos-btn'),
  emptyAddBtn: $('empty-add-btn'),
  emptyRestoreBtn: $('empty-restore-btn'),
  savedBtn: $('saved-btn'),
  savedCount: $('saved-count'),
  libraryBtn: $('library-btn'),
  libraryCount: $('library-count'),
  blurToggleBtn: $('blur-toggle-btn'),
  blurIconOpen: $('blur-icon-open'),
  blurIconClosed: $('blur-icon-closed'),
  settingsBtn: $('settings-btn'),
  emptyState: $('empty-state'),
  studioView: $('studio-view'),

  poseFilters: $('pose-filters'),
  presetBar: $('preset-bar'),
  deltaDays: $('delta-days'),
  deltaWeight: $('delta-weight'),
  saveCompBtn: $('save-comp-btn'),
  pointsToggleBtn: $('points-toggle-btn'),
  alignToggleBtn: $('align-toggle-btn'),
  guidesToggleBtn: $('guides-toggle-btn'),

  stageSide: $('stage-side'),
  stageSlider: $('stage-slider'),
  stageOverlay: $('stage-overlay'),
  stageStrip: $('stage-strip'),

  paneA: $('pane-a'),
  paneB: $('pane-b'),
  viewportA: $('viewport-a'),
  viewportB: $('viewport-b'),
  imgA: $('img-a'),
  imgB: $('img-b'),
  fallbackA: $('fallback-a'),
  fallbackB: $('fallback-b'),
  landmarksA: $('landmarks-a'),
  landmarksB: $('landmarks-b'),
  metaPillA: $('meta-pill-a'),
  metaPillB: $('meta-pill-b'),
  dateA: $('date-a'),
  dateB: $('date-b'),
  weightA: $('weight-a'),
  weightB: $('weight-b'),
  poseBadgeA: $('pose-badge-a'),
  poseBadgeB: $('pose-badge-b'),
  prevA: $('prev-a'),
  nextA: $('next-a'),
  prevB: $('prev-b'),
  nextB: $('next-b'),
  swapBtn: $('swap-btn'),

  sliderFrame: $('slider-frame'),
  sliderImgA: $('slider-img-a'),
  sliderImgB: $('slider-img-b'),
  sliderDivider: $('slider-divider'),
  sliderMetaA: $('slider-meta-a'),
  sliderMetaB: $('slider-meta-b'),
  sliderDateA: $('slider-date-a'),
  sliderDateB: $('slider-date-b'),
  sliderOrientBtn: $('slider-orient-btn'),

  overlayFrame: $('overlay-frame'),
  overlayImgA: $('overlay-img-a'),
  overlayImgB: $('overlay-img-b'),
  overlayLayerB: $('overlay-layer-b'),
  overlayMetaA: $('overlay-meta-a'),
  overlayMetaB: $('overlay-meta-b'),
  overlayDateA: $('overlay-date-a'),
  overlayDateB: $('overlay-date-b'),
  overlayDock: $('overlay-dock'),
  overlayHideBtn: $('overlay-hide-btn'),
  overlayShowBtn: $('overlay-show-btn'),
  overlayShowPct: $('overlay-show-pct'),
  overlayRange: $('overlay-range'),
  overlayPct: $('overlay-pct'),
  peekBeforeBtn: $('peek-before-btn'),
  blinkToggleBtn: $('blink-toggle-btn'),

  stripCadenceGroup: $('strip-cadence-group'),
  stripColsGroup: $('strip-cols-group'),
  stripSummary: $('strip-summary'),
  stripGrid: $('strip-grid'),

  alignDock: $('align-dock'),
  alignModeGroup: $('align-mode-group'),
  landmarkPrompt: $('landmark-prompt'),
  alignPointsPanel: $('align-points-panel'),
  alignManualPanel: $('align-manual-panel'),
  landmarkChips: $('landmark-chips'),
  lmStatusHead: $('lm-status-head'),
  lmStatusShoulder: $('lm-status-shoulder'),
  lmStatusWaist: $('lm-status-waist'),
  clearPointsABtn: $('clear-points-a-btn'),
  clearPointsBBtn: $('clear-points-b-btn'),
  autoAlignToggleBtn: $('auto-align-toggle-btn'),
  autoAlignToggleLabel: $('auto-align-toggle-label'),
  runAutoAlignBtn: $('run-auto-align-btn'),
  alignTargetGroup: $('align-target-group'),
  alignZoom: $('align-zoom'),
  alignZoomVal: $('align-zoom-val'),
  alignRotate: $('align-rotate'),
  alignRotateVal: $('align-rotate-val'),
  alignResetBtn: $('align-reset-btn'),
  alignDoneBtn: $('align-done-btn'),

  filmstripBar: $('filmstrip-bar'),
  pickSlotA: $('pick-slot-a'),
  pickSlotB: $('pick-slot-b'),
  filmstripRail: $('filmstrip-rail'),

  privacyCurtain: $('privacy-curtain'),
  revealBtn: $('reveal-btn'),
  backdrop: $('backdrop'),

  libraryDrawer: $('library-drawer'),
  drawerTabs: $('drawer-tabs'),
  drawerAddBtn: $('drawer-add-btn'),
  drawerCloseBtn: $('drawer-close-btn'),
  libraryPhotosToolbar: $('library-photos-toolbar'),
  libraryGroupBy: $('library-group-by'),
  librarySelectBtn: $('library-select-btn'),
  libraryBatchBar: $('library-batch-bar'),
  batchCount: $('batch-count'),
  batchDeleteBtn: $('batch-delete-btn'),
  libraryContent: $('library-content'),
  savedContent: $('saved-content'),

  saveCompModal: $('save-comp-modal'),
  saveCompClose: $('save-comp-close'),
  saveCompForm: $('save-comp-form'),
  savePreviewA: $('save-preview-a'),
  savePreviewB: $('save-preview-b'),
  savePreviewLabelA: $('save-preview-label-a'),
  savePreviewLabelB: $('save-preview-label-b'),
  saveCompMeta: $('save-comp-meta'),
  saveCompTitle: $('save-comp-title'),
  saveCompNote: $('save-comp-note'),
  exportIncludeLabels: $('export-include-labels'),
  exportIncludeWeights: $('export-include-weights'),
  saveCompExportBtn: $('save-comp-export-btn'),
  saveCompCancel: $('save-comp-cancel'),
  saveCompSubmit: $('save-comp-submit'),

  photoModal: $('photo-modal'),
  photoModalClose: $('photo-modal-close'),
  photoEditForm: $('photo-edit-form'),
  editThumb: $('edit-thumb'),
  editFilename: $('edit-filename'),
  editSubmeta: $('edit-submeta'),
  editSetA: $('edit-set-a'),
  editSetB: $('edit-set-b'),
  editDate: $('edit-date'),
  editPoseGroup: $('edit-pose-group'),
  editWeight: $('edit-weight'),
  editWaist: $('edit-waist'),
  editWeightUnit: $('edit-weight-unit'),
  editWaistUnit: $('edit-waist-unit'),
  editNote: $('edit-note'),
  editDeleteBtn: $('edit-delete-btn'),
  editCancelBtn: $('edit-cancel-btn'),

  settingsModal: $('settings-modal'),
  settingsModalClose: $('settings-modal-close'),
  networkBadge: $('network-badge'),
  storageMeter: $('storage-meter'),
  storageModeGroup: $('storage-mode-group'),
  settingCompress: $('setting-compress'),
  settingAutoblur: $('setting-autoblur'),
  themeGroup: $('theme-group'),
  unitsGroup: $('units-group'),
  exportBackupBtn: $('export-backup-btn'),
  importBackupBtn: $('import-backup-btn'),
  appVersionLabel: $('app-version-label'),
  updateStatusText: $('update-status-text'),
  checkUpdateBtn: $('check-update-btn'),
  installTip: $('install-tip'),
  clearVaultBtn: $('clear-vault-btn'),

  magnifierLoupe: $('magnifier-loupe'),
  loupeCanvas: $('loupe-canvas'),
  loupeBadge: $('loupe-badge'),

  dropOverlay: $('drop-overlay'),
  toastContainer: $('toast-container'),
};

// Formatting utilities
function formatShortDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatCompactDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatMonthYear(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function formatMonthShort(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
}

function toDatetimeLocalValue(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatElapsed(msDiff) {
  const absDays = Math.round(Math.abs(msDiff) / MS_DAY);
  if (absDays === 0) return 'Same day';
  if (absDays === 1) return '1 day apart';
  if (absDays < 14) return `${absDays} days apart`;
  const weeks = Math.floor(absDays / 7);
  const remDays = absDays % 7;
  if (absDays < 60) {
    return remDays === 0
      ? `${weeks} wk${weeks === 1 ? '' : 's'} apart`
      : `${weeks}w ${remDays}d apart`;
  }
  const months = Math.floor(absDays / 30.4375);
  const remWeeks = Math.round((absDays - months * 30.4375) / 7);
  if (remWeeks <= 0) return `${months} mo${months === 1 ? '' : 's'} apart`;
  return `${months}m ${remWeeks}w apart`;
}

function formatElapsedShort(msDiff) {
  const absDays = Math.round(Math.abs(msDiff) / MS_DAY);
  if (absDays === 0) return 'Day 1';
  if (absDays < 14) return `+${absDays}d`;
  if (absDays < 60) {
    const w = Math.round(absDays / 7);
    return `+${w} wk${w === 1 ? '' : 's'}`;
  }
  const mos = (absDays / 30.4375).toFixed(1).replace(/\.0$/, '');
  return `+${mos} mo${mos === '1' ? '' : 's'}`;
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || Number.isNaN(bytes)) return '0 MB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getIsoWeekKey(ts) {
  const d = new Date(ts);
  const tmp = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((tmp - yearStart) / MS_DAY + 1) / 7);
  return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getMonthKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function getWeekStartLabel(ts) {
  const d = new Date(ts);
  const day = d.getDay();
  const diff = (day === 0 ? -6 : 1) - day;
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diff);
  return `Week of ${monday.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

function downloadBlobLocally(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// Toast notifications (max 1 visible at a time so controls are never obscured)
function showToast(message) {
  els.toastContainer.innerHTML = '';
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  els.toastContainer.appendChild(toast);
  setTimeout(() => {
    if (!toast.isConnected) return;
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 200ms ease';
    setTimeout(() => toast.remove(), 220);
  }, 2600);
}

// Photo Accessors
function getSortedAll() {
  return [...state.photos].sort((a, b) => a.takenAt - b.takenAt || a.createdAt - b.createdAt);
}

function getFilteredPhotos() {
  const all = getSortedAll();
  if (state.poseFilter === 'all') return all;
  return all.filter((p) => p.pose === state.poseFilter);
}

function getPhotoById(id) {
  return state.photos.find((p) => p.id === id) || null;
}

function ensureValidSlots() {
  const list = getFilteredPhotos();
  if (list.length === 0) {
    state.slotAId = null;
    state.slotBId = null;
    return;
  }
  const ids = new Set(list.map((p) => p.id));
  if (!state.slotAId || !ids.has(state.slotAId)) {
    state.slotAId = list[0].id;
  }
  if (!state.slotBId || !ids.has(state.slotBId)) {
    state.slotBId = list[list.length - 1].id;
  }
  if (list.length > 1 && state.slotAId === state.slotBId) {
    state.slotAId = list[0].id;
    state.slotBId = list[list.length - 1].id;
  }
}

// Alignment Transforms (Viewport-Invariant via contained image height hr)
function getAlign(photo) {
  return photo?.align || { scale: 1, x: 0, y: 0, rotate: 0 };
}

function getNaturalDims(photo, imgEl) {
  const w = photo?.width || imgEl?.naturalWidth || 300;
  const h = photo?.height || imgEl?.naturalHeight || 400;
  return { w, h };
}

const alignSaveTimers = new Map();
function persistPhotoDebounced(photo) {
  if (!photo || state.settings.storageMode !== 'vault') return;
  clearTimeout(alignSaveTimers.get(photo.id));
  alignSaveTimers.set(
    photo.id,
    setTimeout(() => {
      savePhotoRecord(photo).catch(() => {});
    }, 260)
  );
}

function applyTransformToElement(imgEl, containerEl, photo) {
  if (!imgEl || !containerEl) return;
  const vpW = containerEl.clientWidth;
  const vpH = containerEl.clientHeight;
  if (!vpW || !vpH || !photo) {
    imgEl.style.transform = '';
    return;
  }
  const { w, h } = getNaturalDims(photo, imgEl);
  imgEl.style.transform = alignTransformCss(getAlign(photo), vpW, vpH, w, h);
}

function applyPhotoTransforms() {
  const photoA = getPhotoById(state.slotAId);
  const photoB = getPhotoById(state.slotBId);

  applyTransformToElement(els.imgA, els.viewportA, photoA);
  applyTransformToElement(els.imgB, els.viewportB, photoB);
  applyTransformToElement(els.sliderImgA, els.sliderFrame, photoA);
  applyTransformToElement(els.sliderImgB, els.sliderFrame, photoB);
  applyTransformToElement(els.overlayImgA, els.overlayFrame, photoA);
  applyTransformToElement(els.overlayImgB, els.overlayFrame, photoB);
}

function syncAlignControls() {
  const targetPhoto =
    state.alignTarget === 'b' ? getPhotoById(state.slotBId) : getPhotoById(state.slotAId);
  const a = getAlign(targetPhoto);
  els.alignZoom.value = Math.round(a.scale * 100);
  els.alignZoomVal.textContent = `${Math.round(a.scale * 100)}%`;
  els.alignRotate.value = a.rotate;
  els.alignRotateVal.textContent = `${a.rotate.toFixed(1)}°`;
}

// =========================================================================
// 3-Point Landmark Marking & Auto-Alignment
// =========================================================================

function getPhotoLandmarks(photo) {
  if (!photo) return {};
  if (!photo.landmarks || typeof photo.landmarks !== 'object') {
    photo.landmarks = {};
  }
  return photo.landmarks;
}

function getMatchedLandmarkKeys(photoA, photoB) {
  const lmA = photoA?.landmarks || {};
  const lmB = photoB?.landmarks || {};
  return LANDMARK_KEYS.filter((k) => lmA[k] && lmB[k]);
}

function computeNextMarkingStep() {
  const photoA = getPhotoById(state.slotAId);
  const photoB = getPhotoById(state.slotBId);
  const lmA = photoA?.landmarks || {};
  const lmB = photoB?.landmarks || {};

  const missingA = LANDMARK_KEYS.find((k) => !lmA[k]);
  if (missingA) {
    return { slot: 'a', key: missingA, done: false };
  }
  const missingB = LANDMARK_KEYS.find((k) => !lmB[k]);
  if (missingB) {
    return { slot: 'b', key: missingB, done: false };
  }
  return { slot: null, key: state.activeLandmark, done: true };
}

function syncLandmarkDockUI() {
  const photoA = getPhotoById(state.slotAId);
  const photoB = getPhotoById(state.slotBId);
  const lmA = photoA?.landmarks || {};
  const lmB = photoB?.landmarks || {};
  const matched = getMatchedLandmarkKeys(photoA, photoB);

  // Update dock mode tabs
  $$('[data-align-mode]', els.alignModeGroup).forEach((btn) =>
    btn.classList.toggle('active', btn.dataset.alignMode === state.alignMode)
  );
  els.alignPointsPanel.hidden = state.alignMode !== 'points';
  els.alignManualPanel.hidden = state.alignMode !== 'manual';

  // Update control bar button active states
  const isPointsOpen = state.alignOpen && state.alignMode === 'points';
  const isManualOpen = state.alignOpen && state.alignMode === 'manual';
  els.pointsToggleBtn.classList.toggle('active', isPointsOpen);
  els.alignToggleBtn.classList.toggle('active', isManualOpen);

  els.paneA.classList.toggle('align-active', isManualOpen);
  els.paneB.classList.toggle('align-active', isManualOpen);
  els.paneA.classList.toggle('marking-active', isPointsOpen);
  els.paneB.classList.toggle('marking-active', isPointsOpen);

  // Update each landmark chip status (A / B / ✓)
  const statusEls = {
    head: els.lmStatusHead,
    shoulder: els.lmStatusShoulder,
    waist: els.lmStatusWaist,
  };
  for (const key of LANDMARK_KEYS) {
    const hasA = Boolean(lmA[key]);
    const hasB = Boolean(lmB[key]);
    const chip = els.landmarkChips.querySelector(`[data-landmark="${key}"]`);
    if (chip) {
      chip.classList.toggle('active', state.activeLandmark === key);
      chip.classList.toggle('both-set', hasA && hasB);
    }
    if (statusEls[key]) {
      if (hasA && hasB) statusEls[key].textContent = '✓';
      else if (hasA) statusEls[key].textContent = 'A';
      else if (hasB) statusEls[key].textContent = 'B';
      else statusEls[key].textContent = '';
    }
  }

  // Prompt text & pane highlight (kept concise so Align Dock never jumps in height on mobile)
  const step = computeNextMarkingStep();
  if (state.alignMode === 'manual') {
    els.landmarkPrompt.textContent = 'Manual';
    els.paneA.classList.remove('marking-target');
    els.paneB.classList.remove('marking-target');
  } else if (!photoA || !photoB || photoA.id === photoB.id) {
    els.landmarkPrompt.textContent = 'Pick 2 photos';
    els.paneA.classList.remove('marking-target');
    els.paneB.classList.remove('marking-target');
  } else if (step.done) {
    els.landmarkPrompt.textContent = state.settings.autoAlignOnPin
      ? 'Auto · Drag pins'
      : 'Ready · Tap Align';
    els.paneA.classList.remove('marking-target');
    els.paneB.classList.remove('marking-target');
  } else {
    const label = LANDMARK_META[state.activeLandmark]?.label || 'Point';
    const targetSlot = !lmA[state.activeLandmark]
      ? 'A'
      : !lmB[state.activeLandmark]
        ? 'B'
        : state.markingNextSlot.toUpperCase();
    const totalMarked =
      LANDMARK_KEYS.filter((k) => lmA[k]).length + LANDMARK_KEYS.filter((k) => lmB[k]).length;
    els.landmarkPrompt.textContent =
      window.innerWidth <= 520
        ? `${totalMarked}/6 · ${label} (${targetSlot})`
        : `${totalMarked}/6 · Tap ${label} on ${targetSlot}`;
    els.paneA.classList.toggle('marking-target', isPointsOpen && targetSlot === 'A');
    els.paneB.classList.toggle('marking-target', isPointsOpen && targetSlot === 'B');
  }

  // Buttons
  const hasAnyA = LANDMARK_KEYS.some((k) => Boolean(lmA[k]));
  const hasAnyB = LANDMARK_KEYS.some((k) => Boolean(lmB[k]));
  els.clearPointsABtn.disabled = !hasAnyA;
  els.clearPointsBBtn.disabled = !hasAnyB;
  els.runAutoAlignBtn.disabled = matched.length < 2 || !photoA || !photoB || photoA.id === photoB.id;
  els.runAutoAlignBtn.textContent =
    matched.length >= 2 ? `Align (${matched.length} pts)` : 'Align Pair';
  syncAutoAlignToggleUI();
}

function syncAutoAlignToggleUI() {
  if (!els.autoAlignToggleBtn || !els.autoAlignToggleLabel) return;
  const enabled = Boolean(state.settings.autoAlignOnPin);
  els.autoAlignToggleBtn.classList.toggle('active', enabled);
  els.autoAlignToggleBtn.setAttribute('aria-pressed', String(enabled));
  els.autoAlignToggleLabel.textContent = enabled ? 'Auto: On' : 'Auto: Off';
}

function clearSelection() {
  try {
    const sel = window.getSelection?.();
    if (sel && sel.rangeCount > 0) sel.removeAllRanges();
  } catch {
    // Ignore
  }
}

/**
 * Prevents iOS Safari's native long-press text-selection magnifier, Live Text
 * OCR selector, double-tap-and-hold loupe, and Haptic Touch callout over
 * interactive photo/pin surfaces while keeping Pointer Events active.
 */
function suppressIosTouchMagnifier(el, shouldSuppress = () => true) {
  if (!el) return;
  const blockTouch = (e) => {
    if (!shouldSuppress(e)) return;
    if (e.cancelable) e.preventDefault();
  };
  el.addEventListener('touchstart', blockTouch, { passive: false });
  el.addEventListener('touchmove', blockTouch, { passive: false });
  el.addEventListener('contextmenu', (e) => {
    if (shouldSuppress(e)) e.preventDefault();
  });
  el.addEventListener('selectstart', (e) => {
    if (shouldSuppress(e)) e.preventDefault();
  });
  el.addEventListener('dragstart', (e) => {
    if (shouldSuppress(e)) e.preventDefault();
  });
  el.addEventListener('gesturestart', blockTouch, { passive: false });
  el.addEventListener('gesturechange', blockTouch, { passive: false });
}

// 2.5× Touch Magnifier Loupe Renderer
function showLoupe({ imgEl, photo, viewportRect, px, py, clientX, clientY, landmarkKey }) {
  if (!els.magnifierLoupe || !els.loupeCanvas || !imgEl || !photo) return;
  const meta = LANDMARK_META[landmarkKey] || { label: 'Point', hint: '', color: '#d2a467' };
  const color = meta.color || '#d2a467';

  els.magnifierLoupe.style.setProperty('--loupe-color', color);
  els.loupeBadge.textContent = meta.hint ? `${meta.label} · ${meta.hint}` : meta.label;

  const half = LOUPE_SIZE / 2;
  const padX = half + 12;
  const clampedX = Math.max(padX, Math.min(window.innerWidth - padX, clientX));
  const offsetAbove = 94;
  const preferredY = clientY - offsetAbove;
  const loupeY =
    preferredY < half + 18
      ? Math.min(window.innerHeight - half - 22, clientY + offsetAbove)
      : preferredY;

  els.magnifierLoupe.style.left = `${clampedX.toFixed(1)}px`;
  els.magnifierLoupe.style.top = `${loupeY.toFixed(1)}px`;
  els.magnifierLoupe.hidden = false;

  const ctx = els.loupeCanvas.getContext('2d');
  if (!ctx) return;
  const dpr = els.loupeCanvas.width / LOUPE_SIZE;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#0b0c0e';
  ctx.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);

  if (imgEl.complete && imgEl.naturalWidth > 0 && viewportRect.width > 0 && viewportRect.height > 0) {
    const a = getAlign(photo);
    const dims = getNaturalDims(photo, imgEl);
    const { w: wr, h: hr } = getContainedRect(viewportRect.width, viewportRect.height, dims.w, dims.h);

    ctx.save();
    ctx.translate(half, half);
    ctx.scale(LOUPE_ZOOM, LOUPE_ZOOM);
    ctx.translate(-px, -py);

    const cx = viewportRect.width / 2 + ((a.x || 0) / 100) * hr;
    const cy = viewportRect.height / 2 + ((a.y || 0) / 100) * hr;
    ctx.translate(cx, cy);
    ctx.scale(a.scale || 1, a.scale || 1);
    ctx.rotate((a.rotate || 0) * DEG2RAD);
    ctx.drawImage(imgEl, -wr / 2, -hr / 2, wr, hr);
    ctx.restore();
  }

  // Precision crosshair with open center pixel window
  ctx.save();
  ctx.lineCap = 'round';
  const gap = 5;
  const arm = 22;

  // Dark contrast halo
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(half - arm, half); ctx.lineTo(half - gap, half);
  ctx.moveTo(half + gap, half); ctx.lineTo(half + arm, half);
  ctx.moveTo(half, half - arm); ctx.lineTo(half, half - gap);
  ctx.moveTo(half, half + gap); ctx.lineTo(half, half + arm);
  ctx.stroke();

  // Colored hairline reticle
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(half - arm, half); ctx.lineTo(half - gap, half);
  ctx.moveTo(half + gap, half); ctx.lineTo(half + arm, half);
  ctx.moveTo(half, half - arm); ctx.lineTo(half, half - gap);
  ctx.moveTo(half, half + gap); ctx.lineTo(half, half + arm);
  ctx.stroke();

  // Tiny center pinpoint dot
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(half, half, 1.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function hideLoupe() {
  if (els.magnifierLoupe) els.magnifierLoupe.hidden = true;
}

function updateLandmarkVisualInPlace(layerEl, viewportRect, imgEl, photo, key, px, py) {
  const pin = layerEl.querySelector(`.landmark-pin[data-landmark="${key}"]`);
  if (pin) {
    pin.style.left = `${px.toFixed(1)}px`;
    pin.style.top = `${py.toFixed(1)}px`;
    pin.classList.toggle('flip-left', px > viewportRect.width * 0.72);
  }
  const poly = layerEl.querySelector('.landmark-axis-svg polyline');
  if (poly && photo?.landmarks) {
    const dims = getNaturalDims(photo, imgEl);
    const align = getAlign(photo);
    const pts = [];
    for (const k of LANDMARK_KEYS) {
      if (!photo.landmarks[k]) continue;
      const pt = imagePointToViewport(
        photo.landmarks[k],
        align,
        viewportRect.width,
        viewportRect.height,
        dims.w,
        dims.h
      );
      pts.push(`${pt.x.toFixed(1)},${pt.y.toFixed(1)}`);
    }
    if (pts.length >= 2) poly.setAttribute('points', pts.join(' '));
  }
}

function renderLandmarkLayer(layerEl, viewportEl, imgEl, photo, slot) {
  const show = state.alignOpen && state.alignMode === 'points' && state.mode === 'side' && Boolean(photo);
  layerEl.hidden = !show;
  if (!show) {
    layerEl.innerHTML = '';
    return;
  }

  const vpW = viewportEl.clientWidth;
  const vpH = viewportEl.clientHeight;
  if (!vpW || !vpH) return;

  const { w: natW, h: natH } = getNaturalDims(photo, imgEl);
  const lm = photo.landmarks || {};
  const align = getAlign(photo);

  const projected = [];
  for (const key of LANDMARK_KEYS) {
    if (!lm[key]) continue;
    const pt = imagePointToViewport(lm[key], align, vpW, vpH, natW, natH);
    projected.push({ key, ...pt });
  }

  const frag = document.createDocumentFragment();

  // Connecting vertical axis spine between placed landmarks
  if (projected.length >= 2) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'landmark-axis-svg');
    svg.setAttribute('viewBox', `0 0 ${vpW} ${vpH}`);
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    poly.setAttribute('points', projected.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
    poly.setAttribute('fill', 'none');
    poly.setAttribute('stroke', 'rgba(243, 241, 236, 0.55)');
    poly.setAttribute('stroke-width', '1.5');
    poly.setAttribute('stroke-dasharray', '4 4');
    svg.appendChild(poly);
    frag.appendChild(svg);
  }

  for (const p of projected) {
    const flipLeft = p.x > vpW * 0.72;
    const pin = document.createElement('div');
    pin.className = `landmark-pin pin-${p.key}${state.activeLandmark === p.key ? ' active-pin' : ''}${flipLeft ? ' flip-left' : ''}`;
    pin.dataset.landmark = p.key;
    pin.dataset.slot = slot;
    pin.style.left = `${p.x.toFixed(1)}px`;
    pin.style.top = `${p.y.toFixed(1)}px`;
    pin.title = `${LANDMARK_META[p.key].label} — drag to fine-tune`;

    const reticle = document.createElement('div');
    reticle.className = 'landmark-reticle';

    const tag = document.createElement('span');
    tag.className = 'landmark-pin-tag';
    tag.textContent = LANDMARK_META[p.key].short;

    pin.appendChild(reticle);
    pin.appendChild(tag);
    suppressIosTouchMagnifier(pin);

    // Drag to fine-tune pin smoothly with live 2.5× Magnifier Loupe + optional auto-realign on lift
    pin.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      clearSelection();
      pin.setPointerCapture(e.pointerId);
      state.activeLandmark = p.key;
      syncLandmarkDockUI();

      let moved = false;

      const handleDrag = (ev, markMoved) => {
        const rect = viewportEl.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const px = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
        const py = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
        if (markMoved) {
          moved = true;
          const dims = getNaturalDims(photo, imgEl);
          const imgPt = viewportPointToImage(px, py, getAlign(photo), rect.width, rect.height, dims.w, dims.h);
          getPhotoLandmarks(photo)[p.key] = imgPt;
          updateLandmarkVisualInPlace(layerEl, rect, imgEl, photo, p.key, px, py);
        }
        showLoupe({
          imgEl,
          photo,
          viewportRect: rect,
          px,
          py,
          clientX: ev.clientX,
          clientY: ev.clientY,
          landmarkKey: p.key,
        });
      };

      // Immediately open the 2.5× Loupe centered on the pin
      const initRect = viewportEl.getBoundingClientRect();
      const initPx = parseFloat(pin.style.left) || (e.clientX - initRect.left);
      const initPy = parseFloat(pin.style.top) || (e.clientY - initRect.top);
      showLoupe({
        imgEl,
        photo,
        viewportRect: initRect,
        px: initPx,
        py: initPy,
        clientX: e.clientX,
        clientY: e.clientY,
        landmarkKey: p.key,
      });

      const onMove = (ev) => handleDrag(ev, true);

      const onUp = () => {
        pin.removeEventListener('pointermove', onMove);
        pin.removeEventListener('pointerup', onUp);
        pin.removeEventListener('pointercancel', onUp);
        hideLoupe();

        if (moved && state.settings.storageMode === 'vault') {
          savePhotoRecord(photo).catch(() => {});
        }

        const photoA = getPhotoById(state.slotAId);
        const photoB = getPhotoById(state.slotBId);
        if (
          state.settings.autoAlignOnPin &&
          moved &&
          photoA &&
          photoB &&
          photoA.id !== photoB.id &&
          getMatchedLandmarkKeys(photoA, photoB).length >= 2
        ) {
          runAutoAlign({ autoTriggered: true });
        } else {
          renderLandmarks();
        }
      };

      pin.addEventListener('pointermove', onMove);
      pin.addEventListener('pointerup', onUp);
      pin.addEventListener('pointercancel', onUp);
    });

    frag.appendChild(pin);
  }

  layerEl.innerHTML = '';
  layerEl.appendChild(frag);
}

function renderLandmarks() {
  const photoA = getPhotoById(state.slotAId);
  const photoB = getPhotoById(state.slotBId);
  renderLandmarkLayer(els.landmarksA, els.viewportA, els.imgA, photoA, 'a');
  renderLandmarkLayer(els.landmarksB, els.viewportB, els.imgB, photoB, 'b');
  syncLandmarkDockUI();
}

function openAlignDock(alignMode) {
  if (state.mode === 'strip') {
    setMode('side');
  }
  if (alignMode === 'points' && state.mode !== 'side') {
    setMode('side');
  }

  // Toggle off if clicking the same active mode button
  if (state.alignOpen && state.alignMode === alignMode) {
    closeAlignDock();
    return;
  }

  state.alignOpen = true;
  state.alignMode = alignMode;
  document.body.classList.add('align-dock-open');
  els.alignDock.hidden = false;

  if (alignMode === 'points') {
    const next = computeNextMarkingStep();
    if (!next.done) {
      state.activeLandmark = next.key;
      state.markingNextSlot = next.slot;
    }
  }

  requestAnimationFrame(() => {
    applyPhotoTransforms();
    syncAlignControls();
    renderLandmarks();
  });
}

function closeAlignDock() {
  hideLoupe();
  state.alignOpen = false;
  document.body.classList.remove('align-dock-open');
  els.alignDock.hidden = true;
  els.pointsToggleBtn.classList.remove('active');
  els.alignToggleBtn.classList.remove('active');
  els.paneA.classList.remove('align-active', 'marking-active', 'marking-target');
  els.paneB.classList.remove('align-active', 'marking-active', 'marking-target');
  els.landmarksA.hidden = true;
  els.landmarksB.hidden = true;
  requestAnimationFrame(() => applyPhotoTransforms());
}

function runAutoAlign({ autoTriggered = false } = {}) {
  const photoA = getPhotoById(state.slotAId);
  const photoB = getPhotoById(state.slotBId);
  if (!photoA || !photoB || photoA.id === photoB.id) {
    showToast('Select two different photos to auto-align.');
    return;
  }

  const vpW = els.viewportA.clientWidth || els.sliderFrame.clientWidth || 360;
  const vpH = els.viewportA.clientHeight || els.sliderFrame.clientHeight || 480;
  const dimsA = getNaturalDims(photoA, els.imgA);
  const dimsB = getNaturalDims(photoB, els.imgB);
  photoA.width = photoA.width || dimsA.w;
  photoA.height = photoA.height || dimsA.h;
  photoB.width = photoB.width || dimsB.w;
  photoB.height = photoB.height || dimsB.h;

  const result = computeAutoAlignment(photoA, photoB, vpW, vpH);
  if (!result) {
    showToast('Mark at least 2 matching points (e.g. Head & Shoulder) on both A and B.');
    return;
  }

  photoA.align = result.alignA;
  photoB.align = result.alignB;

  if (state.settings.storageMode === 'vault') {
    savePhotoRecord(photoA).catch(() => {});
    savePhotoRecord(photoB).catch(() => {});
  }

  if (typeof result.guideShoulderY === 'number') {
    state.settings.guideShoulderY = result.guideShoulderY;
    saveSetting('guideShoulderY', result.guideShoulderY);
  }
  if (typeof result.guideWaistY === 'number') {
    state.settings.guideWaistY = result.guideWaistY;
    saveSetting('guideWaistY', result.guideWaistY);
  }

  applyPhotoTransforms();
  applyGuides();
  syncAlignControls();
  renderLandmarks();

  const names = result.matchedKeys.map((k) => LANDMARK_META[k].label).join(', ');
  showToast(
    autoTriggered
      ? `Auto-aligned to ${names}`
      : `Aligned pair using ${names}`
  );
}

function attachLandmarkPlacementHandler(viewportEl, imgEl, slot) {
  const layerEl = slot === 'a' ? els.landmarksA : els.landmarksB;

  viewportEl.addEventListener('pointerdown', (e) => {
    if (!state.alignOpen || state.alignMode !== 'points' || state.mode !== 'side') return;
    if (e.target.closest('button, input, .landmark-pin, .guide-line-h')) return;

    const photo = getPhotoById(slot === 'a' ? state.slotAId : state.slotBId);
    if (!photo) return;

    const rect = viewportEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    e.preventDefault();
    clearSelection();
    viewportEl.setPointerCapture(e.pointerId);

    const photoA = getPhotoById(state.slotAId);
    const photoB = getPhotoById(state.slotBId);
    const matchedBefore = getMatchedLandmarkKeys(photoA, photoB).length;
    const key = state.activeLandmark;
    const hadPointBefore = Boolean(photo.landmarks?.[key]);

    const placeAt = (ev, firstTouch) => {
      const r = viewportEl.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const px = Math.max(0, Math.min(r.width, ev.clientX - r.left));
      const py = Math.max(0, Math.min(r.height, ev.clientY - r.top));
      const dims = getNaturalDims(photo, imgEl);
      const imgPt = viewportPointToImage(px, py, getAlign(photo), r.width, r.height, dims.w, dims.h);
      getPhotoLandmarks(photo)[key] = imgPt;

      if (firstTouch) {
        renderLandmarks();
      } else {
        updateLandmarkVisualInPlace(layerEl, r, imgEl, photo, key, px, py);
      }

      showLoupe({
        imgEl,
        photo,
        viewportRect: r,
        px,
        py,
        clientX: ev.clientX,
        clientY: ev.clientY,
        landmarkKey: key,
      });
    };

    placeAt(e, true);

    const onMove = (ev) => placeAt(ev, false);

    const onUp = () => {
      viewportEl.removeEventListener('pointermove', onMove);
      viewportEl.removeEventListener('pointerup', onUp);
      viewportEl.removeEventListener('pointercancel', onUp);
      hideLoupe();

      if (state.settings.storageMode === 'vault') {
        savePhotoRecord(photo).catch(() => {});
      }

      // Advance intelligently to the next unmarked landmark
      const next = computeNextMarkingStep();
      if (!next.done) {
        state.activeLandmark = next.key;
        state.markingNextSlot = next.slot;
      }

      const matchedAfter = getMatchedLandmarkKeys(photoA, photoB).length;
      const shouldAutoAlign =
        Boolean(state.settings.autoAlignOnPin) &&
        photoA &&
        photoB &&
        photoA.id !== photoB.id &&
        ((matchedBefore < 3 && matchedAfter === 3) || (hadPointBefore && matchedAfter >= 2));

      if (shouldAutoAlign) {
        runAutoAlign({ autoTriggered: true });
      } else {
        renderLandmarks();
      }
    };

    viewportEl.addEventListener('pointermove', onMove);
    viewportEl.addEventListener('pointerup', onUp);
    viewportEl.addEventListener('pointercancel', onUp);
  });
}

// =========================================================================
// Reference Guides
// =========================================================================
function applyGuides() {
  const visible = Boolean(state.settings.guidesVisible);
  els.guidesToggleBtn.classList.toggle('active', visible);
  $$('[data-guides-container]').forEach((layer) => {
    layer.hidden = !visible;
    const vLine = layer.querySelector('.guide-line-v');
    const shoulder = layer.querySelector('[data-guide="shoulder"]');
    const waist = layer.querySelector('[data-guide="waist"]');
    if (vLine) vLine.style.setProperty('--guide-x', `${state.settings.guideCenterX}%`);
    if (shoulder) shoulder.style.top = `${state.settings.guideShoulderY}%`;
    if (waist) waist.style.top = `${state.settings.guideWaistY}%`;
  });
}

// =========================================================================
// Theme & Settings Application
// =========================================================================
function applyTheme() {
  const theme = state.settings.theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  els.metaThemeColor.setAttribute('content', theme === 'light' ? '#f4f2ee' : '#111214');
  $$('[data-theme-choice]').forEach((b) =>
    b.classList.toggle('active', b.dataset.themeChoice === theme)
  );
}

function applyPrivacyStatusPill() {
  const isEphemeral = state.settings.storageMode === 'ephemeral';
  els.privacyStatusBtn.classList.toggle('ephemeral', isEphemeral);
  els.privacyStatusLabel.textContent = isEphemeral ? 'Session Only' : 'On-Device';
}

function updateNetworkBadge() {
  if (!navigator.onLine) {
    els.networkBadge.textContent = 'Offline · Airplane Mode ✓';
  } else if (state.swReady) {
    els.networkBadge.textContent = 'Offline Cache Ready ✓';
  } else {
    els.networkBadge.textContent = 'Local CSP Active';
  }
}

async function refreshStorageMeter() {
  const count = state.photos.length;
  const savedCnt = state.comparisons.length;
  const compNote = savedCnt > 0 ? ` · ${savedCnt} saved` : '';
  const totalPhotoBytes = state.photos.reduce((acc, p) => acc + (p.blob?.size || 0), 0);
  if (state.settings.storageMode === 'ephemeral') {
    els.storageMeter.textContent = `Session memory only · ${count} photo${count === 1 ? '' : 's'}${compNote} (${formatBytes(totalPhotoBytes)}) · Nothing saved on disk`;
    return;
  }
  const info = await getStorageInfo();
  const usedStr = info.usage !== null ? formatBytes(info.usage) : formatBytes(totalPhotoBytes);
  const persistNote = info.persisted ? ' · Persistent' : '';
  els.storageMeter.textContent = `${usedStr} on this device · ${count} photo${count === 1 ? '' : 's'}${compNote}${persistNote}`;
}

function applySettingsUI() {
  applyTheme();
  applyPrivacyStatusPill();
  applyGuides();
  syncAutoAlignToggleUI();

  $$('[data-storage-mode]').forEach((b) =>
    b.classList.toggle('active', b.dataset.storageMode === state.settings.storageMode)
  );
  els.settingCompress.checked = Boolean(state.settings.compressOnSave);
  els.settingAutoblur.checked = Boolean(state.settings.autoBlurOnHide);

  const isMetric = state.settings.weightUnit === 'kg';
  $$('[data-units]').forEach((b) =>
    b.classList.toggle('active', (b.dataset.units === 'metric') === isMetric)
  );
  els.editWeightUnit.textContent = state.settings.weightUnit;
  els.editWaistUnit.textContent = state.settings.waistUnit;

  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  els.installTip.hidden = isStandalone;
}

// Privacy Blur Shield
function setPrivacyBlur(blurred) {
  state.privacyBlurred = Boolean(blurred);
  document.body.classList.toggle('privacy-blurred', state.privacyBlurred);
  els.privacyCurtain.hidden = !state.privacyBlurred;
  els.blurToggleBtn.classList.toggle('active', state.privacyBlurred);
  els.blurIconOpen.hidden = state.privacyBlurred;
  els.blurIconClosed.hidden = !state.privacyBlurred;
  if (state.privacyBlurred) stopBlink();
}

// =========================================================================
// Comparison Modes
// =========================================================================
function setMode(mode) {
  if (!['side', 'slider', 'overlay', 'strip'].includes(mode)) return;
  state.mode = mode;
  if (mode !== 'overlay') stopBlink();

  $$('.mode-btn').forEach((btn) => {
    const active = btn.dataset.mode === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  els.stageSide.hidden = mode !== 'side';
  els.stageSlider.hidden = mode !== 'slider';
  els.stageOverlay.hidden = mode !== 'overlay';
  els.stageStrip.hidden = mode !== 'strip';
  els.filmstripBar.hidden = mode === 'strip';
  els.presetBar.hidden = mode === 'strip';
  els.saveCompBtn.hidden = mode === 'strip';
  els.pointsToggleBtn.hidden = mode === 'strip';
  els.alignToggleBtn.hidden = mode === 'strip';
  els.guidesToggleBtn.hidden = mode === 'strip';

  if (mode === 'strip') {
    closeAlignDock();
    renderStrip();
  } else {
    if (mode !== 'side' && state.alignOpen && state.alignMode === 'points') {
      state.alignMode = 'manual';
    }
    els.alignDock.hidden = !state.alignOpen;
    requestAnimationFrame(() => {
      applyPhotoTransforms();
      renderLandmarks();
    });
  }
}

function setSliderPosition(pct) {
  const clamped = Math.max(2, Math.min(98, pct));
  state.sliderPos = clamped;
  els.sliderFrame.style.setProperty('--split', `${clamped.toFixed(2)}%`);
  els.sliderDivider.setAttribute('aria-valuenow', String(Math.round(clamped)));
}

function setOverlayOpacity(pct) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  state.overlayOpacity = clamped;
  els.overlayLayerB.style.opacity = String(clamped / 100);
  els.overlayRange.value = String(clamped);
  els.overlayPct.textContent = `${clamped}%`;
  if (els.overlayShowPct) els.overlayShowPct.textContent = `${clamped}%`;
}

function stopBlink() {
  if (state.blinkTimer) {
    clearInterval(state.blinkTimer);
    state.blinkTimer = null;
  }
  els.blinkToggleBtn.classList.remove('active');
  els.overlayLayerB.style.opacity = String(state.overlayOpacity / 100);
}

function toggleBlink() {
  if (state.blinkTimer) {
    stopBlink();
    return;
  }
  els.blinkToggleBtn.classList.add('active');
  state.blinkState = false;
  els.overlayLayerB.style.opacity = '0';
  state.blinkTimer = setInterval(() => {
    state.blinkState = !state.blinkState;
    els.overlayLayerB.style.opacity = state.blinkState ? '1' : '0';
  }, 850);
}

// Pose Filter Counts
function renderPoseFilters() {
  const counts = { all: state.photos.length, front: 0, side: 0, back: 0 };
  for (const p of state.photos) {
    if (p.pose in counts) counts[p.pose]++;
  }
  $$('[data-pose]', els.poseFilters).forEach((btn) => {
    const pose = btn.dataset.pose;
    const label = pose === 'all' ? 'All' : pose[0].toUpperCase() + pose.slice(1);
    const n = counts[pose] || 0;
    btn.textContent = n > 0 && pose !== 'all' ? `${label} (${n})` : label;
    btn.classList.toggle('active', state.poseFilter === pose);
  });
}

function renderSavedCountBadge() {
  const n = state.comparisons.length;
  els.savedCount.hidden = n === 0;
  els.savedCount.textContent = String(n);

  const photosTab = els.drawerTabs.querySelector('[data-drawer-tab="photos"]');
  const savedTab = els.drawerTabs.querySelector('[data-drawer-tab="saved"]');
  if (photosTab) photosTab.textContent = `Photos (${state.photos.length})`;
  if (savedTab) savedTab.textContent = n > 0 ? `Saved (${n})` : 'Saved';
}

// Render Main Comparison Stage
function bindImageElement(imgEl, fallbackEl, photo) {
  if (!photo) {
    imgEl.removeAttribute('src');
    if (fallbackEl) fallbackEl.hidden = true;
    return;
  }
  const { fullUrl } = getUrls(photo);
  if (fallbackEl) fallbackEl.hidden = true;
  imgEl.hidden = false;
  imgEl.onerror = () => {
    imgEl.hidden = true;
    if (fallbackEl) fallbackEl.hidden = false;
  };
  imgEl.onload = () => {
    imgEl.hidden = false;
    if (fallbackEl) fallbackEl.hidden = true;
    if (!photo.width && imgEl.naturalWidth) {
      photo.width = imgEl.naturalWidth;
      photo.height = imgEl.naturalHeight;
    }
    applyPhotoTransforms();
    if (state.alignOpen && state.alignMode === 'points') {
      renderLandmarks();
    }
  };
  if (imgEl.src !== fullUrl) {
    imgEl.src = fullUrl;
  }
}

function computeDeltaSummary(photoA, photoB) {
  if (!photoA || !photoB) return { daysText: '—', weightText: '', weightDiff: null };
  const daysText = formatElapsed(photoB.takenAt - photoA.takenAt);
  let weightText = '';
  let weightDiff = null;
  if (typeof photoA.weight === 'number' && typeof photoB.weight === 'number') {
    weightDiff = photoB.weight - photoA.weight;
    const sign = weightDiff > 0 ? '+' : '';
    weightText = `${sign}${weightDiff.toFixed(1)} ${state.settings.weightUnit}`;
  }
  return { daysText, weightText, weightDiff };
}

function renderStage() {
  const hasPhotos = state.photos.length > 0;
  els.emptyState.hidden = hasPhotos;
  els.studioView.hidden = !hasPhotos;
  els.desktopModeNav.hidden = !hasPhotos;
  els.mobileModeBar.classList.toggle('visible', hasPhotos);
  els.libraryCount.hidden = !hasPhotos;
  els.libraryCount.textContent = String(state.photos.length);
  renderSavedCountBadge();

  if (!hasPhotos) return;

  renderPoseFilters();
  ensureValidSlots();

  const list = getFilteredPhotos();
  const photoA = getPhotoById(state.slotAId);
  const photoB = getPhotoById(state.slotBId);

  const idxA = photoA ? list.findIndex((p) => p.id === photoA.id) : -1;
  const idxB = photoB ? list.findIndex((p) => p.id === photoB.id) : -1;

  bindImageElement(els.imgA, els.fallbackA, photoA);
  bindImageElement(els.imgB, els.fallbackB, photoB);
  bindImageElement(els.sliderImgA, null, photoA);
  bindImageElement(els.sliderImgB, null, photoB);
  bindImageElement(els.overlayImgA, null, photoA);
  bindImageElement(els.overlayImgB, null, photoB);

  // Labels & metadata pills
  const dA = photoA ? formatShortDate(photoA.takenAt) : '—';
  const dB = photoB ? formatShortDate(photoB.takenAt) : '—';
  els.dateA.textContent = dA;
  els.dateB.textContent = dB;
  els.sliderDateA.textContent = dA;
  els.sliderDateB.textContent = dB;
  els.overlayDateA.textContent = dA;
  els.overlayDateB.textContent = dB;

  const wUnit = state.settings.weightUnit;
  if (photoA && typeof photoA.weight === 'number') {
    els.weightA.textContent = `${photoA.weight} ${wUnit}`;
    els.weightA.hidden = false;
  } else {
    els.weightA.hidden = true;
  }

  if (photoB && typeof photoB.weight === 'number') {
    els.weightB.textContent = `${photoB.weight} ${wUnit}`;
    els.weightB.hidden = false;
  } else {
    els.weightB.hidden = true;
  }

  if (photoA && photoA.pose && photoA.pose !== 'other') {
    els.poseBadgeA.textContent = photoA.pose;
    els.poseBadgeA.hidden = false;
  } else {
    els.poseBadgeA.hidden = true;
  }

  if (photoB && photoB.pose && photoB.pose !== 'other') {
    els.poseBadgeB.textContent = photoB.pose;
    els.poseBadgeB.hidden = false;
  } else {
    els.poseBadgeB.hidden = true;
  }

  // Steppers
  els.prevA.disabled = idxA <= 0;
  els.nextA.disabled = idxA < 0 || idxA >= list.length - 1;
  els.prevB.disabled = idxB <= 0;
  els.nextB.disabled = idxB < 0 || idxB >= list.length - 1;

  // Elapsed time & weight delta readout
  const delta = computeDeltaSummary(photoA, photoB);
  els.deltaDays.textContent =
    window.innerWidth <= 860 ? delta.daysText.replace(' apart', '') : delta.daysText;
  if (delta.weightText) {
    els.deltaWeight.textContent = delta.weightText;
    els.deltaWeight.classList.toggle('positive', delta.weightDiff > 0);
    els.deltaWeight.hidden = false;
  } else {
    els.deltaWeight.hidden = true;
  }

  // Active slot highlight
  els.paneA.classList.toggle('selected-slot', state.activePickerSlot === 'a');
  els.paneB.classList.toggle('selected-slot', state.activePickerSlot === 'b');

  // Preset highlights
  $$('[data-preset]', els.presetBar).forEach((btn) =>
    btn.classList.toggle('active', btn.dataset.preset === state.activePreset)
  );

  syncAlignControls();
  renderFilmstrip(list);
  if (state.mode === 'strip') renderStrip();

  requestAnimationFrame(() => {
    applyPhotoTransforms();
    renderLandmarks();
  });
}

// Filmstrip Renderer
function renderFilmstrip(list) {
  els.pickSlotA.className = `slot-switch-btn ${state.activePickerSlot === 'a' ? 'active-a' : ''}`;
  els.pickSlotB.className = `slot-switch-btn ${state.activePickerSlot === 'b' ? 'active-b' : ''}`;

  const frag = document.createDocumentFragment();
  let lastMonth = '';

  for (const photo of list) {
    const mKey = getMonthKey(photo.takenAt);
    if (mKey !== lastMonth) {
      lastMonth = mKey;
      const sep = document.createElement('div');
      sep.className = 'film-month-sep';
      sep.textContent = formatMonthShort(photo.takenAt);
      frag.appendChild(sep);
    }

    const isA = photo.id === state.slotAId;
    const isB = photo.id === state.slotBId;
    const { thumbUrl } = getUrls(photo);

    const item = document.createElement('button');
    item.type = 'button';
    item.className = `film-item${isA ? ' is-a' : ''}${isB ? ' is-b' : ''}`;
    item.dataset.photoId = photo.id;
    item.title = `${formatShortDate(photo.takenAt)} (${photo.filename})`;

    const thumb = document.createElement('div');
    thumb.className = 'film-thumb';

    const img = document.createElement('img');
    img.src = thumbUrl;
    img.alt = formatShortDate(photo.takenAt);
    img.loading = 'lazy';
    thumb.appendChild(img);

    if (isA || isB) {
      const badges = document.createElement('div');
      badges.className = 'film-badges';
      if (isA) {
        const ba = document.createElement('span');
        ba.className = 'film-badge a';
        ba.textContent = 'A';
        badges.appendChild(ba);
      }
      if (isB) {
        const bb = document.createElement('span');
        bb.className = 'film-badge b';
        bb.textContent = 'B';
        badges.appendChild(bb);
      }
      thumb.appendChild(badges);
    }

    const dateEl = document.createElement('span');
    dateEl.className = 'film-date tabular';
    dateEl.textContent = formatCompactDate(photo.takenAt);

    item.appendChild(thumb);
    item.appendChild(dateEl);

    item.addEventListener('click', () => {
      state.activePreset = null;
      if (state.activePickerSlot === 'a') {
        state.slotAId = photo.id;
      } else {
        state.slotBId = photo.id;
      }
      renderStage();
    });

    frag.appendChild(item);
  }

  els.filmstripRail.innerHTML = '';
  els.filmstripRail.appendChild(frag);
}

// Journey Strip (Multi-Month / Weekly Milestones)
function pickStripMilestones(list) {
  if (list.length <= 1 || state.stripCadence === 'all') return list;

  const buckets = new Map();
  for (const photo of list) {
    const key = state.stripCadence === 'monthly' ? getMonthKey(photo.takenAt) : getIsoWeekKey(photo.takenAt);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(photo);
  }

  const keys = Array.from(buckets.keys());
  return keys.map((key, idx) => {
    const group = buckets.get(key);
    if (idx === 0) return group[0];
    if (idx === keys.length - 1) return group[group.length - 1];
    return group[Math.floor(group.length / 2)];
  });
}

function renderStrip() {
  const list = getFilteredPhotos();
  const milestones = pickStripMilestones(list);

  const effectiveCols = window.innerWidth < 680 ? Math.min(state.stripCols, 3) : state.stripCols;
  els.stripGrid.style.setProperty('--strip-cols', String(effectiveCols));

  $$('[data-cadence]', els.stripCadenceGroup).forEach((b) =>
    b.classList.toggle('active', b.dataset.cadence === state.stripCadence)
  );
  $$('[data-cols]', els.stripColsGroup).forEach((b) =>
    b.classList.toggle('active', Number(b.dataset.cols) === state.stripCols)
  );

  if (milestones.length === 0) {
    els.stripSummary.textContent = 'No photos match this pose filter.';
    els.stripGrid.innerHTML = '';
    return;
  }

  const first = milestones[0];
  const last = milestones[milestones.length - 1];
  const spanLabel = formatElapsed(last.takenAt - first.takenAt);
  els.stripSummary.textContent = `${milestones.length} milestone${milestones.length === 1 ? '' : 's'} · ${spanLabel}`;

  const wUnit = state.settings.weightUnit;
  const frag = document.createDocumentFragment();

  for (const photo of milestones) {
    const { thumbUrl } = getUrls(photo);
    const isA = photo.id === state.slotAId;
    const isB = photo.id === state.slotBId;

    const card = document.createElement('article');
    card.className = 'strip-card';

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'strip-thumb-wrap';
    const img = document.createElement('img');
    img.src = thumbUrl;
    img.alt = formatShortDate(photo.takenAt);
    img.loading = 'lazy';
    thumbWrap.appendChild(img);

    const elapsed = document.createElement('span');
    elapsed.className = 'strip-elapsed tabular';
    elapsed.textContent = formatElapsedShort(photo.takenAt - first.takenAt);
    thumbWrap.appendChild(elapsed);

    thumbWrap.addEventListener('click', () => openPhotoModal(photo.id));

    const body = document.createElement('div');
    body.className = 'strip-card-body';

    const top = document.createElement('div');
    top.className = 'strip-card-top';
    const dateEl = document.createElement('span');
    dateEl.className = 'strip-date tabular';
    dateEl.textContent = formatShortDate(photo.takenAt);
    top.appendChild(dateEl);

    if (typeof photo.weight === 'number') {
      const wEl = document.createElement('span');
      wEl.className = 'strip-weight tabular';
      if (photo.id !== first.id && typeof first.weight === 'number') {
        const diff = photo.weight - first.weight;
        const sign = diff > 0 ? '+' : '';
        wEl.innerHTML = `${photo.weight} <span class="strip-weight-delta">(${sign}${diff.toFixed(1)})</span>`;
      } else {
        wEl.textContent = `${photo.weight} ${wUnit}`;
      }
      top.appendChild(wEl);
    }

    const actions = document.createElement('div');
    actions.className = 'strip-card-actions';

    const btnA = document.createElement('button');
    btnA.type = 'button';
    btnA.className = `strip-slot-btn${isA ? ' is-a' : ''}`;
    btnA.textContent = isA ? 'Slot A ✓' : 'Set A';
    btnA.addEventListener('click', () => {
      state.slotAId = photo.id;
      state.activePreset = null;
      setMode('side');
      renderStage();
    });

    const btnB = document.createElement('button');
    btnB.type = 'button';
    btnB.className = `strip-slot-btn${isB ? ' is-b' : ''}`;
    btnB.textContent = isB ? 'Slot B ✓' : 'Set B';
    btnB.addEventListener('click', () => {
      state.slotBId = photo.id;
      state.activePreset = null;
      setMode('side');
      renderStage();
    });

    actions.appendChild(btnA);
    actions.appendChild(btnB);

    body.appendChild(top);
    body.appendChild(actions);

    card.appendChild(thumbWrap);
    card.appendChild(body);
    frag.appendChild(card);
  }

  els.stripGrid.innerHTML = '';
  els.stripGrid.appendChild(frag);
}

// Presets (Week-over-Week / Month-over-Month)
function applyPreset(preset) {
  const list = getFilteredPhotos();
  if (list.length < 2) {
    showToast('Add at least 2 photos to compare intervals.');
    return;
  }

  state.activePreset = preset;

  if (preset === 'start') {
    state.slotAId = list[0].id;
    state.slotBId = list[list.length - 1].id;
    renderStage();
    return;
  }

  const days = Number(preset);
  let anchorB = getPhotoById(state.slotBId);
  if (!anchorB || anchorB.id === list[0].id || !list.some((p) => p.id === anchorB.id)) {
    anchorB = list[list.length - 1];
    state.slotBId = anchorB.id;
  }

  const targetTs = anchorB.takenAt - days * MS_DAY;
  let best = null;
  let bestDiff = Infinity;

  for (const candidate of list) {
    if (candidate.id === anchorB.id) continue;
    const isAfter = candidate.takenAt > anchorB.takenAt;
    const dist = Math.abs(candidate.takenAt - targetTs) + (isAfter ? MS_DAY * 365 : 0);
    if (dist < bestDiff) {
      bestDiff = dist;
      best = candidate;
    }
  }

  if (best) {
    state.slotAId = best.id;
    const actualDays = Math.round(Math.abs(anchorB.takenAt - best.takenAt) / MS_DAY);
    if (Math.abs(actualDays - days) >= 4) {
      showToast(`Closest match: ${formatElapsed(anchorB.takenAt - best.takenAt)}`);
    }
  }
  renderStage();
}

function stepSlot(slot, delta) {
  const list = getFilteredPhotos();
  if (list.length < 2) return;
  const currentId = slot === 'a' ? state.slotAId : state.slotBId;
  const idx = list.findIndex((p) => p.id === currentId);
  if (idx === -1) return;
  const nextIdx = Math.max(0, Math.min(list.length - 1, idx + delta));
  state.activePreset = null;
  if (slot === 'a') state.slotAId = list[nextIdx].id;
  else state.slotBId = list[nextIdx].id;
  renderStage();
}

function swapSlots() {
  const tmp = state.slotAId;
  state.slotAId = state.slotBId;
  state.slotBId = tmp;
  state.activePreset = null;
  renderStage();
}

// =========================================================================
// Save Comparisons & Local PNG Export
// =========================================================================
function suggestComparisonTitle(photoA, photoB) {
  const dA = formatCompactDate(photoA.takenAt);
  const dB = formatCompactDate(photoB.takenAt);
  const delta = computeDeltaSummary(photoA, photoB);
  const parts = [`${dA} → ${dB}`];
  const extras = [];
  if (delta.daysText && delta.daysText !== 'Same day') {
    extras.push(delta.daysText.replace(' apart', ''));
  }
  if (delta.weightText) extras.push(delta.weightText);
  if (extras.length) parts.push(`(${extras.join(' · ')})`);
  return parts.join(' ');
}

function openSaveComparisonModal() {
  const photoA = getPhotoById(state.slotAId);
  const photoB = getPhotoById(state.slotBId);
  if (!photoA || !photoB) {
    showToast('Select two photos first to save a comparison.');
    return;
  }

  closeModals(true);

  const urlA = getUrls(photoA).fullUrl || getUrls(photoA).thumbUrl;
  const urlB = getUrls(photoB).fullUrl || getUrls(photoB).thumbUrl;
  els.savePreviewA.src = urlA;
  els.savePreviewB.src = urlB;
  els.savePreviewLabelA.textContent = `A · ${formatCompactDate(photoA.takenAt)}`;
  els.savePreviewLabelB.textContent = `B · ${formatCompactDate(photoB.takenAt)}`;

  const delta = computeDeltaSummary(photoA, photoB);
  const modeLabel =
    state.mode === 'side' ? 'Side-by-Side' : state.mode === 'slider' ? `Slider (${Math.round(state.sliderPos)}%)` : `Overlay (${state.overlayOpacity}%)`;
  els.saveCompMeta.textContent = [
    modeLabel,
    delta.daysText,
    delta.weightText,
  ]
    .filter(Boolean)
    .join(' · ');

  els.saveCompTitle.value = suggestComparisonTitle(photoA, photoB);
  els.saveCompNote.value = '';
  els.exportIncludeWeights.checked =
    typeof photoA.weight === 'number' || typeof photoB.weight === 'number';

  els.backdrop.hidden = false;
  els.saveCompModal.hidden = false;

  requestAnimationFrame(() => {
    applyTransformToElement(els.savePreviewA, els.savePreviewA.parentElement, photoA);
    applyTransformToElement(els.savePreviewB, els.savePreviewB.parentElement, photoB);
  });
}

async function handleExportComparisonPng({
  photoA,
  photoB,
  alignA,
  alignB,
  title,
  includeLabels = true,
  includeWeights = true,
  buttonEl = null,
}) {
  if (!photoA || !photoB) {
    showToast('Both photos are required to export an image.');
    return;
  }
  const origText = buttonEl ? buttonEl.textContent : '';
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = 'Rendering PNG...';
  }
  try {
    const delta = computeDeltaSummary(photoA, photoB);
    const wUnit = state.settings.weightUnit;
    const weightA = typeof photoA.weight === 'number' ? `${photoA.weight} ${wUnit}` : '';
    const weightB = typeof photoB.weight === 'number' ? `${photoB.weight} ${wUnit}` : '';
    const deltaText = [delta.daysText, includeWeights ? delta.weightText : '']
      .filter(Boolean)
      .join('  ·  ');

    const pngBlob = await renderComparisonPng({
      photoA,
      photoB,
      alignA: alignA || getAlign(photoA),
      alignB: alignB || getAlign(photoB),
      title,
      deltaText,
      dateA: formatShortDate(photoA.takenAt),
      dateB: formatShortDate(photoB.takenAt),
      weightA,
      weightB,
      includeLabels,
      includeWeights,
    });

    const slug = (title || 'comparison')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 42);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadBlobLocally(pngBlob, `baseline-${slug || 'compare'}-${stamp}.png`);
    showToast('Exported aligned PNG locally to Files.');
  } catch (err) {
    showToast(err.message || 'Could not render comparison PNG.');
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = origText;
    }
  }
}

function loadSavedComparison(comp) {
  const photoA = getPhotoById(comp.slotAId);
  const photoB = getPhotoById(comp.slotBId);
  if (!photoA || !photoB) {
    showToast('One of the photos in this saved comparison was deleted.');
    return;
  }

  state.poseFilter = 'all';
  if (comp.poseFilter && comp.poseFilter !== 'all') {
    if (photoA.pose === comp.poseFilter && photoB.pose === comp.poseFilter) {
      state.poseFilter = comp.poseFilter;
    }
  }

  state.slotAId = comp.slotAId;
  state.slotBId = comp.slotBId;
  state.activePreset = null;

  if (comp.alignA) {
    photoA.align = { ...comp.alignA };
    if (state.settings.storageMode === 'vault') savePhotoRecord(photoA).catch(() => {});
  }
  if (comp.alignB) {
    photoB.align = { ...comp.alignB };
    if (state.settings.storageMode === 'vault') savePhotoRecord(photoB).catch(() => {});
  }

  if (typeof comp.sliderPos === 'number') setSliderPosition(comp.sliderPos);
  if (typeof comp.sliderHorizontal === 'boolean') {
    state.sliderHorizontal = comp.sliderHorizontal;
    els.sliderFrame.classList.toggle('horizontal', state.sliderHorizontal);
    els.sliderOrientBtn.textContent = state.sliderHorizontal ? 'Vertical Split' : 'Horizontal Split';
  }
  if (typeof comp.overlayOpacity === 'number') setOverlayOpacity(comp.overlayOpacity);

  if (typeof comp.guidesVisible === 'boolean') {
    state.settings.guidesVisible = comp.guidesVisible;
    if (typeof comp.guideShoulderY === 'number') state.settings.guideShoulderY = comp.guideShoulderY;
    if (typeof comp.guideWaistY === 'number') state.settings.guideWaistY = comp.guideWaistY;
    applyGuides();
  }

  closeModals(true);
  setMode(['side', 'slider', 'overlay'].includes(comp.mode) ? comp.mode : 'side');
  renderStage();
  showToast(`Loaded: ${comp.title}`);
}

// =========================================================================
// Photo Import Pipeline (100% Local)
// =========================================================================
async function importFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => {
    if (!f) return false;
    if (f.type && f.type.startsWith('image/')) return true;
    return /\.(heic|heif|jpe?g|png|webp|avif|gif)$/i.test(f.name);
  });

  if (files.length === 0) {
    showToast('No supported image files found.');
    return;
  }

  const existingFingerprints = new Set(state.photos.map((p) => p.fingerprint));
  let added = 0;
  let skipped = 0;
  let exifCount = 0;
  let heicWarning = false;

  for (const file of files) {
    const meta = await extractPhotoMetadata(file);
    if (existingFingerprints.has(meta.fingerprint)) {
      skipped++;
      continue;
    }

    const processed = await processImageBlob(file, {
      compressOnSave: state.settings.compressOnSave,
    });
    if (!processed.decodable) heicWarning = true;
    if (meta.dateSource === 'exif') exifCount++;

    const record = {
      id: crypto.randomUUID(),
      createdAt: Date.now() + added,
      takenAt: meta.takenAt,
      dateSource: meta.dateSource,
      filename: file.name,
      fileSize: processed.blob.size,
      mimeType: processed.blob.type || file.type || 'image/jpeg',
      width: processed.width,
      height: processed.height,
      pose: meta.pose,
      weight: null,
      waist: null,
      note: '',
      align: { scale: 1, x: 0, y: 0, rotate: 0 },
      landmarks: {},
      fingerprint: meta.fingerprint,
      blob: processed.blob,
      thumbBlob: processed.thumbBlob,
    };

    if (state.settings.storageMode === 'vault') {
      await savePhotoRecord(record);
    }

    state.photos.push(record);
    existingFingerprints.add(meta.fingerprint);
    added++;
  }

  if (added > 0 && state.settings.storageMode === 'vault') {
    requestPersistentStorage();
  }

  if (added > 0) {
    const sorted = getFilteredPhotos();
    if (sorted.length === added && sorted.length >= 2) {
      state.slotAId = sorted[0].id;
      state.slotBId = sorted[sorted.length - 1].id;
      state.activePreset = 'start';
    } else if (sorted.length >= 2) {
      state.slotBId = sorted[sorted.length - 1].id;
      if (!state.slotAId || state.slotAId === state.slotBId) {
        state.slotAId = sorted[0].id;
      }
    }
  }

  renderStage();
  if (!els.libraryDrawer.hidden) renderDrawer();

  if (added > 0) {
    const parts = [`Added ${added} photo${added === 1 ? '' : 's'}`];
    if (exifCount > 0) parts.push(`${exifCount} EXIF date${exifCount === 1 ? '' : 's'} read`);
    if (skipped > 0) parts.push(`${skipped} duplicate${skipped === 1 ? '' : 's'} skipped`);
    showToast(parts.join(' · '));
  } else if (skipped > 0) {
    showToast(`All ${skipped} selected photo${skipped === 1 ? '' : 's'} already in vault.`);
  }

  if (heicWarning) {
    showToast('HEIC files display natively in Safari on iPhone, iPad, and Mac.');
  }
}

// =========================================================================
// Library & Saved Comparisons Drawer
// =========================================================================
function openDrawer(tab = 'photos') {
  closeModals(false);
  state.drawerTab = tab;
  els.backdrop.hidden = false;
  els.libraryDrawer.hidden = false;
  renderDrawer();
}

function closeLibrary() {
  els.libraryDrawer.hidden = true;
  state.librarySelectMode = false;
  state.selectedIds.clear();
  els.libraryBatchBar.hidden = true;
  els.librarySelectBtn.textContent = 'Select';
  if (els.photoModal.hidden && els.settingsModal.hidden && els.saveCompModal.hidden) {
    els.backdrop.hidden = true;
  }
}

function renderDrawer() {
  renderSavedCountBadge();
  $$('[data-drawer-tab]', els.drawerTabs).forEach((b) =>
    b.classList.toggle('active', b.dataset.drawerTab === state.drawerTab)
  );

  const isPhotos = state.drawerTab === 'photos';
  els.libraryPhotosToolbar.hidden = !isPhotos;
  els.libraryBatchBar.hidden = !isPhotos || !state.librarySelectMode;
  els.libraryContent.hidden = !isPhotos;
  els.savedContent.hidden = isPhotos;

  if (isPhotos) {
    renderLibrary();
  } else {
    renderSavedComparisons();
  }
}

function renderLibrary() {
  const all = getSortedAll().reverse();
  $$('[data-groupby]', els.libraryGroupBy).forEach((b) =>
    b.classList.toggle('active', b.dataset.groupby === state.libraryGroupBy)
  );

  els.libraryBatchBar.hidden = !state.librarySelectMode;
  els.librarySelectBtn.textContent = state.librarySelectMode ? 'Done' : 'Select';
  els.batchCount.textContent = `${state.selectedIds.size} selected`;

  if (all.length === 0) {
    els.libraryContent.innerHTML = `<p style="color:var(--text-secondary);text-align:center;margin-top:40px;">No photos yet. Tap <strong>+ Add</strong> to choose from Files.</p>`;
    return;
  }

  const groups = new Map();
  for (const photo of all) {
    let key = 'all';
    let label = `All Photos (${all.length})`;
    if (state.libraryGroupBy === 'month') {
      key = getMonthKey(photo.takenAt);
      label = formatMonthYear(photo.takenAt);
    } else if (state.libraryGroupBy === 'week') {
      key = getIsoWeekKey(photo.takenAt);
      label = getWeekStartLabel(photo.takenAt);
    }
    if (!groups.has(key)) groups.set(key, { label, items: [] });
    groups.get(key).items.push(photo);
  }

  const frag = document.createDocumentFragment();
  for (const group of groups.values()) {
    const sec = document.createElement('section');
    sec.className = 'library-group';

    const title = document.createElement('h3');
    title.className = 'library-group-title';
    title.innerHTML = `<span>${group.label}</span><span class="tabular">${group.items.length}</span>`;
    sec.appendChild(title);

    const grid = document.createElement('div');
    grid.className = 'library-grid';

    for (const photo of group.items) {
      const { thumbUrl } = getUrls(photo);
      const isSelected = state.selectedIds.has(photo.id);

      const card = document.createElement('div');
      card.className = `lib-card${isSelected ? ' selected' : ''}`;
      card.tabIndex = 0;

      const img = document.createElement('img');
      img.className = 'lib-card-img';
      img.src = thumbUrl;
      img.alt = formatShortDate(photo.takenAt);
      img.loading = 'lazy';
      card.appendChild(img);

      if (state.librarySelectMode) {
        const chk = document.createElement('div');
        chk.className = 'lib-check';
        chk.textContent = isSelected ? '✓' : '';
        card.appendChild(chk);
      }

      const foot = document.createElement('div');
      foot.className = 'lib-card-footer';
      const poseLabel = photo.pose !== 'other' ? photo.pose[0].toUpperCase() + photo.pose.slice(1) : '';
      foot.innerHTML = `<span class="tabular">${formatCompactDate(photo.takenAt)}</span><span>${poseLabel}</span>`;
      card.appendChild(foot);

      card.addEventListener('click', () => {
        if (state.librarySelectMode) {
          if (state.selectedIds.has(photo.id)) state.selectedIds.delete(photo.id);
          else state.selectedIds.add(photo.id);
          renderLibrary();
        } else {
          openPhotoModal(photo.id);
        }
      });

      grid.appendChild(card);
    }

    sec.appendChild(grid);
    frag.appendChild(sec);
  }

  els.libraryContent.innerHTML = '';
  els.libraryContent.appendChild(frag);
}

function renderSavedComparisons() {
  const sorted = [...state.comparisons].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  if (sorted.length === 0) {
    els.savedContent.innerHTML = '';
    const empty = document.createElement('div');
    empty.className = 'saved-empty';
    empty.innerHTML = `
      <strong>No saved comparisons yet</strong>
      <p>Line up any two photos, tap <strong>Save</strong> in the toolbar, and revisit your favorite milestones anytime in one tap.</p>
    `;
    if (state.photos.length >= 2) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-primary';
      btn.textContent = 'Save Current Comparison';
      btn.addEventListener('click', openSaveComparisonModal);
      empty.appendChild(btn);
    }
    els.savedContent.appendChild(empty);
    return;
  }

  const listEl = document.createElement('div');
  listEl.className = 'saved-list';

  for (const comp of sorted) {
    const photoA = getPhotoById(comp.slotAId);
    const photoB = getPhotoById(comp.slotBId);
    const missing = !photoA || !photoB;

    const card = document.createElement('article');
    card.className = 'saved-card';

    const thumbs = document.createElement('div');
    thumbs.className = 'saved-card-thumbs';
    if (!missing) {
      thumbs.addEventListener('click', () => loadSavedComparison(comp));
    }

    const boxA = document.createElement('div');
    boxA.className = 'saved-thumb-box';
    if (photoA) {
      const imgA = document.createElement('img');
      imgA.src = getUrls(photoA).thumbUrl;
      imgA.alt = 'Before';
      imgA.loading = 'lazy';
      boxA.appendChild(imgA);
    }
    const tagA = document.createElement('span');
    tagA.className = 'saved-thumb-tag tabular';
    tagA.textContent = photoA ? `A · ${formatCompactDate(photoA.takenAt)}` : 'A · Removed';
    boxA.appendChild(tagA);

    const boxB = document.createElement('div');
    boxB.className = 'saved-thumb-box';
    if (photoB) {
      const imgB = document.createElement('img');
      imgB.src = getUrls(photoB).thumbUrl;
      imgB.alt = 'After';
      imgB.loading = 'lazy';
      boxB.appendChild(imgB);
    }
    const tagB = document.createElement('span');
    tagB.className = 'saved-thumb-tag tabular';
    tagB.textContent = photoB ? `B · ${formatCompactDate(photoB.takenAt)}` : 'B · Removed';
    boxB.appendChild(tagB);

    thumbs.appendChild(boxA);
    thumbs.appendChild(boxB);

    const body = document.createElement('div');
    body.className = 'saved-card-body';

    const header = document.createElement('div');
    header.className = 'saved-card-header';
    const titleEl = document.createElement('div');
    titleEl.className = 'saved-card-title';
    titleEl.textContent = comp.title;
    const modeChip = document.createElement('span');
    modeChip.className = 'saved-mode-chip';
    modeChip.textContent = comp.mode === 'side' ? 'Side' : comp.mode;
    header.appendChild(titleEl);
    header.appendChild(modeChip);

    const meta = document.createElement('div');
    meta.className = 'saved-card-meta tabular';
    const parts = [];
    if (comp.deltaLabel) parts.push(comp.deltaLabel);
    if (comp.weightDelta) parts.push(comp.weightDelta);
    parts.push(`Saved ${formatCompactDate(comp.createdAt)}`);
    meta.textContent = parts.join(' · ');

    body.appendChild(header);
    body.appendChild(meta);

    if (comp.note) {
      const noteEl = document.createElement('div');
      noteEl.className = 'saved-card-note';
      noteEl.textContent = comp.note;
      body.appendChild(noteEl);
    }

    const actions = document.createElement('div');
    actions.className = 'saved-card-actions';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'btn-primary';
    openBtn.style.cssText = 'flex:1;height:30px;font-size:12px;';
    openBtn.textContent = missing ? 'Photo Removed' : 'Open';
    openBtn.disabled = missing;
    openBtn.addEventListener('click', () => loadSavedComparison(comp));

    const pngBtn = document.createElement('button');
    pngBtn.type = 'button';
    pngBtn.className = 'btn-secondary';
    pngBtn.style.cssText = 'height:30px;font-size:12px;';
    pngBtn.textContent = 'PNG';
    pngBtn.disabled = missing;
    pngBtn.addEventListener('click', () =>
      handleExportComparisonPng({
        photoA,
        photoB,
        alignA: comp.alignA,
        alignB: comp.alignB,
        title: comp.title,
        includeLabels: true,
        includeWeights: true,
        buttonEl: pngBtn,
      })
    );

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-danger';
    delBtn.style.cssText = 'height:30px;font-size:12px;padding:0 10px;';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', async () => {
      if (state.settings.storageMode === 'vault') {
        await deleteComparisonRecord(comp.id);
      }
      state.comparisons = state.comparisons.filter((c) => c.id !== comp.id);
      renderDrawer();
      showToast('Saved comparison deleted.');
    });

    actions.appendChild(openBtn);
    actions.appendChild(pngBtn);
    actions.appendChild(delBtn);
    body.appendChild(actions);

    card.appendChild(thumbs);
    card.appendChild(body);
    listEl.appendChild(card);
  }

  els.savedContent.innerHTML = '';
  els.savedContent.appendChild(listEl);
}

// =========================================================================
// Photo Details / Edit Modal
// =========================================================================
function openPhotoModal(id) {
  const photo = getPhotoById(id);
  if (!photo) return;
  state.editingPhotoId = id;
  state.editPose = photo.pose || 'other';

  const { thumbUrl } = getUrls(photo);
  els.editThumb.src = thumbUrl;
  els.editFilename.textContent = photo.filename;

  const sourceMap = {
    exif: 'EXIF capture date',
    filename: 'Date from filename',
    file: 'File modified date',
    manual: 'Custom date',
  };
  const dimText = photo.width && photo.height ? ` · ${photo.width}×${photo.height}` : '';
  const lmCount = LANDMARK_KEYS.filter((k) => photo.landmarks?.[k]).length;
  const lmText = lmCount > 0 ? ` · ${lmCount}/3 align pts` : '';
  els.editSubmeta.textContent = `${sourceMap[photo.dateSource] || 'Local file'} · ${formatBytes(photo.fileSize)}${dimText}${lmText}`;

  els.editDate.value = toDatetimeLocalValue(photo.takenAt);
  els.editWeight.value = typeof photo.weight === 'number' ? String(photo.weight) : '';
  els.editWaist.value = typeof photo.waist === 'number' ? String(photo.waist) : '';
  els.editNote.value = photo.note || '';

  $$('[data-edit-pose]', els.editPoseGroup).forEach((b) =>
    b.classList.toggle('active', b.dataset.editPose === state.editPose)
  );

  els.settingsModal.hidden = true;
  els.saveCompModal.hidden = true;
  els.backdrop.hidden = false;
  els.photoModal.hidden = false;
}

function closeModals(closeDrawerToo = true) {
  els.photoModal.hidden = true;
  els.settingsModal.hidden = true;
  els.saveCompModal.hidden = true;
  state.editingPhotoId = null;
  resetClearConfirm();
  if (closeDrawerToo) {
    els.libraryDrawer.hidden = true;
    state.librarySelectMode = false;
    state.selectedIds.clear();
  }
  if (els.libraryDrawer.hidden) {
    els.backdrop.hidden = true;
  }
}

async function openSettingsModal() {
  els.photoModal.hidden = true;
  els.saveCompModal.hidden = true;
  els.libraryDrawer.hidden = true;
  els.backdrop.hidden = false;
  els.settingsModal.hidden = false;
  updateNetworkBadge();
  syncUpdateUI();
  applySettingsUI();
  await refreshStorageMeter();
}

function resetClearConfirm() {
  state.clearConfirmArmed = false;
  clearTimeout(state.clearConfirmTimer);
  els.clearVaultBtn.textContent = 'Clear All On-Device Data';
}

// =========================================================================
// Pointer Gestures: Manual Pan & Pinch-to-Zoom (hr-normalized)
// =========================================================================
function attachPanZoomHandlers(containerEl, resolveTargetSlots) {
  const pointers = new Map();
  let startPoints = null;
  let startAligns = null;

  function getSlots() {
    return resolveTargetSlots();
  }

  function snapshotAligns(slots) {
    const map = {};
    for (const slot of slots) {
      const photo = getPhotoById(slot === 'a' ? state.slotAId : state.slotBId);
      if (photo) map[slot] = { ...getAlign(photo) };
    }
    return map;
  }

  function applyDelta(dxPx, dyPx, scaleFactor, vpW, vpH) {
    if (!startAligns) return;
    for (const [slot, base] of Object.entries(startAligns)) {
      const photo = getPhotoById(slot === 'a' ? state.slotAId : state.slotBId);
      if (!photo) continue;
      const imgEl = slot === 'a' ? els.imgA : els.imgB;
      const { w: natW, h: natH } = getNaturalDims(photo, imgEl);
      const { h: hr } = getContainedRect(vpW, vpH, natW, natH);
      const dxPct = (dxPx / hr) * 100;
      const dyPct = (dyPx / hr) * 100;

      const nextScale = Math.max(0.5, Math.min(3.0, base.scale * scaleFactor));
      const nextX = Math.max(-120, Math.min(120, base.x + dxPct));
      const nextY = Math.max(-120, Math.min(120, base.y + dyPct));
      photo.align = { ...base, scale: nextScale, x: nextX, y: nextY };
      persistPhotoDebounced(photo);
    }
    applyPhotoTransforms();
    syncAlignControls();
  }

  containerEl.addEventListener('pointerdown', (e) => {
    if (!state.alignOpen || state.alignMode !== 'manual') return;
    if (e.target.closest('button, input, .guide-line-h, .slider-divider, .overlay-dock, .landmark-pin')) return;
    containerEl.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const slots = getSlots();
    if (slots.length === 0) return;

    startAligns = snapshotAligns(slots);
    const pts = Array.from(pointers.values());
    if (pts.length === 1) {
      startPoints = { mode: 'pan', x: pts[0].x, y: pts[0].y };
    } else if (pts.length === 2) {
      const cx = (pts[0].x + pts[1].x) / 2;
      const cy = (pts[0].y + pts[1].y) / 2;
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      startPoints = { mode: 'pinch', x: cx, y: cy, dist };
    }
  });

  containerEl.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId) || !startPoints) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const rect = containerEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const pts = Array.from(pointers.values());
    if (pts.length === 1 && startPoints.mode === 'pan') {
      applyDelta(pts[0].x - startPoints.x, pts[0].y - startPoints.y, 1, rect.width, rect.height);
    } else if (pts.length >= 2 && startPoints.mode === 'pinch') {
      const cx = (pts[0].x + pts[1].x) / 2;
      const cy = (pts[0].y + pts[1].y) / 2;
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      applyDelta(cx - startPoints.x, cy - startPoints.y, dist / startPoints.dist, rect.width, rect.height);
    }
  });

  const endPointer = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      startPoints = null;
      startAligns = null;
    } else if (pointers.size === 1) {
      const [pt] = pointers.values();
      startPoints = { mode: 'pan', x: pt.x, y: pt.y };
      startAligns = snapshotAligns(getSlots());
    }
  };

  containerEl.addEventListener('pointerup', endPointer);
  containerEl.addEventListener('pointercancel', endPointer);

  containerEl.addEventListener(
    'wheel',
    (e) => {
      if (!state.alignOpen || state.alignMode !== 'manual') return;
      e.preventDefault();
      const slots = getSlots();
      const factor = e.deltaY < 0 ? 1.04 : 0.96;
      for (const slot of slots) {
        const photo = getPhotoById(slot === 'a' ? state.slotAId : state.slotBId);
        if (!photo) continue;
        const a = getAlign(photo);
        photo.align = { ...a, scale: Math.max(0.5, Math.min(3.0, a.scale * factor)) };
        persistPhotoDebounced(photo);
      }
      applyPhotoTransforms();
      syncAlignControls();
    },
    { passive: false }
  );
}

// Draggable Reference Guide Lines (synced across all viewports)
function attachGuideLineDragging() {
  $$('.guide-line-h').forEach((lineEl) => {
    lineEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      lineEl.setPointerCapture(e.pointerId);
      const container = lineEl.closest('[data-guides-container]');
      const guideType = lineEl.dataset.guide;

      const onMove = (ev) => {
        const rect = container.getBoundingClientRect();
        if (!rect.height) return;
        const pct = Math.max(6, Math.min(94, ((ev.clientY - rect.top) / rect.height) * 100));
        if (guideType === 'shoulder') state.settings.guideShoulderY = Number(pct.toFixed(1));
        else state.settings.guideWaistY = Number(pct.toFixed(1));
        applyGuides();
      };

      const onUp = () => {
        lineEl.removeEventListener('pointermove', onMove);
        lineEl.removeEventListener('pointerup', onUp);
        lineEl.removeEventListener('pointercancel', onUp);
        saveSetting('guideShoulderY', state.settings.guideShoulderY);
        saveSetting('guideWaistY', state.settings.guideWaistY);
      };

      lineEl.addEventListener('pointermove', onMove);
      lineEl.addEventListener('pointerup', onUp);
      lineEl.addEventListener('pointercancel', onUp);
    });
  });
}

// Swipe Slider Interaction
function attachSliderInteraction() {
  let dragging = false;

  const updateFromPointer = (clientX, clientY) => {
    const rect = els.sliderFrame.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const pct = state.sliderHorizontal
      ? ((clientY - rect.top) / rect.height) * 100
      : ((clientX - rect.left) / rect.width) * 100;
    setSliderPosition(pct);
  };

  els.sliderFrame.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, .guide-line-h')) return;
    if (state.alignOpen && !e.target.closest('#slider-divider')) return;
    dragging = true;
    els.sliderFrame.setPointerCapture(e.pointerId);
    updateFromPointer(e.clientX, e.clientY);
  });

  els.sliderFrame.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    updateFromPointer(e.clientX, e.clientY);
  });

  const stop = () => {
    dragging = false;
  };
  els.sliderFrame.addEventListener('pointerup', stop);
  els.sliderFrame.addEventListener('pointercancel', stop);

  els.sliderDivider.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      setSliderPosition(state.sliderPos - 2);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      setSliderPosition(state.sliderPos + 2);
    }
  });
}

// =========================================================================
// Event Wiring
// =========================================================================
function wireEvents() {
  const triggerFilePicker = () => {
    els.fileInput.value = '';
    els.fileInput.click();
  };

  els.addPhotosBtn.addEventListener('click', triggerFilePicker);
  els.emptyAddBtn.addEventListener('click', triggerFilePicker);
  els.drawerAddBtn.addEventListener('click', triggerFilePicker);

  els.fileInput.addEventListener('change', (e) => {
    if (e.target.files?.length) importFiles(e.target.files);
  });

  // Mode buttons (desktop + mobile)
  $$('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  // Pose filters (preserving active interval preset!)
  $$('[data-pose]', els.poseFilters).forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetPose = btn.dataset.pose;
      if (targetPose !== 'all') {
        const hasAny = state.photos.some((p) => p.pose === targetPose);
        if (!hasAny) {
          showToast(`No ${targetPose} photos tagged yet. Tap a photo's date badge or Library to tag poses.`);
          return;
        }
      }
      state.poseFilter = targetPose;
      if (state.activePreset) {
        const filtered = getFilteredPhotos();
        if (filtered.length >= 2) {
          applyPreset(state.activePreset);
          return;
        }
        state.activePreset = null;
      }
      renderStage();
    });
  });

  // Quick compare presets
  $$('[data-preset]', els.presetBar).forEach((btn) => {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  });

  // Steppers & Swap
  els.prevA.addEventListener('click', () => stepSlot('a', -1));
  els.nextA.addEventListener('click', () => stepSlot('a', 1));
  els.prevB.addEventListener('click', () => stepSlot('b', -1));
  els.nextB.addEventListener('click', () => stepSlot('b', 1));
  els.swapBtn.addEventListener('click', swapSlots);

  // Meta pills -> Edit Photo Details
  const openA = () => state.slotAId && openPhotoModal(state.slotAId);
  const openB = () => state.slotBId && openPhotoModal(state.slotBId);
  els.metaPillA.addEventListener('click', openA);
  els.metaPillB.addEventListener('click', openB);
  els.sliderMetaA.addEventListener('click', openA);
  els.sliderMetaB.addEventListener('click', openB);
  els.overlayMetaA.addEventListener('click', openA);
  els.overlayMetaB.addEventListener('click', openB);

  // Filmstrip slot selector
  els.pickSlotA.addEventListener('click', () => {
    state.activePickerSlot = 'a';
    renderStage();
  });
  els.pickSlotB.addEventListener('click', () => {
    state.activePickerSlot = 'b';
    renderStage();
  });

  // Clicking a side-by-side pane selects it as the active picker/align target
  els.paneA.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    state.activePickerSlot = 'a';
    if (state.alignOpen && state.alignMode === 'manual' && state.alignTarget !== 'both') {
      state.alignTarget = 'a';
      $$('[data-target]', els.alignTargetGroup).forEach((b) =>
        b.classList.toggle('active', b.dataset.target === 'a')
      );
      syncAlignControls();
    }
    els.paneA.classList.add('selected-slot');
    els.paneB.classList.remove('selected-slot');
    els.pickSlotA.className = 'slot-switch-btn active-a';
    els.pickSlotB.className = 'slot-switch-btn';
  });

  els.paneB.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    state.activePickerSlot = 'b';
    if (state.alignOpen && state.alignMode === 'manual' && state.alignTarget !== 'both') {
      state.alignTarget = 'b';
      $$('[data-target]', els.alignTargetGroup).forEach((b) =>
        b.classList.toggle('active', b.dataset.target === 'b')
      );
      syncAlignControls();
    }
    els.paneB.classList.add('selected-slot');
    els.paneA.classList.remove('selected-slot');
    els.pickSlotB.className = 'slot-switch-btn active-b';
    els.pickSlotA.className = 'slot-switch-btn';
  });

  // Save Comparison button
  els.saveCompBtn.addEventListener('click', openSaveComparisonModal);

  // Auto-Align Points & Manual Align Dock triggers
  els.pointsToggleBtn.addEventListener('click', () => openAlignDock('points'));
  els.alignToggleBtn.addEventListener('click', () => openAlignDock('manual'));
  els.alignDoneBtn.addEventListener('click', closeAlignDock);

  $$('[data-align-mode]', els.alignModeGroup).forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetMode = btn.dataset.alignMode;
      if (targetMode === 'points' && state.mode !== 'side') {
        setMode('side');
      }
      state.alignMode = targetMode;
      if (targetMode === 'points') {
        const next = computeNextMarkingStep();
        if (!next.done) {
          state.activeLandmark = next.key;
          state.markingNextSlot = next.slot;
        }
      }
      requestAnimationFrame(() => {
        applyPhotoTransforms();
        syncAlignControls();
        renderLandmarks();
      });
    });
  });

  // Landmark chip selection
  $$('[data-landmark]', els.landmarkChips).forEach((chip) => {
    chip.addEventListener('click', () => {
      state.activeLandmark = chip.dataset.landmark;
      renderLandmarks();
    });
  });

  els.clearPointsABtn.addEventListener('click', () => {
    const photoA = getPhotoById(state.slotAId);
    if (!photoA) return;
    photoA.landmarks = {};
    if (state.settings.storageMode === 'vault') savePhotoRecord(photoA).catch(() => {});
    state.activeLandmark = 'head';
    state.markingNextSlot = 'a';
    renderLandmarks();
    showToast('Cleared points on A.');
  });

  els.clearPointsBBtn.addEventListener('click', () => {
    const photoB = getPhotoById(state.slotBId);
    if (!photoB) return;
    photoB.landmarks = {};
    if (state.settings.storageMode === 'vault') savePhotoRecord(photoB).catch(() => {});
    const next = computeNextMarkingStep();
    if (!next.done) {
      state.activeLandmark = next.key;
      state.markingNextSlot = next.slot;
    }
    renderLandmarks();
    showToast('Cleared points on B.');
  });

  els.autoAlignToggleBtn.addEventListener('click', () => {
    const next = !state.settings.autoAlignOnPin;
    state.settings.autoAlignOnPin = next;
    saveSetting('autoAlignOnPin', next);
    syncLandmarkDockUI();
    showToast(
      next
        ? 'Auto-align on pin release: ON'
        : 'Auto-align on pin release: OFF — tap Align when ready'
    );
  });

  els.runAutoAlignBtn.addEventListener('click', () => runAutoAlign({ autoTriggered: false }));

  // Manual align controls
  $$('[data-target]', els.alignTargetGroup).forEach((btn) => {
    btn.addEventListener('click', () => {
      state.alignTarget = btn.dataset.target;
      $$('[data-target]', els.alignTargetGroup).forEach((b) =>
        b.classList.toggle('active', b.dataset.target === state.alignTarget)
      );
      syncAlignControls();
    });
  });

  const getActiveAlignPhotos = () => {
    if (state.alignTarget === 'both') {
      return [getPhotoById(state.slotAId), getPhotoById(state.slotBId)].filter(Boolean);
    }
    const p = getPhotoById(state.alignTarget === 'b' ? state.slotBId : state.slotAId);
    return p ? [p] : [];
  };

  els.alignZoom.addEventListener('input', () => {
    const scale = Number(els.alignZoom.value) / 100;
    els.alignZoomVal.textContent = `${els.alignZoom.value}%`;
    for (const photo of getActiveAlignPhotos()) {
      photo.align = { ...getAlign(photo), scale };
      persistPhotoDebounced(photo);
    }
    applyPhotoTransforms();
  });

  els.alignRotate.addEventListener('input', () => {
    const rotate = Number(els.alignRotate.value);
    els.alignRotateVal.textContent = `${rotate.toFixed(1)}°`;
    for (const photo of getActiveAlignPhotos()) {
      photo.align = { ...getAlign(photo), rotate };
      persistPhotoDebounced(photo);
    }
    applyPhotoTransforms();
  });

  els.alignResetBtn.addEventListener('click', () => {
    for (const photo of getActiveAlignPhotos()) {
      photo.align = { scale: 1, x: 0, y: 0, rotate: 0 };
      persistPhotoDebounced(photo);
    }
    applyPhotoTransforms();
    syncAlignControls();
    showToast('Framing reset.');
  });

  // Guides Toggle
  els.guidesToggleBtn.addEventListener('click', () => {
    state.settings.guidesVisible = !state.settings.guidesVisible;
    saveSetting('guidesVisible', state.settings.guidesVisible);
    applyGuides();
  });

  // Slider Orientation
  els.sliderOrientBtn.addEventListener('click', () => {
    state.sliderHorizontal = !state.sliderHorizontal;
    els.sliderFrame.classList.toggle('horizontal', state.sliderHorizontal);
    els.sliderOrientBtn.textContent = state.sliderHorizontal ? 'Vertical Split' : 'Horizontal Split';
  });

  // Overlay Controls
  els.overlayHideBtn.addEventListener('click', () => {
    els.overlayDock.hidden = true;
    els.overlayShowBtn.hidden = false;
    requestAnimationFrame(() => applyPhotoTransforms());
  });

  els.overlayShowBtn.addEventListener('click', () => {
    els.overlayDock.hidden = false;
    els.overlayShowBtn.hidden = true;
    requestAnimationFrame(() => applyPhotoTransforms());
  });

  els.overlayRange.addEventListener('input', () => {
    stopBlink();
    setOverlayOpacity(Number(els.overlayRange.value));
  });

  $$('[data-opacity]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopBlink();
      setOverlayOpacity(Number(btn.dataset.opacity));
    });
  });

  const peekStart = (e) => {
    e.preventDefault();
    stopBlink();
    els.overlayLayerB.style.opacity = '0';
    els.peekBeforeBtn.classList.add('active');
  };
  const peekEnd = () => {
    els.overlayLayerB.style.opacity = String(state.overlayOpacity / 100);
    els.peekBeforeBtn.classList.remove('active');
  };
  els.peekBeforeBtn.addEventListener('pointerdown', peekStart);
  els.peekBeforeBtn.addEventListener('pointerup', peekEnd);
  els.peekBeforeBtn.addEventListener('pointercancel', peekEnd);
  els.peekBeforeBtn.addEventListener('pointerleave', peekEnd);

  els.blinkToggleBtn.addEventListener('click', toggleBlink);

  // Strip Controls
  $$('[data-cadence]', els.stripCadenceGroup).forEach((btn) => {
    btn.addEventListener('click', () => {
      state.stripCadence = btn.dataset.cadence;
      renderStrip();
    });
  });
  $$('[data-cols]', els.stripColsGroup).forEach((btn) => {
    btn.addEventListener('click', () => {
      state.stripCols = Number(btn.dataset.cols);
      renderStrip();
    });
  });

  // Privacy Shield
  els.blurToggleBtn.addEventListener('click', () => setPrivacyBlur(!state.privacyBlurred));
  els.revealBtn.addEventListener('click', () => setPrivacyBlur(false));

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.settings.autoBlurOnHide && state.photos.length > 0) {
      setPrivacyBlur(true);
    }
  });

  // Library & Saved Comparisons Drawer
  els.libraryBtn.addEventListener('click', () => openDrawer('photos'));
  els.savedBtn.addEventListener('click', () => openDrawer('saved'));
  els.drawerCloseBtn.addEventListener('click', closeLibrary);

  $$('[data-drawer-tab]', els.drawerTabs).forEach((btn) => {
    btn.addEventListener('click', () => {
      state.drawerTab = btn.dataset.drawerTab;
      state.librarySelectMode = false;
      state.selectedIds.clear();
      renderDrawer();
    });
  });

  $$('[data-groupby]', els.libraryGroupBy).forEach((btn) => {
    btn.addEventListener('click', () => {
      state.libraryGroupBy = btn.dataset.groupby;
      renderLibrary();
    });
  });

  els.librarySelectBtn.addEventListener('click', () => {
    state.librarySelectMode = !state.librarySelectMode;
    state.selectedIds.clear();
    renderLibrary();
  });

  $$('[data-batch-pose]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (state.selectedIds.size === 0) return;
      const pose = btn.dataset.batchPose;
      let count = 0;
      for (const id of state.selectedIds) {
        const photo = getPhotoById(id);
        if (!photo) continue;
        photo.pose = pose;
        if (state.settings.storageMode === 'vault') {
          await savePhotoRecord(photo);
        }
        count++;
      }
      state.selectedIds.clear();
      state.librarySelectMode = false;
      renderLibrary();
      renderStage();
      showToast(`Tagged ${count} photo${count === 1 ? '' : 's'} as ${pose}.`);
    });
  });

  els.batchDeleteBtn.addEventListener('click', async () => {
    if (state.selectedIds.size === 0) return;
    const ids = [...state.selectedIds];
    for (const id of ids) {
      if (state.settings.storageMode === 'vault') {
        await deletePhotoRecord(id);
      }
      revokeUrls(id);
    }
    state.photos = state.photos.filter((p) => !state.selectedIds.has(p.id));
    state.selectedIds.clear();
    state.librarySelectMode = false;
    renderDrawer();
    renderStage();
    showToast(`Deleted ${ids.length} photo${ids.length === 1 ? '' : 's'}.`);
  });

  // Save Comparison Modal
  els.saveCompClose.addEventListener('click', () => closeModals(true));
  els.saveCompCancel.addEventListener('click', () => closeModals(true));

  els.saveCompForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const photoA = getPhotoById(state.slotAId);
    const photoB = getPhotoById(state.slotBId);
    if (!photoA || !photoB) return;

    const delta = computeDeltaSummary(photoA, photoB);
    const record = {
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      title: els.saveCompTitle.value.trim() || suggestComparisonTitle(photoA, photoB),
      note: els.saveCompNote.value.trim(),
      slotAId: photoA.id,
      slotBId: photoB.id,
      mode: state.mode === 'strip' ? 'side' : state.mode,
      poseFilter: state.poseFilter,
      alignA: { ...getAlign(photoA) },
      alignB: { ...getAlign(photoB) },
      sliderPos: state.sliderPos,
      sliderHorizontal: state.sliderHorizontal,
      overlayOpacity: state.overlayOpacity,
      guidesVisible: Boolean(state.settings.guidesVisible),
      guideShoulderY: state.settings.guideShoulderY,
      guideWaistY: state.settings.guideWaistY,
      deltaLabel: delta.daysText,
      weightDelta: delta.weightText,
    };

    if (state.settings.storageMode === 'vault') {
      await saveComparisonRecord(record);
    }
    state.comparisons.push(record);
    renderSavedCountBadge();
    closeModals(true);
    showToast(`Saved "${record.title}" to on-device vault.`);
  });

  els.saveCompExportBtn.addEventListener('click', () => {
    const photoA = getPhotoById(state.slotAId);
    const photoB = getPhotoById(state.slotBId);
    handleExportComparisonPng({
      photoA,
      photoB,
      alignA: getAlign(photoA),
      alignB: getAlign(photoB),
      title: els.saveCompTitle.value.trim() || suggestComparisonTitle(photoA, photoB),
      includeLabels: els.exportIncludeLabels.checked,
      includeWeights: els.exportIncludeWeights.checked,
      buttonEl: els.saveCompExportBtn,
    });
  });

  // Photo Edit Modal
  els.photoModalClose.addEventListener('click', () => closeModals(false));
  els.editCancelBtn.addEventListener('click', () => closeModals(false));

  $$('[data-edit-pose]', els.editPoseGroup).forEach((btn) => {
    btn.addEventListener('click', () => {
      state.editPose = btn.dataset.editPose;
      $$('[data-edit-pose]', els.editPoseGroup).forEach((b) =>
        b.classList.toggle('active', b.dataset.editPose === state.editPose)
      );
    });
  });

  els.editSetA.addEventListener('click', () => {
    if (!state.editingPhotoId) return;
    state.slotAId = state.editingPhotoId;
    state.activePreset = null;
    closeModals(true);
    if (state.mode === 'strip') setMode('side');
    renderStage();
  });

  els.editSetB.addEventListener('click', () => {
    if (!state.editingPhotoId) return;
    state.slotBId = state.editingPhotoId;
    state.activePreset = null;
    closeModals(true);
    if (state.mode === 'strip') setMode('side');
    renderStage();
  });

  els.photoEditForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const photo = getPhotoById(state.editingPhotoId);
    if (!photo) return;

    const newTs = new Date(els.editDate.value).getTime();
    if (!Number.isNaN(newTs) && newTs !== photo.takenAt) {
      photo.takenAt = newTs;
      photo.dateSource = 'manual';
    }
    photo.pose = state.editPose;
    photo.weight = els.editWeight.value.trim() !== '' ? Number(els.editWeight.value) : null;
    photo.waist = els.editWaist.value.trim() !== '' ? Number(els.editWaist.value) : null;
    photo.note = els.editNote.value.trim();

    if (state.settings.storageMode === 'vault') {
      await savePhotoRecord(photo);
    }

    closeModals(false);
    renderStage();
    if (!els.libraryDrawer.hidden) renderDrawer();
    showToast('Photo details saved.');
  });

  els.editDeleteBtn.addEventListener('click', async () => {
    const id = state.editingPhotoId;
    if (!id) return;
    if (state.settings.storageMode === 'vault') {
      await deletePhotoRecord(id);
    }
    revokeUrls(id);
    state.photos = state.photos.filter((p) => p.id !== id);
    closeModals(false);
    renderStage();
    if (!els.libraryDrawer.hidden) renderDrawer();
    showToast('Photo removed from device.');
  });

  // Settings Modal
  els.settingsBtn.addEventListener('click', openSettingsModal);
  els.privacyStatusBtn.addEventListener('click', openSettingsModal);
  els.settingsModalClose.addEventListener('click', () => closeModals(true));

  $$('[data-storage-mode]', els.storageModeGroup).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextMode = btn.dataset.storageMode;
      if (nextMode === state.settings.storageMode) return;
      state.settings.storageMode = nextMode;
      await saveSetting('storageMode', nextMode);
      if (nextMode === 'vault') {
        for (const photo of state.photos) {
          await savePhotoRecord(photo);
        }
        for (const comp of state.comparisons) {
          await saveComparisonRecord(comp);
        }
        requestPersistentStorage();
        showToast('Switched to On-Device Vault. Photos & comparisons saved locally.');
      } else {
        showToast('Session Only mode active. New imports will not be saved on disk.');
      }
      applySettingsUI();
      await refreshStorageMeter();
    });
  });

  els.settingCompress.addEventListener('change', () => {
    state.settings.compressOnSave = els.settingCompress.checked;
    saveSetting('compressOnSave', state.settings.compressOnSave);
  });

  els.settingAutoblur.addEventListener('change', () => {
    state.settings.autoBlurOnHide = els.settingAutoblur.checked;
    saveSetting('autoBlurOnHide', state.settings.autoBlurOnHide);
  });

  $$('[data-theme-choice]', els.themeGroup).forEach((btn) => {
    btn.addEventListener('click', () => {
      state.settings.theme = btn.dataset.themeChoice;
      saveSetting('theme', state.settings.theme);
      applyTheme();
    });
  });

  $$('[data-units]', els.unitsGroup).forEach((btn) => {
    btn.addEventListener('click', () => {
      const isMetric = btn.dataset.units === 'metric';
      state.settings.weightUnit = isMetric ? 'kg' : 'lbs';
      state.settings.waistUnit = isMetric ? 'cm' : 'in';
      saveSetting('weightUnit', state.settings.weightUnit);
      saveSetting('waistUnit', state.settings.waistUnit);
      applySettingsUI();
      renderStage();
    });
  });

  // Export & Import Local Backup (includes photos, landmarks, and saved comparisons!)
  els.exportBackupBtn.addEventListener('click', async () => {
    if (state.photos.length === 0) {
      showToast('No photos to back up yet.');
      return;
    }
    els.exportBackupBtn.disabled = true;
    els.exportBackupBtn.textContent = 'Building Backup...';
    try {
      const blob = await buildBackupBlob(state.photos, state.settings, state.comparisons);
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBlobLocally(blob, `baseline-backup-${stamp}.json`);
      showToast(
        `Exported ${state.photos.length} photo${state.photos.length === 1 ? '' : 's'} & ${state.comparisons.length} saved comparison${state.comparisons.length === 1 ? '' : 's'}.`
      );
    } catch {
      showToast('Could not create backup file.');
    } finally {
      els.exportBackupBtn.disabled = false;
      els.exportBackupBtn.textContent = 'Export Backup to Files';
    }
  });

  const triggerBackupImport = () => {
    els.backupImportInput.value = '';
    els.backupImportInput.click();
  };
  els.importBackupBtn.addEventListener('click', triggerBackupImport);
  els.emptyRestoreBtn.addEventListener('click', triggerBackupImport);

  els.backupImportInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { photos, settings, comparisons } = await parseBackupFile(file);
      const existingIds = new Set(state.photos.map((p) => p.id));
      const existingFps = new Set(state.photos.map((p) => p.fingerprint));
      let restored = 0;

      for (const p of photos) {
        if (existingIds.has(p.id) || existingFps.has(p.fingerprint)) continue;
        if (state.settings.storageMode === 'vault') {
          await savePhotoRecord(p);
        }
        state.photos.push(p);
        existingIds.add(p.id);
        existingFps.add(p.fingerprint);
        restored++;
      }

      const existingCompIds = new Set(state.comparisons.map((c) => c.id));
      let restoredComps = 0;
      for (const c of comparisons || []) {
        if (!c?.id || existingCompIds.has(c.id)) continue;
        if (state.settings.storageMode === 'vault') {
          await saveComparisonRecord(c);
        }
        state.comparisons.push(c);
        existingCompIds.add(c.id);
        restoredComps++;
      }

      if (settings && typeof settings === 'object') {
        for (const key of ['weightUnit', 'waistUnit', 'theme']) {
          if (key in settings) {
            state.settings[key] = settings[key];
            saveSetting(key, settings[key]);
          }
        }
      }

      applySettingsUI();
      renderStage();
      await refreshStorageMeter();
      closeModals(true);
      const compSuffix = restoredComps > 0 ? ` & ${restoredComps} saved comparison${restoredComps === 1 ? '' : 's'}` : '';
      showToast(`Restored ${restored} photo${restored === 1 ? '' : 's'}${compSuffix}.`);
    } catch (err) {
      showToast(err.message || 'Invalid backup file.');
    }
  });

  // Two-step Clear Local Vault
  els.clearVaultBtn.addEventListener('click', async () => {
    if (!state.clearConfirmArmed) {
      state.clearConfirmArmed = true;
      els.clearVaultBtn.textContent = 'Tap again to permanently clear local data';
      state.clearConfirmTimer = setTimeout(resetClearConfirm, 5000);
      return;
    }
    resetClearConfirm();
    await clearAllPhotos();
    await clearAllComparisons();
    revokeAllUrls();
    state.photos = [];
    state.comparisons = [];
    state.slotAId = null;
    state.slotBId = null;
    state.poseFilter = 'all';
    setPrivacyBlur(false);
    closeAlignDock();
    closeModals(true);
    renderStage();
    showToast('All on-device photos and saved comparisons cleared.');
  });

  // Backdrop click
  els.backdrop.addEventListener('click', () => closeModals(true));

  // Drag & Drop from Finder / Files
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth++;
    els.dropOverlay.hidden = false;
  });
  window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.dropOverlay.hidden = true;
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    els.dropOverlay.hidden = true;
    if (e.dataTransfer?.files?.length) {
      importFiles(e.dataTransfer.files);
    }
  });

  // Keyboard Shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select')) return;
    if (e.key === 'Escape') {
      closeModals(true);
      return;
    }
    if (state.photos.length === 0) return;

    const key = e.key.toLowerCase();
    if (key === 'b') {
      e.preventDefault();
      setPrivacyBlur(!state.privacyBlurred);
    } else if (state.privacyBlurred) {
      return;
    } else if (key === '1') {
      setMode('side');
    } else if (key === '2') {
      setMode('slider');
    } else if (key === '3') {
      setMode('overlay');
    } else if (key === '4') {
      setMode('strip');
    } else if (key === 'g') {
      els.guidesToggleBtn.click();
    } else if (key === 'p') {
      if (state.mode !== 'strip') openAlignDock('points');
    } else if (key === 'a') {
      if (state.mode !== 'strip') openAlignDock('manual');
    } else if (key === 's') {
      swapSlots();
    } else if (e.key === 'ArrowLeft') {
      stepSlot('b', -1);
    } else if (e.key === 'ArrowRight') {
      stepSlot('b', 1);
    } else if (e.key === '[') {
      stepSlot('a', -1);
    } else if (e.key === ']') {
      stepSlot('a', 1);
    }
  });

  // Online / Offline & Resize
  window.addEventListener('online', updateNetworkBadge);
  window.addEventListener('offline', updateNetworkBadge);
  window.addEventListener('resize', () => {
    if (state.mode === 'strip') renderStrip();
    applyPhotoTransforms();
    renderLandmarks();
  });

  // ResizeObserver keeps transforms & landmark pins razor-sharp whenever dock opens/closes
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => {
      applyPhotoTransforms();
      renderLandmarks();
    });
    ro.observe(els.viewportA);
    ro.observe(els.viewportB);
    ro.observe(els.sliderFrame);
    ro.observe(els.overlayFrame);
  }

  // One-tap App Update Checker (uses SW update only; zero user data sent)
  els.checkUpdateBtn.addEventListener('click', checkForUpdates);

  // Suppress iOS Safari native text-selection loupe, Live Text OCR, and long-press callouts over photo stages
  const isInteractiveControl = (e) => Boolean(e.target?.closest?.('button, input, select, textarea, a'));
  suppressIosTouchMagnifier(els.viewportA, (e) => !isInteractiveControl(e));
  suppressIosTouchMagnifier(els.viewportB, (e) => !isInteractiveControl(e));
  suppressIosTouchMagnifier(els.sliderFrame, (e) => !isInteractiveControl(e));
  suppressIosTouchMagnifier(els.overlayFrame, (e) => !isInteractiveControl(e));
  document.addEventListener('selectstart', (e) => {
    if (!e.target?.closest?.('input, textarea, select')) {
      e.preventDefault();
    }
  });

  // Landmark placement handlers
  attachLandmarkPlacementHandler(els.viewportA, els.imgA, 'a');
  attachLandmarkPlacementHandler(els.viewportB, els.imgB, 'b');

  // Pan & Pinch handlers on viewports (Manual mode)
  attachPanZoomHandlers(els.viewportA, () => (state.alignTarget === 'both' ? ['a', 'b'] : ['a']));
  attachPanZoomHandlers(els.viewportB, () => (state.alignTarget === 'both' ? ['a', 'b'] : ['b']));
  attachPanZoomHandlers(els.sliderFrame, () =>
    state.alignTarget === 'both' ? ['a', 'b'] : [state.alignTarget]
  );
  attachPanZoomHandlers(els.overlayFrame, () =>
    state.alignTarget === 'both' ? ['a', 'b'] : [state.alignTarget]
  );

  attachGuideLineDragging();
  attachSliderInteraction();
}

function syncUpdateUI(statusMsg = null) {
  if (els.appVersionLabel) els.appVersionLabel.textContent = APP_VERSION;
  if (!els.checkUpdateBtn || !els.updateStatusText) return;

  if (state.updateAvailable) {
    els.checkUpdateBtn.textContent = 'Reload to Update';
    els.checkUpdateBtn.className = 'btn-primary';
    els.updateStatusText.textContent = 'New version ready — tap to apply (your local photos stay safe).';
  } else {
    els.checkUpdateBtn.textContent = 'Check for Updates';
    els.checkUpdateBtn.className = 'btn-secondary';
    if (statusMsg) {
      els.updateStatusText.textContent = statusMsg;
    } else if (!navigator.onLine) {
      els.updateStatusText.textContent = 'Offline · Connect to the internet to check for updates.';
    } else {
      els.updateStatusText.textContent = 'Offline ready · Your local photos stay safe on update.';
    }
  }
}

function queryServiceWorkerForUpdate(worker) {
  return new Promise((resolve) => {
    if (!worker) {
      resolve(null);
      return;
    }
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), 4000);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve(event.data || null);
    };
    try {
      worker.postMessage({ type: 'CHECK_UPDATE' }, [channel.port2]);
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

async function checkForUpdates() {
  if (state.updateAvailable) {
    window.location.reload();
    return;
  }

  if (!navigator.onLine) {
    syncUpdateUI('Offline — reconnect to check for updates.');
    showToast('Offline — connect to check for updates.');
    return;
  }

  if (!('serviceWorker' in navigator)) {
    syncUpdateUI(`Current version: ${APP_VERSION}`);
    showToast(`Running ${APP_VERSION}.`);
    return;
  }

  els.checkUpdateBtn.disabled = true;
  els.checkUpdateBtn.textContent = 'Checking...';
  els.updateStatusText.textContent = 'Checking GitHub Pages for a newer build...';

  try {
    const reg =
      swRegistration ||
      (await navigator.serviceWorker.getRegistration('./')) ||
      (await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }));
    swRegistration = reg;

    let foundNew = false;
    const onUpdateFound = () => {
      foundNew = true;
      const nw = reg.installing;
      if (nw) {
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' || nw.state === 'activated') {
            state.updateAvailable = true;
            syncUpdateUI();
          }
        });
      }
    };
    reg.addEventListener('updatefound', onUpdateFound, { once: true });

    // 1. Ask active Service Worker directly (bypasses aggressive iOS HTTP caching under strict page CSP)
    const activeWorker = reg.active || navigator.serviceWorker.controller;
    const swReply = await queryServiceWorkerForUpdate(activeWorker);

    // 2. Also run standard SW registration.update() to install any newer sw.js cleanly
    let regUpdateOk = false;
    try {
      await reg.update();
      regUpdateOk = true;
    } catch {
      // Non-fatal if swReply already verified version status
    }

    if (swReply?.hasUpdate || foundNew || reg.installing || reg.waiting || state.updateAvailable) {
      if (reg.installing) {
        await new Promise((resolve) => {
          const nw = reg.installing;
          const timer = setTimeout(resolve, 3000);
          nw.addEventListener('statechange', () => {
            if (nw.state === 'activated' || nw.state === 'installed' || nw.state === 'redundant') {
              clearTimeout(timer);
              resolve();
            }
          });
        });
      }
      state.updateAvailable = true;
      syncUpdateUI();
      showToast('Update ready — reloading Baseline...');
      setTimeout(() => window.location.reload(), 600);
    } else if (swReply?.ok || regUpdateOk) {
      const timeStr = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      syncUpdateUI(`Up to date (${APP_VERSION}) · Checked at ${timeStr}`);
      showToast(`Baseline is up to date (${APP_VERSION}).`);
    } else {
      syncUpdateUI(`Could not check right now (${APP_VERSION}).`);
      showToast('Unable to reach GitHub Pages right now.');
    }
  } catch {
    syncUpdateUI(`Could not check right now (${APP_VERSION}).`);
    showToast('Unable to check for updates while offline.');
  } finally {
    els.checkUpdateBtn.disabled = false;
    if (!state.updateAvailable) {
      els.checkUpdateBtn.textContent = 'Check for Updates';
    }
  }
}

// Service Worker Registration (Offline Airplane Mode support + Update listener)
function registerServiceWorker() {
  syncUpdateUI();
  if (!('serviceWorker' in navigator)) return;

  let hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) {
      state.updateAvailable = true;
      syncUpdateUI();
    }
    hadController = true;
  });

  navigator.serviceWorker
    .register('./sw.js', { scope: './', updateViaCache: 'none' })
    .then((reg) => {
      swRegistration = reg;
      if (reg.active || reg.installing || reg.waiting) {
        state.swReady = true;
        updateNetworkBadge();
      }
      if (reg.waiting && navigator.serviceWorker.controller) {
        state.updateAvailable = true;
        syncUpdateUI();
      }
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            state.updateAvailable = true;
            syncUpdateUI();
          }
        });
      });
    })
    .catch(() => {
      // Non-fatal on file:// or restricted environments
    });
}

// Init
async function init() {
  state.settings = await loadSettings();
  applySettingsUI();

  if (state.settings.storageMode === 'vault') {
    const [photos, comparisons] = await Promise.all([loadAllPhotos(), loadAllComparisons()]);
    state.photos = photos;
    state.comparisons = comparisons;
  }

  wireEvents();
  setSliderPosition(50);
  setOverlayOpacity(50);
  setMode('side');
  renderStage();
  registerServiceWorker();
}

init();
