// 一覧タブ
import { $, h } from './util.js';
import * as db from './db.js';
import { state, KIND, onChange, sortItems, drawingName, pref, label, groupSizes } from './store.js';
import { openSheet } from './sheet.js';

let urls = [];
const filt = { kind: pref.get('listKind', 'all'), st: pref.get('listSt', 'all') };

export function initList() {
  onChange(() => { if (!$('#tab-list').classList.contains('hidden')) renderList(); });
}

function seg(opts, val, set) {
  return h('div', { class: 'seg' }, opts.map(([v, l]) =>
    h('button', { class: v === val ? 'on' : '', 'data-v': v, onclick: () => { set(v); renderList(); } }, l)));
}

export function renderList() {
  const root = $('#tab-list');
  for (const u of urls) URL.revokeObjectURL(u);
  urls = [];
  if (!state.project) { root.replaceChildren(h('div', { class: 'empty', text: '現場がありません。上の「現場」ボタンから追加してください。' })); return; }
  const its = state.items;
  const cnt = k => { const a = its.filter(i => i.kind === k); return { all: a.length, open: a.filter(i => !i.done).length }; };
  const cs = cnt('s'), cu = cnt('u');
  const sizes = groupSizes(its);
  const list = sortItems(its.filter(i => (filt.kind === 'all' || i.kind === filt.kind) &&
    (filt.st === 'all' || (filt.st === 'open' ? !i.done : i.done))));
  root.replaceChildren(
    h('div', { class: 'counts' },
      h('div', { class: 'count', id: 'cntS' }, h('div', { class: 'lbl', text: '指摘　未是正 / 全件' }),
        h('div', { class: 'num' }, h('span', { class: 'open', text: cs.open }), h('small', { text: ` / ${cs.all}件` }))),
      h('div', { class: 'count', id: 'cntU' }, h('div', { class: 'lbl', text: '更新工事　未更新 / 全件' }),
        h('div', { class: 'num' }, h('span', { class: 'open', text: cu.open }), h('small', { text: ` / ${cu.all}件` })))),
    seg([['all', '全部'], ['s', '指摘'], ['u', '更新']], filt.kind, v => { filt.kind = v; pref.set('listKind', v); }),
    seg([['all', '全部'], ['open', '未'], ['done', '済']], filt.st, v => { filt.st = v; pref.set('listSt', v); }),
    h('div', { class: 'note', id: 'listCount', style: { margin: '4px 2px 8px' }, text: `${list.length}件を表示` }),
    list.length ? h('div', { id: 'cards' }, list.map(i => card(i, sizes))) : h('div', { class: 'empty', text: its.length ? '条件に合う項目はありません。' : '項目がありません。図面タブでピンを置いてください。' }));
}

function card(it, sizes) {
  const K = KIND[it.kind];
  const ph = ['before', 'after'].map(slot => {
    const d = h('div', { text: it[slot] ? '' : K[slot] });
    if (it[slot]) db.getBlob(it[slot].t).then(b => { if (b) { const u = URL.createObjectURL(b); urls.push(u); d.style.backgroundImage = `url("${u}")`; } });
    return d;
  });
  return h('div', { class: 'card', 'data-id': it.id, onclick: () => openSheet(it) },
    h('div', { class: 'info' },
      h('div', { class: 't1' }, h('span', { class: 'tag' + (it.done ? ' done' : ''), text: it.done ? K.closed : K.open }),
        h('span', { text: `${K.name} No.${label(it, sizes)}` })),
      h('div', { class: 't2', text: `${drawingName(it.drawingId)}${it.place ? '　' + it.place : ''}` }),
      it.note ? h('div', { class: 't3', text: it.note }) : null),
    h('div', { class: 'ph' }, ph));
}
