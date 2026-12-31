#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · desktop/settings.js 设置持久化
 *
 * 覆盖: 默认配置 / 深拷贝隔离 / patch 落盘 / 重新读取 /
 *       损坏 JSON 回退 / v1–v3 迁移 / 旧键位迁移 /
 *       非法字段清洗 / 外观与鼠标切人归一化 / 写入失败兜底
 *
 * 用临时 userData 目录 + 假 electron.app 运行, 不启动 Electron。
 * 运行: node tests/unit/desktop-settings.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

/* ---------- 迷你断言 ---------- */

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
  const same = Object.is(actual, expected) ||
    JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

// 预期失败的分支会打印警告；测试里收集起来，不污染输出
function captureWarn(fn) {
  const original = console.warn;
  const logs = [];
  console.warn = (...args) => logs.push(args.join(' '));
  try {
    return { result: fn(), logs };
  } finally {
    console.warn = original;
  }
}

/* ---------- 假 electron + 临时 userData ---------- */

const ROOT = path.resolve(__dirname, '..', '..');
const OverlayAppearance = require(path.join(ROOT, 'js', 'overlay-appearance.js'));

let userData = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-settings-user-'));
const initialUserData = userData;
const fakeElectron = { app: { getPath: () => userData } };

const originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') return fakeElectron;
  return originalLoad.apply(this, arguments);
};
const Settings = require(path.join(ROOT, 'desktop', 'settings.js'));
Module._load = originalLoad;

function settingsFile() {
  return path.join(userData, 'overlay-settings.json');
}

function writeRaw(data) {
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(data), 'utf8');
}

/* ---------- 默认配置 ---------- */

section('默认配置');

Settings.init();
const SettingsBackup = require(path.join(ROOT, 'js', 'settings-backup.js'));
const defaults = Settings.get();
eq('全新配置背景不透明度', defaults.overlay.bgAlpha, 0.35);
eq('默认普攻推进间隔 150ms', defaults.play.normalRepeatMs, 150);
eq('默认 schema 4', defaults.schema, 4);
eq('默认语言中文', defaults.app.language, 'zh');
eq('未选择过关闭行为时每次询问', defaults.app.closeAction, 'ask');
eq('默认图标风格 game', defaults.app.iconStyle, 'game');
eq('默认识别键鼠', defaults.inputFollow.enabled, true);
eq('兼容录制未设置偏好', defaults.record.gameInput, null);
eq('兼容跟练默认保留旧普通模式', defaults.inputFollow.gameCompatibility, false);
eq('默认悬浮窗宽度', defaults.overlay.width, 980);
eq('默认内容透明度', defaults.overlay.contentAlpha, 0.9);
eq('默认外观', defaults.overlay.appearance, OverlayAppearance.DEFAULTS);
eq('默认播放超时关闭', defaults.play.timeoutSec, 0);
eq('默认快捷键', [defaults.hotkey.play, defaults.hotkey.lock, defaults.hotkey.peek],
  ['F7', 'F6', 'F5']);
eq('默认轴文件目录为空', defaults.files.axisDir, '');
check('首次读取不写文件', !fs.existsSync(settingsFile()));

defaults.overlay.width = 1;
eq('get 返回独立副本', Settings.get().overlay.width, 980);

/* ---------- patch 落盘 ---------- */

section('patch 与落盘');

const patched = Settings.patch({
  keymap: { normal: 'KeyJ' },
  overlay: { bgAlpha: 0.5, appearance: { accent: '#ffcc00' } }
});
eq('patch 生效', [patched.keymap.normal, patched.overlay.bgAlpha], ['KeyJ', 0.5]);
check('patch 后写入设置文件', fs.existsSync(settingsFile()));

const onDisk = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
eq('落盘内容包含补丁', [onDisk.keymap.normal, onDisk.overlay.bgAlpha], ['KeyJ', 0.5]);
eq('落盘保留默认分区', onDisk.play.heavyHoldMs, 300);
Settings.patch({ play: { normalRepeatMs: 271.2 } });
eq('普攻推进间隔保存取整数', JSON.parse(fs.readFileSync(settingsFile(), 'utf8')).play.normalRepeatMs, 271);
Settings.init();
eq('普攻推进设置重启后仍生效', Settings.get().play.normalRepeatMs, 271);
eq('非法普攻推进设置不覆盖已有值', Settings.patch({ play: { normalRepeatMs: '100' } }).play.normalRepeatMs, 271);
eq('超范围普攻推进设置钳制上限', Settings.patch({ play: { normalRepeatMs: 4000 } }).play.normalRepeatMs, 2000);
const ipcHandlers = new Map();
let appliedPlay;
require('../../desktop/ipc/runtime-ipc.js')({
  Settings,
  ipcMain: { handle: (name, handler) => ipcHandlers.set(name, handler) },
  runtime: { configure: play => { appliedPlay = play; } }
});
eq('IPC 读取已保存间隔', ipcHandlers.get('play:get')().normalRepeatMs, 2000);
const ipcValue = ipcHandlers.get('play:set')(null, { normalRepeatMs: 149.8 });
eq('IPC 新值取整并通知运行时', [ipcValue.normalRepeatMs, appliedPlay.normalRepeatMs], [150, 150]);
eq('IPC 变更落盘', JSON.parse(fs.readFileSync(settingsFile(), 'utf8')).play.normalRepeatMs, 150);

