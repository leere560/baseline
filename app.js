/**
 * app.js — Baseline UI controller, comparison stages, touch/pointer gestures,
 * alignment engine, timeline grouping, and privacy shield.
 * Zero network calls.
 */

import { extractPhotoMetadata } from './exif.js';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSetting,
  loadAllPhotos,
  savePhotoRecord,
  deletePhotoRecord,
  clearAllPhotos,
  processImageBlob,
  requestPersistentStorage,
  getStorageInfo,
  buildBackupBlob,
  parseBackupFile,
} from './db.js';

const MS_DAY = 86400000;

const state = {
  photos: [],
  settings: { ...DEFAULT_SETTINGS },
  mode: 'side', // 'side' | 'slider' | 'overlay' | 'strip'
  poseFilter: 'all', // 'all' | 'front' | 'side' | 'back'
  slotAId: null,
  slotBId: null,
  activePickerSlot: 'b', // which slot filmstrip taps assign ('a' | 'b')
  activePreset: null,
  alignOpen: false,
  alignTarget: 'a', // 'a' | 'b' | 'both'
  sliderPos: 50,
  sliderHorizontal: false,
  overlayOpacity: 50,
  blinkTimer: null,
  blinkState: true,
  stripCadence: 'monthly', // 'monthly' | 'weekly' | 'all'
  stripCols: 4,
  libraryGroupBy: 'month', // 'month' | 'week' | 'flat'
  librarySelectMode: false,
  selectedIds: new Set(),
  editingPhotoId: null,
  editPose: 'other',
  privacyBlurred: false,
  clearConfirmTimer: null,
  clearConfirmArmed: false,
  swReady: false,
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
  overlayRange: $('overlay-range'),
  overlayPct: $('overlay-pct'),
  peekBeforeBtn: $('peek-before-btn'),
  blinkToggleBtn: $('blink-toggle-btn'),

  stripCadenceGroup: $('strip-cadence-group'),
  stripColsGroup: $('strip-cols-group'),
  stripSummary: $('strip-summary'),
  stripGrid: $('strip-grid'),

  alignDock: $('align-dock'),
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
  drawerAddBtn: $('drawer-add-btn'),
  drawerCloseBtn: $('drawer-close-btn'),
  libraryGroupBy: $('library-group-by'),
  librarySelectBtn: $('library-select-btn'),
  libraryBatchBar: $('library-batch-bar'),
  batchCount: $('batch-count'),
  batchDeleteBtn: $('batch-delete-btn'),
  libraryContent: $('library-content'),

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
  installTip: $('install-tip'),
  clearVaultBtn: $('clear-vault-btn'),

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
  if (absDays < 60) return `+${Math.round(absDays / 7)} wk${Math.round(absDays / 7) === 1 ? '' : 's'}`;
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

// Toast notifications
function showToast(message) {
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  els.toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 200ms ease';
    setTimeout(() => toast.remove(), 220);
  }, 3000);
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

// Alignment Transforms
function getAlign(photo) {
  return photo?.align || { scale: 1, x: 0, y: 0, rotate: 0 };
}

function transformCss(align) {
  const a = align || { scale: 1, x: 0, y: 0, rotate: 0 };
  return `translate(${a.x.toFixed(2)}%, ${a.y.toFixed(2)}%) scale(${a.scale.toFixed(3)}) rotate(${a.rotate.toFixed(1)}deg)`;
}

const alignSaveTimers = new Map();
function persistPhotoDebounced(photo) {
  if (!photo || state.settings.storageMode !== 'vault') return;
  clearTimeout(alignSaveTimers.get(photo.id));
  alignSaveTimers.set(
    photo.id,
    setTimeout(() => {
      savePhotoRecord(photo).catch(() => {});
    }, 300)
  );
}

