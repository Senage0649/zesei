// 図面タブ：図面の取込、ビューア（移動・拡大縮小）、ピン
import { $, h, toast, errMsg, confirmDialog, inputDialog, menuDialog, loadScript, loadImage, canvasToBlob, freeCanvas, resizeToJpeg } from './util.js';
import * as db from './db.js';
import { state, KIND, onChange, currentDrawing, selectDrawing, addDrawing, renameDrawing, deleteDrawing, addItem, setGroupFields, groupOf, gid } from './store.js';
import { openSheet } from './sheet.js';

const MAX_SIDE = 4000;
const MAX_PAGES = 30;
const PIN = 30;

const V = { s: 1, tx: 0, ty: 0, w: 0, h: 0, fit: 1, url: null, loadedKey: null };
let mode = null; // {type:'place', kind} | {type:'move', item}
let viewer, stage, img, pinsEl;

export function initViewer() {
  viewer = $('#viewer'); stage = $('#stage'); img = $('#drawImg'); pinsEl = $('#pins');
  $('#drawSel').addEventListener('change', e => selectDrawing(e.target.value, 0));
  $('#pageSel').addEventListener('change', e => selectDrawing(state.drawingId, +e.target.value));
  $('#addDrawBtn').addEventListener('click', () => {
    if (!state.project) { toast('先に現場を追加してください', 'error'); return; }
    $('#fileDrawing').value = ''; $('#fileDrawing').click();
  });
  $('#fileDrawing').addEventListener('change', e => { const f = e.target.files[0]; if (f) importDrawing(f); });
  $('#drawMenuBtn').addEventListener('click', drawingMenu);
  $('#placeS').addEventListener('click', () => toggleMode('s'));
  $('#placeU').addEventListener('click', () => toggleMode('u'));
  $('#modeCancel').addEventListener('click', () => setMode(null));
  $('#zIn').addEventListener('click', () => zoomAt(1.5));
  $('#zOut').addEventListener('click', () => zoomAt(1 / 1.5));
  $('#zFit').addEventListener('click', fit);
  setupGestures();
  new ResizeObserver(() => { if (V.w) { if (V.s <= V.fit * 1.001) fit(); else { clamp(); apply(); } } }).observe(viewer);
  onChange(what => {
    if (what === 'project' || what === 'drawing' || what === 'drawing-name') render();
    else if (what === 'items') renderPins();
  });
}

// ---------- 描画 ----------
function render() {
  const sel = $('#drawSel');
  sel.replaceChildren(...state.drawings.map(d => h('option', { value: d.id, text: d.name })));
  const d = currentDrawing();
  sel.value = d ? d.id : '';
  sel.classList.toggle('hidden', !d);
  $('#drawMenuBtn').classList.toggle('hidden', !d);
  $('#pbar').classList.toggle('hidden', !d);
  const ps = $('#pageSel');
  if (d && d.pages.length > 1) {
    ps.replaceChildren(...d.pages.map((_, i) => h('option', { value: i, text: `${i + 1} / ${d.pages.length} 頁` })));
    ps.value = String(state.page);
    ps.classList.remove('hidden');
  } else ps.classList.add('hidden');
  const empty = $('#drawEmpty');
  $('#zoomBtns').classList.toggle('hidden', !d);
  if (!d) {
    if (mode) setMode(null);
    empty.textContent = state.project ? '「＋図面」から図面（PDF・画像）を取り込んでください。' : '上の「現場」ボタンから現場を追加してください。';
    empty.classList.remove('hidden');
    stage.classList.add('hidden');
    pinsEl.replaceChildren();
    V.loadedKey = null; V.w = 0;
    if (V.url) { URL.revokeObjectURL(V.url); V.url = null; }
    return;
  }
  empty.classList.add('hidden');
  stage.classList.remove('hidden');
  loadPage(d, state.page);
}

let loadSeq = 0;
async function loadPage(d, page, then) {
  const pg = d.pages[page];
  const key = d.id + ':' + page;
  if (V.loadedKey === key) { renderPins(); if (then) then(); return; }
  const seq = ++loadSeq;
  const blob = await db.getBlob(pg.a);
  if (seq !== loadSeq) return;
  if (!blob) { toast('図面の画像が見つかりません', 'error'); return; }
  const url = URL.createObjectURL(blob);
  await new Promise(res => { img.onload = res; img.onerror = res; img.src = url; });
  if (seq !== loadSeq) { URL.revokeObjectURL(url); return; }
  if (V.url) URL.revokeObjectURL(V.url);
  V.url = url; V.loadedKey = key;
  V.w = pg.w; V.h = pg.h;
  img.style.width = pg.w + 'px'; img.style.height = pg.h + 'px';
  renderPins();
  fit();
  if (then) then();
}

