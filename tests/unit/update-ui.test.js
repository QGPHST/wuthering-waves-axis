#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · 关于页应用更新视图模型（U2）
 *
 * 覆盖:
 *   - 字节 / 时间格式化：未知数字不出现 NaN
 *   - 快照归一化（完整 / 旧接口部分字段 / 缺失值）
 *   - 各状态与 mode 的按钮可见性、文案、错误提示、确认前无安装
 *   - 便携版仅官方下载入口；开发 / 未知安装 / 浏览器 / 组件缺失说明
 *   - 英文模式下动态与静态文案均有翻译且不残留中文
 * 运行: node tests/unit/update-ui.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

let pass = 0;
let fail = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    failures.push(name);
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  const same = Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

/* ---------- 加载真实 i18n 字典 ---------- */

const baseSrc = fs.readFileSync(path.join(ROOT, 'data', 'i18n-en-base.js'), 'utf8');
const baseCtx = {};
vm.createContext(baseCtx);
global.I18N_EN_BASE = vm.runInContext(baseSrc + '\nI18N_EN_BASE', baseCtx);

const enSrc = fs.readFileSync(path.join(ROOT, 'data', 'i18n-en.js'), 'utf8');
const enCtx = {};
vm.createContext(enCtx);
const enData = vm.runInContext(
  enSrc + '\n({ names: I18N_EN_NAMES, kits: I18N_EN_KITS, notes: I18N_EN_NOTES, ' +
  'marks: I18N_EN_MARKS, roles: I18N_EN_ROLES, mech: I18N_EN_MECH, ui: I18N_EN_UI })',
  enCtx
);
global.I18N_EN_NAMES = enData.names;
global.I18N_EN_KITS = enData.kits;
global.I18N_EN_NOTES = enData.notes;
global.I18N_EN_MARKS = enData.marks;
global.I18N_EN_ROLES = enData.roles;
global.I18N_EN_MECH = enData.mech;
global.I18N_EN_UI = enData.ui;

const I18n = require(path.join(ROOT, 'js', 'i18n.js'));

/* ---------- 加载 app-update.js ---------- */

const updateSrc = fs.readFileSync(path.join(ROOT, 'js', 'app-update.js'), 'utf8');
const sandbox = {
  I18n,
  window: {},
  document: undefined,
  console
};
vm.createContext(sandbox);
vm.runInContext(updateSrc + '\nthis.AppUpdate = AppUpdate;', sandbox);
const internals = sandbox.AppUpdate && sandbox.AppUpdate.__internals;
const CJK = /[\u4e00-\u9fff]/;

function baseSnapshot(overrides) {
  return Object.assign({
    available: true,
    enabled: false,
    packaged: true,
    version: '1.1.0',
    mode: 'installed',
    state: 'idle',
    lastCheckAt: 0,
    info: null,
    progress: null,
    error: null,
    errorCode: null,
    canInstall: false
  }, overrides || {});
}

function infoOf(overrides) {
  return Object.assign({
    version: '1.1.1',
    releaseDate: '2026-12-26T00:00:00.000Z',
    notes: '修复若干问题\n优化性能',
    size: 123456789
  }, overrides || {});
}

function viewOf(raw, opts) {
  const snap = internals.normalizeSnapshot(raw);
  return internals.deriveView(snap, opts || {});
}

function visibleButtons(view) {
  const b = view.buttons;
  return {
    download: b.download.visible,
    cancel: b.cancel.visible,
    install: b.install.visible,
    portable: b.portable.visible,
    later: b.later.visible
  };
}

