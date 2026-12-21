// アプリ内カメラ：後を撮るときは前の写真と並べて表示する（重ねない）
import { h, toast, canvasToBlob, freeCanvas } from './util.js';
import * as db from './db.js';
import { KIND, pref } from './store.js';
import { storePhoto, nativeCapture } from './sheet.js';

let cam = null; // {root, stream, video, prevImg, ro, ...}

export function openCamera(it, slot) {
  closeCamera();
  const K = KIND[it.kind];
  const split = slot === 'after' && !!it.before;
  const video = h('video', { playsinline: true, muted: true, autoplay: true, 'webkit-playsinline': true });
  video.muted = true;
  const liveGrid = h('div', { class: 'grid' });
  const live = h('div', { class: 'pane live' }, video, liveGrid,
    h('div', { class: 'plabel', text: split ? `いま（${K.after}）` : `いま（${K[slot]}）` }));
  let prevPane = null, prevImg = null, prevGrid = null;
  if (split) {
    prevImg = h('img', { alt: K.before });
    prevGrid = h('div', { class: 'grid' });
    prevPane = h('div', { class: 'pane prev' }, prevImg, prevGrid, h('div', { class: 'plabel before', text: K.before }));
  }
  const flash = h('div', { class: 'flash' });
  const shutter = h('button', { class: 'shutter', 'aria-label': 'シャッター', disabled: true });
  const gridBtn = h('button', { class: 'btn' }, 'グリッド');
  const closeBtn = h('button', { class: 'btn' }, '閉じる');
  const ctl = h('div', { class: 'camctl' }, closeBtn, shutter, gridBtn);
  const root = h('div', { id: 'cam', class: split ? 'split' : '', role: 'dialog', 'aria-label': 'カメラ' });
  root.append(...(split ? [prevPane, live] : [live]), ctl, flash);
  document.body.append(root);

  let gridOn = pref.get('grid', true);
  const applyGrid = () => {
    gridBtn.classList.toggle('on', gridOn);
    gridBtn.textContent = gridOn ? 'グリッド ON' : 'グリッド OFF';
    for (const g of [liveGrid, prevGrid]) if (g) g.style.display = gridOn ? '' : 'none';
    layoutGrids();
  };
  // グリッドを「画像が実際に映っている範囲」（object-fit: contain の内側）に合わせる
  const fitGrid = (pane, mw, mh, grid) => {
    if (!grid || !pane) return;
    const pw = pane.clientWidth, ph = pane.clientHeight;
    if (!mw || !mh || !pw || !ph) { grid.style.width = '0'; return; }
    const k = Math.min(pw / mw, ph / mh);
    const w = mw * k, hh = mh * k;
    Object.assign(grid.style, { left: (pw - w) / 2 + 'px', top: (ph - hh) / 2 + 'px', width: w + 'px', height: hh + 'px' });
  };
  const layoutGrids = () => {
    fitGrid(live, video.videoWidth, video.videoHeight, liveGrid);
    if (prevImg) fitGrid(prevPane, prevImg.naturalWidth, prevImg.naturalHeight, prevGrid);
  };

  gridBtn.addEventListener('click', () => { gridOn = !gridOn; pref.set('grid', gridOn); applyGrid(); });
  closeBtn.addEventListener('click', closeCamera);
  video.addEventListener('loadedmetadata', layoutGrids);
  video.addEventListener('resize', layoutGrids);
  const ro = new ResizeObserver(layoutGrids);
  ro.observe(live); if (prevPane) ro.observe(prevPane);
  const onOri = () => setTimeout(layoutGrids, 250);
  window.addEventListener('orientationchange', onOri);
  window.addEventListener('resize', layoutGrids);

  cam = { root, video, ro, stream: null, urls: [], onOri, layoutGrids, it, slot };
  applyGrid();

  if (prevImg) {
    db.getBlob(it.before.a).then(b => {
      if (!b || !cam || cam.root !== root) return;
      const u = URL.createObjectURL(b); cam.urls.push(u);
      prevImg.onload = layoutGrids;
      prevImg.src = u;
    });
  }

  shutter.addEventListener('click', async () => {
    if (!video.videoWidth) return;
    shutter.disabled = true;
    flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go');
    const c = document.createElement('canvas');
    c.width = video.videoWidth; c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
    let blob;
    try { blob = await canvasToBlob(c, 0.92); }
    catch (e) { toast('撮影できません：' + e.message, 'error'); shutter.disabled = false; return; }
    finally { freeCanvas(c); }
    const at = Date.now();
    setTimeout(closeCamera, 200); // 光らせてから閉じる（ここでカメラを止める）
    await storePhoto(it, slot, blob, at);
  });

  start(root, video, shutter, it, slot);
}

async function start(root, video, shutter, it, slot) {
  const fail = (msg) => {
    if (!cam || cam.root !== root) return;
    stopStream();
    const btn = h('button', { class: 'btn primary big', style: { maxWidth: '320px' } }, '標準カメラで撮る');
    // iOS ではタップの中でしか input.click() できない
    btn.addEventListener('click', () => { closeCamera(); nativeCapture(it, slot); });
    const box = h('div', { class: 'camerr' }, h('div', { text: msg }), btn);
    root.querySelector('.pane.live').append(box);
  };
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    fail(window.isSecureContext ? 'この端末・ブラウザではアプリ内カメラが使えません。' : 'アプリ内カメラは https で開いた時だけ使えます。');
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
  } catch (e) {
    const n = e && e.name;
    fail(n === 'NotAllowedError' || n === 'SecurityError'
      ? 'カメラの使用が許可されていません。\niPhone：設定 › Safari（またはこのアプリ）› カメラ を「許可」にしてください。'
      : n === 'NotFoundError' || n === 'OverconstrainedError' ? 'カメラが見つかりません。'
      : n === 'NotReadableError' ? 'カメラを使えません。他のアプリがカメラを使っていないか確認してください。'
      : 'カメラを起動できません（' + (e && e.message || n) + '）');
    return;
  }
  if (!cam || cam.root !== root) { stream.getTracks().forEach(t => t.stop()); return; }
  cam.stream = stream;
  video.srcObject = stream;
  try { await video.play(); } catch (e) { /* autoplay で再生される */ }
  const ready = () => { if (video.videoWidth) { shutter.disabled = false; cam && cam.layoutGrids(); } };
  video.addEventListener('loadeddata', ready);
  video.addEventListener('playing', ready);
  ready();
}

function stopStream() {
  if (cam && cam.stream) { cam.stream.getTracks().forEach(t => t.stop()); cam.stream = null; }
  if (cam && cam.video) cam.video.srcObject = null;
}

export function closeCamera() {
  if (!cam) return;
  stopStream();
  cam.ro.disconnect();
  window.removeEventListener('orientationchange', cam.onOri);
  window.removeEventListener('resize', cam.layoutGrids);
  for (const u of cam.urls) URL.revokeObjectURL(u);
  cam.root.remove();
  cam = null;
}

// ホーム画面のアプリから離れたらカメラを止める
document.addEventListener('visibilitychange', () => { if (document.hidden) closeCamera(); });