function applyPhotoTransforms() {
  const photoA = getPhotoById(state.slotAId);
  const photoB = getPhotoById(state.slotBId);
  const tA = transformCss(getAlign(photoA));
  const tB = transformCss(getAlign(photoB));

  els.imgA.style.transform = tA;
  els.imgB.style.transform = tB;
  els.sliderImgA.style.transform = tA;
  els.sliderImgB.style.transform = tB;
  els.overlayImgA.style.transform = tA;
  els.overlayImgB.style.transform = tB;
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

// Reference Guides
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

// Theme & Settings Application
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
  const totalPhotoBytes = state.photos.reduce((acc, p) => acc + (p.blob?.size || 0), 0);
  if (state.settings.storageMode === 'ephemeral') {
    els.storageMeter.textContent = `Session memory only · ${count} photo${count === 1 ? '' : 's'} (${formatBytes(totalPhotoBytes)}) · Nothing saved on disk`;
    return;
  }
  const info = await getStorageInfo();
  const usedStr = info.usage !== null ? formatBytes(info.usage) : formatBytes(totalPhotoBytes);
  const persistNote = info.persisted ? ' · Persistent' : '';
  els.storageMeter.textContent = `${usedStr} on this device · ${count} photo${count === 1 ? '' : 's'}${persistNote}`;
}

function applySettingsUI() {
  applyTheme();
  applyPrivacyStatusPill();
  applyGuides();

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

// Comparison Modes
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
  els.alignToggleBtn.hidden = mode === 'strip';
  els.guidesToggleBtn.hidden = mode === 'strip';

  if (mode === 'strip') {
    state.alignOpen = false;
    els.alignDock.hidden = true;
    els.alignToggleBtn.classList.remove('active');
    renderStrip();
  } else {
    els.alignDock.hidden = !state.alignOpen;
    applyPhotoTransforms();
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
  };
  if (imgEl.src !== fullUrl) {
    imgEl.src = fullUrl;
  }
}

function renderStage() {
  const hasPhotos = state.photos.length > 0;
  els.emptyState.hidden = hasPhotos;
  els.studioView.hidden = !hasPhotos;
  els.desktopModeNav.hidden = !hasPhotos;
  els.mobileModeBar.classList.toggle('visible', hasPhotos);
  els.libraryCount.hidden = !hasPhotos;
  els.libraryCount.textContent = String(state.photos.length);

  if (!hasPhotos) return;

  renderPoseFilters();
  ensureValidSlots();

  const list = getFilteredPhotos();
  const photoA = getPhotoById(state.slotAId);
  const photoB = getPhotoById(state.slotBId);

  const idxA = photoA ? list.findIndex((p) => p.id === photoA.id) : -1;
  const idxB = photoB ? list.findIndex((p) => p.id === photoB.id) : -1;

  // Bind all stage images
  bindImageElement(els.imgA, els.fallbackA, photoA);
  bindImageElement(els.imgB, els.fallbackB, photoB);
  bindImageElement(els.sliderImgA, null, photoA);
  bindImageElement(els.sliderImgB, null, photoB);
  bindImageElement(els.overlayImgA, null, photoA);
  bindImageElement(els.overlayImgB, null, photoB);

  applyPhotoTransforms();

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
  if (photoA && photoB) {
    els.deltaDays.textContent = formatElapsed(photoB.takenAt - photoA.takenAt);
    if (typeof photoA.weight === 'number' && typeof photoB.weight === 'number') {
      const diff = photoB.weight - photoA.weight;
      const sign = diff > 0 ? '+' : '';
      els.deltaWeight.textContent = `${sign}${diff.toFixed(1)} ${wUnit}`;
      els.deltaWeight.classList.toggle('positive', diff > 0);
      els.deltaWeight.hidden = false;
    } else {
      els.deltaWeight.hidden = true;
    }
  } else {
    els.deltaDays.textContent = '—';
    els.deltaWeight.hidden = true;
  }

  // Active slot highlight
  els.paneA.classList.toggle('selected-slot', state.activePickerSlot === 'a');
  els.paneB.classList.toggle('selected-slot', state.activePickerSlot === 'b');
  els.paneA.classList.toggle('align-active', state.alignOpen);
  els.paneB.classList.toggle('align-active', state.alignOpen);

  // Preset highlights
  $$('[data-preset]', els.presetBar).forEach((btn) =>
    btn.classList.toggle('active', btn.dataset.preset === state.activePreset)
  );

  syncAlignControls();
  renderFilmstrip(list);
  if (state.mode === 'strip') renderStrip();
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
    if (idx === 0) return group[0]; // Earliest milestone anchors Day 1
    if (idx === keys.length - 1) return group[group.length - 1]; // Latest anchors Today
    return group[Math.floor(group.length / 2)];
  });
}

