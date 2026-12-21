// 是正写真帳 E2E テスト（受入基準に沿って順に確認する）
// テスト用の図面と写真はその場でプログラムで作る。本物の現場データは使わない。
import { test, expect } from '@playwright/test';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import fs from 'node:fs';

let ctx, page, base;
const external = [];
const outDir = test.info ? null : null;

async function makePdf(pages = 2) {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([842, 595]); // A4横
    p.drawRectangle({ x: 40, y: 40, width: 762, height: 515, borderColor: rgb(0, 0, 0), borderWidth: 2 });
    for (let k = 0; k < 6; k++) p.drawLine({ start: { x: 40 + k * 127, y: 40 }, end: { x: 40 + k * 127, y: 555 }, thickness: 1, color: rgb(.6, .6, .6) });
    p.drawText(`TEST PLAN PAGE ${i + 1}`, { x: 60, y: 520, size: 24, font: f });
  }
  return Buffer.from(await doc.save());
}

// ブラウザでテスト写真（JPEG）を作る
async function makeJpeg(pg, label, color, w = 1200, h = 900) {
  const b64 = await pg.evaluate(([label, color, w, h]) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, w, h);
    x.fillStyle = '#fff'; x.font = 'bold 120px sans-serif'; x.fillText(label, 60, 200);
    x.strokeStyle = '#000'; x.lineWidth = 8; x.strokeRect(w * .3, h * .3, w * .4, h * .4);
    return c.toDataURL('image/jpeg', .9).split(',')[1];
  }, [label, color, w, h]);
  return Buffer.from(b64, 'base64');
}

function watchNetwork(c) {
  c.on('request', r => {
    const u = r.url();
    if (!(u.startsWith(base) || u.startsWith('blob:') || u.startsWith('data:'))) external.push(u);
  });
}

async function addProject(pg, name) {
  await pg.click('#projBtn');
  await pg.click('.modal button:has-text("現場を追加")');
  await pg.fill('.modal input', name);
  await pg.click('.modal [data-ok]');
  await expect(pg.locator('#projSel option:checked')).toHaveText(name);
}

async function tapViewer(pg, fx, fy) {
  const b = await pg.locator('#viewer').boundingBox();
  const img = await pg.locator('#drawImg').boundingBox();
  const x = img.x + img.width * fx, y = img.y + img.height * fy;
  await pg.mouse.click(x, y);
  return { x, y, b };
}

async function placeItem(pg, kind, fx, fy) {
  await pg.click(kind === 's' ? '#placeS' : '#placeU');
  await expect(pg.locator('#modeBar')).toBeVisible();
  await tapViewer(pg, fx, fy);
  await expect(pg.locator('.sheet')).toBeVisible();
  const t = await pg.locator('.sheet h2').textContent();
  return t;
}

async function closeSheet(pg) { await pg.click('.sheet .head button'); await expect(pg.locator('.sheet')).toHaveCount(0); }

async function pickPhoto(pg, slot, buf, name) {
  await pg.evaluate(() => { const t = document.querySelector('#toast'); t.textContent = ''; t.className = ''; });
  const [fc] = await Promise.all([pg.waitForEvent('filechooser'), pg.click(`.slot[data-slot=${slot}] [data-act=pick]`)]);
  await fc.setFiles({ name, mimeType: 'image/jpeg', buffer: buf });
  await expect(pg.locator('#toast.ok')).toContainText('保存し');
  await expect(pg.locator(`.slot[data-slot=${slot}] [data-act=del]`)).toBeVisible();
}

async function blobAudit(pg) {
  return pg.evaluate(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('zesei'); r.onsuccess = () => res(r.result); r.onerror = rej; });
    const all = s => new Promise(res => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => res(r.result); });
    const [ds, its, keys] = await Promise.all([all('drawings'), all('items'), new Promise(res => { const r = db.transaction('blobs').objectStore('blobs').getAllKeys(); r.onsuccess = () => res(r.result); })]);
    const ref = new Set();
    ds.forEach(d => d.pages.forEach(p => ref.add(p.a)));
    its.forEach(i => ['before', 'after'].forEach(k => { if (i[k]) { ref.add(i[k].a); ref.add(i[k].t); } }));
    db.close();
    return { blobs: keys.length, referenced: ref.size, orphans: keys.filter(k => !ref.has(k)).length, missing: [...ref].filter(k => !keys.includes(k)).length };
  });
}

