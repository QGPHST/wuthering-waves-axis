#!/usr/bin/env node
/* ============================================================
 * WWAxis 安装器美术资源生成（可复现）
 *
 * 用法:  electron tools/build-installer-art.cjs
 * 输入:  docs/1.1.0/installer-federation/ 下的定稿素材
 *        assets/brand/logo-transparent.svg
 * 输出:  build/installer/assets/
 *        bg-setup.bmp / bg-progress.bmp / bg-finish.bmp  1024x576 背景
 *        btn-050.bmp ... btn-100.bmp                    青色主按钮（按缩放档位）
 *
 * 说明:  背景、徽记、人物、阴影与品牌图形预合成为安装器专用静态图片；
 *        路径、复选框、按钮、状态、错误与可翻译文字由 NSIS 原生控件呈现，
 *        因此背景不包含这些文字。
 * ============================================================ */

'use strict';

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'docs', '1.1.0', 'installer-federation');
const BRAND = path.join(ROOT, 'assets', 'brand', 'logo-transparent.svg');
const OUT = path.join(ROOT, 'build', 'installer', 'assets');
const SCALES = [50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100];

function dataUrl(file, mime) {
  return 'data:' + mime + ';base64,' + fs.readFileSync(file).toString('base64');
}

function buildHtml() {
  const sources = {
    skyrail: dataUrl(path.join(SRC, 'federation-skyrail-v2.png'), 'image/png'),
    emblem: dataUrl(path.join(SRC, 'new-federation-emblem.png'), 'image/png'),
    jinhsi: dataUrl(path.join(SRC, 'jinhsi.png'), 'image/png'),
    cartethyia: dataUrl(path.join(SRC, 'cartethyia.png'), 'image/png'),
    aemeath: dataUrl(path.join(SRC, 'aemeath.png'), 'image/png'),
    xin: dataUrl(path.join(SRC, 'xin.png'), 'image/png'),
    logo: dataUrl(BRAND, 'image/svg+xml')
  };
  return `<!doctype html><meta charset="utf-8"><title>WWAxis installer art</title>
<script>
const SOURCES = ${JSON.stringify(sources)};
const W = 1024, H = 576;
const images = {};
function loadImages() {
  const names = Object.keys(SOURCES);
  return Promise.all(names.map(name => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => { images[name] = img; resolve(); };
    img.onerror = () => reject(new Error('image load failed: ' + name));
    img.src = SOURCES[name];
  })));
}
function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
function drawBase(ctx) {
  // 1) 月夜站台细化版底图，居中等比填充
  const img = images.skyrail;
  const scale = Math.max(W / img.width, H / img.height);
  const dw = img.width * scale, dh = img.height * scale;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);

  // 2) 原型 article:before 的三层渐变（右侧深蓝操作区 + 顶部辉光 + 底部压暗）
  const vert = ctx.createLinearGradient(0, 0, 0, H);
  vert.addColorStop(0.59, 'rgba(19,20,63,0)');
  vert.addColorStop(0.71, 'rgba(19,20,63,0.208)');
  vert.addColorStop(0.88, 'rgba(23,23,72,0.086)');
  vert.addColorStop(1.00, 'rgba(19,22,61,0.231)');
  ctx.fillStyle = vert;
  ctx.fillRect(0, 0, W, H);

  const horiz = ctx.createLinearGradient(0, 0, W, 0);
  horiz.addColorStop(0.50, 'rgba(13,21,60,0)');
  horiz.addColorStop(0.55, 'rgba(13,21,60,0.314)');
  horiz.addColorStop(0.60, 'rgba(13,21,60,1)');
  horiz.addColorStop(1.00, 'rgba(11,17,49,1)');
  ctx.fillStyle = horiz;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.translate(0.76 * W, -0.18 * H);
  ctx.scale(1, 1.18 * H / (0.76 * W));
  const radial = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.SQRT2 * 0.76 * W);
  radial.addColorStop(0, 'rgba(39,73,143,0.314)');
  radial.addColorStop(0.45, 'rgba(39,73,143,0)');
  radial.addColorStop(1, 'rgba(39,73,143,0)');
  ctx.fillStyle = radial;
  ctx.fillRect(-0.76 * W, 0, W, 0.76 * W);
  ctx.restore();

  // 3) 左上角：新联邦地区徽记 + 双语标题
  ctx.save();
  ctx.shadowColor = 'rgba(2,8,49,0.85)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1;
  ctx.drawImage(images.emblem, 39, 29, 41, 41);
  ctx.restore();

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.shadowColor = 'rgba(2,8,49,0.85)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 22px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0.055em';
  ctx.fillText('鸣潮4.0', 89, 42);
  ctx.fillStyle = '#b9dcff';
  ctx.font = '700 10px Arial, sans-serif';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0.04em';
  ctx.fillText('WUTHERING WAVES', 89, 63);
  ctx.restore();

  // 4) 四人定稿像素形象 + 阶梯像素阴影（从左到右：今汐、卡提希娅、爱弥斯、心）
  //    统一脚底基线 y=526；按原图 2x 最近邻绘制，心为 64x80（128x160），其余 64x72（128x144）
  const party = [
    { img: images.jinhsi, x: 38 },
    { img: images.cartethyia, x: 173 },
    { img: images.aemeath, x: 308 },
    { img: images.xin, x: 443 }
  ];
  const partyBottom = 382 + 144;
  const shadowPoly = [
    [14, 0], [86, 0], [86, 17], [96, 17], [96, 33], [100, 33], [100, 67], [96, 67],
    [96, 83], [86, 83], [86, 100], [14, 100], [14, 83], [4, 83], [4, 67], [0, 67],
    [0, 33], [4, 33], [4, 17], [14, 17]
  ];
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  party.forEach(item => {
    const sx = item.x + 128 * 0.14;
    const sy = partyBottom - 2 - 12;
    const sw = 128 * 0.72;
    const sh = 12;
    ctx.fillStyle = 'rgba(21,22,64,0.8)';
    ctx.beginPath();
    shadowPoly.forEach((p, i) => {
      const px = sx + p[0] / 100 * sw;
      const py = sy + p[1] / 100 * sh;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fill();
    const dh = item.img.height * 2;
    ctx.drawImage(item.img, item.x, partyBottom - dh, 128, dh);
  });
  ctx.restore();

  // 5) 右侧品牌图形 + WWAxis 字标 + 版本标签边框（版本文字由原生控件绘制）
  ctx.drawImage(images.logo, 624, 60, 59, 59);
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f3f6ff';
  ctx.font = 'italic 900 41.3px "Arial Black", Arial, sans-serif';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '-0.055em';
  ctx.translate(694, 93);
  ctx.scale(168 / ctx.measureText('WWAxis').width, 1);
  ctx.fillText('WWAxis', 0, 0);
  ctx.restore();

  ctx.save();
  roundRect(ctx, 873.5, 69.5, 49, 19, 3);
  ctx.strokeStyle = 'rgba(109,146,200,0.4)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // 6) 外框细边
  ctx.strokeStyle = 'rgba(132,204,255,0.2)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
}
function drawSteps(ctx, active) {
  const spanX = [624, 784, 928];
  ctx.save();
  ctx.fillStyle = '#6082b2';
  ctx.fillRect(710, 530, 57, 1);
  ctx.fillRect(856, 530, 57, 1);
  spanX.forEach((x, i) => {
    ctx.save();
    ctx.translate(x + 2.7, 530.5);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = i === active ? '#88f2ec' : '#afc2df';
    ctx.fillRect(-2.7, -2.7, 5.4, 5.4);
    ctx.restore();
  });
  ctx.restore();
}
function drawPathBox(ctx) {
  ctx.save();
  roundRect(ctx, 624.5, 225.5, 348, 46, 4.5);
  ctx.fillStyle = '#0A1B41';
  ctx.fill();
  ctx.strokeStyle = 'rgba(128,156,212,0.4)';
  ctx.lineWidth = 1;
  ctx.stroke();
  // 文件夹图标（原型 .path svg，20.5px）
  ctx.translate(636.3, 238.3);
  ctx.scale(20.5 / 24, 20.5 / 24);
  ctx.strokeStyle = '#a7c0ee';
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(2, 20); ctx.lineTo(2, 5); ctx.lineTo(10, 5); ctx.lineTo(12, 8); ctx.lineTo(22, 8); ctx.lineTo(22, 20); ctx.closePath();
  ctx.moveTo(2, 11); ctx.lineTo(22, 11);
  ctx.stroke();
  ctx.restore();
}
function renderBackground(page) {
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  drawBase(ctx);
  if (page === 'setup') { drawPathBox(ctx); drawSteps(ctx, 0); }
  else if (page === 'progress') drawSteps(ctx, 1);
  else drawSteps(ctx, 2);
  return canvas;
}
function renderButton(scalePct) {
  const s = scalePct / 100;
  const w = Math.round(349 * s), h = Math.round(53 * s);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  // 用进度页背景对应区域作为四角底色，避免 BMP 无透明通道出现色块
  const bg = renderBackground('progress');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(bg, 624, 410, 349, 53, 0, 0, w, h);
  const cut = 10.24 * s;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cut, 0);
  ctx.lineTo(w, 0);
  ctx.lineTo(w, h - cut);
  ctx.lineTo(w - cut, h);
  ctx.lineTo(0, h);
  ctx.lineTo(0, cut);
  ctx.closePath();
  ctx.clip();
  const grad = ctx.createLinearGradient(0, 0, w, h * 0.18);
  grad.addColorStop(0, '#8df5e5');
  grad.addColorStop(1, '#75d9fa');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
  return canvas;
}
function canvasToBmpBase64(canvas) {
  const w = canvas.width, h = canvas.height;
  const data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const rowSize = Math.ceil((w * 3) / 4) * 4;
  const pixelSize = rowSize * h;
  const fileSize = 54 + pixelSize;
  const buf = new Uint8Array(fileSize);
  const dv = new DataView(buf.buffer);
  buf[0] = 0x42; buf[1] = 0x4D;
  dv.setUint32(2, fileSize, true);
  dv.setUint32(10, 54, true);
  dv.setUint32(14, 40, true);
  dv.setInt32(18, w, true);
  dv.setInt32(22, h, true);
  dv.setUint16(26, 1, true);
  dv.setUint16(28, 24, true);
  dv.setUint32(30, 0, true);
  dv.setUint32(34, pixelSize, true);
  dv.setInt32(38, 2835, true);
  dv.setInt32(42, 2835, true);
  let off = 54;
  for (let y = h - 1; y >= 0; y--) {
    let p = y * w * 4;
    for (let x = 0; x < w; x++) {
      buf[off++] = data[p + 2];
      buf[off++] = data[p + 1];
      buf[off++] = data[p];
      p += 4;
    }
    off += rowSize - w * 3;
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) {
    binary += String.fromCharCode.apply(null, buf.subarray(i, i + chunk));
  }
  return btoa(binary);
}
window.renderAsset = function (kind, arg) {
  const canvas = kind === 'bg' ? renderBackground(arg) : renderButton(arg);
  return canvasToBmpBase64(canvas);
};
window.ready = loadImages().then(() => true);
</script>`;
}