function calcFit() {
  V.fit = Math.min(viewer.clientWidth / V.w, viewer.clientHeight / V.h) * 0.96 || 0.01;
}

function fit() {
  if (!V.w) return;
  const vw = viewer.clientWidth, vh = viewer.clientHeight;
  calcFit();
  V.s = V.fit;
  V.tx = (vw - V.w * V.s) / 2; V.ty = (vh - V.h * V.s) / 2;
  apply();
}

function clamp() {
  const vw = viewer.clientWidth, vh = viewer.clientHeight;
  V.s = Math.min(Math.max(V.s, V.fit * 0.5), Math.max(V.fit * 1.5, 3));
  const sw = V.w * V.s, sh = V.h * V.s, m = 60;
  // 図面が画面外へ行き過ぎないように
  V.tx = sw < vw ? Math.min(Math.max(V.tx, -sw / 2), vw - sw / 2) : Math.min(Math.max(V.tx, vw - sw - m), m);
  V.ty = sh < vh ? Math.min(Math.max(V.ty, -sh / 2), vh - sh / 2) : Math.min(Math.max(V.ty, vh - sh - m), m);
}

function apply() {
  stage.style.transform = `translate(${V.tx}px,${V.ty}px) scale(${V.s})`;
  positionPins();
}

function zoomAt(k, cx, cy) {
  if (!V.w) return;
  if (cx == null) { cx = viewer.clientWidth / 2; cy = viewer.clientHeight / 2; }
  const old = V.s;
  V.s = V.s * k;
  clamp();
  const r = V.s / old;
  V.tx = cx - (cx - V.tx) * r; V.ty = cy - (cy - V.ty) * r;
  clamp(); apply();
}

// 1つの箇所（ピン）に項目が複数あれば、件数を右上に出す。すべて済みなら緑
export function pinEl(g) {
  const it = g[0];
  const done = g.every(i => i.done);
  const e = h('div', { class: `pin ${it.kind}${done ? ' done' : ''}`, 'data-id': it.id, 'data-gid': gid(it), title: `${KIND[it.kind].name} No.${it.no}` }, String(it.no));
  if (g.length > 1) e.append(h('span', { class: 'cnt', text: g.length }));
  return e;
}

function renderPins() {
  const d = currentDrawing();
  if (!d) { pinsEl.replaceChildren(); return; }
  const groups = new Map();
  for (const i of state.items) if (i.drawingId === d.id && (i.page || 0) === state.page) {
    if (!groups.has(gid(i))) groups.set(gid(i), groupOf(i));
  }
  const list = [...groups.values()].map(g => ({ g, done: g.every(i => i.done) }))
    .sort((a, b) => (a.done - b.done) || (a.g[0].kind < b.g[0].kind ? 1 : -1) || b.g[0].no - a.g[0].no);
  pinsEl.replaceChildren(...list.map(x => pinEl(x.g)));
  positionPins();
}

function positionPins() {
  for (const e of pinsEl.children) {
    const it = state.items.find(i => i.id === e.dataset.id);
    if (!it) continue;
    e.style.transform = `translate(${V.tx + it.x * V.w * V.s}px,${V.ty + it.y * V.h * V.s}px)`;
  }
}

