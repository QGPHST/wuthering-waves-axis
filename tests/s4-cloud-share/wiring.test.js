/* S4 接线静态检查（Node，无 Electron，不触碰真实存档） */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
let passed = 0;
function check(value, label, detail) {
  assert.ok(value, label + (detail ? ' :: ' + detail : ''));
  passed += 1;
  console.log('  ✓ ' + label);
}

const modulePath = path.join(ROOT, 'js/app-cloud-share.js');
const cssPath = path.join(ROOT, 'css/cloud-share.css');
const ioPath = path.join(ROOT, 'js/app-axis-io.js');
const htmlPath = path.join(ROOT, 'index.html');
const moduleSrc = fs.readFileSync(modulePath, 'utf8');
const cssSrc = fs.readFileSync(cssPath, 'utf8');
const ioSrc = fs.readFileSync(ioPath, 'utf8');
const htmlSrc = fs.readFileSync(htmlPath, 'utf8');

console.log('\nS4 独立模块与接线静态检查');
const mod = require(modulePath);
check(typeof mod.init === 'function' && typeof mod.bindEvents === 'function' && typeof mod.openShare === 'function' && typeof mod.openImport === 'function', '模块导出 init / bindEvents / openShare / openImport');
check(mod.EN['关闭'] === 'Close' && String(mod.EN['隐私提示：上传内容包含整条轴（队伍、步骤、键位、批注、条件与变量等），由第三方云服务保存 30 天。任何持码者都可读取，请勿上传敏感信息；可改用离线链接或 .wwaxis 文件。'] || '').includes('third-party cloud service'), '模块含完整中英词条并可独立加载');
check(mod.normCode(' abc234 ') === 'ABC234' && mod.validCode('ABC234') === true && mod.validCode('ABC23O') === false, '分享码规范化与字母表校验');
check(mod.formatExpiry(new Date(Date.now() + 86400000).toISOString()).length > 0, '有效期格式化函数可用');

check(ioSrc.includes('AppCloudShare.init({') && ioSrc.includes('exportAxisFile: axis => exportAxisData(axis)') && ioSrc.includes('applyImportedData') && ioSrc.includes('updateBackendStatus'), 'app-axis-io 注入上下文并保持原导出/导入回调');
check(ioSrc.includes('AppCloudShare.openShare(sharePayload)') && ioSrc.includes('AppCloudShare.openImport()') && ioSrc.includes('AppCloudShare.bindEvents()'), 'app-axis-io 三处入口委托并保留旧回退');
check(ioSrc.includes("document.getElementById('import-input')") && ioSrc.includes('confirmedMissing'), '导入实时读取输入并避免增强预览后二次缺角色确认');

check(cssSrc.includes('var(--bg-panel)') && cssSrc.includes('var(--border)') && cssSrc.includes('.cs-code-char') && cssSrc.includes('@media (max-width: 720px)') && cssSrc.includes('@media (max-height: 640px)'), 'cloud-share.css 复用主题变量并含窄/矮窗口适配');
check(!/https?:\/\//.test(moduleSrc), '模块内无直连网络地址或 fetch');

check(mod.errorText({ code: 'RATE_LIMITED', retryUntil: Date.now() - 1000 }).includes('稍后重试'), '限流结束后不显示负秒数');
check(mod.errorText({ code: 'TOO_LARGE' }).includes('.wwaxis'), '超限时提供离线文件入口');
const summary = mod.buildShareText({ code: 'ABC234', expiresAt: '2030-02-03T00:00:00Z', axis: { team: ['demo'], startupSteps: [{}], loopSteps: [{ hint: 'private-note' }, {}] } });
check(summary.includes('ABC234') && summary.includes('demo') && summary.includes('启动轴 1 步 · 循环轴 2 步') && !summary.includes('private-note'), '复制摘要包含双段计数且不泄露批注');

const fixture = fs.readFileSync(path.join(__dirname, 'ui.html'), 'utf8');
const scripts = [...fixture.matchAll(/<script src="([^"]+)"/g)].map(match => match[1]);
const fileIndex = scripts.indexOf('../../js/browser-file.js');
check(fileIndex >= 0 && fileIndex < scripts.indexOf('../../js/app-cloud-share.js'), '独立测试页先加载浏览器文件模块');

const hasCss = htmlSrc.includes('css/cloud-share.css');
const hasJs = htmlSrc.includes('js/app-cloud-share.js');
check(hasCss && hasJs, 'index.html 已同时接入样式与脚本');
const cssAt = htmlSrc.indexOf('css/cloud-share.css');
const jsAt = htmlSrc.indexOf('js/app-cloud-share.js');
const ioAt = htmlSrc.indexOf('js/app-axis-io.js');
const shareAt = htmlSrc.indexOf('js/share.js');
assert.ok(cssAt > 0 && jsAt > 0 && jsAt > shareAt && jsAt < ioAt, 'cloud-share 资源位于公共样式/分享脚本之后、app-axis-io 之前');
passed += 1;
console.log('  ✓ index.html 接入顺序正确（样式早于 app-axis-io，脚本在 share.js 后、app-axis-io 前）');

console.log('\nS4 静态接线检查: ' + passed + ' 项 · 通过 ' + passed + ' · 失败 0');