function main() {
  section('1. 字节 / 时间格式化');

  eq('0 字节', internals.formatBytes(0), '0 B');
  eq('1023 字节', internals.formatBytes(1023), '1023 B');
  eq('1 KB', internals.formatBytes(1024), '1.0 KB');
  eq('1.5 KB', internals.formatBytes(1536), '1.5 KB');
  eq('1 MB', internals.formatBytes(1048576), '1.0 MB');
  eq('大文件取整', internals.formatBytes(123456789), '118 MB');
  eq('未知 / 非法数字返回空串', [
    internals.formatBytes(null),
    internals.formatBytes(undefined),
    internals.formatBytes(NaN),
    internals.formatBytes(Infinity),
    internals.formatBytes(-1),
    internals.formatBytes('abc')
  ], ['', '', '', '', '', '']);
  eq('未检查时间', internals.formatCheckTime(0), '尚未检查');
  eq('非法时间戳', internals.formatCheckTime('bad'), '尚未检查');
  check('合法时间戳不产生 NaN', !/NaN/.test(internals.formatCheckTime(1766700000000)));
  eq('非法发布日期返回空串', internals.formatReleaseDate('bad'), '');
  eq('空发布日期返回空串', internals.formatReleaseDate(null), '');
  check('合法发布日期可格式化', internals.formatReleaseDate('2026-12-26T00:00:00.000Z').length > 0);

  section('2. 快照归一化');

  const empty = internals.normalizeSnapshot(null);
  eq('空快照回退不可用', [empty.available, empty.mode, empty.state, empty.version],
    [false, 'unsupported', 'unavailable', '']);
  const legacy = internals.normalizeSnapshot({ available: false, enabled: false });
  eq('旧接口部分字段可归一化', [legacy.available, legacy.mode, legacy.state, legacy.canInstall],
    [false, 'unsupported', 'unavailable', false]);
  const progressBad = internals.normalizeSnapshot(baseSnapshot({
    state: 'progress',
    progress: { percent: NaN, transferred: -5, total: null, bytesPerSecond: 'fast' }
  }));
  eq('进度非法数字清为 null', progressBad.progress, {
    percent: null, transferred: null, total: null, bytesPerSecond: null
  });
  const infoBad = internals.normalizeSnapshot(baseSnapshot({
    state: 'available', info: { version: '1.1.1', notes: null, size: 0 }
  }));
  eq('缺失说明 / 非法大小归一化', [infoBad.info.notes, infoBad.info.size], ['', null]);
  eq('非 installed/downloaded 不接受 canInstall',
    internals.normalizeSnapshot(baseSnapshot({ state: 'available', canInstall: true })).canInstall, false);
  eq('installed/downloaded 接受 canInstall',
    internals.normalizeSnapshot(baseSnapshot({ state: 'downloaded', canInstall: true })).canInstall, true);

  section('3. 各状态按钮与文案');

  const browser = viewOf(null, { browser: true });
  check('浏览器模式给出说明并禁用操作',
    browser.status.text.includes('浏览器模式') && browser.check.disabled && browser.toggle.disabled &&
    !browser.openRelease.visible && !browser.actionsVisible && !browser.error.visible);

  const missing = viewOf({ available: false, enabled: false, packaged: true });
  check('组件缺失说明与官方入口',
    missing.status.text.includes('更新组件') && missing.check.disabled && missing.toggle.disabled &&
    missing.openRelease.visible && !missing.buttons.download.visible && !missing.buttons.install.visible);

  const dev = viewOf({ available: true, packaged: false, mode: 'unsupported', state: 'unavailable' });
  check('开发模式单独说明', dev.status.text.includes('开发模式') && dev.check.disabled && dev.openRelease.visible);

  const unknown = viewOf({ available: true, packaged: true, mode: 'unsupported', state: 'unavailable' });
  check('未知安装身份单独说明', unknown.status.text.includes('安装身份') && unknown.check.disabled &&
    unknown.openRelease.visible);

  const idleOff = viewOf(baseSnapshot());
  check('默认关闭启动检查说明', idleOff.status.text.includes('默认关闭') && !idleOff.check.disabled &&
    !idleOff.toggle.disabled && idleOff.openRelease.visible);
  const idleOn = viewOf(baseSnapshot({ enabled: true }));
  check('开启启动检查说明', idleOn.status.text.includes('自动检查') && idleOn.toggle.checked === true);

  const checking = viewOf(baseSnapshot({ state: 'checking' }));
  check('检查中按钮禁用并显示进行时', checking.check.disabled && checking.check.label.includes('正在检查'));

  const none = viewOf(baseSnapshot({ state: 'none', lastCheckAt: 1766700000000 }));
  check('最新版本说明与时间', none.status.text.includes('最新正式版') && none.lastCheckText !== '尚未检查' &&
    !none.card.visible && !none.check.disabled);

  const available = viewOf(baseSnapshot({ state: 'available', info: infoOf() }));
  eq('可更新：按钮矩阵', visibleButtons(available), {
    download: true, cancel: false, install: false, portable: false, later: true
  });
  check('可更新：版本 / 大小 / 说明 / 状态',
    available.card.visible && available.card.versionText === 'v1.1.1' &&
    available.card.sizeText === '118 MB' && available.card.notesText.includes('修复若干问题') &&
    available.status.text.includes('v1.1.1') && !available.check.disabled &&
    available.buttons.download.label === '下载更新');

  const portable = viewOf(baseSnapshot({ mode: 'portable', state: 'available', info: infoOf() }));
  eq('便携版：仅便携下载与稍后', visibleButtons(portable), {
    download: false, cancel: false, install: false, portable: true, later: true
  });
  check('便携版：说明与官方入口', portable.status.text.includes('便携') && portable.openRelease.visible);

  const dismissed = viewOf(baseSnapshot({ state: 'available', info: infoOf() }), { dismissedVersion: '1.1.1' });
  check('稍后：隐藏候选卡片与全部操作按钮',
    !dismissed.card.visible && !dismissed.actionsVisible && dismissed.status.text.includes('稍后') &&
    dismissed.status.text.includes('v1.1.1'));

  const progress = viewOf(baseSnapshot({
    state: 'progress',
    info: infoOf(),
    progress: { percent: 42.4, transferred: 1048576, total: 10485760, bytesPerSecond: 524288 }
  }));
  eq('下载中：仅取消按钮', visibleButtons(progress), {
    download: false, cancel: true, install: false, portable: false, later: false
  });
  check('下载中：进度条与可读数值',
    progress.progress.visible && !progress.progress.indeterminate &&
    progress.progress.width === '42%' && progress.progress.ariaNow === '42' &&
    progress.progress.percentText === '42%' && progress.progress.bytesText.includes('/') &&
    progress.progress.speedText.includes('/s') && progress.progress.speedText.includes('KB'));

  const unknownProgress = viewOf(baseSnapshot({
    state: 'progress',
    info: infoOf({ size: null }),
    progress: { percent: null, transferred: null, total: null, bytesPerSecond: null }
  }));
  const unknownText = JSON.stringify(unknownProgress);
  check('进度未知：不伪造百分比、不出现 NaN',
    unknownProgress.progress.indeterminate && unknownProgress.progress.ariaNow === null &&
    unknownProgress.progress.percentText.includes('百分比未知') &&
    unknownProgress.progress.bytesText.includes('未知') && unknownProgress.progress.speedText === '' &&
    !/NaN/.test(unknownText) && !/\d+%/.test(unknownProgress.progress.percentText));

  const partialProgress = viewOf(baseSnapshot({
    state: 'progress',
    info: infoOf(),
    progress: { percent: null, transferred: 2048, total: null, bytesPerSecond: 0 }
  }));
  check('仅已下载字节时显示已下载大小且隐藏速度',
    partialProgress.progress.bytesText.includes('已下载') &&
    partialProgress.progress.bytesText.includes('2.0 KB') &&
    partialProgress.progress.speedText === '');

  const downloaded = viewOf(baseSnapshot({
    state: 'downloaded', info: infoOf(), canInstall: true
  }));
  eq('待重启：安装与稍后按钮', visibleButtons(downloaded), {
    download: false, cancel: false, install: true, portable: false, later: true
  });
  check('待重启：说明会先保存备份但未声称已备份',
    downloaded.status.text.includes('备份') && !downloaded.status.text.includes('已备份') &&
    downloaded.buttons.install.label === '重启并更新');

  const downloadedLater = viewOf(baseSnapshot({
    state: 'downloaded', info: infoOf(), canInstall: true
  }), { dismissedVersion: '1.1.1' });
  check('待重启选择稍后：隐藏卡片与按钮，不触发安装',
    !downloadedLater.card.visible && !downloadedLater.actionsVisible &&
    downloadedLater.status.text.includes('稍后'));

  const preparing = viewOf(baseSnapshot({ state: 'preparing', info: infoOf() }));
  check('准备中：禁用全部操作并显示保存备份提示',
    !preparing.actionsVisible && preparing.check.disabled && preparing.toggle.disabled &&
    preparing.openRelease.disabled && preparing.status.text.includes('保存') &&
    preparing.status.text.includes('备份') && !preparing.status.text.includes('已备份'));

  const installingPending = viewOf(baseSnapshot({ state: 'installing', info: infoOf() }));
  const installingDone = viewOf(baseSnapshot({ state: 'installing', info: infoOf() }), { backupConfirmed: true });
  check('安装中：仅在确认成功后才显示已保存并备份',
    !installingPending.status.text.includes('已备份') &&
    installingDone.status.text.includes('已保存并备份') &&
    !installingPending.actionsVisible && !installingDone.actionsVisible);

  const cancelled = viewOf(baseSnapshot({ state: 'cancelled', info: infoOf() }));
  eq('取消后可重新下载', visibleButtons(cancelled), {
    download: true, cancel: false, install: false, portable: false, later: true
  });
  check('取消文案与重试标签', cancelled.status.text.includes('取消') &&
    cancelled.buttons.download.label === '重试下载');

  section('4. 错误状态与可执行提示');

  const netError = viewOf(baseSnapshot({
    state: 'error',
    errorCode: 'network',
    error: 'connect ECONNREFUSED',
    info: infoOf()
  }));
  check('下载断网：保留候选、显示重试与详情',
    netError.error.visible && netError.error.message.includes('网络异常') &&
    netError.error.detail === 'connect ECONNREFUSED' &&
    netError.buttons.download.visible && netError.buttons.download.label === '重试下载' &&
    netError.buttons.later.visible);

  const integrity = viewOf(baseSnapshot({
    state: 'error', errorCode: 'integrity', error: '更新文件完整性校验失败，请重新检查更新'
  }));
  check('校验失败：必须重新检查，禁止直接下载',
    integrity.error.visible && integrity.error.message.includes('完整性校验失败') &&
    !integrity.card.visible && integrity.check.label === '重试检查' && !integrity.check.disabled &&
    !integrity.buttons.download.visible && integrity.openRelease.visible);

  const manifest = viewOf(baseSnapshot({ state: 'error', errorCode: 'manifest' }));
  check('清单失败提示与官方入口',
    manifest.error.message.includes('更新信息校验失败') && manifest.check.label === '重试检查' &&
    manifest.openRelease.visible);

  const backupFail = viewOf(baseSnapshot({
    state: 'downloaded', canInstall: true, info: infoOf(), errorCode: 'backup', error: '备份失败'
  }));
  check('备份失败：可执行提示并保留重试安装',
    backupFail.error.visible && backupFail.error.message.includes('备份校验失败') &&
    backupFail.error.message.includes('磁盘空间') && backupFail.buttons.install.visible &&
    backupFail.buttons.later.visible && backupFail.error.detail === '备份失败' &&
    backupFail.status.text.includes('未进行安装'));

  const saveFail = viewOf(baseSnapshot({
    state: 'downloaded', canInstall: true, info: infoOf(), errorCode: 'save', error: '保存失败'
  }));
  check('保存失败：提示手动保存与磁盘可写', saveFail.error.message.includes('保存当前草稿') &&
    saveFail.error.message.includes('磁盘可写') && saveFail.buttons.install.visible);

  const installFail = viewOf(baseSnapshot({
    state: 'downloaded', canInstall: true, info: infoOf(), errorCode: 'install', error: 'spawn failed'
  }));
  check('安装失败：提示重试或官方下载', installFail.error.message.includes('安装器启动失败') &&
    installFail.error.message.includes('GitHub Releases') && installFail.buttons.install.visible);

  const recordingFail = viewOf(baseSnapshot({
    state: 'downloaded', canInstall: true, info: infoOf(), errorCode: 'busy', error: '录制中，请先停止录制'
  }));
  check('录制中：提示先结束录制', recordingFail.error.message.includes('录制') &&
    recordingFail.error.message.includes('结束录制') && recordingFail.buttons.install.visible);

  const actionErr = viewOf(baseSnapshot({ state: 'available', info: infoOf() }), {
    actionError: { errorCode: 'network', error: 'fetch failed' }
  });
  check('操作失败在错误框显示并可重试', actionErr.error.visible &&
    actionErr.error.message.includes('网络异常') && actionErr.buttons.download.visible);

  section('5. 英文模式覆盖');

  I18n.setLang('en');
  const cases = [
    ['browser', null, { browser: true }],
    ['missing', { available: false, packaged: true }, {}],
    ['dev', { available: true, packaged: false, mode: 'unsupported', state: 'unavailable' }, {}],
    ['unknown', { available: true, packaged: true, mode: 'unsupported', state: 'unavailable' }, {}],
    ['idle-off', baseSnapshot(), {}],
    ['idle-on', baseSnapshot({ enabled: true }), {}],
    ['checking', baseSnapshot({ state: 'checking' }), {}],
    ['none', baseSnapshot({ state: 'none', lastCheckAt: 1766700000000 }), {}],
    ['available', baseSnapshot({ state: 'available', info: infoOf({ notes: 'Bug fixes' }) }), {}],
    ['portable', baseSnapshot({ mode: 'portable', state: 'available', info: infoOf({ notes: 'Bug fixes' }) }), {}],
    ['dismissed', baseSnapshot({ state: 'available', info: infoOf() }), { dismissedVersion: '1.1.1' }],
    ['progress', baseSnapshot({
      state: 'progress', info: infoOf(),
      progress: { percent: 42, transferred: 1048576, total: 10485760, bytesPerSecond: 524288 }
    }), {}],
    ['progress-unknown', baseSnapshot({
      state: 'progress', info: infoOf(),
      progress: { percent: null, transferred: null, total: null, bytesPerSecond: null }
    }), {}],
    ['downloaded', baseSnapshot({ state: 'downloaded', info: infoOf(), canInstall: true }), {}],
    ['downloaded-later', baseSnapshot({ state: 'downloaded', info: infoOf(), canInstall: true }),
      { dismissedVersion: '1.1.1' }],
    ['preparing', baseSnapshot({ state: 'preparing', info: infoOf() }), {}],
    ['installing', baseSnapshot({ state: 'installing', info: infoOf() }), {}],
    ['installing-done', baseSnapshot({ state: 'installing', info: infoOf() }), { backupConfirmed: true }],
    ['cancelled', baseSnapshot({ state: 'cancelled', info: infoOf() }), {}],
    ['error-network', baseSnapshot({ state: 'error', errorCode: 'network', error: 'ECONNRESET', info: infoOf() }), {}],
    ['error-manifest', baseSnapshot({ state: 'error', errorCode: 'manifest' }), {}],
    ['error-integrity', baseSnapshot({ state: 'error', errorCode: 'integrity' }), {}],
    ['error-backup', baseSnapshot({ state: 'downloaded', canInstall: true, info: infoOf(), errorCode: 'backup', error: 'backup failed' }), {}],
    ['error-save', baseSnapshot({ state: 'downloaded', canInstall: true, info: infoOf(), errorCode: 'save', error: 'save failed' }), {}],
    ['error-install', baseSnapshot({ state: 'downloaded', canInstall: true, info: infoOf(), errorCode: 'install', error: 'spawn failed' }), {}],
    ['error-busy', baseSnapshot({ state: 'downloaded', canInstall: true, info: infoOf(), errorCode: 'busy', error: 'recording' }), {}]
  ];
  const leaks = [];
  cases.forEach(([name, raw, opts]) => {
    const view = viewOf(raw, opts);
    const strings = [
      view.status.text, view.note, view.error.message, view.error.detail,
      view.card.metaText, view.card.sizeText,
      view.progress.percentText, view.progress.bytesText, view.progress.speedText,
      view.check.label, view.buttons.download.label, view.buttons.install.label
    ];
    if (strings.some(text => CJK.test(String(text || '')))) leaks.push(name);
  });
  check('英文模式全部状态与错误文案无中文残留', leaks.length === 0, leaks.join(', '));

  const recordingEn = internals.localizeError('busy', 'Recording in progress');
  check('英文录制提示命中录制分支', /recording/i.test(recordingEn) && !CJK.test(recordingEn));

  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const sectionMatch = html.match(/<section class="update-section"[\s\S]*?<\/section>/);
  check('index.html 包含应用更新分区', !!sectionMatch);
  const staticTexts = [];
  if (sectionMatch) {
    const stripped = sectionMatch[0].replace(/<script[\s\S]*?<\/script>/g, '');
    const re = />([^<>]+)</g;
    let match;
    while ((match = re.exec(stripped))) {
      const text = match[1].replace(/\s+/g, ' ').trim();
      if (text && text !== '—' && text !== 'WWAxis') staticTexts.push(text);
    }
  }
  const untranslated = staticTexts.filter(text => !I18n.EN[text]);
  check('应用更新静态文案均有英文翻译', untranslated.length === 0, JSON.stringify(untranslated));
  check('静态文案清单非空', staticTexts.length >= 12, String(staticTexts.length));

  I18n.setLang('zh');
  eq('切回中文后文案恢复', internals.deriveView(internals.normalizeSnapshot(baseSnapshot()), {}).status.text,
    '启动检查默认关闭，可手动检查更新。');

  console.log('\n' + '-'.repeat(56));
  console.log('应用更新界面视图单测: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
  if (fail) {
    console.log('失败项:');
    failures.forEach(name => console.log('  - ' + name));
    console.log('-'.repeat(56));
    process.exitCode = 1;
  } else {
    console.log('全部通过');
    console.log('-'.repeat(56));
  }
}

main();