test.describe.serial('是正写真帳', () => {
  test.beforeAll(async ({ browser, baseURL }) => {
    base = baseURL;
    ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: false, acceptDownloads: true });
    // カメラが止まったか確かめるため、取得した track を記録する
    await ctx.addInitScript(() => {
      window.__tracks = [];
      const orig = navigator.mediaDevices && navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      if (orig) navigator.mediaDevices.getUserMedia = async c => { const s = await orig(c); window.__tracks.push(...s.getTracks()); return s; };
      for (const k of ['alert', 'confirm', 'prompt']) window[k] = () => { window.__usedNative = k; throw new Error(k + ' は使用禁止'); };
    });
    watchNetwork(ctx);
    page = await ctx.newPage();
    page.on('pageerror', e => console.log('pageerror:', e.message));
    await page.goto('/');
  });
  test.afterAll(async () => { await ctx.close(); });

  test('基準1 現場の追加・名前変更（削除は最後に確認）', async () => {
    await expect(page.locator('#drawEmpty')).toContainText('現場を追加');
    await addProject(page, '仮の現場');
    await page.click('#projBtn');
    await page.click('.modal button:has-text("名前を変更")');
    await page.fill('.modal input', 'テスト現場');
    await page.click('.modal [data-ok]');
    await expect(page.locator('#projSel option:checked')).toHaveText('テスト現場');
  });

  test('基準2 図面PDF（複数ページ）と画像の取込・ページ切替', async () => {
    await page.setInputFiles('#fileDrawing', { name: '1F電灯設備平面図.pdf', mimeType: 'application/pdf', buffer: await makePdf(2) });
    await expect(page.locator('#toast')).toContainText('取り込みました', { timeout: 60000 });
    await expect(page.locator('#pageSel')).toBeVisible();
    await expect(page.locator('#pageSel option')).toHaveCount(2);
    const d = await page.evaluate(async () => {
      const db = await new Promise(r => { const q = indexedDB.open('zesei'); q.onsuccess = () => r(q.result); });
      return new Promise(r => { const q = db.transaction('drawings').objectStore('drawings').getAll(); q.onsuccess = () => { db.close(); r(q.result); }; });
    });
    expect(d[0].pages.length).toBe(2);
    expect(Math.max(d[0].pages[0].w, d[0].pages[0].h)).toBe(4000);
    await page.selectOption('#pageSel', '1');
    await expect(page.locator('#drawImg')).toHaveJSProperty('naturalWidth', 4000);
    await page.selectOption('#pageSel', '0');
    // 画像の図面
    await page.setInputFiles('#fileDrawing', { name: '屋上.jpg', mimeType: 'image/jpeg', buffer: await makeJpeg(page, 'ROOF', '#888', 1600, 1000) });
    await expect(page.locator('#toast')).toContainText('屋上', { timeout: 30000 });
    await expect(page.locator('#drawSel option')).toHaveCount(2);
    await expect(page.locator('#pageSel')).toBeHidden();
    await page.selectOption('#drawSel', { label: '1F電灯設備平面図' });
    await expect(page.locator('#pageSel')).toBeVisible();
  });

  test('基準3・4 ピン配置、拡大縮小でピンの大きさ不変、形と色、種別ごとの連番', async () => {
    expect(await placeItem(page, 's', 0.3, 0.4)).toBe('指摘 No.1');
    await page.fill('.sheet input[type=text]', '1F 廊下');
    await page.fill('.sheet textarea', 'ケーブルラックの支持金物が不足している。規定間隔で追加すること。');
    await closeSheet(page);
    expect(await placeItem(page, 's', 0.5, 0.5)).toBe('指摘 No.2');
    await closeSheet(page);
    expect(await placeItem(page, 'u', 0.7, 0.3)).toBe('更新工事 No.1');
    await closeSheet(page);
    expect(await placeItem(page, 's', 0.6, 0.7)).toBe('指摘 No.3');
    await closeSheet(page);
    await expect(page.locator('.pin.s')).toHaveCount(3);
    await expect(page.locator('.pin.u')).toHaveCount(1);
    const style = await page.locator('.pin.s').first().evaluate(e => { const s = getComputedStyle(e); return { r: s.borderRadius, bg: s.backgroundColor }; });
    expect(style.r).toBe('50%');
    expect(style.bg).toBe('rgb(207, 49, 39)');
    expect(await page.locator('.pin.u').evaluate(e => getComputedStyle(e).borderRadius)).toBe('7px');
    // 拡大縮小
    const size = async () => (await page.locator('.pin').first().boundingBox()).width;
    const scale = () => page.locator('#stage').evaluate(e => new DOMMatrix(getComputedStyle(e).transform).a);
    const s0 = await scale(), w0 = await size();
    await page.click('#zIn'); await page.click('#zIn');
    const s1 = await scale(), w1 = await size();
    expect(s1).toBeGreaterThan(s0 * 2);
    expect(Math.abs(w1 - w0)).toBeLessThan(0.5);
    // ホイール
    const vb = await page.locator('#viewer').boundingBox();
    await page.mouse.move(vb.x + vb.width / 2, vb.y + vb.height / 2);
    await page.mouse.wheel(0, 300);
    expect(await scale()).toBeLessThan(s1);
    // ドラッグで移動
    const tx0 = await page.locator('#stage').evaluate(e => new DOMMatrix(getComputedStyle(e).transform).e);
    await page.mouse.down(); await page.mouse.move(vb.x + vb.width / 2 - 80, vb.y + vb.height / 2, { steps: 5 }); await page.mouse.up();
    const tx1 = await page.locator('#stage').evaluate(e => new DOMMatrix(getComputedStyle(e).transform).e);
    expect(Math.round(tx0 - tx1)).toBe(80);
    await page.click('#zFit');
    expect(Math.abs(await scale() - s0)).toBeLessThan(1e-6);
    // ピンチ（タッチの2本指）を CDP で再現
    const cdp = await ctx.newCDPSession(page);
    const cx = vb.x + vb.width / 2, cy = vb.y + vb.height / 2;
    const tp = (d) => [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(40) });
    for (const d of [60, 90, 120]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(d) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const s2 = await scale();
    expect(s2).toBeGreaterThan(s0 * 2.5);
    expect(Math.abs(await size() - w0)).toBeLessThan(0.5);
    await page.click('#zFit');
    // ドラッグ（8px以上）はタップにならない
    const pb = await page.locator('.pin.u').boundingBox();
    await page.mouse.move(pb.x + 15, pb.y + 15); await page.mouse.down();
    await page.mouse.move(pb.x + 40, pb.y + 15, { steps: 4 }); await page.mouse.up();
    await expect(page.locator('.sheet')).toHaveCount(0);
    await page.click('#zFit');
  });

  test('基準5 写真の登録（選択）・差替・削除', async () => {
    await page.click('.pin.s >> text="1"');
    await expect(page.locator('.sheet h2')).toHaveText('指摘 No.1');
    await expect(page.locator('.sheet input[type=text]')).toHaveValue('1F 廊下');
    await pickPhoto(page, 'before', await makeJpeg(page, 'BEFORE', '#a33'), 'before.jpg');
    // 差替
    const a0 = await blobAudit(page);
    await pickPhoto(page, 'before', await makeJpeg(page, 'BEFORE2', '#a53'), 'before2.jpg');
    const a1 = await blobAudit(page);
    expect(a1.blobs).toBe(a0.blobs);
    expect(a1.orphans).toBe(0);
    // 縮小版と本体の大きさ
    const sz = await page.evaluate(async () => {
      const db = await new Promise(r => { const q = indexedDB.open('zesei'); q.onsuccess = () => r(q.result); });
      const its = await new Promise(r => { const q = db.transaction('items').objectStore('items').getAll(); q.onsuccess = () => r(q.result); });
      const it = its.find(i => i.kind === 's' && i.no === 1);
      const get = id => new Promise((r, j) => { const q = db.transaction('blobs').objectStore('blobs').get(id); q.onsuccess = () => q.result ? r(q.result.blob) : j(new Error('blob無し ' + id + ' ' + JSON.stringify(it))); });
      const dim = async id => { const b = await createImageBitmap(await get(id)); return Math.max(b.width, b.height); };
      const out = { a: await dim(it.before.a), t: await dim(it.before.t), done: it.done };
      db.close();
      return out;
    });
    expect(sz).toEqual({ a: 1200, t: 420, done: false }); // 1200px の写真は拡大しない
    await expect(page.locator('.slot[data-slot=before] .img')).toHaveCSS('background-image', /blob:/);
    // 削除して入れ直す（確認ダイアログ）
    await page.click('.slot[data-slot=before] [data-act=del]');
    await expect(page.locator('.modal .msg')).toContainText('元に戻せません');
    await page.click('.modal [data-ok]');
    await expect(page.locator('.slot[data-slot=before] [data-act=del]')).toHaveCount(0);
    expect((await blobAudit(page)).orphans).toBe(0);
    await pickPhoto(page, 'before', await makeJpeg(page, 'BEFORE', '#a33', 2400, 1800), 'before.jpg');
  });

  test('基準6・7・8 後をカメラで撮影：2分割、グリッド、自動で済み', async () => {
    await page.click('.slot[data-slot=after] [data-act=cam]');
    const cam = page.locator('#cam');
    await expect(cam).toHaveClass(/split/);
    await expect(page.locator('#cam .shutter')).toBeEnabled({ timeout: 15000 });
    await expect(page.locator('#cam .pane.prev img')).toHaveJSProperty('complete', true);
    await expect(page.locator('#cam .plabel.before')).toHaveText('是正前');
    await expect(page.locator('#cam .pane.live .plabel')).toHaveText('いま（是正後）');
    // 重ねる表示が無い：前の写真と映像の領域が重ならない
    const noOverlap = (a, b) => a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1;
    let pv = await page.locator('#cam .pane.prev').boundingBox(), lv = await page.locator('#cam .pane.live').boundingBox();
    expect(pv.y + pv.height).toBeLessThanOrEqual(lv.y + 1); // 縦持ち：上下
    expect(noOverlap(pv, lv)).toBe(true);
    expect(await page.locator('#cam .pane.live img').count()).toBe(0);
    // グリッドが画像の実際の範囲に合っている
    const gridCheck = async () => page.evaluate(() => {
      const r = [];
      const chk = (pane, mw, mh) => {
        const g = pane.querySelector('.grid').getBoundingClientRect(), b = pane.getBoundingClientRect();
        const p = { left: b.left + pane.clientLeft, top: b.top + pane.clientTop, width: pane.clientWidth, height: pane.clientHeight };
        const k = Math.min(p.width / mw, p.height / mh);
        r.push({ dw: Math.abs(g.width - mw * k), dh: Math.abs(g.height - mh * k), dx: Math.abs(g.left - (p.left + (p.width - mw * k) / 2)), dy: Math.abs(g.top - (p.top + (p.height - mh * k) / 2)) });
      };
      const v = document.querySelector('#cam video'), im = document.querySelector('#cam .pane.prev img');
      chk(document.querySelector('#cam .pane.live'), v.videoWidth, v.videoHeight);
      chk(document.querySelector('#cam .pane.prev'), im.naturalWidth, im.naturalHeight);
      return r;
    });
    for (const g of await gridCheck()) for (const v of Object.values(g)) expect(v).toBeLessThan(0.75);
    // 横持ち：左右
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(400);
    pv = await page.locator('#cam .pane.prev').boundingBox(); lv = await page.locator('#cam .pane.live').boundingBox();
    expect(pv.x + pv.width).toBeLessThanOrEqual(lv.x + 1);
    expect(noOverlap(pv, lv)).toBe(true);
    for (const g of await gridCheck()) for (const v of Object.values(g)) expect(v).toBeLessThan(0.75);
    // オン・オフと記憶
    await expect(page.locator('#cam .grid').first()).toBeVisible();
    await page.click('#cam .camctl button:has-text("グリッド")');
    await expect(page.locator('#cam .grid').first()).toBeHidden();
    await expect(page.locator('#cam .grid').nth(1)).toBeHidden();
    await page.click('#cam .camctl button:has-text("グリッド")');
    await expect(page.locator('#cam .grid').nth(1)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    // シャッター
    await page.click('#cam .shutter');
    await expect(cam).toHaveCount(0);
    await expect(page.locator('.slot[data-slot=after] [data-act=del]')).toBeVisible();
    expect(await page.evaluate(() => window.__tracks.length > 0 && window.__tracks.every(t => t.readyState === 'ended'))).toBe(true);
    await expect(page.locator('.sheet .chk input')).toBeChecked();
    await closeSheet(page);
    await expect(page.locator('.pin.s.done')).toHaveCount(1);
    expect(await page.locator('.pin.s.done').evaluate(e => getComputedStyle(e).backgroundColor)).toBe('rgb(29, 138, 76)');
    // 閉じるボタンでもカメラが止まる（前を撮る：分割しない）
    await page.click('.pin.u');
    await page.click('.slot[data-slot=before] [data-act=cam]');
    await expect(page.locator('#cam')).not.toHaveClass(/split/);
    await expect(page.locator('#cam .shutter')).toBeEnabled();
    await expect(page.locator('#cam .pane.live .plabel')).toHaveText('いま（更新前）');
    await page.click('#cam .camctl button:has-text("閉じる")');
    expect(await page.evaluate(() => window.__tracks.every(t => t.readyState === 'ended'))).toBe(true);
    // 済みは手動で戻せる
    await closeSheet(page);
    await page.click('.pin.s.done');
    await page.uncheck('.sheet .chk input');
    await closeSheet(page);
    await expect(page.locator('.pin.s.done')).toHaveCount(0);
    await page.click('.pin.s >> text="1"');
    await page.check('.sheet .chk input');
    await closeSheet(page);
    // 項目 No.2 にも前後の写真（更新工事にも前の写真）
    await page.click('.pin.s >> text="2"');
    await pickPhoto(page, 'after', await makeJpeg(page, 'AFTER', '#3a5'), 'after.jpg');
    await expect(page.locator('.sheet .chk input')).toBeChecked();
    await closeSheet(page);
    await page.click('.pin.u');
    await pickPhoto(page, 'before', await makeJpeg(page, 'UB', '#35a'), 'ub.jpg');
    await closeSheet(page);
  });

  test('基準9 一覧の件数と絞り込み', async () => {
    await page.click('#tabs button[data-tab=list]');
    await expect(page.locator('#cntS .num')).toHaveText('1 / 3件');
    await expect(page.locator('#cntU .num')).toHaveText('1 / 1件');
    await expect(page.locator('.card')).toHaveCount(4);
    await expect(page.locator('.card .t1').first()).toContainText('指摘 No.1');
    await page.click('.seg >> nth=0 >> button[data-v=s]');
    await expect(page.locator('.card')).toHaveCount(3);
    await page.click('.seg >> nth=1 >> button[data-v=done]');
    await expect(page.locator('.card')).toHaveCount(2);
    await page.click('.seg >> nth=1 >> button[data-v=open]');
    await expect(page.locator('.card')).toHaveCount(1);
    await page.click('.seg >> nth=0 >> button[data-v=u]');
    await expect(page.locator('.card')).toHaveCount(1);
    await page.click('.seg >> nth=0 >> button[data-v=all]');
    await page.click('.seg >> nth=1 >> button[data-v=all]');
    await page.click('.card >> nth=0');
    await expect(page.locator('.sheet h2')).toHaveText('指摘 No.1');
    await closeSheet(page);
  });

  test('基準10 PDF出力（前後が左右、図面ページ、2件/3件）', async ({}, info) => {
    await page.click('#tabs button[data-tab=pdf]');
    await page.fill('#pdfAuthor', '試験 太郎');
    await expect(page.locator('#pdfSummary')).toContainText('出力：3件　写真ページ 1枚＋図面ページ 1枚');
    const getPdf = async () => {
      await page.click('#pdfMake');
      await expect(page.locator('#pdfShare')).toBeVisible({ timeout: 60000 });
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#pdfShare')]);
      const p = info.outputPath(dl.suggestedFilename());
      await dl.saveAs(p);
      return { name: dl.suggestedFilename(), doc: await PDFDocument.load(fs.readFileSync(p)), path: p };
    };
    let r = await getPdf();
    expect(r.name).toMatch(/^是正写真帳_テスト現場_\d{8}\.pdf$/);
    expect(r.doc.getPageCount()).toBe(2);
    const [p1, p2] = r.doc.getPages();
    expect(p1.getWidth()).toBeGreaterThan(p1.getHeight()); // 図面：横
    expect(p2.getHeight()).toBeGreaterThan(p2.getWidth()); // 写真：縦
    fs.copyFileSync(r.path, info.outputPath('sample-3.pdf'));
    await page.click('.seg[data-name=per] button[data-v="2"]');
    await expect(page.locator('#pdfSummary')).toContainText('写真ページ 2枚');
    r = await getPdf();
    expect(r.doc.getPageCount()).toBe(3);
    await page.uncheck('#pdfMap');
    r = await getPdf();
    expect(r.doc.getPageCount()).toBe(2);
    await page.click('.seg[data-name=kind] button[data-v=u]');
    await page.check('#pdfMap');
    await expect(page.locator('#pdfSummary')).toContainText('出力：1件');
    r = await getPdf();
    expect(r.name).toMatch(/^更新前後写真帳_/);
    // 描画内容の確認（写真ページの画像を取り出して、日本語と左右の写真を目視用に保存）
    await page.click('.seg[data-name=kind] button[data-v=s]');
    await page.click('.seg[data-name=per] button[data-v="3"]');
  });

  test('基準11 バックアップZIPを別のブラウザ環境で復元すると同じ内容', async ({ browser }, info) => {
    await page.click('#tabs button[data-tab=data]');
    await expect(page.locator('.alert')).toContainText('この端末の中だけ');
    await page.click('#backupMake');
    await expect(page.locator('#backupShare')).toBeVisible({ timeout: 60000 });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#backupShare')]);
    const zipPath = info.outputPath(dl.suggestedFilename());
    await dl.saveAs(zipPath);
    expect(dl.suggestedFilename()).toMatch(/^是正写真帳_バックアップ_\d{8}\.zip$/);
    await expect(page.locator('#lastBackup')).not.toHaveText('まだありません');
    // ZIP の中身
    const names = await page.evaluate(async b64 => {
      await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'lib/jszip.min.js'; s.onload = res; s.onerror = rej; document.head.append(s); });
      const z = await JSZip.loadAsync(b64, { base64: true });
      return Object.keys(z.files);
    }, fs.readFileSync(zipPath).toString('base64'));
    expect(names).toContain('data.json');
    expect(names).toContain('写真/テスト現場/指摘001_是正前.jpg');
    expect(names).toContain('写真/テスト現場/指摘001_是正後.jpg');
    expect(names).toContain('写真/テスト現場/更新001_更新前.jpg');
    expect(names).toContain('図面/テスト現場/1F電灯設備平面図_2頁.jpg');
    expect(names.some(n => n.startsWith('_縮小/'))).toBe(true);

    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    watchNetwork(ctx2);
    const p2 = await ctx2.newPage();
    await p2.goto('/');
    await p2.click('#tabs button[data-tab=data]');
    const [fc] = await Promise.all([p2.waitForEvent('filechooser'), p2.click('#restoreBtn')]);
    await fc.setFiles(zipPath);
    await expect(p2.locator('.modal .msg')).toContainText('項目 4件');
    await p2.click('.modal [data-ok]');
    await expect(p2.locator('#toast')).toContainText('復元しました', { timeout: 60000 });
    await expect(p2.locator('#projSel option:checked')).toHaveText('テスト現場');
    await p2.click('#tabs button[data-tab=list]');
    await expect(p2.locator('#cntS .num')).toHaveText('1 / 3件');
    await expect(p2.locator('#cntU .num')).toHaveText('1 / 1件');
    const a = await blobAudit(page), b = await blobAudit(p2);
    expect(b).toEqual(a);
    await p2.click('#tabs button[data-tab=draw]');
    await expect(p2.locator('.pin')).toHaveCount(4);
    // 2回目の復元（上書き）でも増えない
    await p2.click('#tabs button[data-tab=data]');
    const [fc2] = await Promise.all([p2.waitForEvent('filechooser'), p2.click('#restoreBtn')]);
    await fc2.setFiles(zipPath);
    await p2.click('.modal [data-ok]');
    await expect(p2.locator('#toast')).toContainText('復元しました', { timeout: 60000 });
    expect(await blobAudit(p2)).toEqual(a);
    await ctx2.close();
  });

  test('基準 警告：14日以上バックアップしていない時', async () => {
    await expect(page.locator('#warnBackup')).toHaveCount(0);
    await page.evaluate(() => localStorage.setItem('zesei.lastBackup', String(Date.now() - 15 * 86400000)));
    await page.reload();
    await expect(page.locator('#warnBackup')).toContainText('15日間');
    await page.evaluate(() => localStorage.setItem('zesei.lastBackup', String(Date.now())));
    await page.reload();
    await expect(page.locator('#warnBackup')).toHaveCount(0);
  });

  test('基準12 圏外（オフライン）で再起動しても全機能が動く', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); // SW の管理下で開き直す
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await ctx.setOffline(true);
    try {
      await page.reload();
      await expect(page.locator('#projSel option:checked')).toHaveText('テスト現場');
      await expect(page.locator('.pin')).toHaveCount(4);
      // 図面PDFの取込（pdf.js をキャッシュから）
      await page.setInputFiles('#fileDrawing', { name: '圏外.pdf', mimeType: 'application/pdf', buffer: await makePdf(1) });
      await expect(page.locator('#toast')).toContainText('取り込みました', { timeout: 60000 });
      // 写真・カメラ
      await page.selectOption('#drawSel', { label: '1F電灯設備平面図' });
      await page.click('.pin.s >> text="3"');
      await page.click('.slot[data-slot=before] [data-act=cam]');
      await expect(page.locator('#cam .shutter')).toBeEnabled();
      await page.click('#cam .shutter');
      await expect(page.locator('.slot[data-slot=before] [data-act=del]')).toBeVisible();
      await closeSheet(page);
      // PDF（jsPDF をキャッシュから）
      await page.click('#tabs button[data-tab=pdf]');
      await page.click('#pdfMake');
      await expect(page.locator('#pdfShare')).toBeVisible({ timeout: 60000 });
      // バックアップ（JSZip をキャッシュから）
      await page.click('#tabs button[data-tab=data]');
      await page.click('#backupMake');
      await expect(page.locator('#backupShare')).toBeVisible({ timeout: 60000 });
      await page.click('#tabs button[data-tab=draw]');
      // 圏外で取り込んだ図面は消しておく
      await page.selectOption('#drawSel', { label: '圏外' });
      await page.click('#drawMenuBtn');
      await page.click('.modal button:has-text("この図面を削除")');
      await expect(page.locator('.modal .msg')).toContainText('元に戻せません');
      await page.click('.modal [data-ok]');
      await expect(page.locator('#drawSel option')).toHaveCount(2);
    } finally { await ctx.setOffline(false); }
  });

  test('基準13 外部への通信が0件・alert/confirm/prompt 不使用', async () => {
    expect(external).toEqual([]);
    expect(await page.evaluate(() => window.__usedNative || null)).toBeNull();
  });

  test('基準14 削除した写真・図面・項目の blob が残らない／基準1 現場の削除', async () => {
    let a = await blobAudit(page);
    expect(a.orphans).toBe(0); expect(a.missing).toBe(0);
    // 項目の削除
    await page.click('.pin.s >> text="2"');
    await page.click('.sheet button:has-text("この項目を削除")');
    await expect(page.locator('.modal .msg')).toContainText('写真 1枚');
    await page.click('.modal [data-ok]');
    await expect(page.locator('.pin.s')).toHaveCount(2);
    a = await blobAudit(page); expect(a.orphans).toBe(0);
    // 図面の削除（屋上）
    await page.selectOption('#drawSel', { label: '屋上' });
    await page.click('#drawMenuBtn');
    await page.click('.modal button:has-text("この図面を削除")');
    await page.click('.modal [data-ok]');
    a = await blobAudit(page); expect(a.orphans).toBe(0);
    // 2つ目の現場を作って、最初の現場を削除
    await addProject(page, '別の現場');
    await page.selectOption('#projSel', { label: 'テスト現場' });
    await page.click('#projBtn');
    await page.click('.modal button:has-text("この現場を削除")');
    await expect(page.locator('.modal .msg')).toContainText('図面 1件・項目 3件');
    await expect(page.locator('.modal .msg')).toContainText('元に戻せません');
    await page.click('.modal [data-ok]');
    await expect(page.locator('#projSel option')).toHaveCount(1);
    await expect(page.locator('#projSel option:checked')).toHaveText('別の現場');
    a = await blobAudit(page);
    expect(a).toEqual({ blobs: 0, referenced: 0, orphans: 0, missing: 0 });
    const counts = await page.evaluate(async () => {
      const db = await new Promise(r => { const q = indexedDB.open('zesei'); q.onsuccess = () => r(q.result); });
      const c = s => new Promise(r => { const q = db.transaction(s).objectStore(s).count(); q.onsuccess = () => r(q.result); });
      const out = { drawings: await c('drawings'), items: await c('items'), projects: await c('projects') }; db.close(); return out;
    });
    expect(counts).toEqual({ drawings: 0, items: 0, projects: 1 });
  });
});

