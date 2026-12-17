// Tiny IndexedDB wrapper. All app data lives on this device.
const DB_NAME = 'quotemaker';
const DB_VERSION = 1;
export const STORES = ['settings', 'products', 'customers', 'quotes'];

let dbPromise;
function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        d.createObjectStore('settings', { keyPath: 'key' });
        d.createObjectStore('products', { keyPath: 'id' });
        d.createObjectStore('customers', { keyPath: 'id' });
        const q = d.createObjectStore('quotes', { keyPath: 'id' });
        q.createIndex('quoteNo', 'quoteNo');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function run(store, mode, fn) {
  const d = await open();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    const r = fn(s);
    if (r && 'onsuccess' in r) r.onsuccess = () => { result = r.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const getAll = (store) => run(store, 'readonly', (s) => s.getAll());
export const get = (store, key) => run(store, 'readonly', (s) => s.get(key));
export const put = (store, value) => run(store, 'readwrite', (s) => s.put(value));
export const del = (store, key) => run(store, 'readwrite', (s) => s.delete(key));
export const clear = (store) => run(store, 'readwrite', (s) => s.clear());
export const putMany = (store, values) =>
  run(store, 'readwrite', (s) => { for (const v of values) s.put(v); });

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

// Ask the browser not to evict our data (important on iPhone).
export async function persist() {
  try {
    if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
  } catch { /* ignore */ }
}

export const DEFAULT_SETTINGS = {
  key: 'main',
  apiKey: '',
  model: 'claude-haiku-5-5',
  businessName: 'Miracles',
  businessPhone: '',
  businessEmail: '',
  businessAddress: '',
  gstin: '',
  quotePrefix: 'Q',
  nextNumber: 1,
  taxPercent: 0,
  validityDays: 15,
  terms: 'Prices valid for 15 days. Taxes extra unless mentioned.',
  speechLang: 'en-IN',
};

export async function getSettings() {
  const s = await get('settings', 'main');
  return { ...DEFAULT_SETTINGS, ...(s || {}) };
}
export const saveSettings = (s) => put('settings', { ...s, key: 'main' });
