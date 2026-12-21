// データタブ：バックアップ（ZIP・無圧縮）と復元、保存状況
import { $, h, toast, errMsg, confirmDialog, loadScript, fmtDateTime, pad3, ymd, safeName, shareOrDownload } from './util.js';
import * as db from './db.js';
import { state, KIND, pref, loadProjects, gid, subOf, groupSizes } from './store.js';

let zipResult = null;
export const BACKUP_DAYS = 14;

export function initData() {
  $('#fileZip').addEventListener('change', e => { const f = e.target.files[0]; if (f) restore(f); });
}

export async function renderData() {
  const root = $('#tab-data');
  const last = pref.get('lastBackup', 0);
  const kv = h('dl', { class: 'kv' },
    h('dt', { text: '使用量' }), h('dd', { id: 'usage', text: '確認中…' }),
    h('dt', { text: '消えにくい保存' }), h('dd', { id: 'persisted', text: '確認中…' }),
    h('dt', { text: '最終バックアップ' }), h('dd', { id: 'lastBackup', text: last ? fmtDateTime(last) : 'まだありません' }),
    h('dt', { text: '保存件数' }), h('dd', { id: 'dbCounts', text: '…' }));
  const mk = h('button', { class: 'btn primary big', id: 'backupMake' }, 'バックアップを作成する');
  mk.addEventListener('click', () => makeBackup(mk));
  const rs = h('button', { class: 'btn big', id: 'restoreBtn' }, 'バックアップから復元する');
  rs.addEventListener('click', () => { const i = $('#fileZip'); i.value = ''; i.click(); });
  root.replaceChildren(
    h('div', { class: 'alert' }, h('b', { text: 'データはこの端末の中だけにあります。' }),
      h('br'), '端末の故障・機種変更・ホーム画面のアイコン削除で消えます。サーバには一切送っていないので、', h('b', { text: 'バックアップは自分で取ってください。' }),
      h('br'), '（ホーム画面に追加せずSafariのまま使うと、しばらく開かなかった時に消えることがあります）'),
    h('div', { class: 'box' }, h('h3', { text: '保存状況' }), kv),
    h('div', { class: 'box' }, h('h3', { text: 'バックアップ' }),
      h('p', { class: 'note', text: 'すべての現場・図面・写真を1つのZIPにまとめます。作成後に「保存・共有する」を押し、「ファイルに保存」やAirDropでPCなどに残してください。' }),
      mk, h('div', { id: 'zipResult', style: { marginTop: '10px' } })),
    h('div', { class: 'box' }, h('h3', { text: '復元' }),
      h('p', { class: 'note', text: 'バックアップZIPを読み込みます。同じデータは上書きし、無いものは追加します（今あるデータは消えません）。' }), rs));
  showZip();
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const e = await navigator.storage.estimate();
      $('#usage').textContent = `${(e.usage / 1048576).toFixed(1)} MB` + (e.quota ? `（上限の目安 ${(e.quota / 1073741824).toFixed(1)} GB）` : '');
    } else $('#usage').textContent = '取得できません';
  } catch (e) { $('#usage').textContent = '取得できません'; }
  try {
    const p = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null;
    $('#persisted').textContent = p == null ? '取得できません' : p ? '有効' : '無効（ブラウザの判断で消える可能性があります）';
  } catch (e) { $('#persisted').textContent = '取得できません'; }
  const [np, nd, ni, nb] = await Promise.all(['projects', 'drawings', 'items', 'blobs'].map(s => db.count(s)));
  $('#dbCounts').textContent = `現場 ${np}・図面 ${nd}・項目 ${ni}・画像 ${nb}`;
}

function showZip() {
  const box = $('#zipResult'); if (!box) return;
  if (!zipResult) { box.replaceChildren(); return; }
  const btn = h('button', { class: 'btn green big', id: 'backupShare' }, '保存・共有する');
  btn.addEventListener('click', async () => {
    try {
      const r = await shareOrDownload(zipResult.blob, zipResult.name, '是正写真帳バックアップ');
      if (r === 'cancel') return;
      pref.set('lastBackup', Date.now());
      toast(r === 'shared' ? '共有しました。保存先に残っているか確認してください' : '保存しました', 'ok', 4000);
      document.dispatchEvent(new Event('zesei:backup'));
      const lb = $('#lastBackup'); if (lb) lb.textContent = fmtDateTime(Date.now());
    } catch (e) { toast(errMsg(e), 'error'); }
  });
  box.replaceChildren(h('div', { class: 'note', text: `作成済み：${zipResult.name}（${(zipResult.blob.size / 1048576).toFixed(1)}MB）` }), btn);
}