app.whenReady().then(async () => {
  const tmpHtml = path.join(os.tmpdir(), 'wwaxis-installer-art.html');
  fs.writeFileSync(tmpHtml, buildHtml(), 'utf8');
  const win = new BrowserWindow({
    width: 1024,
    height: 576,
    useContentSize: true,
    frame: false,
    show: false,
    webPreferences: { contextIsolation: false, nodeIntegration: false }
  });
  try {
    await win.loadFile(tmpHtml);
    await win.webContents.executeJavaScript('window.ready');
    fs.mkdirSync(OUT, { recursive: true });
    const jobs = [
      ['bg-setup.bmp', 'bg', 'setup'],
      ['bg-progress.bmp', 'bg', 'progress'],
      ['bg-finish.bmp', 'bg', 'finish']
    ].concat(SCALES.map(s => ['btn-' + String(s).padStart(3, '0') + '.bmp', 'btn', s]));
    for (const [file, kind, arg] of jobs) {
      const b64 = await win.webContents.executeJavaScript(
        `window.renderAsset(${JSON.stringify(kind)}, ${JSON.stringify(arg)})`);
      const buf = Buffer.from(b64, 'base64');
      fs.writeFileSync(path.join(OUT, file), buf);
      console.log('generated ' + path.relative(ROOT, path.join(OUT, file)) + ' (' + buf.length + ' B)');
    }
  } finally {
    fs.rmSync(tmpHtml, { force: true });
    win.destroy();
    app.quit();
  }
}).catch(err => {
  console.error(err);
  app.exit(1);
});
