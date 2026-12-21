// Tiny promise wrapper around IndexedDB.
const DB_NAME = 'anki-gate';
const DB_VERSION = 1;

let dbPromise = null;

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      const decks = db.createObjectStore('decks', { keyPath: 'id' });
      decks.createIndex('name', 'name');
      const cards = db.createObjectStore('cards', { keyPath: 'id' });
      cards.createIndex('deckId', 'deckId');
      cards.createIndex('groupKey', 'groupKey');
      cards.createIndex('starred', 'starred');
      cards.createIndex('due', 'due');
      db.createObjectStore('notetypes', { keyPath: 'id' });
      db.createObjectStore('media', { keyPath: 'id' });
      const log = db.createObjectStore('reviews', { keyPath: 'id', autoIncrement: true });
      log.createIndex('ts', 'ts');
      db.createObjectStore('kv');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbPromise;
}

export async function tx(stores, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result;
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('transaction aborted'));
    const s = Array.isArray(stores) ? Object.fromEntries(stores.map((n) => [n, t.objectStore(n)])) : t.objectStore(stores);
    Promise.resolve(fn(s, t)).then((v) => {
      result = v;
    }, reject);
  });
}

export const get = (store, key) => tx(store, 'readonly', (s) => req(s.get(key)));
export const getAll = (store) => tx(store, 'readonly', (s) => req(s.getAll()));
export const put = (store, value, key) => tx(store, 'readwrite', (s) => req(key === undefined ? s.put(value) : s.put(value, key)));
export const del = (store, key) => tx(store, 'readwrite', (s) => req(s.delete(key)));
export const getAllByIndex = (store, index, value) => tx(store, 'readonly', (s) => req(s.index(index).getAll(value)));

export async function putMany(store, values) {
  return tx(store, 'readwrite', (s) => {
    for (const v of values) s.put(v);
  });
}

export async function kvGet(key, fallback) {
  const v = await get('kv', key);
  return v === undefined ? fallback : v;
}
export const kvSet = (key, value) => put('kv', value, key);

/** Delete a deck plus its cards, notetypes and media. */
export async function deleteDeck(deckId) {
  await tx(['decks', 'cards', 'notetypes', 'media'], 'readwrite', (s) => {
    s.decks.delete(deckId);
    const range = IDBKeyRange.bound(`${deckId}:`, `${deckId}:\uffff`);
    s.cards.delete(range);
    s.notetypes.delete(range);
    s.media.delete(IDBKeyRange.bound(`${deckId}/`, `${deckId}/\uffff`));
  });
}

/** Ask the browser not to evict our data (Safari can clear unused site data). */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {}
  return false;
}
