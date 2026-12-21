// 項目シート（下から出るパネル）と写真の登録
import { $, h, toast, errMsg, confirmDialog, fmtDateTime, exifDate } from './util.js';
import * as db from './db.js';
import { state, KIND, onChange, saveItem, deleteItem, setPhoto, removePhoto, nextNo, drawingName } from './store.js';
import { openCamera } from './camera.js';
import { showItem, startMove } from './viewer.js';

let cur = null;   // {it, el}
let pendingPick = null; // {it, slot}

export function initSheet() {
  $('#filePhoto').addEventListener('change', e => onPicked(e.target.files[0], false));
  $('#fileCapture').addEventListener('change', e => onPicked(e.target.files[0], true));
  onChange(what => { if (cur && what === 'items') refreshPhotos(); });
}

export function closeSheet() {
  if (!cur) return;
  flush();
  cur.el.remove();
  cur = null;
}

let saveTimer = null;
function flush() { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; save(); } }
function queueSave() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { saveTimer = null; save(); }, 400); }
async function save() {
  if (!cur) return;
  try { await saveItem(cur.it); } catch (e) { toast('保存できません：' + errMsg(e), 'error'); }
}

export function openSheet(it) {
  closeSheet();
  const K = () => KIND[it.kind];
  const title = h('h2');
  const setTitle = () => { title.textContent = `${K().name} No.${it.no}`; };
  setTitle();

  const kindSel = h('select', { 'aria-label': '種別' },
    h('option', { value: 's', text: '指摘' }), h('option', { value: 'u', text: '更新工事' }));
  kindSel.value = it.kind;
  const place = h('input', { type: 'text', value: it.place || '', placeholder: '例：B1F 電気室', 'aria-label': '場所' });
  const note = h('textarea', { placeholder: '例：ケーブルラック支持金物の不足', 'aria-label': '内容' });
  note.value = it.note || '';
  const doneChk = h('input', { type: 'checkbox' });
  doneChk.checked = !!it.done;
  const doneLbl = h('span');
  const setDoneLbl = () => { doneLbl.textContent = it.kind === 's' ? '是正済み' : '更新済み'; };
  setDoneLbl();

  kindSel.addEventListener('change', async () => {
    if (kindSel.value === it.kind) return;
    it.kind = kindSel.value;
    it.no = nextNo(it.kind, it.id);
    setTitle(); setDoneLbl(); refreshPhotos();
    await save();
    toast(`${K().name} No.${it.no} に変更しました`);
  });
  place.addEventListener('input', () => { it.place = place.value; queueSave(); });
  place.addEventListener('change', () => { it.place = place.value; flush(); });
  note.addEventListener('input', () => { it.note = note.value; queueSave(); });
  note.addEventListener('change', () => { it.note = note.value; flush(); });
  doneChk.addEventListener('change', async () => { it.done = doneChk.checked; await save(); });

  const photos = h('div', { class: 'photos' });
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-label': '項目' },
    h('div', { class: 'grab' }),
    h('div', { class: 'head' }, title, h('button', { class: 'btn', onclick: closeSheet }, '閉じる')),
    h('div', { class: 'form' },
      h('label', { class: 'f' }, '種別'), kindSel,
      h('label', { class: 'f' }, '場所'), place,
      h('label', { class: 'f' }, '内容'), note,
      h('label', { class: 'chk' }, doneChk, doneLbl)),
    photos,
    h('div', { class: 'note', style: { marginTop: '6px' } }, '図面：' + drawingName(it.drawingId) + (it.page ? `（${it.page + 1}頁）` : '')),
    h('div', { class: 'foot' },
      h('button', { class: 'btn', onclick: () => { const x = it; closeSheet(); showItem(x); } }, '図面で見る'),
      h('button', { class: 'btn', onclick: () => { const x = it; closeSheet(); startMove(x); } }, 'ピンを移動'),
      h('button', { class: 'btn danger-text', style: { flexBasis: '100%' }, onclick: () => askDelete(it) }, 'この項目を削除')));
  const back = h('div', { class: 'sheet-back' }, sheet);
  back.addEventListener('click', e => { if (e.target === back) closeSheet(); });
  document.body.append(back);
  cur = { it, el: back, photos, doneChk };
  refreshPhotos();
}

