import type {GardenState, SyncMutation} from '../types/garden';
import {
  EMPTY_DELETED_MAP,
  mergeGardenStates,
  stripDummyRecords,
  type DeletedCollectionKey,
  type DeletedRecordMap,
} from './stateMerge';

const DB_NAME = 'irma_kebun_offline_v1';
const DB_VERSION = 2;
const STATE_STORE = 'app_state';
const QUEUE_STORE = 'sync_queue';
const AUTH_STORE = 'auth_store';
const STATE_KEY = 'current';
const LS_STATE_KEY = 'irma_kebun_state_fallback';
const LS_QUEUE_KEY = 'irma_kebun_queue_fallback';
const LS_DELETED_KEY = 'irma_kebun_deleted_ids_v1';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STATE_STORE)) {
        db.createObjectStore(STATE_STORE);
      }
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE, {keyPath: 'id'});
      }
      if (!db.objectStoreNames.contains(AUTH_STORE)) {
        db.createObjectStore(AUTH_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function readAuthStoreRecord<T>(key: string): Promise<T | null> {
  try {
    const db = await openDatabase();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(AUTH_STORE, 'readonly');
      const req = tx.objectStore(AUTH_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function writeAuthStoreRecord(key: string, value: unknown): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(AUTH_STORE, 'readwrite');
      tx.objectStore(AUTH_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore IndexedDB errors; localStorage mirror still handles persistence
  }
}

export type DeletedIdKey = DeletedCollectionKey | 'plants';

export function readDeletedIds(): DeletedRecordMap {
  try {
    if (typeof localStorage === 'undefined') return {...EMPTY_DELETED_MAP};
    const raw = localStorage.getItem(LS_DELETED_KEY);
    if (!raw) return {...EMPTY_DELETED_MAP};
    const parsed = JSON.parse(raw) as Partial<DeletedRecordMap>;
    return {
      plants: Array.isArray(parsed.plants) ? parsed.plants : [],
      journals: Array.isArray(parsed.journals) ? parsed.journals : [],
      harvests: Array.isArray(parsed.harvests) ? parsed.harvests : [],
      finances: Array.isArray(parsed.finances) ? parsed.finances : [],
      photos: Array.isArray(parsed.photos) ? parsed.photos : [],
      weeklyReports: Array.isArray(parsed.weeklyReports) ? parsed.weeklyReports : [],
    };
  } catch {
    return {...EMPTY_DELETED_MAP};
  }
}

export function markIdDeleted(collection: DeletedIdKey, id: string): DeletedRecordMap {
  const current = readDeletedIds();
  if (!id) return current;
  const existingList = current[collection] ?? [];
  if (!existingList.includes(id)) {
    // Keep up to 500 recent tombstones per collection to stay compact
    current[collection] = [...existingList, id].slice(-500);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LS_DELETED_KEY, JSON.stringify(current));
      }
    } catch {
      // ignore storage quota errors
    }
  }
  return current;
}

function readLocalStorageStateBackup(): GardenState | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LS_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GardenState;
    return parsed && Array.isArray(parsed.plants) ? parsed : null;
  } catch {
    return null;
  }
}

function writeLocalStorageStateBackup(state: GardenState): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LS_STATE_KEY, JSON.stringify(state));
  } catch {
    // If large base64 photos exceed 5MB localStorage quota, store compact backup
    // keeping all journals, harvests, finances, reports, plants, and photo metadata intact.
    try {
      const compact: GardenState = {
        ...state,
        photos: state.photos.map((p) => ({
          ...p,
          imageUrl:
            p.imageUrl.startsWith('data:') && p.imageUrl.length > 40_000
              ? '/src/assets/images/hero_garden_irma_1796099022338.jpg'
              : p.imageUrl,
        })),
      };
      localStorage.setItem(LS_STATE_KEY, JSON.stringify(compact));
    } catch {
      // ignore if storage is completely full
    }
  }
}

export async function readOfflineState(): Promise<GardenState | null> {
  const deleted = readDeletedIds();
  const lsBackup = readLocalStorageStateBackup();

  let idbState: GardenState | null = null;
  try {
    const db = await openDatabase();
    idbState = await new Promise((resolve, reject) => {
      const tx = db.transaction(STATE_STORE, 'readonly');
      const store = tx.objectStore(STATE_STORE);
      const req = store.get(STATE_KEY);
      req.onsuccess = () => resolve((req.result as GardenState) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    idbState = null;
  }

  if (idbState && lsBackup) {
    return mergeGardenStates(idbState, lsBackup, deleted);
  }
  if (idbState) {
    return stripDummyRecords(idbState, deleted);
  }
  if (lsBackup) {
    return stripDummyRecords(lsBackup, deleted);
  }
  return null;
}

export async function writeOfflineState(state: GardenState): Promise<void> {
  const cleaned = stripDummyRecords(state, readDeletedIds());
  writeLocalStorageStateBackup(cleaned);
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STATE_STORE, 'readwrite');
      tx.objectStore(STATE_STORE).put(cleaned, STATE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // localStorage backup already saved above
  }
}

export async function readSyncQueue(): Promise<SyncMutation[]> {
  try {
    const db = await openDatabase();
    const idbItems = await new Promise<SyncMutation[]>((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readonly');
      const req = tx.objectStore(QUEUE_STORE).getAll();
      req.onsuccess = () => {
        const items = (req.result as SyncMutation[]) ?? [];
        items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
    if (idbItems.length > 0) return idbItems;
  } catch {
    // fallback to localStorage
  }

  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(LS_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as SyncMutation[]) : [];
  } catch {
    return [];
  }
}

export async function enqueueSyncMutation(mutation: SyncMutation): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readwrite');
      tx.objectStore(QUEUE_STORE).put(mutation);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore and mirror to localStorage
  }

  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(LS_QUEUE_KEY);
      const existing = raw ? (JSON.parse(raw) as SyncMutation[]) : [];
      if (!existing.some((m) => m.id === mutation.id)) {
        existing.push(mutation);
      }
      localStorage.setItem(LS_QUEUE_KEY, JSON.stringify(existing));
    }
  } catch {
    // ignore
  }
}

export async function clearSyncQueue(): Promise<void> {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LS_QUEUE_KEY);
    }
  } catch {
    // ignore
  }

  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readwrite');
      tx.objectStore(QUEUE_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // already cleared from localStorage
  }
}

export function compressImageFile(file: File, maxDim = 820, quality = 0.74): Promise<string> {
  const MAX_DATA_URL_LENGTH = 180_000;
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let {width, height} = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result).slice(0, MAX_DATA_URL_LENGTH));
          return;
        }

        let currentWidth = width;
        let currentHeight = height;
        let currentQuality = quality;
        let dataUrl = '';

        for (let attempt = 0; attempt < 5; attempt++) {
          canvas.width = currentWidth;
          canvas.height = currentHeight;
          ctx.clearRect(0, 0, currentWidth, currentHeight);
          ctx.drawImage(img, 0, 0, currentWidth, currentHeight);
          dataUrl = canvas.toDataURL('image/jpeg', currentQuality);
          if (dataUrl.length <= MAX_DATA_URL_LENGTH) {
            break;
          }
          currentQuality = Math.max(0.4, currentQuality - 0.12);
          currentWidth = Math.max(320, Math.round(currentWidth * 0.8));
          currentHeight = Math.max(320, Math.round(currentHeight * 0.8));
        }

        resolve(dataUrl);
      };
      img.onerror = () => reject(new Error('Gagal memproses gambar'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Gagal membaca berkas gambar'));
    reader.readAsDataURL(file);
  });
}
