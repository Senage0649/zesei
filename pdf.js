// PDF出力：canvas に描いて JPEG にし、jsPDF の A4 に全面で貼る（日本語フォントは埋め込まない）
import { $, h, toast, errMsg, loadScript, loadImage, canvasToBlob, freeCanvas, fmtDate, pad3, ymd, safeName, shareOrDownload } from './util.js';
import * as db from './db.js';
import { state, KIND, onChange, sortItems, drawingName, pref, gid, subOf, groupSizes } from './store.js';

const PW = 1240, PH = 1754; // A4縦 150dpi
const FONT = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Noto Sans CJK JP","Yu Gothic",Meiryo,"WenQuanYi Zen Hei",sans-serif';
const RED = '#cf3127', GREEN = '#1d8a4c';

const opt = {
  kind: pref.get('pdfKind', 's'), target: pref.get('pdfTarget', 'all'), per: pref.get('pdfPer', 3),
  author: pref.get('author', ''), title: '', withMap: pref.get('pdfMap', true),
};
let result = null; // {blob, name}

export function initPdf() {
  onChange(() => { if (!$('#tab-pdf').classList.contains('hidden')) { result = null; renderPdf(); } });
}

function targets() {
  return sortItems(state.items.filter(i => i.kind === opt.kind &&
    (opt.target === 'all' || (opt.target === 'done' ? i.done : !i.done))));
}
const defaultTitle = () => opt.kind === 's' ? '是正写真帳' : '更新前後写真帳';
const titleOf = () => opt.title.trim() || defaultTitle();

// 図面ページ：出力対象のピンがある図面のページごと
function mapPages(list) {
  const keys = [];
  for (const it of list) {
    const k = it.drawingId + ':' + (it.page || 0);
    if (!keys.includes(k) && state.drawings.some(d => d.id === it.drawingId)) keys.push(k);
  }
  return keys.sort((a, b) => {
    const [da, pa] = a.split(':'), [dbb, pb] = b.split(':');
    const ia = state.drawings.findIndex(d => d.id === da), ib = state.drawings.findIndex(d => d.id === dbb);
    return ia - ib || pa - pb;
  });
}

export function renderPdf() {
  const root = $('#tab-pdf');
  if (!state.project) { root.replaceChildren(h('div', { class: 'empty', text: '現場がありません。' })); return; }
  const seg = (name, opts, key, store) => h('div', { class: 'seg', 'data-name': name }, opts.map(([v, l]) =>
    h('button', { class: opt[key] === v ? 'on' : '', 'data-v': v, onclick: () => { opt[key] = v; pref.set(store, v); result = null; renderPdf(); } }, l)));
  const list = targets();
  const photoPages = Math.ceil(list.length / opt.per);
  const maps = opt.withMap ? mapPages(list).length : 0;
  const author = h('input', { type: 'text', id: 'pdfAuthor', value: opt.author, placeholder: '例：山田' });
  author.addEventListener('input', () => { opt.author = author.value; pref.set('author', author.value); result = null; showResult(); });
  const title = h('input', { type: 'text', id: 'pdfTitle', value: opt.title, placeholder: defaultTitle() });
  title.addEventListener('input', () => { opt.title = title.value; result = null; showResult(); });
  const map = h('input', { type: 'checkbox', id: 'pdfMap' }); map.checked = opt.withMap;
  map.addEventListener('change', () => { opt.withMap = map.checked; pref.set('pdfMap', map.checked); result = null; renderPdf(); });
  const makeBtn = h('button', { class: 'btn primary big', id: 'pdfMake', disabled: !list.length }, 'PDFを作成する');
  makeBtn.addEventListener('click', () => make(makeBtn));
  root.replaceChildren(h('div', { class: 'form' },
    h('label', { class: 'f' }, '種別'), seg('kind', [['s', '指摘'], ['u', '更新工事']], 'kind', 'pdfKind'),
    h('label', { class: 'f' }, '対象'), seg('target', [['all', 'すべて'], ['done', '済みのみ'], ['open', '未のみ']], 'target', 'pdfTarget'),
    h('label', { class: 'f' }, '1ページの件数'), seg('per', [[3, '3件'], [2, '2件']], 'per', 'pdfPer'),
    h('label', { class: 'f' }, '作成者'), author,
    h('label', { class: 'f' }, '表題'), title,
    h('label', { class: 'chk' }, map, '先頭に図面（ピン位置）を付ける'),
    h('div', { class: 'summary', id: 'pdfSummary' },
      list.length ? `出力：${list.length}件　写真ページ ${photoPages}枚` + (maps ? `＋図面ページ ${maps}枚` : '') + `（計 ${photoPages + maps}ページ）` : '出力する項目がありません'),
    makeBtn, h('div', { id: 'pdfResult', style: { marginTop: '12px' } })));
  showResult();
}

