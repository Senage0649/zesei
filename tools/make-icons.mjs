// アイコンPNGを作る（開発用。node tools/make-icons.mjs）
import { chromium } from '@playwright/test';
import fs from 'node:fs';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const page = await browser.newPage();
const out = await page.evaluate(() => {
  const draw = (S, maskSafe) => {
    const c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d');
    x.fillStyle = '#cf3127'; x.fillRect(0, 0, S, S);
    const k = maskSafe ? 0.78 : 0.9; // マスク時の安全域
    x.save(); x.translate(S / 2, S / 2); x.scale(S * k / 100, S * k / 100); x.translate(-50, -50);
    // 左右2枚の写真枠
    const frame = (fx, fill) => {
      x.fillStyle = '#fff'; x.beginPath(); x.roundRect(fx, 30, 40, 34, 4); x.fill();
      x.fillStyle = fill; x.beginPath(); x.moveTo(fx + 5, 59); x.lineTo(fx + 17, 43); x.lineTo(fx + 26, 53); x.lineTo(fx + 30, 48); x.lineTo(fx + 35, 59); x.closePath(); x.fill();
    };
    frame(6, '#e3a29d'); frame(54, '#9fd3b4');
    // 矢印
    x.fillStyle = '#fff'; x.beginPath(); x.moveTo(47, 42); x.lineTo(53, 47); x.lineTo(47, 52); x.closePath(); x.fill();
    // チェック
    x.strokeStyle = '#1d8a4c'; x.lineWidth = 5; x.lineCap = 'round'; x.lineJoin = 'round';
    x.beginPath(); x.arc(84, 30, 11, 0, Math.PI * 2); x.fillStyle = '#fff'; x.fill();
    x.beginPath(); x.moveTo(79, 30); x.lineTo(83, 34); x.lineTo(90, 26); x.stroke();
    // ピン
    x.fillStyle = '#fff'; x.beginPath(); x.arc(26, 80, 7, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.roundRect(40, 74, 54, 4, 2); x.fill(); x.beginPath(); x.roundRect(40, 83, 36, 4, 2); x.fill();
    x.restore();
    return c.toDataURL('image/png').split(',')[1];
  };
  return { i192: draw(192, true), i512: draw(512, true), apple: draw(180, false) };
});
fs.writeFileSync('icon-192.png', Buffer.from(out.i192, 'base64'));
fs.writeFileSync('icon-512.png', Buffer.from(out.i512, 'base64'));
fs.writeFileSync('apple-touch-icon.png', Buffer.from(out.apple, 'base64'));
await browser.close();
console.log('ok');
