/**
 * db.js — On-device storage layer (IndexedDB) + Ephemeral RAM mode + Local Backup.
 * Zero network calls. All photo bytes and saved comparisons stay strictly on-device.
 */

const DB_NAME = 'BaselineVault';
const DB_VERSION = 2;
const STORE_PHOTOS = 'photos';
const STORE_SETTINGS = 'settings';
const STORE_COMPARISONS = 'comparisons';

export const DEFAULT_SETTINGS = {
  storageMode: 'vault', // 'vault' | 'ephemeral'
  theme: 'dark',        // 'dark' | 'light'
  weightUnit: 'lbs',    // 'lbs' | 'kg'
  waistUnit: 'in',      // 'in' | 'cm'
  autoBlurOnHide: true,
  compressOnSave: false,
  autoAlignOnPin: false,
  guidesVisible: false,
  guideShoulderY: 26,
  guideWaistY: 56,
  guideCenterX: 50,
};

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
        const photoStore = db.createObjectStore(STORE_PHOTOS, { keyPath: 'id' });
        photoStore.createIndex('takenAt', 'takenAt', { unique: false });
        photoStore.createIndex('fingerprint', 'fingerprint', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_COMPARISONS)) {
        const compStore = db.createObjectStore(STORE_COMPARISONS, { keyPath: 'id' });
        compStore.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

function runTx(storeName, mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let result;
        try {
          result = fn(store, tx);
        } catch (err) {
          reject(err);
          return;
        }
        tx.oncomplete = () => resolve(result?.result !== undefined ? result.result : result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
      })
  );
}

export async function requestPersistentStorage() {
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore unsupported environments
  }
  return false;
}

export async function getStorageInfo() {
  let usage = null;
  let quota = null;
  let persisted = false;
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      usage = typeof est.usage === 'number' ? est.usage : null;
      quota = typeof est.quota === 'number' ? est.quota : null;
    }
    if (navigator.storage?.persisted) {
      persisted = await navigator.storage.persisted();
    }
  } catch {
    // Ignore
  }
  return { usage, quota, persisted };
}

