import { ExportFormat, FilmRecipe, PhotoExifMeta } from '../types/film';

const DB_NAME = 'junecam_film_roll_db';
const DB_VERSION = 1;
const STORE_NAME = 'shots';

export interface StoredShotRecord {
  id: string;
  createdAt: number;
  name: string;
  sourceName: string;
  sourceWidth: number;
  sourceHeight: number;
  sourceMime: string;
  sourceBlob: Blob;
  outputWidth: number;
  outputHeight: number;
  exportFormat: ExportFormat;
  outputBytes: number;
  outputBlob: Blob;
  thumbBlob: Blob;
  recipe: FilmRecipe;
  exifDateIso: string | null;
  cameraModel?: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open IndexedDB'));
    };
  });
  return dbPromise;
}

export async function saveShotToDb(record: StoredShotRecord): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save shot'));
  });
}

export async function loadAllShotsFromDb(): Promise<StoredShotRecord[]> {
  try {
    const db = await openDb();
    return await new Promise<StoredShotRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result as StoredShotRecord[]) || [];
        rows.sort((a, b) => b.createdAt - a.createdAt);
        resolve(rows);
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to read shots'));
    });
  } catch (err) {
    console.warn('IndexedDB load skipped:', err);
    return [];
  }
}

export async function deleteShotFromDb(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete shot'));
    });
  } catch (err) {
    console.warn('IndexedDB delete error:', err);
  }
}

export async function clearAllShotsFromDb(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to clear shots'));
    });
  } catch (err) {
    console.warn('IndexedDB clear error:', err);
  }
}

export function buildExifMetaStub(dateIso: string | null, cameraModel?: string): PhotoExifMeta {
  return {
    rawExifSegment: null,
    dateTimeOriginal: dateIso ? new Date(dateIso) : null,
    cameraModel,
  };
}