// ---------- 操作（ドラッグ・ピンチ・ホイール・タップ）----------
function setupGestures() {
  const pts = new Map();
  let start = null; // {x,y,tx,ty,target,moved}
  let pinch = null;
  viewer.addEventListener('pointerdown', e => {
    if (e.target.closest('.zoom,.mode')) return;
    if (!V.w) return;
    viewer.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) {
      start = { x: e.clientX, y: e.clientY, tx: V.tx, ty: V.ty, target: e.target.closest('.pin'), moved: false };
    } else if (pts.size === 2) {
      if (start) start.moved = true;
      const [a, b] = [...pts.values()];
      const r = viewer.getBoundingClientRect();
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: V.s, tx: V.tx, ty: V.ty, cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top };
    }
  });
  viewer.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size >= 2 && pinch) {
      const [a, b] = [...pts.values()];
      const r = viewer.getBoundingClientRect();
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const cx = (a.x + b.x) / 2 - r.left, cy = (a.y + b.y) / 2 - r.top;
      V.s = pinch.s * d / pinch.d; clamp();
      const k = V.s / pinch.s;
      V.tx = cx - (pinch.cx - pinch.tx) * k; V.ty = cy - (pinch.cy - pinch.ty) * k;
      clamp(); apply();
    } else if (start && pts.size === 1) {
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (!start.moved && Math.hypot(dx, dy) >= 8) start.moved = true;
      if (start.moved) { V.tx = start.tx + dx; V.ty = start.ty + dy; clamp(); apply(); }
    }
  });
  const end = e => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (pts.size === 1) { // ピンチから1本指に戻ったら、その指で移動を続ける
      const [p] = [...pts.values()];
      start = { x: p.x, y: p.y, tx: V.tx, ty: V.ty, target: null, moved: true };
      return;
    }
    if (pts.size === 0 && start) {
      const s = start; start = null;
      if (!s.moved && e.type === 'pointerup') onTap(e, s.target);
    }
  };
  viewer.addEventListener('pointerup', end);
  viewer.addEventListener('pointercancel', end);
  viewer.addEventListener('wheel', e => {
    if (!V.w) return;
    e.preventDefault();
    const r = viewer.getBoundingClientRect();
    const k = Math.exp(-(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY) * 0.0015);
    zoomAt(k, e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  // iOS Safari のページ拡大を抑える
  viewer.addEventListener('gesturestart', e => e.preventDefault());
}

async function onTap(e, pinTarget) {
  const r = viewer.getBoundingClientRect();
  const x = (e.clientX - r.left - V.tx) / (V.w * V.s);
  const y = (e.clientY - r.top - V.ty) / (V.h * V.s);
  const inside = x >= 0 && x <= 1 && y >= 0 && y <= 1;
  if (mode) {
    if (!inside) { toast('図面の上をタップしてください'); return; }
    const m = mode; setMode(null);
    try {
      if (m.type === 'place') {
        const it = await addItem(m.kind, x, y);
        openSheet(it);
      } else if (m.type === 'move') {
        await setGroupFields(m.item, { x, y, drawingId: state.drawingId, page: state.page });
        toast('ピンを移動しました', 'ok');
        openSheet(m.item);
      }
    } catch (err) { toast('保存できません：' + errMsg(err), 'error'); }
    return;
  }
  if (pinTarget) {
    const it = state.items.find(i => i.id === pinTarget.dataset.id);
    if (it) { const g = groupOf(it); openSheet(g.find(i => !i.done) || g[0]); }
  }
}

function toggleMode(kind) {
  if (mode && mode.type === 'place' && mode.kind === kind) setMode(null);
  else setMode({ type: 'place', kind });
}

function setMode(m) {
  mode = m;
  $('#placeS').classList.toggle('on', !!(m && m.type === 'place' && m.kind === 's'));
  $('#placeU').classList.toggle('on', !!(m && m.type === 'place' && m.kind === 'u'));
  $('#modeBar').classList.toggle('hidden', !m);
  if (m) $('#modeText').textContent = m.type === 'place'
    ? `図面をタップして${m.kind === 's' ? '指摘' : '更新箇所'}の位置を指定`
    : `${KIND[m.item.kind].unit} No.${m.item.no} のピンの移動先をタップ`;
}

// 項目シートの「ピンを移動」から
export function startMove(it) {
  showItem(it, false);
  setMode({ type: 'move', item: it });
}

// 「図面で見る」：その位置を拡大表示
export function showItem(it, zoom = true) {
  document.dispatchEvent(new CustomEvent('zesei:tab', { detail: 'draw' }));
  const d = state.drawings.find(x => x.id === it.drawingId);
  if (!d) { toast('図面が見つかりません', 'error'); return; }
  const go = () => {
    if (zoom) {
      calcFit();
      const vw = viewer.clientWidth, vh = viewer.clientHeight;
      V.s = Math.max(V.fit * 4, Math.min(V.fit * 6, 1.2));
      clamp();
      V.tx = vw / 2 - it.x * V.w * V.s; V.ty = vh / 2 - it.y * V.h * V.s;
      clamp(); apply();
    }
    const pe = pinsEl.querySelector(`[data-gid="${gid(it)}"]`);
    if (pe) { pe.classList.remove('hl'); void pe.offsetWidth; pe.classList.add('hl'); }
  };
  const key = d.id + ':' + Math.min(it.page || 0, d.pages.length - 1);
  if (V.loadedKey !== key) selectDrawing(d.id, it.page || 0);
  requestAnimationFrame(() => waitLoaded(key, go));
}
function waitLoaded(key, fn, n = 0) {
  if (V.loadedKey === key) fn(); else if (n < 100) setTimeout(() => waitLoaded(key, fn, n + 1), 50);
}

// ---------- 図面のメニュー ----------
async function drawingMenu() {
  const d = currentDrawing(); if (!d) return;
  const v = await menuDialog({ title: d.name, options: [
    { label: '図面の名前を変更', value: 'rename' },
    { label: 'この図面を削除', value: 'delete', danger: true },
  ] });
  if (v === 'rename') {
    const name = await inputDialog({ title: '図面の名前', value: d.name });
    if (name) { try { await renameDrawing(d, name); toast('名前を変更しました', 'ok'); } catch (e) { toast('変更できません：' + errMsg(e), 'error'); } }
  } else if (v === 'delete') {
    const its = state.items.filter(i => i.drawingId === d.id);
    const ph = its.reduce((n, i) => n + (i.before ? 1 : 0) + (i.after ? 1 : 0), 0);
    const ok = await confirmDialog({ title: '図面を削除', danger: true, ok: '削除する',
      message: `「${d.name}」（${d.pages.length}頁）を削除します。\nこの図面に置いた項目 ${its.length}件・写真 ${ph}枚 も消えます。\n元に戻せません。` });
    if (ok) { try { await deleteDrawing(d); toast('図面を削除しました', 'ok'); } catch (e) { toast('削除できません：' + errMsg(e), 'error'); } }
  }
}

// ---------- 取込 ----------
async function importDrawing(file) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const baseName = file.name.replace(/\.[^.]+$/, '') || '図面';
  const pages = [];
  try {
    if (isPdf) {
      toast('図面を読み込んでいます…', 'busy');
      await loadScript('lib/pdf.min.js');
      const pdfjs = window.pdfjsLib;
      pdfjs.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
      const data = new Uint8Array(await file.arrayBuffer());
      const pdf = await pdfjs.getDocument({ data, isEvalSupported: false, cMapUrl: 'lib/cmaps/', cMapPacked: true, standardFontDataUrl: 'lib/standard_fonts/' }).promise;
      let n = pdf.numPages;
      if (n > MAX_PAGES) {
        const ok = await confirmDialog({ title: 'ページ数が多すぎます', ok: `先頭${MAX_PAGES}頁を取り込む`,
          message: `このPDFは ${n} ページあります。1ファイル ${MAX_PAGES} ページまでしか取り込めません。\n残りのページは、PDFを分けてから取り込んでください。` });
        if (!ok) { toast('取込をやめました'); pdf.destroy(); return; }
        n = MAX_PAGES;
      }
      try {
        for (let i = 1; i <= n; i++) {
          toast(`図面を変換中… ${i} / ${n} 頁`, 'busy');
          const page = await pdf.getPage(i);
          const vp1 = page.getViewport({ scale: 1 });
          const scale = MAX_SIDE / Math.max(vp1.width, vp1.height);
          const vp = page.getViewport({ scale });
          const c = document.createElement('canvas');
          c.width = Math.round(vp.width); c.height = Math.round(vp.height);
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
          try {
            await page.render({ canvasContext: ctx, viewport: vp, background: 'rgb(255,255,255)' }).promise;
            const blob = await canvasToBlob(c, 0.9);
            const a = await db.putBlob(blob);
            pages.push({ a, w: c.width, h: c.height });
          } finally { freeCanvas(c); page.cleanup(); }
        }
      } finally { pdf.destroy(); }
    } else {
      toast('図面を読み込んでいます…', 'busy');
      const im = await loadImage(file);
      const r = await resizeToJpeg(im, MAX_SIDE, 0.9);
      const a = await db.putBlob(r.blob);
      pages.push({ a, w: r.w, h: r.h });
    }
    await addDrawing(baseName, pages);
    toast(`図面「${baseName}」を取り込みました（${pages.length}頁）`, 'ok');
  } catch (e) {
    // 途中まで作った画像は消す
    if (pages.length) await db.batch(pages.map(p => ({ store: 'blobs', del: p.a }))).catch(() => {});
    const msg = e && e.name === 'PasswordException' ? 'パスワード付きのPDFは取り込めません'
      : e && e.name === 'InvalidPDFException' ? 'PDFが壊れているか、PDFではありません' : errMsg(e);
    toast('図面を取り込めません：' + msg, 'error');
  }
}