Settings.init();
const reloaded = Settings.get();
eq('重新 init 读回补丁', [reloaded.keymap.normal, reloaded.overlay.bgAlpha], ['KeyJ', 0.5]);
Settings.patch({record:{gameInput:false},inputFollow:{gameCompatibility:true}});
Settings.init();
eq('明确普通录制偏好保存并保留', Settings.get().record.gameInput, false);
eq('兼容跟练偏好保存并保留', Settings.get().inputFollow.gameCompatibility, true);
Settings.patch({record:{gameInput:'invalid'},inputFollow:{gameCompatibility:'invalid'}});
eq('非法录制和跟练偏好不覆盖', [Settings.get().record.gameInput,Settings.get().inputFollow.gameCompatibility], [false,true]);

for (const closeAction of ['tray', 'quit', 'ask']) {
  Settings.patch({ app: { closeAction } });
  Settings.init();
  eq('重新读取关闭行为 ' + closeAction, Settings.get().app.closeAction, closeAction);
}
eq('未知关闭行为回退询问', Settings.patch({ app: { closeAction: 'invalid' } }).app.closeAction, 'ask');

const merged = Settings.patch({ overlay: { appearance: { fontScale: 1.2 } } });
eq('外观深合并保留已有强调色',
  [merged.overlay.appearance.fontScale, merged.overlay.appearance.accent], [1.2, '#ffcc00']);

eq('patch(null) 不报错', Settings.patch(null).schema, 4);

/* ---------- 损坏配置 ---------- */

section('损坏配置');

fs.writeFileSync(settingsFile(), '{oops', 'utf8');
Settings.init();
const broken = captureWarn(() => Settings.get());
eq('损坏 JSON 回退默认', [broken.result.overlay.width, broken.result.app.language], [980, 'zh']);
check('损坏 JSON 给出警告', broken.logs.some(line => line.includes('读取失败')),
  JSON.stringify(broken.logs));

/* ---------- 版本迁移 ---------- */

section('版本迁移');

writeRaw({ schema: 1, inputFollow: { enabled: false }, play: { loopCountdown: true } });
Settings.init();
const v1 = Settings.get();
eq('v1 强制识别人键鼠', v1.inputFollow.enabled, true);
eq('v1 循环轴立即继续', v1.play.loopCountdown, false);
eq('v1 升级到 schema 4', v1.schema, 4);
eq('旧设置自动使用 150ms', v1.play.normalRepeatMs, 150);
eq('旧设置无明确录制偏好，按平台和设备决定', v1.record.gameInput, null);
eq('迁移后立即写盘', JSON.parse(fs.readFileSync(settingsFile(), 'utf8')).schema, 4);

writeRaw({ schema: 2, inputFollow: { enabled: false }, play: { loopCountdown: true } });
Settings.init();
const v2 = Settings.get();
eq('v2 保留用户关闭识别', v2.inputFollow.enabled, false);
eq('v2 循环轴立即继续', v2.play.loopCountdown, false);

for (const alpha of [undefined, 0, 0.25, 1]) {
  const expected = alpha === undefined ? 0.35 : alpha;
  writeRaw({ schema: 4, overlay: { width: 900, bgAlpha: alpha } });
  Settings.init();
  eq('旧配置背景 ' + alpha, Settings.get().overlay.bgAlpha, expected);
  const backup = SettingsBackup.create({ overlay: { bgAlpha: alpha } });
  const imported = SettingsBackup.parse(SettingsBackup.serialize(backup));
  check('旧备份可解析 ' + alpha, imported.ok);
  Settings.patch({ overlay: { bgAlpha: 0.6 } });
  Settings.patch({ overlay: imported.data.overlay });
  Settings.init();
  eq('导入背景，缺失时保持当前值 ' + alpha, Settings.get().overlay.bgAlpha,
    alpha === undefined ? 0.6 : alpha);
  writeRaw({ schema: 4, overlay: { width: 900, bgAlpha: alpha } });
  Settings.init();
  Settings.patch({ play: { normalRepeatMs: 250 } });
  Settings.init();
  const restored = Settings.get().overlay;
  eq('非外观设置保存重启后保留背景与宽度 ' + alpha,
    [restored.bgAlpha, restored.width], [expected, 900]);
}