function showResult() {
  const box = $('#pdfResult'); if (!box) return;
  if (!result) { box.replaceChildren(); return; }
  const btn = h('button', { class: 'btn green big', id: 'pdfShare' }, '保存・共有する');
  // 共有はこのタップの中で呼ぶ（作成直後に自動で呼ぶと iPhone では失敗する）
  btn.addEventListener('click', async () => {
    try {
      const r = await shareOrDownload(result.blob, result.name, result.name);
      if (r !== 'cancel') toast(r === 'shared' ? '共有しました' : '保存しました', 'ok');
    } catch (e) { toast(errMsg(e), 'error'); }
  });
  box.replaceChildren(h('div', { class: 'note', text: `作成済み：${result.name}（${(result.blob.size / 1048576).toFixed(1)}MB・${result.pages}ページ）` }), btn);
}

// ---------- 描画の部品 ----------
function newCanvas(w, hh) {
  const c = document.createElement('canvas'); c.width = w; c.height = hh;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, hh); x.textBaseline = 'alphabetic';
  return [c, x];
}
const font = (x, px, bold) => { x.font = `${bold ? '700 ' : ''}${px}px ${FONT}`; };

function ellipsize(x, s, w) {
  if (x.measureText(s).width <= w) return s;
  while (s && x.measureText(s + '…').width > w) s = s.slice(0, -1);
  return s + '…';
}
// 文字単位で折り返し、maxLines を超えたら最後の行に「…」
function wrap(x, text, w, maxLines) {
  const out = [];
  for (const para of String(text || '').split(/\r?\n/)) {
    let line = '';
    for (const ch of para) {
      if (x.measureText(line + ch).width > w && line) { out.push(line); line = ch; } else line += ch;
    }
    out.push(line);
  }
  if (out.length > maxLines) { const keep = out.slice(0, maxLines); keep[maxLines - 1] = ellipsize(x, keep[maxLines - 1] + '…', w).replace(/……$/, '…'); return keep; }
  return out;
}

function drawContain(x, im, fx, fy, fw, fh) {
  const k = Math.min(fw / im.naturalWidth, fh / im.naturalHeight);
  const w = im.naturalWidth * k, hh = im.naturalHeight * k;
  x.drawImage(im, fx + (fw - w) / 2, fy + (fh - hh) / 2, w, hh);
  return { x: fx + (fw - w) / 2, y: fy + (fh - hh) / 2, w, h: hh };
}

function header(x, W, pageNo, total, sub) {
  const m = 60;
  font(x, 40, true); x.fillStyle = '#111';
  x.fillText(ellipsize(x, titleOf(), W - m * 2 - 160), m, 82);
  font(x, 22); x.fillStyle = '#333'; x.textAlign = 'right';
  x.fillText(`${pageNo} / ${total}`, W - m, 82);
  x.textAlign = 'left';
  font(x, 22); x.fillStyle = '#333';
  x.fillText(ellipsize(x, sub, W - m * 2), m, 120);
  x.fillStyle = RED; x.fillRect(m, 134, W - m * 2, 4);
}

