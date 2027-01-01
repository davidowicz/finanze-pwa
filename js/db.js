// Archivio locale in IndexedDB. La copia comune a tutti i dispositivi sta su Google Drive (vedi sync.js).
const DB_NAME = 'finanze';
const DB_VERSION = 1;
let dbPromise;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('tx')) db.createObjectStore('tx', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('rules')) db.createObjectStore('rules', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('phases')) db.createObjectStore('phases', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

// Chi vuole sapere quando i dati cambiano: riceve il nome dell'archivio o, per meta, la chiave.
let listener = () => {};
export const onChange = (fn) => { listener = fn; };

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transazione annullata'));
  });
}

export async function getAll(store) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction(store).objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putMany(store, items) {
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  for (const it of items) os.put(it);
  await done(tx);
  if (items.length) listener(store);
}

export async function remove(store, id) {
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(id);
  await done(tx);
  listener(store);
}

export async function clear(store) {
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).clear();
  return done(tx);
}

export async function getMeta(key, fallback = null) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction('meta').objectStore('meta').get(key);
    req.onsuccess = () => resolve(req.result ?? fallback);
    req.onerror = () => reject(req.error);
  });
}

export async function setMeta(key, value) {
  const db = await open();
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put(value, key);
  await done(tx);
  listener(key);
}

// Legge tutto, calcola e scrive in un colpo solo: una modifica fatta nel frattempo aspetta e non va persa.
// fn riceve { tx, rules, phases, meta } e restituisce { tx, rules, phases, meta } da salvare (o null): gli elenchi
// sostituiscono quelli presenti, in meta si scrivono solo le chiavi indicate.
export async function atomic(keys, fn) {
  const db = await open(), stores = ['tx', 'rules', 'phases'];
  const tx = db.transaction([...stores, 'meta'], 'readwrite'), snap = { meta: {} };
  let left = stores.length + keys.length, error;
  const ready = () => {
    if (--left) return;
    try {
      const next = fn(snap);
      if (!next) return;
      for (const s of stores) if (next[s]) {
        const os = tx.objectStore(s), ids = new Set(next[s].map((x) => x.id));
        for (const x of snap[s]) if (!ids.has(x.id)) os.delete(x.id);
        for (const x of next[s]) os.put(x);
      }
      for (const [k, v] of Object.entries(next.meta || {})) tx.objectStore('meta').put(v, k);
    } catch (e) { error = e; tx.abort(); }
  };
  for (const s of stores) tx.objectStore(s).getAll().onsuccess = (e) => { snap[s] = e.target.result; ready(); };
  for (const k of keys) tx.objectStore('meta').get(k).onsuccess = (e) => { snap.meta[k] = e.target.result; ready(); };
  try { await done(tx); } catch (e) { throw error || e; }
}

// Chiede al browser di non cancellare i dati quando lo spazio scarseggia.
export async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch { /* non supportato */ }
  return false;
}