export async function loadSettings() {
  try {
    const rows = await runTx(STORE_SETTINGS, 'readonly', (store) => store.getAll());
    const merged = { ...DEFAULT_SETTINGS };
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (row && row.key in DEFAULT_SETTINGS) {
          merged[row.key] = row.value;
        }
      }
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSetting(key, value) {
  try {
    await runTx(STORE_SETTINGS, 'readwrite', (store) => store.put({ key, value }));
  } catch {
    // Fallback gracefully in restricted contexts
  }
}

export async function loadAllPhotos() {
  try {
    const rows = await runTx(STORE_PHOTOS, 'readonly', (store) => store.getAll());
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export async function savePhotoRecord(record) {
  await runTx(STORE_PHOTOS, 'readwrite', (store) => store.put(record));
}

export async function deletePhotoRecord(id) {
  await runTx(STORE_PHOTOS, 'readwrite', (store) => store.delete(id));
}

export async function clearAllPhotos() {
  await runTx(STORE_PHOTOS, 'readwrite', (store) => store.clear());
}

export async function loadAllComparisons() {
  try {
    const rows = await runTx(STORE_COMPARISONS, 'readonly', (store) => store.getAll());
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export async function saveComparisonRecord(record) {
  await runTx(STORE_COMPARISONS, 'readwrite', (store) => store.put(record));
}

export async function deleteComparisonRecord(id) {
  await runTx(STORE_COMPARISONS, 'readwrite', (store) => store.delete(id));
}

export async function clearAllComparisons() {
  await runTx(STORE_COMPARISONS, 'readwrite', (store) => store.clear());
}

/**
 * Generates a lightweight thumbnail and reads natural dimensions.
 * Optionally downscales oversized photos locally if compressOnSave is enabled.
 */
export function processImageBlob(blob, { compressOnSave = false, maxDim = 2048, thumbDim = 380 } = {}) {
  return new Promise((resolve) => {
    const tempUrl = URL.createObjectURL(blob);
    const img = new Image();

    const finish = (result) => {
      URL.revokeObjectURL(tempUrl);
      resolve(result);
    };

    img.onload = async () => {
      const width = img.naturalWidth || null;
      const height = img.naturalHeight || null;

      let thumbBlob = null;
      let storedBlob = blob;

      try {
        if (width && height) {
          const tScale = Math.min(1, thumbDim / Math.max(width, height));
          const tw = Math.max(1, Math.round(width * tScale));
          const th = Math.max(1, Math.round(height * tScale));
          const tCanvas = document.createElement('canvas');
          tCanvas.width = tw;
          tCanvas.height = th;
          const tCtx = tCanvas.getContext('2d');
          tCtx.drawImage(img, 0, 0, tw, th);
          thumbBlob = await new Promise((r) => tCanvas.toBlob(r, 'image/jpeg', 0.78));

          if (compressOnSave && Math.max(width, height) > maxDim) {
            const cScale = maxDim / Math.max(width, height);
            const cw = Math.max(1, Math.round(width * cScale));
            const ch = Math.max(1, Math.round(height * cScale));
            const cCanvas = document.createElement('canvas');
            cCanvas.width = cw;
            cCanvas.height = ch;
            const cCtx = cCanvas.getContext('2d');
            cCtx.drawImage(img, 0, 0, cw, ch);
            const compressed = await new Promise((r) => cCanvas.toBlob(r, 'image/jpeg', 0.88));
            if (compressed && compressed.size < blob.size) {
              storedBlob = compressed;
            }
          }
        }
      } catch {
        // Keep original blob if canvas export fails
      }

      finish({
        blob: storedBlob,
        thumbBlob,
        width,
        height,
        decodable: true,
      });
    };

    img.onerror = () => {
      finish({
        blob,
        thumbBlob: null,
        width: null,
        height: null,
        decodable: false,
      });
    };

    img.src = tempUrl;
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * Pure local base64 Data URL -> Blob converter (no fetch() calls, preserving connect-src 'none').
 */
function dataUrlToBlob(dataUrl) {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const meta = dataUrl.slice(0, commaIdx);
  const b64 = dataUrl.slice(commaIdx + 1);
  const mimeMatch = meta.match(/data:([^;]+);base64/i);
  const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function buildBackupBlob(photos, settings, comparisons = []) {
  const serializedPhotos = [];
  for (const p of photos) {
    const dataUrl = p.blob ? await blobToDataUrl(p.blob) : null;
    const thumbDataUrl = p.thumbBlob ? await blobToDataUrl(p.thumbBlob) : null;
    serializedPhotos.push({
      id: p.id,
      createdAt: p.createdAt,
      takenAt: p.takenAt,
      dateSource: p.dateSource,
      filename: p.filename,
      fileSize: p.fileSize,
      mimeType: p.mimeType,
      width: p.width,
      height: p.height,
      pose: p.pose,
      weight: p.weight,
      waist: p.waist,
      note: p.note,
      align: p.align,
      landmarks: p.landmarks || null,
      fingerprint: p.fingerprint,
      dataUrl,
      thumbDataUrl,
    });
  }

  const payload = {
    app: 'Baseline',
    version: 2,
    exportedAt: new Date().toISOString(),
    settings,
    photos: serializedPhotos,
    comparisons,
  };

  return new Blob([JSON.stringify(payload)], { type: 'application/json' });
}

export async function parseBackupFile(file) {
  const text = await file.text();
  const data = JSON.parse(text);
  if (!data || data.app !== 'Baseline' || !Array.isArray(data.photos)) {
    throw new Error('Not a valid Baseline backup file.');
  }
  const restoredPhotos = [];
  for (const item of data.photos) {
    if (!item.dataUrl) continue;
    const blob = dataUrlToBlob(item.dataUrl);
    if (!blob) continue;
    const thumbBlob = item.thumbDataUrl ? dataUrlToBlob(item.thumbDataUrl) : null;
    restoredPhotos.push({
      id: item.id || crypto.randomUUID(),
      createdAt: item.createdAt || Date.now(),
      takenAt: item.takenAt || Date.now(),
      dateSource: item.dateSource || 'manual',
      filename: item.filename || 'photo.jpg',
      fileSize: item.fileSize || blob.size,
      mimeType: item.mimeType || blob.type,
      width: item.width || null,
      height: item.height || null,
      pose: item.pose || 'other',
      weight: typeof item.weight === 'number' ? item.weight : null,
      waist: typeof item.waist === 'number' ? item.waist : null,
      note: item.note || '',
      align: item.align || { scale: 1, x: 0, y: 0, rotate: 0 },
      landmarks: item.landmarks || null,
      fingerprint: item.fingerprint || `${item.filename}|${item.fileSize}|${item.takenAt}`,
      blob,
      thumbBlob,
    });
  }
  const restoredComparisons = Array.isArray(data.comparisons) ? data.comparisons : [];
  return {
    settings: data.settings || null,
    photos: restoredPhotos,
    comparisons: restoredComparisons,
  };
}
