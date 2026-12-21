// 是正写真帳：起動と全体（現場の切替、タブ、警告）
import { $, $$, h, toast, errMsg, confirmDialog, inputDialog, menuDialog } from './util.js';
import * as db from './db.js';
import { state, onChange, pref, loadProjects, selectProject, addProject, renameProject, deleteProject, projectCounts } from './store.js';
import { initViewer } from './viewer.js';
import { initSheet, closeSheet } from './sheet.js';
import { initList, renderList } from './list.js';
import { initPdf, renderPdf } from './pdf.js';
import { initData, renderData, BACKUP_DAYS } from './data.js';
import { closeCamera } from './camera.js';

let tab = 'draw';

function showTab(name) {
  tab = name;
  for (const b of $$('#tabs button')) b.classList.toggle('on', b.dataset.tab === name);
  for (const s of $$('section.tab')) s.classList.toggle('hidden', s.id !== 'tab-' + name);
  if (name === 'list') renderList();
  if (name === 'pdf') renderPdf();
  if (name === 'data') renderData();
}

function renderProjects() {
  const sel = $('#projSel');
  if (!state.projects.length) sel.replaceChildren(h('option', { value: '', text: '（現場がありません）' }));
  else sel.replaceChildren(...state.projects.map(p => h('option', { value: p.id, text: p.name })));
  sel.value = state.project ? state.project.id : '';
}

async function projectMenu() {
  const opts = [{ label: '＋ 現場を追加', value: 'add' }];
  if (state.project) opts.push({ label: '現場の名前を変更', value: 'rename' }, { label: 'この現場を削除', value: 'delete', danger: true });
  const v = await menuDialog({ title: state.project ? `現場：${state.project.name}` : '現場', options: opts });
  try {
    if (v === 'add') {
      const name = await inputDialog({ title: '現場を追加', placeholder: '例：○○ビル 改修工事' });
      if (name) { await addProject(name); toast(`現場「${name}」を追加しました`, 'ok'); }
    } else if (v === 'rename') {
      const name = await inputDialog({ title: '現場の名前', value: state.project.name });
      if (name) { await renameProject(name); toast('名前を変更しました', 'ok'); }
    } else if (v === 'delete') {
      const p = state.project;
      const c = await projectCounts(p.id);
      const ok = await confirmDialog({ title: '現場を削除', danger: true, ok: '削除する',
        message: `現場「${p.name}」を削除します。\n図面 ${c.drawings}件・項目 ${c.items}件・写真 ${c.photos}枚 がすべて消えます。\n元に戻せません。` });
      if (ok) { await deleteProject(p.id); toast('現場を削除しました', 'ok'); }
    }
  } catch (e) { toast('処理できません：' + errMsg(e), 'error'); }
}

// ---- 警告（ホーム画面に追加・バックアップ）----
function isStandalone() { return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches; }
function isMobile() { return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }

async function renderWarns() {
  const box = $('#warns');
  const ws = [];
  if (isMobile() && !isStandalone()) {
    ws.push(h('div', { class: 'warn', id: 'warnA2HS' }, h('span', {}, h('b', { text: 'ホーム画面に追加して使ってください。' }),
      ' Safariのままだと、しばらく開かなかった時にデータが消えることがあります（共有ボタン →「ホーム画面に追加」）。')));
  }
  try {
    const n = await db.count('items');
    if (n > 0) {
      const last = pref.get('lastBackup', 0);
      let since = last;
      if (!last) { const its = await db.getAll('items'); since = Math.min(...its.map(i => i.createdAt || Date.now())); }
      const days = Math.floor((Date.now() - since) / 86400000);
      if (days >= BACKUP_DAYS) {
        const go = h('button', { class: 'btn' }, 'データへ');
        go.addEventListener('click', () => showTab('data'));
        ws.push(h('div', { class: 'warn', id: 'warnBackup' }, h('span', {}, h('b', { text: last ? `${days}日間バックアップしていません。` : 'まだ一度もバックアップしていません。' }),
          ' 端末が壊れると写真がすべて消えます。'), go));
      }
    }
  } catch (e) { /* 無視 */ }
  box.replaceChildren(...ws);
}

function fatal(msg) {
  document.body.append(h('div', { class: 'fatal' }, h('h2', { text: 'データベースを開けません' }),
    h('p', { text: msg }),
    h('p', { text: 'プライベートブラウズ（シークレットモード）では使えません。通常のタブか、ホーム画面に追加したアプリで開いてください。端末の空き容量が少ない時も開けないことがあります。' })));
}

async function main() {
  try { await db.openDB(); } catch (e) { fatal(errMsg(e)); return; }
  initViewer(); initSheet(); initList(); initPdf(); initData();
  $('#tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { closeSheet(); showTab(b.dataset.tab); } });
  document.addEventListener('zesei:tab', e => { if (tab !== e.detail) showTab(e.detail); });
  document.addEventListener('zesei:backup', renderWarns);
  $('#projSel').addEventListener('change', e => { closeSheet(); selectProject(e.target.value); });
  $('#projBtn').addEventListener('click', projectMenu);
  onChange(what => {
    if (what === 'project' || what === 'project-name') {
      renderProjects();
      if (tab === 'list') renderList(); else if (tab === 'pdf') renderPdf(); else if (tab === 'data') renderData();
    }
    if (what === 'items' || what === 'project') renderWarns();
  });
  try { await loadProjects(); } catch (e) { toast('読み込めません：' + errMsg(e), 'error'); }
  renderWarns();
  window.addEventListener('pagehide', () => { closeCamera(); closeSheet(); });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e));
  }
}

main();