function subLine() {
  const a = opt.author.trim();
  return `現場：${state.project.name}　　作成日：${fmtDate(Date.now())}` + (a ? `　　作成者：${a}` : '');
}

async function photoPage(items, pageNo, total) {
  const sizes = groupSizes(state.items);
  const [c, x] = newCanvas(PW, PH);
  header(x, PW, pageNo, total, subLine());
  const m = 60, top = 160, bottom = PH - 50;
  const blockH = (bottom - top) / opt.per;
  const lines = opt.per === 2 ? 3 : 2;
  for (let i = 0; i < items.length; i++) {
    const it = items[i], K = KIND[it.kind];
    const y0 = top + i * blockH;
    let y = y0 + 12;
    // 状態の帯
    const band = it.done ? K.closed : K.open;
    font(x, 22, true);
    const bw = x.measureText(band).width + 28;
    x.fillStyle = it.done ? GREEN : RED; x.fillRect(m, y, bw, 36);
    x.fillStyle = '#fff'; x.fillText(band, m + 14, y + 26);
    // No・場所・図面名
    font(x, 28, true); x.fillStyle = '#111';
    const no = `No.${pad3(it.no)}` + ((sizes.get(gid(it)) || 1) > 1 ? `-${subOf(it)}` : '');
    x.fillText(no, m + bw + 14, y + 29);
    const nx = m + bw + 14 + x.measureText(no).width + 20;
    const dn = '図面：' + drawingName(it.drawingId) + (it.page ? `（${it.page + 1}頁）` : '');
    font(x, 20); x.fillStyle = '#555'; x.textAlign = 'right';
    const dnW = Math.min(x.measureText(dn).width, 380);
    x.fillText(ellipsize(x, dn, 380), PW - m, y + 28);
    x.textAlign = 'left';
    font(x, 24, true); x.fillStyle = '#111';
    x.fillText(ellipsize(x, '場所：' + (it.place || '—'), PW - m - nx - dnW - 20), nx, y + 28);
    y += 50;
    // 内容
    font(x, 22); x.fillStyle = '#222';
    const ls = wrap(x, it.note || '', PW - m * 2, lines);
    for (let j = 0; j < lines; j++) { if (ls[j]) x.fillText(ls[j], m, y + 22 + j * 31); }
    y += lines * 31 + 10;
    // 写真（左：前、右：後）
    const gap = 30, colW = (PW - m * 2 - gap) / 2;
    const labelH = 34;
    const availH = y0 + blockH - y - labelH - 14;
    const fh = Math.min(colW * 3 / 4, availH), fw = fh * 4 / 3;
    for (const [k, slot] of [[0, 'before'], [1, 'after']]) {
      const fx = m + k * (colW + gap) + (colW - fw) / 2;
      x.fillStyle = '#f0f0f2'; x.fillRect(fx, y, fw, fh);
      x.strokeStyle = '#bbb'; x.lineWidth = 1.5; x.strokeRect(fx, y, fw, fh);
      const p = it[slot];
      let drawn = false;
      if (p) {
        const b = await db.getBlob(p.a);
        if (b) { const im = await loadImage(b); drawContain(x, im, fx, y, fw, fh); drawn = true; }
      }
      if (!drawn) { font(x, 26); x.fillStyle = '#999'; x.textAlign = 'center'; x.fillText('未撮影', fx + fw / 2, y + fh / 2 + 9); x.textAlign = 'left'; }
      font(x, 21, true); x.fillStyle = '#111';
      x.fillText(K[slot] + (p ? '　' + fmtDate(p.at) : ''), fx, y + fh + 27);
    }
    if (i < items.length - 1) { x.fillStyle = '#ccc'; x.fillRect(m, y0 + blockH - 1, PW - m * 2, 2); }
  }
  return c;
}