function refreshPhotos() {
  if (!cur) return;
  const { it, photos, doneChk } = cur;
  if (!state.items.includes(it)) { cur.el.remove(); cur = null; return; }
  doneChk.checked = !!it.done;
  // 古い object URL を解放
  for (const u of photos._urls || []) URL.revokeObjectURL(u);
  photos._urls = [];
  photos.replaceChildren(...['before', 'after'].map(slot => {
    const p = it[slot];
    const box = h('div', { class: 'img', text: p ? '' : '未撮影' });
    if (p) {
      db.getBlob(p.t).then(b => { if (b) { const u = URL.createObjectURL(b); photos._urls.push(u); box.style.backgroundImage = `url("${u}")`; } });
      box.addEventListener('click', () => viewPhoto(p.a));
    }
    return h('div', { class: 'slot', 'data-slot': slot },
      h('div', { class: 'lbl' }, KIND[it.kind][slot], p ? h('span', { class: 'dt', text: fmtDateTime(p.at) }) : null),
      box,
      h('div', { class: 'acts' },
        h('button', { class: 'btn', 'data-act': 'cam', onclick: () => shoot(it, slot) }, '撮影'),
        h('button', { class: 'btn', 'data-act': 'pick', onclick: () => pick(it, slot) }, '選択'),
        p ? h('button', { class: 'btn danger-text', 'data-act': 'del', onclick: () => askRemovePhoto(it, slot) }, '削除') : null));
  }));
}

async function viewPhoto(blobId) {
  const b = await db.getBlob(blobId); if (!b) return;
  const u = URL.createObjectURL(b);
  const v = h('div', { class: 'viewphoto' }, h('img', { src: u, alt: '' }), h('button', { class: 'btn' }, '閉じる'));
  v.addEventListener('click', () => { v.remove(); URL.revokeObjectURL(u); });
  document.body.append(v);
}

function pick(it, slot) {
  pendingPick = { it, slot };
  const inp = $('#filePhoto'); inp.value = ''; inp.click(); // タップの中で呼ぶ
}

// 標準カメラ（カメラ画面から、タップの中で呼ばれる）
export function nativeCapture(it, slot) {
  pendingPick = { it, slot };
  const inp = $('#fileCapture'); inp.value = ''; inp.click();
}

async function onPicked(file, captured) {
  const pp = pendingPick; pendingPick = null;
  if (!file || !pp) return;
  let at;
  if (captured) at = Date.now();
  else {
    at = await exifDate(file);
    if (!at) {
      at = file.lastModified;
      const now = Date.now();
      if (!at || at < Date.UTC(2000, 0, 1) || at > now + 86400000) at = now;
    }
  }
  await storePhoto(pp.it, pp.slot, file, at);
}

export async function storePhoto(it, slot, source, at) {
  toast('写真を保存しています…', 'busy');
  try {
    const firstAfter = await setPhoto(it, slot, source, at);
    toast(firstAfter ? `${KIND[it.kind][slot]}を保存し、「済み」にしました` : `${KIND[it.kind][slot]}の写真を保存しました`, 'ok');
  } catch (e) { toast('写真を保存できません：' + errMsg(e), 'error'); }
}

function shoot(it, slot) {
  openCamera(it, slot);
}

async function askRemovePhoto(it, slot) {
  const ok = await confirmDialog({ title: '写真を削除', danger: true, ok: '削除する',
    message: `${KIND[it.kind].name} No.${it.no} の「${KIND[it.kind][slot]}」の写真 1枚を削除します。\n元に戻せません。` });
  if (!ok) return;
  try { await removePhoto(it, slot); toast('写真を削除しました', 'ok'); } catch (e) { toast('削除できません：' + errMsg(e), 'error'); }
}

async function askDelete(it) {
  const n = (it.before ? 1 : 0) + (it.after ? 1 : 0);
  const ok = await confirmDialog({ title: '項目を削除', danger: true, ok: '削除する',
    message: `${KIND[it.kind].name} No.${it.no} を削除します。\n項目 1件・写真 ${n}枚 が消えます。\n元に戻せません。` });
  if (!ok) return;
  try { closeSheet(); await deleteItem(it); toast('項目を削除しました', 'ok'); } catch (e) { toast('削除できません：' + errMsg(e), 'error'); }
}
