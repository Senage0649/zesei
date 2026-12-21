// 画面部品と画像処理の共通関数
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

export function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (v === true) e.setAttribute(k, '');
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}

// ---- トースト ----
let toastTimer = null;
export function toast(msg, type = 'info', ms) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show ' + type;
  clearTimeout(toastTimer);
  const dur = ms ?? (type === 'error' ? 6000 : type === 'busy' ? 60000 : 2500);
  toastTimer = setTimeout(() => { t.className = ''; }, dur);
}
export function errMsg(e) {
  if (!e) return '不明なエラー';
  if (e.name === 'QuotaExceededError') return '端末の空き容量が足りません';
  return e.message || String(e);
}

// ---- 自作ダイアログ（alert/confirm/prompt は使わない）----
function modal(build) {
  return new Promise(resolve => {
    const back = h('div', { class: 'modal-back' });
    const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' });
    back.append(box);
    const close = v => { back.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') close(build.cancelValue); };
    document.addEventListener('keydown', onKey);
    build(box, close);
    document.body.append(back);
    const f = box.querySelector('[autofocus]') || box.querySelector('input,textarea');
    if (f) setTimeout(() => { f.focus(); if (f.select) f.select(); }, 30);
  });
}

export function confirmDialog({ title, message, ok = 'OK', danger = false, cancel = 'キャンセル' }) {
  return modal((box, close) => {
    box.append(
      h('h3', { text: title }),
      h('p', { class: 'msg', text: message }),
      h('div', { class: 'btns' },
        cancel ? h('button', { class: 'btn', onclick: () => close(false) }, cancel) : null,
        h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), 'data-ok': '', onclick: () => close(true) }, ok))
    );
  });
}

export function inputDialog({ title, value = '', placeholder = '', ok = '決定' }) {
  return modal((box, close) => {
    const inp = h('input', { type: 'text', value, placeholder, autofocus: true });
    const submit = () => { const v = inp.value.trim(); if (v) close(v); else inp.focus(); };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) submit(); });
    box.append(
      h('h3', { text: title }), inp,
      h('div', { class: 'btns' },
        h('button', { class: 'btn', onclick: () => close(null) }, 'キャンセル'),
        h('button', { class: 'btn primary', 'data-ok': '', onclick: submit }, ok))
    );
  });
}

export function menuDialog({ title, options }) {
  // options: [{label, value, danger}]
  return modal((box, close) => {
    box.append(h('h3', { text: title }),
      h('div', { class: 'menu' }, options.map(o =>
        h('button', { class: 'btn block ' + (o.danger ? 'danger-text' : ''), onclick: () => close(o.value) }, o.label))),
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => close(null) }, '閉じる')));
  });
}

// ---- スクリプトの遅延読込（同じサイト内の lib/ のみ）----
const loaded = {};
export function loadScript(src) {
  if (!loaded[src]) loaded[src] = new Promise((res, rej) => {
    const s = h('script', { src });
    s.onload = res; s.onerror = () => { delete loaded[src]; rej(new Error(src + ' を読み込めません')); };
    document.head.append(s);
  });
  return loaded[src];
}

// ---- 画像 ----
export function loadImage(blob) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { res(img); setTimeout(() => URL.revokeObjectURL(url), 0); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('画像を読み込めません（対応していない形式の可能性があります）')); };
    img.src = url;
  });
}

export function canvasToBlob(c, q) {
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('画像を作れません（メモリ不足の可能性があります）')), 'image/jpeg', q));
}

export function freeCanvas(c) { if (c) { c.width = 0; c.height = 0; } }

// 長辺 maxSide 以内に縮小して JPEG にする（背景は白）
export async function resizeToJpeg(src, maxSide, q) {
  const sw = src.naturalWidth || src.videoWidth || src.width;
  const sh = src.naturalHeight || src.videoHeight || src.height;
  const k = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * k)), hh = Math.max(1, Math.round(sh * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = hh;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, hh);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, hh);
  try { return { blob: await canvasToBlob(c, q), w, h: hh }; } finally { freeCanvas(c); }
}

// ---- 日付・文字 ----
const p2 = n => String(n).padStart(2, '0');
export const fmtDate = ms => { const d = new Date(ms); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`; };
export const fmtDateTime = ms => { const d = new Date(ms); return `${fmtDate(ms)} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
export const ymd = (ms = Date.now()) => { const d = new Date(ms); return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`; };
export const pad3 = n => String(n).padStart(3, '0');

// ファイル名に使えない文字を取り除く
export function safeName(s) {
  return String(s || '').replace(/[\\/:*?"<>|#&'%\u0000-\u001f]/g, '').trim() || '無題';
}

// ---- JPEG の撮影日時（EXIF DateTimeOriginal）を読む。無ければ null ----
export async function exifDate(file) {
  try {
    const buf = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (buf.getUint16(0) !== 0xFFD8) return null;
    let off = 2;
    while (off + 4 < buf.byteLength) {
      const marker = buf.getUint16(off);
      const len = buf.getUint16(off + 2);
      if (marker === 0xFFE1 && buf.getUint32(off + 4) === 0x45786966) {
        const t = off + 10;
        const le = buf.getUint16(t) === 0x4949;
        const u16 = o => buf.getUint16(t + o, le), u32 = o => buf.getUint32(t + o, le);
        const readIFD = (o, want) => {
          const n = u16(o);
          for (let i = 0; i < n; i++) {
            const e = o + 2 + i * 12;
            if (u16(e) === want) return e;
          }
          return -1;
        };
        const ifd0 = u32(4);
        const exifPtr = readIFD(ifd0, 0x8769);
        if (exifPtr < 0) return null;
        const exifIFD = u32(exifPtr + 8);
        let e = readIFD(exifIFD, 0x9003);
        if (e < 0) e = readIFD(exifIFD, 0x9004);
        if (e < 0) return null;
        const vo = u32(e + 8);
        let s = '';
        for (let i = 0; i < 19; i++) s += String.fromCharCode(buf.getUint8(t + vo + i));
        const m = s.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
        if (!m) return null;
        const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
        return isFinite(d) ? d : null;
      }
      if ((marker & 0xFF00) !== 0xFF00) break;
      off += 2 + len;
    }
  } catch (e) { /* 読めなければ無視 */ }
  return null;
}

// 共有シート or ダウンロード。必ずタップ操作の中から呼ぶこと。
// 戻り値: 'shared' | 'downloaded' | 'cancel'
export async function shareOrDownload(blob, filename, title) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare && navigator.share) {
    let ok = false;
    try { ok = navigator.canShare({ files: [file] }); } catch (e) { ok = false; }
    if (ok) {
      try { await navigator.share({ files: [file], title }); return 'shared'; }
      catch (e) {
        if (e.name === 'AbortError') return 'cancel';
        throw new Error('共有できませんでした：' + errMsg(e));
      }
    }
  }
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename, style: { display: 'none' } });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 'downloaded';
}