async function mapPage(key, list, pageNo, total) {
  const [did, pg] = key.split(':');
  const d = state.drawings.find(z => z.id === did);
  const W = PH, H = PW; // A4横
  const [c, x] = newCanvas(W, H);
  header(x, W, pageNo, total, `図面：${d.name}` + (d.pages.length > 1 ? `（${+pg + 1}頁）` : '') + '　　' + subLine());
  const b = await db.getBlob(d.pages[+pg].a);
  const area = { x: 60, y: 156, w: W - 120, h: H - 156 - 40 };
  if (b) {
    const im = await loadImage(b);
    const r = drawContain(x, im, area.x, area.y, area.w, area.h);
    x.strokeStyle = '#999'; x.lineWidth = 1; x.strokeRect(r.x, r.y, r.w, r.h);
    // 1つの箇所に複数項目があってもピンは1つ（色：出力対象がすべて済みなら緑）
    const groups = new Map();
    for (const i of list) if (i.drawingId === did && (i.page || 0) === +pg) {
      if (!groups.has(gid(i))) groups.set(gid(i), { ...i, done: true });
      if (!i.done) groups.get(gid(i)).done = false;
    }
    const R = 22;
    for (const it of groups.values()) {
      const px = r.x + it.x * r.w, py = r.y + it.y * r.h;
      x.fillStyle = it.done ? GREEN : RED; x.strokeStyle = '#fff'; x.lineWidth = 3;
      x.beginPath();
      if (it.kind === 's') x.arc(px, py, R, 0, Math.PI * 2);
      else roundRect(x, px - R, py - R, R * 2, R * 2, 7);
      x.fill(); x.stroke();
      font(x, it.no >= 100 ? 17 : 21, true); x.fillStyle = '#fff'; x.textAlign = 'center';
      x.fillText(String(it.no), px, py + 7.5);
      x.textAlign = 'left';
    }
  }
  return c;
}
function roundRect(x, l, t, w, hh, r) {
  x.moveTo(l + r, t); x.arcTo(l + w, t, l + w, t + hh, r); x.arcTo(l + w, t + hh, l, t + hh, r);
  x.arcTo(l, t + hh, l, t, r); x.arcTo(l, t, l + w, t, r); x.closePath();
}

async function make(btn) {
  const list = targets();
  if (!list.length) return;
  btn.disabled = true; result = null; showResult();
  try {
    toast('PDFを準備しています…', 'busy');
    await loadScript('lib/jspdf.umd.min.js');
    const { jsPDF } = window.jspdf;
    const maps = opt.withMap ? mapPages(list) : [];
    const chunks = [];
    for (let i = 0; i < list.length; i += opt.per) chunks.push(list.slice(i, i + opt.per));
    const total = maps.length + chunks.length;
    let doc = null, n = 0;
    const add = async (canvas, landscape) => {
      const blob = await canvasToBlob(canvas, 0.82);
      freeCanvas(canvas);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const o = landscape ? 'l' : 'p';
      if (!doc) doc = new jsPDF({ orientation: o, unit: 'mm', format: 'a4', compress: true });
      else doc.addPage('a4', o);
      doc.addImage(bytes, 'JPEG', 0, 0, landscape ? 297 : 210, landscape ? 210 : 297, undefined, 'NONE');
    };
    for (const k of maps) { n++; toast(`PDFを作成中… ${n} / ${total} ページ`, 'busy'); await add(await mapPage(k, list, n, total), true); }
    for (const ch of chunks) { n++; toast(`PDFを作成中… ${n} / ${total} ページ`, 'busy'); await add(await photoPage(ch, n, total), false); }
    doc.setProperties({ title: titleOf(), creator: '是正写真帳' });
    const blob = doc.output('blob');
    const name = `${safeName(titleOf())}_${safeName(state.project.name)}_${ymd()}.pdf`;
    result = { blob, name, pages: total };
    toast('PDFができました。「保存・共有する」を押してください', 'ok', 4000);
  } catch (e) {
    toast('PDFを作れません：' + errMsg(e), 'error');
  } finally { btn.disabled = false; showResult(); }
}
