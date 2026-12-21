// IndexedDB の土台。データはこの端末の中だけに置く。
const DB_NAME = 'zesei';
const DB_VER = 1;
export const STORES = ['projects', 'drawings', 'items', 'blobs'];

let dbp = null;

export function openDB() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    let req;
    try {
      if (!('indexedDB' in self) || !indexedDB) throw new Error('この環境では IndexedDB が使えません');
      req = indexedDB.open(DB_NAME, DB_VER);
    } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('drawings')) {
        const s = db.createObjectStore('drawings', { keyPath: 'id' });
        s.createIndex('projectId', 'projectId');
      }
      if (!db.objectStoreNames.contains('items')) {
        const s = db.createObjectStore('items', { keyPath: 'id' });
        s.createIndex('projectId', 'projectId');
        s.createIndex('drawingId', 'drawingId');
      }
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'id' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error || new Error('データベースを開けません'));
    req.onblocked = () => reject(new Error('別のタブでこのアプリが開いているため、データベースを開けません'));
  });
  dbp.catch(() => { dbp = null; });
  return dbp;
}

function wrap(req) {
  return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
}

function done(tx) {
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error || new Error('保存が中断されました（容量不足の可能性があります）'));
  });
}

export async function get(store, id) {
  if (id == null) return undefined;
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).get(id));
}

export async function getAll(store) {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).getAll());
}

export async function byIndex(store, index, value) {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).index(index).getAll(value));
}

export async function put(store, obj) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(obj);
  await done(tx);
  return obj;
}

export async function count(store) {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).count());
}

export async function allKeys(store) {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).getAllKeys());
}

// 複数ストアをまとめて書き込む。ops: [{store, put?: obj, del?: id}]
export async function batch(ops) {
  if (!ops.length) return;
  const db = await openDB();
  const names = [...new Set(ops.map(o => o.store))];
  const tx = db.transaction(names, 'readwrite');
  for (const o of ops) {
    const s = tx.objectStore(o.store);
    if (o.put) s.put(o.put); else if (o.del != null) s.delete(o.del);
  }
  await done(tx);
}

export async function putBlob(blob) {
  const id = uid();
  await put('blobs', { id, blob });
  return id;
}

export async function getBlob(id) {
  const r = await get('blobs', id);
  return r ? r.blob : null;
}

export function uid() {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
}

// 項目・図面が参照している blob の id 一覧
export function itemBlobIds(it) {
  const r = [];
  for (const k of ['before', 'after']) if (it && it[k]) { if (it[k].a) r.push(it[k].a); if (it[k].t) r.push(it[k].t); }
  return r;
}
export function drawingBlobIds(d) {
  return (d && d.pages ? d.pages.map(p => p.a) : []).filter(Boolean);
}

let persistAsked = false;
export async function askPersist() {
  if (persistAsked) return;
  persistAsked = true;
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (!(await navigator.storage.persisted())) await navigator.storage.persist();
    }
  } catch (e) { /* 失敗しても動作は続ける */ }
}