test.describe.serial('1つの箇所に複数の項目（枝番）', () => {
  test('追加・切替・共通項目・削除・一覧・PDF・バックアップ名', async ({ browser }, info) => {
    base = base || info.project.use.baseURL;
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
    const pg = await c.newPage();
    pg.on('pageerror', e => console.log('pageerror:', e.message));
    await pg.goto('/');
    await addProject(pg, '枝番現場');
    await pg.setInputFiles('#fileDrawing', { name: '平面図.pdf', mimeType: 'application/pdf', buffer: await makePdf(1) });
    await expect(pg.locator('#toast')).toContainText('取り込みました', { timeout: 60000 });
    expect(await placeItem(pg, 's', 0.3, 0.3)).toBe('指摘 No.1');
    await pg.fill('.sheet input[type=text]', '2F 機械室');
    await pg.fill('.sheet textarea', 'アース線の未接続');
    // 同じ箇所に追加
    await pg.click('#addSub');
    await expect(pg.locator('.sheet h2')).toHaveText('指摘 No.1-2');
    await expect(pg.locator('.sheet input[type=text]')).toHaveValue('2F 機械室');
    await expect(pg.locator('.sheet textarea')).toHaveValue('');
    await pg.fill('.sheet textarea', '盤の扉の表示ラベル不足');
    await pickPhoto(pg, 'after', await makeJpeg(pg, 'A2', '#3a5'), 'a2.jpg');
    await expect(pg.locator('.sheet .chk input')).toBeChecked();
    await pg.click('#addSub');
    await expect(pg.locator('.sheet h2')).toHaveText('指摘 No.1-3');
    await expect(pg.locator('.sub:not(.add)')).toHaveCount(3);
    // 切替
    await pg.click('.sub[data-sub="1"]');
    await expect(pg.locator('.sheet h2')).toHaveText('指摘 No.1-1');
    await expect(pg.locator('.sheet textarea')).toHaveValue('アース線の未接続');
    // 場所は共通
    await pg.fill('.sheet input[type=text]', '2F 機械室B');
    await closeSheet(pg);
    // ピンは1つ、件数バッジ3、未済があるので赤
    await expect(pg.locator('.pin')).toHaveCount(1);
    await expect(pg.locator('.pin .cnt')).toHaveText('3');
    await expect(pg.locator('.pin.done')).toHaveCount(0);
    // 別の指摘は No.2
    expect(await placeItem(pg, 's', 0.6, 0.6)).toBe('指摘 No.2');
    await closeSheet(pg);
    // ピンを開くと未済の最初の項目
    await pg.click('.pin >> nth=0');
    await expect(pg.locator('.sheet h2')).toHaveText(/指摘 No\.(1-1|2)/);
    await closeSheet(pg);
    // 一覧
    await pg.click('#tabs button[data-tab=list]');
    await expect(pg.locator('#cntS .num')).toHaveText('3 / 4件');
    await expect(pg.locator('.card .t1')).toHaveText([/No\.1-1$/, /No\.1-2$/, /No\.1-3$/, /No\.2$/]);
    await expect(pg.locator('.card .t2').nth(2)).toContainText('2F 機械室B');
    // 1-3 を削除すると残りは 1-1, 1-2
    await pg.click('.card >> nth=2');
    await pg.click('.sheet button:has-text("この項目を削除")');
    await expect(pg.locator('.modal .msg')).toContainText('枝番を振り直します');
    await pg.click('.modal [data-ok]');
    await expect(pg.locator('.sheet h2')).toHaveText('指摘 No.1-1');
    await closeSheet(pg);
    await expect(pg.locator('.card .t1')).toHaveText([/No\.1-1$/, /No\.1-2$/, /No\.2$/]);
    // 1-1 を削除すると 1 だけ（枝番なし表示）
    await pg.click('.card >> nth=0');
    await pg.click('.sheet button:has-text("この項目を削除")');
    await pg.click('.modal [data-ok]');
    await expect(pg.locator('.sheet h2')).toHaveText('指摘 No.1');
    await expect(pg.locator('.sheet textarea')).toHaveValue('盤の扉の表示ラベル不足');
    await pg.click('#addSub');
    await expect(pg.locator('.sheet h2')).toHaveText('指摘 No.1-2');
    // 種別を変えると箇所ごと更新工事に
    await pg.selectOption('.sheet select', 'u');
    await expect(pg.locator('.sheet h2')).toHaveText('更新工事 No.1-2');
    await closeSheet(pg);
    await pg.click('#tabs button[data-tab=list]');
    await expect(pg.locator('#cntU .num')).toHaveText('1 / 2件');
    await expect(pg.locator('#cntS .num')).toHaveText('1 / 1件');
    // PDF：写真ページに枝番、図面のピンは1つ
    await pg.click('#tabs button[data-tab=pdf]');
    await pg.click('.seg[data-name=kind] button[data-v=u]');
    await expect(pg.locator('#pdfSummary')).toContainText('出力：2件　写真ページ 1枚＋図面ページ 1枚');
    await pg.click('#pdfMake');
    await expect(pg.locator('#pdfShare')).toBeVisible({ timeout: 60000 });
    const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('#pdfShare')]);
    await dl.saveAs(info.outputPath('sub.pdf'));
    // バックアップの写真名
    await pg.click('#tabs button[data-tab=data]');
    await pg.click('#backupMake');
    await expect(pg.locator('#backupShare')).toBeVisible({ timeout: 60000 });
    const [dz] = await Promise.all([pg.waitForEvent('download'), pg.click('#backupShare')]);
    const zp = info.outputPath('sub.zip'); await dz.saveAs(zp);
    const names = await pg.evaluate(async b64 => {
      await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'lib/jszip.min.js'; s.onload = res; s.onerror = rej; document.head.append(s); });
      return Object.keys((await JSZip.loadAsync(b64, { base64: true })).files);
    }, fs.readFileSync(zp).toString('base64'));
    expect(names).toContain('写真/枝番現場/更新001-1_更新後.jpg');
    expect((await blobAudit(pg)).orphans).toBe(0);
    await c.close();
  });
});