function renderStrip() {
  const list = getFilteredPhotos();
  const milestones = pickStripMilestones(list);

  // Responsive column cap on mobile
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
  // Anchor B on current B (or latest if B is currently the very first photo)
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
    // Prefer photos taken before anchorB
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

// Photo Import Pipeline (100% Local)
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
    // Auto-select earliest vs latest on first import, or advance B to latest newly imported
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
  if (!els.libraryDrawer.hidden) renderLibrary();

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

// Library Drawer
function openLibrary() {
  closeModals(false);
  els.backdrop.hidden = false;
  els.libraryDrawer.hidden = false;
  renderLibrary();
}

function closeLibrary() {
  els.libraryDrawer.hidden = true;
  state.librarySelectMode = false;
  state.selectedIds.clear();
  els.libraryBatchBar.hidden = true;
  els.librarySelectBtn.textContent = 'Select';
  if (els.photoModal.hidden && els.settingsModal.hidden) {
    els.backdrop.hidden = true;
  }
}

function renderLibrary() {
  const all = getSortedAll().reverse(); // Newest first in library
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

// Photo Details / Edit Modal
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
  els.editSubmeta.textContent = `${sourceMap[photo.dateSource] || 'Local file'} · ${formatBytes(photo.fileSize)}${dimText}`;

  els.editDate.value = toDatetimeLocalValue(photo.takenAt);
  els.editWeight.value = typeof photo.weight === 'number' ? String(photo.weight) : '';
  els.editWaist.value = typeof photo.waist === 'number' ? String(photo.waist) : '';
  els.editNote.value = photo.note || '';

  $$('[data-edit-pose]', els.editPoseGroup).forEach((b) =>
    b.classList.toggle('active', b.dataset.editPose === state.editPose)
  );

  els.settingsModal.hidden = true;
  els.backdrop.hidden = false;
  els.photoModal.hidden = false;
}

function closeModals(closeDrawerToo = true) {
  els.photoModal.hidden = true;
  els.settingsModal.hidden = true;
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
  els.libraryDrawer.hidden = true;
  els.backdrop.hidden = false;
  els.settingsModal.hidden = false;
  updateNetworkBadge();
  applySettingsUI();
  await refreshStorageMeter();
}

function resetClearConfirm() {
  state.clearConfirmArmed = false;
  clearTimeout(state.clearConfirmTimer);
  els.clearVaultBtn.textContent = 'Clear All On-Device Photos';
}

// Pointer Gestures: Pan & Pinch-to-Zoom on Stage Viewports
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

  function applyDelta(dxPct, dyPct, scaleFactor) {
    if (!startAligns) return;
    for (const [slot, base] of Object.entries(startAligns)) {
      const photo = getPhotoById(slot === 'a' ? state.slotAId : state.slotBId);
      if (!photo) continue;
      const nextScale = Math.max(0.5, Math.min(3.0, base.scale * scaleFactor));
      const nextX = Math.max(-100, Math.min(100, base.x + dxPct));
      const nextY = Math.max(-100, Math.min(100, base.y + dyPct));
      photo.align = { ...base, scale: nextScale, x: nextX, y: nextY };
      persistPhotoDebounced(photo);
    }
    applyPhotoTransforms();
    syncAlignControls();
  }

  containerEl.addEventListener('pointerdown', (e) => {
    if (!state.alignOpen) return;
    if (e.target.closest('button, input, .guide-line-h, .slider-divider, .overlay-dock')) return;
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
      const dxPct = ((pts[0].x - startPoints.x) / rect.width) * 100;
      const dyPct = ((pts[0].y - startPoints.y) / rect.height) * 100;
      applyDelta(dxPct, dyPct, 1);
    } else if (pts.length >= 2 && startPoints.mode === 'pinch') {
      const cx = (pts[0].x + pts[1].x) / 2;
      const cy = (pts[0].y + pts[1].y) / 2;
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const dxPct = ((cx - startPoints.x) / rect.width) * 100;
      const dyPct = ((cy - startPoints.y) / rect.height) * 100;
      applyDelta(dxPct, dyPct, dist / startPoints.dist);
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

  // Scroll wheel / trackpad zoom when Align mode is active
  containerEl.addEventListener(
    'wheel',
    (e) => {
      if (!state.alignOpen) return;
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
    // If Align mode is active, only drag divider when grabbing the divider handle itself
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

// Event Wiring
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

  // Pose filters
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
    if (state.alignOpen && state.alignTarget !== 'both') {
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
    if (state.alignOpen && state.alignTarget !== 'both') {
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

  // Align Dock
  els.alignToggleBtn.addEventListener('click', () => {
    state.alignOpen = !state.alignOpen;
    els.alignDock.hidden = !state.alignOpen;
    els.alignToggleBtn.classList.toggle('active', state.alignOpen);
    els.paneA.classList.toggle('align-active', state.alignOpen);
    els.paneB.classList.toggle('align-active', state.alignOpen);
    syncAlignControls();
  });

  els.alignDoneBtn.addEventListener('click', () => {
    state.alignOpen = false;
    els.alignDock.hidden = true;
    els.alignToggleBtn.classList.remove('active');
    els.paneA.classList.remove('align-active');
    els.paneB.classList.remove('align-active');
  });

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

  // Library Drawer
  els.libraryBtn.addEventListener('click', openLibrary);
  els.drawerCloseBtn.addEventListener('click', closeLibrary);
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
    renderLibrary();
    renderStage();
    showToast(`Deleted ${ids.length} photo${ids.length === 1 ? '' : 's'}.`);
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
    if (!els.libraryDrawer.hidden) renderLibrary();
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
    if (!els.libraryDrawer.hidden) renderLibrary();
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
        // Persist any photos currently held in memory
        for (const photo of state.photos) {
          await savePhotoRecord(photo);
        }
        requestPersistentStorage();
        showToast('Switched to On-Device Vault. Photos saved locally.');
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

  // Export & Import Local Backup
  els.exportBackupBtn.addEventListener('click', async () => {
    if (state.photos.length === 0) {
      showToast('No photos to back up yet.');
      return;
    }
    els.exportBackupBtn.disabled = true;
    els.exportBackupBtn.textContent = 'Building Backup...';
    try {
      const blob = await buildBackupBlob(state.photos, state.settings);
      const stamp = new Date().toISOString().slice(0, 10);
      const filename = `baseline-backup-${stamp}.json`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      showToast(`Exported ${state.photos.length} photo${state.photos.length === 1 ? '' : 's'} locally.`);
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
      const { photos, settings } = await parseBackupFile(file);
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
      showToast(`Restored ${restored} photo${restored === 1 ? '' : 's'} from local backup.`);
    } catch (err) {
      showToast(err.message || 'Invalid backup file.');
    }
  });

  // Two-step Clear Local Vault
  els.clearVaultBtn.addEventListener('click', async () => {
    if (!state.clearConfirmArmed) {
      state.clearConfirmArmed = true;
      els.clearVaultBtn.textContent = 'Tap again to permanently clear local photos';
      state.clearConfirmTimer = setTimeout(resetClearConfirm, 5000);
      return;
    }
    resetClearConfirm();
    await clearAllPhotos();
    revokeAllUrls();
    state.photos = [];
    state.slotAId = null;
    state.slotBId = null;
    state.poseFilter = 'all';
    setPrivacyBlur(false);
    closeModals(true);
    renderStage();
    showToast('All on-device photos cleared.');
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
    } else if (key === 'a') {
      if (state.mode !== 'strip') els.alignToggleBtn.click();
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
  });

  // Pan & Pinch handlers on viewports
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

// Service Worker Registration (Offline Airplane Mode support)
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker
    .register('./sw.js', { scope: './' })
    .then((reg) => {
      if (reg.active || reg.installing || reg.waiting) {
        state.swReady = true;
        updateNetworkBadge();
      }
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
    state.photos = await loadAllPhotos();
  }

  wireEvents();
  setSliderPosition(50);
  setOverlayOpacity(50);
  setMode('side');
  renderStage();
  registerServiceWorker();
}

init();
