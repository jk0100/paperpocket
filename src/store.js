// Keeps the current scan in IndexedDB so nothing is lost if the app closes.

const DB_NAME = 'paperpocket';
const VERSION = 1;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('pages')) db.createObjectStore('pages', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function run(storeName, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const result = fn(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function listPages() {
  const pages = await run('pages', 'readonly', (s) => s.getAll());
  return (pages || []).sort((a, b) => a.order - b.order);
}

export function putPage(page) {
  return run('pages', 'readwrite', (s) => s.put(page));
}

export function deletePage(id) {
  return run('pages', 'readwrite', (s) => s.delete(id));
}

export function clearPages() {
  return run('pages', 'readwrite', (s) => s.clear());
}

export function getMeta(key) {
  return run('meta', 'readonly', (s) => s.get(key));
}

export function setMeta(key, value) {
  return run('meta', 'readwrite', (s) => s.put(value, key));
}
