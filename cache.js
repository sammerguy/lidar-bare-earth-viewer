// IndexedDB Cache for Triangulated Bare-Earth TIN DEMs.
// Stores world-origin-independent DEM grids keyed by (filename, fileSize, demResMode)
// so reloading previously triangulated .las tiles skips the 3-5s Delaunay build!

const DB_NAME = "lidar-tin-dem-cache-v1";
const STORE_NAME = "dems";
const MAX_CACHED_ENTRIES = 16; // Auto-evict oldest beyond 16 tiles (~400 MB max)

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "key" });
        store.createIndex("savedAt", "savedAt", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function makeDemCacheKey(name, size, demResMode) {
  return `${name}|${size || 0}|${demResMode || "ultra"}|tin1`;
}

export async function getCachedDem(key) {
  try {
    const db = await openDb();
    if (!db) return null;
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function putCachedDem(entry) {
  try {
    const db = await openDb();
    if (!db) return;
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put({ ...entry, savedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    // Prune oldest if over limit
    await pruneOldEntries(db);
  } catch {
    // Non-fatal (e.g., storage quota exceeded)
  }
}

async function pruneOldEntries(db) {
  try {
    const all = await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });
    if (all.length <= MAX_CACHED_ENTRIES) return;
    all.sort((a, b) => (a.savedAt || 0) - (b.savedAt || 0));
    const toDelete = all.slice(0, all.length - MAX_CACHED_ENTRIES);
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const item of toDelete) store.delete(item.key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function getDemCacheStats() {
  try {
    const db = await openDb();
    if (!db) return { count: 0, bytes: 0 };
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const items = req.result || [];
        let bytes = 0;
        for (const it of items) {
          if (it.buffer) bytes += it.buffer.byteLength;
        }
        resolve({ count: items.length, bytes });
      };
      req.onerror = () => resolve({ count: 0, bytes: 0 });
    });
  } catch {
    return { count: 0, bytes: 0 };
  }
}

export async function clearDemCache() {
  try {
    const db = await openDb();
    if (!db) return;
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}
