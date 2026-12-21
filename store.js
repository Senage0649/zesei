// アプリの状態とデータ操作
import * as db from './db.js';
import { resizeToJpeg, loadImage } from './util.js';

export const KIND = {
  s: { name: '指摘', before: '是正前', after: '是正後', open: '未是正', closed: '是正済', unit: '指摘' },
  u: { name: '更新工事', before: '更新前', after: '更新後', open: '未更新', closed: '更新済', unit: '更新' },
};

export const state = {
  projects: [],
  project: null,     // 現在の現場
  drawings: [],      // 現在の現場の図面
  items: [],         // 現在の現場の項目
  drawingId: null,
  page: 0,
};

const listeners = new Set();
export function onChange(fn) { listeners.add(fn); }
export function emit(what) { for (const fn of listeners) fn(what); }

const LS = 'zesei.';
export const pref = {
  get(k, d) { try { const v = localStorage.getItem(LS + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch (e) { /* 無視 */ } },
};

const byCreated = (a, b) => a.createdAt - b.createdAt;

export async function loadProjects() {
  state.projects = (await db.getAll('projects')).sort(byCreated);
  const last = pref.get('project');
  const p = state.projects.find(x => x.id === last) || state.projects[0] || null;
  await selectProject(p ? p.id : null);
}

export async function selectProject(id) {
  state.project = state.projects.find(p => p.id === id) || null;
  pref.set('project', state.project ? state.project.id : null);
  if (state.project) {
    state.drawings = (await db.byIndex('drawings', 'projectId', state.project.id)).sort(byCreated);
    state.items = await db.byIndex('items', 'projectId', state.project.id);
  } else { state.drawings = []; state.items = []; }
  const lastD = pref.get('drawing');
  const d = state.drawings.find(x => x.id === lastD) || state.drawings[0] || null;
  state.drawingId = d ? d.id : null;
  state.page = 0;
  emit('project');
}

export function currentDrawing() { return state.drawings.find(d => d.id === state.drawingId) || null; }

export function selectDrawing(id, page = 0) {
  state.drawingId = id;
  const d = currentDrawing();
  state.page = d ? Math.min(Math.max(0, page), d.pages.length - 1) : 0;
  pref.set('drawing', id);
  emit('drawing');
}

export async function addProject(name) {
  await db.askPersist();
  const p = { id: db.uid(), name, createdAt: Date.now() };
  await db.put('projects', p);
  state.projects.push(p);
  await selectProject(p.id);
  return p;
}

export async function renameProject(name) {
  const p = state.project; if (!p) return;
  p.name = name;
  await db.put('projects', p);
  emit('project-name');
}

// 現場の削除で消えるものを数える
export async function projectCounts(pid) {
  const ds = await db.byIndex('drawings', 'projectId', pid);
  const its = await db.byIndex('items', 'projectId', pid);
  const photos = its.reduce((n, it) => n + (it.before ? 1 : 0) + (it.after ? 1 : 0), 0);
  return { drawings: ds.length, items: its.length, photos, ds, its };
}

export async function deleteProject(pid) {
  const { ds, its } = await projectCounts(pid);
  const ops = [];
  for (const d of ds) { for (const b of db.drawingBlobIds(d)) ops.push({ store: 'blobs', del: b }); ops.push({ store: 'drawings', del: d.id }); }
  for (const it of its) { for (const b of db.itemBlobIds(it)) ops.push({ store: 'blobs', del: b }); ops.push({ store: 'items', del: it.id }); }
  ops.push({ store: 'projects', del: pid });
  await db.batch(ops);
  state.projects = state.projects.filter(p => p.id !== pid);
  await selectProject(state.projects[0] ? state.projects[0].id : null);
}

// ---- 図面 ----
export async function addDrawing(name, pages) {
  await db.askPersist();
  const d = { id: db.uid(), projectId: state.project.id, name, pages, createdAt: Date.now() };
  await db.put('drawings', d);
  state.drawings.push(d);
  selectDrawing(d.id, 0);
  return d;
}

export async function renameDrawing(d, name) {
  d.name = name;
  await db.put('drawings', d);
  emit('drawing-name');
}

export async function deleteDrawing(d) {
  const its = state.items.filter(i => i.drawingId === d.id);
  const ops = db.drawingBlobIds(d).map(b => ({ store: 'blobs', del: b }));
  ops.push({ store: 'drawings', del: d.id });
  for (const it of its) { for (const b of db.itemBlobIds(it)) ops.push({ store: 'blobs', del: b }); ops.push({ store: 'items', del: it.id }); }
  await db.batch(ops);
  state.drawings = state.drawings.filter(x => x.id !== d.id);
  state.items = state.items.filter(i => i.drawingId !== d.id);
  emit('items');
  selectDrawing(state.drawings[0] ? state.drawings[0].id : null, 0);
}

// ---- 項目 ----
// ---- 箇所（ピン）と枝番 ----
// 同じ pinId の項目は1つのピンにまとまり、No と場所・位置・種別を共有する（枝番 sub で区別）
export const gid = it => it.pinId || it.id;
export const subOf = it => it.sub || 1;
export function groupOf(it, list = state.items) {
  const g = gid(it);
  return list.filter(i => gid(i) === g).sort((a, b) => subOf(a) - subOf(b));
}
export function groupSizes(list) {
  const m = new Map();
  for (const i of list) m.set(gid(i), (m.get(gid(i)) || 0) + 1);
  return m;
}
// 表示用の番号：1つだけなら「3」、複数なら「3-1」
export function label(it, sizes) {
  const n = sizes ? sizes.get(gid(it)) : groupOf(it).length;
  return n > 1 ? `${it.no}-${subOf(it)}` : String(it.no);
}

export function nextNo(kind, exceptGid) {
  let m = 0;
  for (const it of state.items) if (it.kind === kind && gid(it) !== exceptGid) m = Math.max(m, it.no || 0);
  return m + 1;
}

export async function addItem(kind, x, y) {
  await db.askPersist();
  const now = Date.now();
  const it = {
    id: db.uid(), projectId: state.project.id, drawingId: state.drawingId, page: state.page,
    x, y, kind, no: nextNo(kind), place: '', note: '', before: null, after: null, done: false,
    createdAt: now, updatedAt: now,
  };
  it.pinId = it.id; it.sub = 1;
  await db.put('items', it);
  state.items.push(it);
  emit('items');
  return it;
}

export async function saveItem(it) {
  it.updatedAt = Date.now();
  await db.put('items', it);
  emit('items');
}

// 同じ箇所の項目をまとめて保存
export async function saveGroup(it) {
  const now = Date.now();
  const g = groupOf(it);
  for (const i of g) i.updatedAt = now;
  await db.batch(g.map(i => ({ store: 'items', put: i })));
  emit('items');
}

// 共有する項目（場所・位置・種別・No）を箇所の全項目に反映して保存
export async function setGroupFields(it, fields) {
  for (const i of groupOf(it)) Object.assign(i, fields);
  await saveGroup(it);
}

// 同じ箇所に項目を追加（枝番を振る）
export async function addSub(base) {
  await db.askPersist();
  const g = groupOf(base);
  const now = Date.now();
  const it = {
    id: db.uid(), projectId: base.projectId, drawingId: base.drawingId, page: base.page || 0,
    x: base.x, y: base.y, kind: base.kind, no: base.no, place: base.place || '', note: '',
    before: null, after: null, done: false, createdAt: now, updatedAt: now,
    pinId: gid(base), sub: Math.max(...g.map(subOf)) + 1,
  };
  const ops = [{ store: 'items', put: it }];
  // 古いデータ（pinId/sub 無し）にも付けておく
  for (const i of g) if (!i.pinId || !i.sub) { i.pinId = gid(base); i.sub = subOf(i); ops.push({ store: 'items', put: i }); }
  await db.batch(ops);
  state.items.push(it);
  emit('items');
  return it;
}

export async function deleteItem(it) {
  const ops = db.itemBlobIds(it).map(b => ({ store: 'blobs', del: b }));
  ops.push({ store: 'items', del: it.id });
  // 残りの枝番を 1 から振り直す
  const rest = groupOf(it).filter(i => i.id !== it.id);
  rest.forEach((i, k) => { if (subOf(i) !== k + 1 || !i.pinId) { i.sub = k + 1; i.pinId = gid(it); ops.push({ store: 'items', put: i }); } });
  await db.batch(ops);
  state.items = state.items.filter(i => i.id !== it.id);
  emit('items');
}

// 写真を保存（本体1600px/0.82、縮小420px/0.7）。古い blob は消す。
export async function setPhoto(it, slot, source, at) {
  await db.askPersist();
  const img = source instanceof Blob ? await loadImage(source) : source;
  const main = await resizeToJpeg(img, 1600, 0.82);
  const thumb = await resizeToJpeg(img, 420, 0.7);
  const a = db.uid(), t = db.uid();
  const old = it[slot];
  const firstAfter = slot === 'after' && !old;
  const next = { ...it, [slot]: { a, t, at }, updatedAt: Date.now() };
  if (firstAfter) next.done = true;
  const ops = [
    { store: 'blobs', put: { id: a, blob: main.blob } },
    { store: 'blobs', put: { id: t, blob: thumb.blob } },
    { store: 'items', put: next },
  ];
  if (old) { if (old.a) ops.push({ store: 'blobs', del: old.a }); if (old.t) ops.push({ store: 'blobs', del: old.t }); }
  await db.batch(ops);
  Object.assign(it, next);
  emit('items');
  return firstAfter;
}

export async function removePhoto(it, slot) {
  const old = it[slot]; if (!old) return;
  const next = { ...it, [slot]: null, updatedAt: Date.now() };
  const ops = [{ store: 'items', put: next }];
  if (old.a) ops.push({ store: 'blobs', del: old.a });
  if (old.t) ops.push({ store: 'blobs', del: old.t });
  await db.batch(ops);
  Object.assign(it, next);
  emit('items');
}

export function sortItems(list) {
  return list.slice().sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 's' ? -1 : 1) || a.no - b.no || subOf(a) - subOf(b));
}

export function drawingName(id) { const d = state.drawings.find(x => x.id === id); return d ? d.name : '（図面なし）'; }