async function makeBackup(btn) {
  btn.disabled = true; zipResult = null; showZip();
  try {
    toast('バックアップを作成しています…', 'busy');
    await loadScript('lib/jszip.min.js');
    const zip = new window.JSZip();
    const [projects, drawings, items] = await Promise.all(['projects', 'drawings', 'items'].map(s => db.getAll(s)));
    const pname = id => safeName((projects.find(p => p.id === id) || {}).name || '現場');
    const used = new Set();
    const uniq = path => {
      let p = path, n = 2;
      const dot = path.lastIndexOf('.');
      while (used.has(p)) p = `${path.slice(0, dot)}_${n++}${path.slice(dot)}`;
      used.add(p); return p;
    };
    const files = {};
    const plan = []; // [blobId, path]
    for (const d of drawings) d.pages.forEach((pg, i) => {
      if (pg.a && !files[pg.a]) { files[pg.a] = uniq(`図面/${pname(d.projectId)}/${safeName(d.name)}_${i + 1}頁.jpg`); plan.push(pg.a); }
    });
    const sizes = groupSizes(items);
    for (const it of items) for (const slot of ['before', 'after']) {
      const p = it[slot]; if (!p) continue;
      const K = KIND[it.kind] || KIND.s;
      if (p.a && !files[p.a]) { files[p.a] = uniq(`写真/${pname(it.projectId)}/${K.unit}${pad3(it.no)}${sizes.get(gid(it)) > 1 ? '-' + subOf(it) : ''}_${K[slot]}.jpg`); plan.push(p.a); }
      if (p.t && !files[p.t]) { files[p.t] = uniq(`_縮小/${p.t}.jpg`); plan.push(p.t); }
    }
    let i = 0, missing = 0;
    for (const id of plan) {
      i++;
      if (i % 10 === 0) toast(`バックアップを作成中… ${i} / ${plan.length}`, 'busy');
      const b = await db.getBlob(id);
      if (!b) { delete files[id]; missing++; continue; }
      zip.file(files[id], b, { binary: true });
    }
    const data = { app: 'zesei', v: 1, exportedAt: Date.now(), projects, drawings, items, files };
    zip.file('data.json', JSON.stringify(data, null, 1));
    const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE', mimeType: 'application/zip' });
    zipResult = { blob, name: `是正写真帳_バックアップ_${ymd()}.zip` };
    toast('バックアップができました。「保存・共有する」を押してください' + (missing ? `\n（画像 ${missing}件が見つからず除外）` : ''), 'ok', 5000);
  } catch (e) {
    toast('バックアップを作れません：' + errMsg(e), 'error');
  } finally { btn.disabled = false; showZip(); }
}

async function restore(file) {
  try {
    toast('バックアップを読み込んでいます…', 'busy');
    await loadScript('lib/jszip.min.js');
    const zip = await window.JSZip.loadAsync(file);
    const jf = zip.file('data.json');
    if (!jf) throw new Error('是正写真帳のバックアップではありません（data.json がありません）');
    const data = JSON.parse(await jf.async('string'));
    if (data.app !== 'zesei' || !Array.isArray(data.projects)) throw new Error('是正写真帳のバックアップではありません');
    if (data.v > 1) throw new Error('新しい版のアプリで作ったバックアップです。アプリを更新してください');
    const files = data.files || {};
    const nImg = Object.keys(files).length;
    const pn = data.projects.map(p => p.name).join('、');
    const ok = await confirmDialog({ title: '復元しますか？', ok: '復元する',
      message: `作成日時：${data.exportedAt ? fmtDateTime(data.exportedAt) : '不明'}\n現場 ${data.projects.length}件（${pn}）\n図面 ${data.drawings.length}件・項目 ${data.items.length}件・画像 ${nImg}件\n\n同じデータは上書きし、無いものは追加します。` });
    if (!ok) { toast('復元をやめました'); return; }
    await db.askPersist();
    // 画像を先に入れる
    let i = 0;
    for (const [id, path] of Object.entries(files)) {
      i++;
      if (i % 10 === 0) toast(`画像を復元中… ${i} / ${nImg}`, 'busy');
      const f = zip.file(path);
      if (!f) continue;
      const ab = await f.async('arraybuffer');
      await db.put('blobs', { id, blob: new Blob([ab], { type: 'image/jpeg' }) });
    }
    // 上書きされる記録が使っていた古い blob は消す
    const ops = [];
    const orphan = [];
    for (const [store, list, ids] of [['drawings', data.drawings, db.drawingBlobIds], ['items', data.items, db.itemBlobIds]]) {
      for (const rec of list) {
        const old = await db.get(store, rec.id);
        if (old) { const keep = new Set(ids(rec)); for (const b of ids(old)) if (!keep.has(b)) orphan.push(b); }
        ops.push({ store, put: rec });
      }
    }
    for (const p of data.projects) ops.push({ store: 'projects', put: p });
    for (const b of orphan) ops.push({ store: 'blobs', del: b });
    await db.batch(ops);
    await loadProjects();
    toast(`復元しました（現場 ${data.projects.length}・項目 ${data.items.length}）`, 'ok', 4000);
    renderData();
  } catch (e) {
    toast('復元できません：' + errMsg(e), 'error');
  }
}