writeRaw({ schema: 3, inputFollow: { enabled: false }, play: { loopCountdown: true } });
Settings.init();
const v3 = Settings.get();
eq('v3 保留用户关闭识别', v3.inputFollow.enabled, false);
eq('v3 保留循环倒计时选择', v3.play.loopCountdown, true);
eq('v3 只升级版本号', v3.schema, 4);

writeRaw({ inputFollow: { enabled: false } });
Settings.init();
eq('缺少 schema 按 v1 处理', Settings.get().inputFollow.enabled, true);

/* ---------- 旧键位迁移 ---------- */

section('旧键位迁移');

writeRaw({ schema: 3, keymap: { ultimate: 'KeyQ' } });
Settings.init();
const oldKeys = Settings.get();
eq('旧版 Q 迁到声骸技能', oldKeys.keymap.echo, 'KeyQ');
eq('共鸣解放回到 R', oldKeys.keymap.ultimate, 'KeyR');

writeRaw({ schema: 3, keymap: { echo: 'KeyT', ultimate: 'KeyQ' } });
Settings.init();
const customKeys = Settings.get();
eq('已显式配置声骸键时不迁移', customKeys.keymap.echo, 'KeyT');
eq('共鸣解放保留用户键位', customKeys.keymap.ultimate, 'KeyQ');

writeRaw({ schema: 3, keymap: { switch: 'bad' } });
Settings.init();
eq('切人键非数组回退默认', Settings.get().keymap.switch,
  ['Digit1', 'Digit2', 'Digit3']);

/* ---------- 非法字段清洗 ---------- */

section('非法字段清洗');

writeRaw({
  app: { language: 'fr', iconStyle: 'weird' },
  files: { axisDir: 123 },
  hotkey: { play: 5, lock: '', peek: null },
  inputFollow: { mouseSwitch: { x: 9, y: -2, radius: 99 } },
  overlay: {
    appearance: { fontScale: 9, cardRadius: 99, cardHeight: 1, accent: 'red', hud: '#112233' }
  }
});
Settings.init();
const cleaned = Settings.get();
eq('非法语言回退中文', cleaned.app.language, 'zh');
eq('非法图标风格回退 game', cleaned.app.iconStyle, 'game');
eq('轴文件目录非字符串清空', cleaned.files.axisDir, '');
eq('非法快捷键回退默认', [cleaned.hotkey.play, cleaned.hotkey.lock, cleaned.hotkey.peek],
  ['F7', '', 'F5']);
eq('鼠标切人坐标钳制',
  [cleaned.inputFollow.mouseSwitch.x, cleaned.inputFollow.mouseSwitch.y,
    cleaned.inputFollow.mouseSwitch.radius], [1, 0, 0.15]);
eq('外观字号钳制', cleaned.overlay.appearance.fontScale, 1.25);
eq('外观圆角钳制', cleaned.overlay.appearance.cardRadius, 14);
eq('外观卡片高度钳制', cleaned.overlay.appearance.cardHeight, 60);
eq('非法强调色清空', cleaned.overlay.appearance.accent, '');
eq('合法 HUD 色保留', cleaned.overlay.appearance.hud, '#112233');

/* ---------- 写入失败 ---------- */

section('写入失败兜底');

const blocked = path.join(os.tmpdir(), 'wwaxis-settings-block-' + Date.now());
fs.writeFileSync(blocked, 'not a directory', 'utf8');
userData = blocked;
Settings.init();
const failed = captureWarn(() => Settings.patch({ play: { timeoutSec: 5 } }));
eq('写入失败仍返回新配置', failed.result.play.timeoutSec, 5);
check('写入失败给出警告', failed.logs.some(line => line.includes('保存失败')),
  JSON.stringify(failed.logs));
check('写入失败不产生配置文件', !fs.existsSync(settingsFile()));

/* ---------- 清理 ---------- */

fs.rmSync(blocked, { force: true });
fs.rmSync(initialUserData, { recursive: true, force: true });

console.log('\n' + '-'.repeat(56));
console.log('设置持久化单测: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
if (fail) {
  console.log('失败项:');
  failures.forEach(name => console.log('  - ' + name));
  console.log('-'.repeat(56));
  process.exitCode = 1;
} else {
  console.log('全部通过');
  console.log('-'.repeat(56));
}
