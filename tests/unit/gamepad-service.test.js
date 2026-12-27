#!/usr/bin/env node
/* ============================================================
 * CSP-3 · 只读手柄服务（desktop/gamepad）单元测试
 *
 * 全部使用内存假时钟 / 假 SDL 适配器与 os.tmpdir() 合成文件：
 * 不加载真实 SDL，不访问用户存档、个人样例或真实设备。
 * 运行: node tests/unit/gamepad-service.test.js
 * ============================================================ */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const Parse = require(path.join(ROOT, 'desktop', 'gamepad', 'parse.js'));
const Native = require(path.join(ROOT, 'desktop', 'gamepad', 'native.js'));
const Service = require(path.join(ROOT, 'desktop', 'gamepad', 'service.js'));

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

function coded(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

/* ---------- 假时钟 / 假 SDL 适配器（无真实设备、无真实定时器） ---------- */

function createFakeClock() {
  let now = 1000;
  let seq = 1;
  const timers = new Map();
  const delays = [];
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = seq;
      seq += 1;
      timers.set(id, { at: now + ms, fn });
      delays.push(ms);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    pending: () => timers.size,
    delays,
    advance(ms) {
      const target = now + ms;
      let guard = 0;
      for (;;) {
        let next = null;
        for (const [id, timer] of timers) {
          if (timer.at <= target && (!next || timer.at < next.timer.at || (timer.at === next.timer.at && id < next.id))) {
            next = { id, timer };
          }
        }
        if (!next) break;
        guard += 1;
        if (guard > 10000) throw new Error('fake clock did not settle');
        timers.delete(next.id);
        now = next.timer.at;
        next.timer.fn();
      }
      now = target;
    },
    jump(ms) {
      now += ms;
    }
  };
}

function createFakeSdl(initialDevices) {
  const devices = new Map();
  const handles = new Map();
  const stats = { initCount: 0, quitCount: 0, pollCount: 0, enumerations: 0, opens: 0, closes: 0 };
  let nextId = 1;
  let nextHandle = 1;
  let initError = null;
  let pollError = null;
  let openError = null;
  let readError = null;
  let initialized = false;

  const sdl = {
    version: 3004022,
    stats,
    devices,
    handles,
    addDevice(spec) {
      const input = spec || {};
      const rawId = input.rawId || nextId;
      if (rawId >= nextId) nextId = rawId + 1;
      const axes = [0, 0, 0, 0, -32768, -32768];
      devices.set(rawId, {
        name: input.name === undefined ? 'Fake Pad' : input.name,
        type: input.type === undefined ? 1 : input.type,
        vendor: input.vendor || 0,
        product: input.product || 0,
        buttons: new Array(15).fill(false),
        axes: Object.assign(axes, input.axes || {})
      });
      return rawId;
    },
    removeDevice(rawId) {
      devices.delete(rawId);
    },
    setButton(rawId, index, value) {
      const dev = devices.get(rawId);
      if (!dev) throw new Error('no such fake device');
      dev.buttons[index] = !!value;
    },
    setAxis(rawId, index, value) {
      const dev = devices.get(rawId);
      if (!dev) throw new Error('no such fake device');
      dev.axes[index] = value;
    },
    init() {
      stats.initCount += 1;
      if (initError) throw initError;
      initialized = true;
      return true;
    },
    quit() {
      stats.quitCount += 1;
      initialized = false;
    },
    poll() {
      stats.pollCount += 1;
      if (pollError) throw pollError;
    },
    listIds() {
      stats.enumerations += 1;
      return Array.from(devices.keys());
    },
    describeId(rawId) {
      const dev = devices.get(rawId);
      if (!dev) return { name: '', type: 0, vendor: 0, product: 0 };
      return { name: dev.name, type: dev.type, vendor: dev.vendor, product: dev.product };
    },
    open(rawId) {
      if (openError) throw openError;
      if (!devices.has(rawId)) throw coded('open_failed', '打开手柄失败');
      const handle = 'h' + nextHandle;
      nextHandle += 1;
      handles.set(handle, { rawId, closed: false });
      stats.opens += 1;
      return handle;
    },
    isConnected(handle) {
      const rec = handles.get(handle);
      return !!(rec && !rec.closed && devices.has(rec.rawId));
    },
    close(handle) {
      const rec = handles.get(handle);
      if (rec && !rec.closed) {
        rec.closed = true;
        stats.closes += 1;
      }
    },
    readButton(handle, index) {
      if (readError) throw readError;
      const rec = handles.get(handle);
      if (!rec || rec.closed) throw coded('runtime_error', '无效手柄句柄');
      const dev = devices.get(rec.rawId);
      return !!(dev && dev.buttons[index]);
    },
    readAxis(handle, index) {
      if (readError) throw readError;
      const rec = handles.get(handle);
      if (!rec || rec.closed) throw coded('runtime_error', '无效手柄句柄');
      const dev = devices.get(rec.rawId);
      if (!dev || dev.axes[index] === undefined) return -32768;
      return dev.axes[index];
    },
    control: {
      failInit(err) { initError = err; },
      fixInit() { initError = null; },
      failPoll(err) { pollError = err; },
      fixPoll() { pollError = null; },
      failOpen(err) { openError = err; },
      fixOpen() { openError = null; },
      failRead(err) { readError = err; },
      fixRead() { readError = null; },
      isInitialized() { return initialized; }
    }
  };
  for (const spec of initialDevices || []) sdl.addDevice(spec);
  return sdl;
}

function createHarness(options) {
  const opts = options || {};
  const clock = opts.clock || createFakeClock();
  const useFakeSdl = !!(opts.sdl || opts.devices || !opts.loadNative);
  const sdl = opts.sdl || (useFakeSdl ? createFakeSdl(opts.devices || []) : null);
  const events = [];
  const serviceOptions = {
    clock,
    activePollMs: opts.activePollMs || 8,
    idlePollMs: opts.idlePollMs || 250
  };
  if (sdl) serviceOptions.sdl = sdl;
  if (opts.loadNative) serviceOptions.loadNative = opts.loadNative;
  const service = Service.createGamepadService(serviceOptions);
  const listener = event => events.push(event);
  return { clock, sdl, events, service, listener };
}

const XBOX_A = { rawId: 1, name: '  Xbox   Pad\u0007 ', type: 2, vendor: 0x045e, product: 0x0b12 };
const PS_B = { rawId: 2, name: 'DualSense', type: 5, vendor: 0x054c, product: 0x0ce6 };
const XBOX_C = { rawId: 3, name: 'Xbox Pad 2', type: 2, vendor: 0x045e, product: 0x0b12 };

/* ============================================================ */

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-gamepad-unit-'));

function parseTests() {
  section('parse.js · 位置码 / 阈值 / 边沿 / 滞回 / 基线');
  eq('按钮位置码顺序（0-14）', Array.from(Parse.BUTTON_CODES), [
    'south', 'east', 'west', 'north', 'back', 'guide', 'start', 'ls', 'rs',
    'lb', 'rb', 'up', 'down', 'left', 'right'
  ]);
  eq('全部位置码（含 lt/rt）', Array.from(Parse.CODES), Array.from(Parse.BUTTON_CODES).concat(['lt', 'rt']));
  eq('扳机轴索引 lt=4 rt=5', Parse.TRIGGER_AXES, { lt: 4, rt: 5 });
  eq('默认阈值 press=0.30 release=0.15', Parse.normalizeThresholds({}), { ok: true, press: 0.30, release: 0.15 });
  check('阈值 release === press 非法', Parse.normalizeThresholds({ press: 0.3, release: 0.3 }).code === 'invalid_thresholds');
  check('阈值 release > press 非法', Parse.normalizeThresholds({ press: 0.2, release: 0.3 }).code === 'invalid_thresholds');
  check('阈值 press > 1 非法', Parse.normalizeThresholds({ press: 1.01, release: 0.1 }).code === 'invalid_thresholds');
  check('阈值 release < 0 非法', Parse.normalizeThresholds({ press: 0.5, release: -0.01 }).code === 'invalid_thresholds');
  check('阈值 NaN 非法', Parse.normalizeThresholds({ press: NaN, release: 0.1 }).code === 'invalid_thresholds');
  check('阈值 press=1 release=0 合法', Parse.normalizeThresholds({ press: 1, release: 0 }).ok === true);
  eq('family 映射 2/3 -> xbox', [Parse.familyFromType(2), Parse.familyFromType(3)], ['xbox', 'xbox']);
  eq('family 映射 4/5/6 -> playstation', [Parse.familyFromType(4), Parse.familyFromType(5), Parse.familyFromType(6)], ['playstation', 'playstation', 'playstation']);
  eq('family 映射 1/0/99 -> unknown', [Parse.familyFromType(1), Parse.familyFromType(0), Parse.familyFromType(99)], ['unknown', 'unknown', 'unknown']);
  eq('名称清洗去控制字符并压缩空白', Parse.sanitizeName('  Xbox \u0007  Pad \n Pro '), 'Xbox Pad Pro');
  eq('空名称回退 Gamepad', Parse.sanitizeName(' \u0000 '), 'Gamepad');
  eq('非字符串名称回退 Gamepad', Parse.sanitizeName(null), 'Gamepad');
  eq('名称截断到 96 字符', Parse.sanitizeName('a'.repeat(120)).length, 96);
  eq('扳机归一化边界', [Parse.normalizeTrigger(-32768), Parse.normalizeTrigger(0), Parse.normalizeTrigger(32767), Parse.normalizeTrigger(99999), Parse.normalizeTrigger(NaN)], [0, 0, 1, 1, 0]);
  check('扳机归一化中值近似 0.5', Math.abs(Parse.normalizeTrigger(16384) - 0.5) < 0.001);

  const state = Parse.createInputState({});
  state.baseline({ buttons: new Array(15).fill(false), triggers: { lt: -32768, rt: -32768 } });
  let result = state.update({ buttons: [true, false, true, false, false, false, false, false, false, false, false, false, false, false, false], triggers: { lt: -32768, rt: -32768 } });
  eq('同快照多个按钮按索引顺序出边沿', result.edges, [
    { type: 'down', code: 'south', value: 1 },
    { type: 'down', code: 'west', value: 1 }
  ]);
  result = state.update({ buttons: [true, false, true, false, false, false, false, false, false, false, false, false, false, false, false], triggers: { lt: -32768, rt: -32768 } });
  eq('按住不重复派发', result.edges, []);
  result = state.update({ buttons: [false, false, true, false, false, false, false, false, false, false, false, false, false, false, false], triggers: { lt: -32768, rt: -32768 } });
  eq('仅松开的按钮派发 up', result.edges, [{ type: 'up', code: 'south', value: 1 === 1 ? 0 : 0 }]);
  result = state.update({ buttons: [false, false, false, false, false, false, false, false, false, false, false, false, false, false, false], triggers: { lt: -32768, rt: -32768 } });
  eq('后续松开 west 派发 up', result.edges, [{ type: 'up', code: 'west', value: 0 }]);

  const trig = Parse.createInputState({ press: 0.30, release: 0.15 });
  trig.baseline({ buttons: new Array(15).fill(false), triggers: { lt: -32768, rt: -32768 } });
  eq('RT 0.299997（9830）不触发', trig.update({ buttons: [], triggers: { lt: -32768, rt: 9830 } }).edges, []);
  result = trig.update({ buttons: [], triggers: { lt: -32768, rt: 9831 } });
  check('RT 0.300028（9831）触发 down', result.edges.length === 1 && result.edges[0].type === 'down' && result.edges[0].code === 'rt' && result.edges[0].value >= 0.30);
  eq('RT 降到 0.183（6000 > release）仍按住', trig.update({ buttons: [], triggers: { lt: -32768, rt: 6000 } }).edges, []);
  eq('RT 0.15003（4916）仍按住', trig.update({ buttons: [], triggers: { lt: -32768, rt: 4916 } }).edges, []);
  result = trig.update({ buttons: [], triggers: { lt: -32768, rt: 4915 } });
  check('RT 0.149999（4915 < release）释放 up', result.edges.length === 1 && result.edges[0].type === 'up' && result.edges[0].code === 'rt' && result.edges[0].value < 0.15);
  eq('释放后抖动回 0.16 不重新触发', trig.update({ buttons: [], triggers: { lt: -32768, rt: 5243 } }).edges, []);
  result = trig.update({ buttons: [], triggers: { lt: -32768, rt: 10000 } });
  check('再次越过 press 重新 down', result.edges.length === 1 && result.edges[0].type === 'down');

  const custom = Parse.createInputState({ press: 0.5, release: 0.2 });
  custom.baseline({ buttons: [], triggers: { lt: 0, rt: 0 } });
  eq('自定义阈值 press 0.5：12000 不触发', custom.update({ buttons: [], triggers: { lt: 12000, rt: 0 } }).edges, []);
  eq('自定义阈值 press 0.5：17000 触发', custom.update({ buttons: [], triggers: { lt: 17000, rt: 0 } }).edges.map(e => e.type + ':' + e.code), ['down:lt']);
  eq('自定义阈值 held：7000 (>0.2) 保持', custom.update({ buttons: [], triggers: { lt: 7000, rt: 0 } }).edges, []);
  eq('自定义阈值 held：6000 (<0.2) 释放', custom.update({ buttons: [], triggers: { lt: 6000, rt: 0 } }).edges.map(e => e.type + ':' + e.code), ['up:lt']);

  const base = Parse.createInputState({});
  base.baseline({
    buttons: [false, false, true, true, false, false, false, false, false, false, false, false, false, false, false],
    triggers: { lt: 0, rt: 12000 }
  });
  result = base.update({ buttons: [], triggers: { lt: 0, rt: 12000 } });
  eq('基线已按住按钮/扳机保持时不发 down', result.edges, []);
  result = base.update({ buttons: [], triggers: { lt: 0, rt: -32768 } });
  eq('基线已按住按钮/扳机释放不发 up', result.edges, []);
  result = base.update({ buttons: [], triggers: { lt: 0, rt: 12000 } });
  eq('基线抑制后再次按下才发 down', result.edges.map(e => e.type + ':' + e.code), ['down:rt']);
  result = base.update({ buttons: [], triggers: { lt: 0, rt: -32768 } });
  eq('基线后正常释放发 up', result.edges.map(e => e.type + ':' + e.code), ['up:rt']);

  const order = Parse.createInputState({});
  order.baseline({ buttons: [], triggers: { lt: -32768, rt: -32768 } });
  result = order.update({
    buttons: [false, false, false, false, false, false, false, false, false, false, false, false, false, true, false],
    triggers: { lt: 20000, rt: 20000 }
  });
  eq('按钮先于 lt 再 rt 的边沿顺序', result.edges.map(e => e.code), ['left', 'lt', 'rt']);
  check('isAnalogDue 首次 true / 边界 true / 未满 false', Parse.isAnalogDue(-Infinity, 10, 50) && Parse.isAnalogDue(10, 60, 50) && !Parse.isAnalogDue(10, 59, 50));
}

function nativeLoaderTests() {
  section('native.js · 可信路径 / 完整性 / 版本 / 平台');
  const res = path.join(tmpRoot, 'resources');
  const trusted = Native.resolveSdlLocation({ resourcesPath: res });
  check('默认资源路径为 resources/gamepad/SDL3.dll', trusted.ok && path.basename(trusted.path) === 'SDL3.dll' && trusted.path.includes(path.join('resources', 'gamepad')));

  const inside = path.join(res, 'gamepad', 'SDL3.dll');
  check('资源目录内显式路径可信', Native.resolveSdlLocation({ resourcesPath: res, sdlPath: inside }).ok === true);
  check('相对路径被拒绝', Native.resolveSdlLocation({ sdlPath: 'SDL3.dll' }).code === 'untrusted_sdl_path');
  check('错误文件名被拒绝', Native.resolveSdlLocation({ sdlPath: path.join(res, 'gamepad', 'evil.dll'), resourcesPath: res }).code === 'untrusted_sdl_path');
  check('资源目录外未开 allowDevPath 被拒绝', Native.resolveSdlLocation({ sdlPath: path.join(tmpRoot, 'SDL3.dll'), resourcesPath: res }).code === 'untrusted_sdl_path');
  check('allowDevPath 显式绝对路径可用', Native.resolveSdlLocation({ sdlPath: path.join(tmpRoot, 'SDL3.dll'), resourcesPath: res, allowDevPath: true }).ok === true);
  check('控制字符路径被拒绝', Native.resolveSdlLocation({ sdlPath: path.join(tmpRoot, 'SDL3.dll') + '\u0000', allowDevPath: true }).code === 'untrusted_sdl_path');
  check('无资源目录且无显式路径 -> sdl_missing', Native.resolveSdlLocation({ resourcesPath: '' }).code === 'sdl_missing');

  check('缺失文件 -> sdl_missing', Native.verifySdlFile(path.join(tmpRoot, 'missing', 'SDL3.dll')).code === 'sdl_missing');
  const dirCase = path.join(tmpRoot, 'dir-as-dll');
  fs.mkdirSync(dirCase, { recursive: true });
  check('目录不是文件 -> sdl_missing', Native.verifySdlFile(dirCase).code === 'sdl_missing');
  const fakeDllDir = path.join(tmpRoot, 'fake-sdl');
  fs.mkdirSync(fakeDllDir, { recursive: true });
  const fakeDll = path.join(fakeDllDir, 'SDL3.dll');
  fs.writeFileSync(fakeDll, Buffer.from([0x4d, 0x5a, 0x00, 0x01]));
  check('哈希不匹配 -> sdl_hash_mismatch', Native.verifySdlFile(fakeDll).code === 'sdl_hash_mismatch');
  const originalRead = fs.readFileSync;
  try {
    fs.readFileSync = () => { const err = new Error('permission denied'); err.code = 'EACCES'; throw err; };
    check('无权限读取 -> sdl_permission_denied', Native.verifySdlFile(fakeDll).code === 'sdl_permission_denied');
    fs.readFileSync = () => { const err = new Error('io error'); err.code = 'EIO'; throw err; };
    check('其它读取失败 -> sdl_unreadable', Native.verifySdlFile(fakeDll).code === 'sdl_unreadable');
  } finally {
    fs.readFileSync = originalRead;
  }
  check('loadNative 在非 win32 平台 -> unsupported_platform', Native.loadNative({ platform: 'linux', arch: 'x64', resourcesPath: res }).code === 'unsupported_platform');
  check('loadNative 缺 DLL 时先报 sdl_missing', Native.loadNative({ platform: 'win32', arch: 'x64', resourcesPath: res }).code === 'sdl_missing');
  check('loadNative 哈希不符先于 Koffi 报错', Native.loadNative({ platform: 'win32', arch: 'x64', sdlPath: fakeDll, allowDevPath: true }).code === 'sdl_hash_mismatch');

  check('loadKoffi 版本不符 -> koffi_version_mismatch', Native.loadKoffi({ koffi: { version: '0.0.1', load() {} } }).code === 'koffi_version_mismatch');
  check('loadKoffi 缺 load -> koffi_missing/version_mismatch', ['koffi_missing', 'koffi_version_mismatch'].includes(Native.loadKoffi({ koffi: {} }).code));
  check('loadKoffi 版本正确接受', Native.loadKoffi({ koffi: { version: '3.5.1', load() {} } }).ok === true);
  check('loadKoffi 未授权绝对路径被拒绝', Native.loadKoffi({ koffiPath: path.join(tmpRoot, 'koffi') }).code === 'untrusted_koffi_path');
  check('loadKoffi 授权绝对路径缺失 -> koffi_missing', Native.loadKoffi({ koffiPath: path.join(tmpRoot, 'no-koffi'), allowDevPath: true }).code === 'koffi_missing');

  const nativeSource = fs.readFileSync(path.join(ROOT, 'desktop', 'gamepad', 'native.js'), 'utf8');
  check('原生模块不包含虚拟设备/注入函数', !/SDL_AttachVirtualJoystick|SDL_DetachVirtualJoystick|SDL_SetJoystickVirtual|SendInput|uiohook/.test(nativeSource));
  check('原生模块无前端设备路径输出接口', !/ipcMain|BrowserWindow|webContents/.test(nativeSource));
  eq('锁定 SDL3 版本常量 3.4.22', Native.SDL_VERSION, 3004022);
  eq('锁定 SDL3.dll SHA-256', Native.SDL_DLL_SHA256, '6cffcf8abea2d0368ac7685e1e9bdf02a4f8d02bc33f623801f5898de70c9aa1');
  eq('锁定 Koffi 3.5.1', Native.KOFFI_VERSION, '3.5.1');
}

function serviceBasicsTests() {
  section('service.js · list / 启动 / 输入边沿 / 隔离 / 后台提示 / 隐私');
  const h = createHarness({ devices: [XBOX_A, PS_B, XBOX_C] });
  eq('注入适配器时初始状态 stopped / available true', { state: h.service.status().state, available: h.service.status().available }, { state: 'stopped', available: true });
  const listed = h.service.list();
  eq('list 返回 3 台设备', listed.length, 3);
  eq('list 描述仅包含 sessionId/name/family', listed.map(d => Object.keys(d)), [['sessionId', 'name', 'family'], ['sessionId', 'name', 'family'], ['sessionId', 'name', 'family']]);
  check('A 名称已清洗且 family=xbox', listed[0].name === 'Xbox Pad' && listed[0].family === 'xbox');
  check('B family=playstation', listed[1].family === 'playstation');
  check('sessionId 不透明且互不相同', new Set(listed.map(d => d.sessionId)).size === 3 && listed.every(d => /^gp-\d+-[a-z0-9]+$/.test(d.sessionId)));
  check('list 同步且无定时器（不启动轮询）', h.clock.pending() === 0 && h.sdl.stats.initCount === 1);
  eq('list 再调不重复 init', (h.service.list(), h.sdl.stats.initCount), 1);

  const r1 = h.service.start({}, h.listener);
  check('start auto 选中第一台并进入 active', r1.ok && r1.state === 'active' && r1.selectedId === listed[0].sessionId && r1.device.family === 'xbox');
  eq('start 返回 devices 与 list 一致', r1.devices, listed);
  eq('start 后 active 定时器周期 8ms', h.clock.pending() === 1 && h.clock.delays[h.clock.delays.length - 1], 1 ? 8 : 0);
  eq('初始 devices 事件', h.events.filter(e => e.type === 'devices').length, 1);
  const initEvent = h.events[0];
  check('devices 事件含 selectedId 与 devices 数组', initEvent && initEvent.type === 'devices' && initEvent.sessionId === listed[0].sessionId && initEvent.devices.length === 3 && typeof initEvent.at === 'number');

  const idA = listed[0].sessionId;
  let cursor = h.events.length;
  h.sdl.setButton(1, 2, true); // west
  h.sdl.setButton(1, 3, true); // north
  h.clock.advance(8);
  let batch = h.events.slice(cursor);
  cursor = h.events.length;
  eq('A 同时按 west+north 同 tick 派发两个 down', batch.map(e => e.type + ':' + e.code), ['down:west', 'down:north']);
  check('同 tick 事件 at 相同且 value=1', batch[0].at === batch[1].at && batch[0].value === 1 && batch[1].value === 1);
  check('down 事件 sessionId 为 A 且无非预期字段', batch.every(e => e.sessionId === idA && ['type', 'sessionId', 'at', 'code', 'value'].every(k => k in e) && !('rawId' in e)));
  h.clock.advance(24);
  eq('按住 3 个 tick 不重复派发', h.events.slice(cursor).length, 0);
  h.sdl.setButton(1, 3, false);
  h.clock.advance(8);
  batch = h.events.slice(cursor);
  cursor = h.events.length;
  eq('仅释放 north 只派发 up:north', batch.map(e => e.type + ':' + e.code), ['up:north']);
  h.sdl.setButton(1, 2, false);
  h.clock.advance(8);
  batch = h.events.slice(cursor);
  cursor = h.events.length;
  eq('释放 west 派发 up:west value=0', batch.map(e => e.type + ':' + e.code + ':' + e.value), ['up:west:0']);

  h.sdl.setButton(2, 2, true);
  h.sdl.setButton(2, 5, true);
  h.clock.advance(16);
  eq('B 输入被隔离：不影响 A（无事件）', h.events.slice(cursor).length, 0);
  h.sdl.setButton(2, 2, false);
  h.sdl.setButton(2, 5, false);
  h.clock.advance(8);

  // guide 仅诊断位置码可识别；LB+west 原始边沿均派发（组合由 CSP-5 处理）。
  h.sdl.setButton(1, 5, true);
  h.clock.advance(8);
  batch = h.events.slice(cursor);
  cursor = h.events.length;
  eq('guide 位置码诊断识别', batch.map(e => e.type + ':' + e.code), ['down:guide']);
  h.sdl.setButton(1, 5, false);
  h.clock.advance(8);
  cursor = h.events.length;
  h.sdl.setButton(1, 9, true); // lb
  h.clock.advance(8);
  h.sdl.setButton(1, 2, true); // west
  h.clock.advance(8);
  h.sdl.setButton(1, 9, false);
  h.clock.advance(8);
  h.sdl.setButton(1, 2, false);
  h.clock.advance(8);
  batch = h.events.slice(cursor);
  cursor = h.events.length;
  eq('LB+west 原始服务逐一派发边沿', batch.map(e => e.type + ':' + e.code), ['down:lb', 'down:west', 'up:lb', 'up:west']);

  // 快速按下与释放（逐 tick 交替）
  h.sdl.setButton(1, 0, true);
  h.clock.advance(8);
  h.sdl.setButton(1, 0, false);
  h.clock.advance(8);
  h.sdl.setButton(1, 0, true);
  h.clock.advance(8);
  h.sdl.setButton(1, 0, false);
  h.clock.advance(8);
  batch = h.events.slice(cursor);
  cursor = h.events.length;
  eq('快速连按每次新边沿都派发', batch.map(e => e.type + ':' + e.code), ['down:south', 'up:south', 'down:south', 'up:south']);
  check('事件 at 单调不减', batch.every((e, i) => i === 0 || e.at >= batch[i - 1].at));

  eq('list 在运行中同步返回当前列表且不再 poll', (() => { const polls = h.sdl.stats.pollCount; const out = h.service.list(); return { len: out.length, samePoll: h.sdl.stats.pollCount === polls }; })(), { len: 3, samePoll: true });

  const json = JSON.stringify(h.events);
  check('事件流不含 rawId/vendor/product/DLL 路径/指针', !/rawId|vendor|product|SDL3|\.dll|0x[0-9a-f]{8,}/i.test(json));
  const allowedTypes = new Set(['devices', 'down', 'up', 'disconnect', 'unavailable']);
  check('默认事件类型仅 devices/down/up/disconnect/unavailable', h.events.every(e => allowedTypes.has(e.type)));
  check('所有事件 at 为有限数字', h.events.every(e => Number.isFinite(e.at)));
  check('down/up 的 code 均属于位置码', h.events.filter(e => e.type === 'down' || e.type === 'up').every(e => Parse.CODES.includes(e.code)));
  check('服务源码无 Electron 窗口/焦点/可见性门控', !/BrowserWindow|isFocused|isVisible|visibilityState|document\./.test(fs.readFileSync(path.join(ROOT, 'desktop', 'gamepad', 'service.js'), 'utf8')));

  h.service.stop();
  eq('stop 后计时器清空、句柄归零、SDL quit', { pending: h.clock.pending(), opens: h.sdl.stats.opens, closes: h.sdl.stats.closes, init: h.sdl.control.isInitialized() }, { pending: 0, opens: 1, closes: 1, init: false });
}

function triggerAndAnalogTests() {
  section('service.js · 扳机滞回 / 测试模拟量限频 / 参数校验');
  const h = createHarness({ devices: [XBOX_A] });
  const r = h.service.start({ press: 0.30, release: 0.15 }, h.listener);
  check('带默认阈值启动', r.ok && r.state === 'active');
  let cursor = h.events.length;
  h.sdl.setAxis(1, 5, 9830);
  h.clock.advance(8);
  eq('RT 0.299997 不触发', h.events.slice(cursor), []);
  h.sdl.setAxis(1, 5, 9831);
  h.clock.advance(8);
  let batch = h.events.slice(cursor);
  cursor = h.events.length;
  check('RT 过 press 触发 down 且 value 归一', batch.length === 1 && batch[0].type === 'down' && batch[0].code === 'rt' && batch[0].value >= 0.30 && batch[0].value <= 1);
  h.sdl.setAxis(1, 5, 6000);
  h.clock.advance(8);
  h.sdl.setAxis(1, 5, 4916);
  h.clock.advance(8);
  eq('RT 回落但仍 >= release（滞回）不触发 up', h.events.slice(cursor), []);
  h.sdl.setAxis(1, 5, 4915);
  h.clock.advance(8);
  batch = h.events.slice(cursor);
  cursor = h.events.length;
  check('RT 跌破 release 触发 up 且 value < 0.15', batch.length === 1 && batch[0].type === 'up' && batch[0].code === 'rt' && batch[0].value < 0.15);
  h.sdl.setAxis(1, 5, 5243); // 0.16 抖动
  h.clock.advance(16);
  eq('阈值附近抖动不产生额外边沿', h.events.slice(cursor), []);
  h.clock.advance(16);
  h.sdl.setAxis(1, 4, 20000); // LT 0.61
  h.clock.advance(8);
  batch = h.events.slice(cursor);
  cursor = h.events.length;
  check('LT 独立触发 down', batch.length === 1 && batch[0].type === 'down' && batch[0].code === 'lt' && Math.abs(batch[0].value - 20000 / 32767) < 0.001);
  h.service.stop();

  const h2 = createHarness({ devices: [XBOX_A] });
  const r2 = h2.service.start({ testMode: true, analogIntervalMs: 50 }, h2.listener);
  check('testMode 启动', r2.ok);
  h2.sdl.setAxis(1, 4, 0);
  h2.sdl.setAxis(1, 5, 16384);
  h2.clock.advance(8); // t=1008: first analog
  let analog = h2.events.filter(e => e.type === 'analog');
  eq('首个活动 tick 发送 lt/rt analog 对', analog.map(e => e.code), ['lt', 'rt']);
  check('analog rt 值归一约 0.5，lt=0', analog[1].value > 0.49 && analog[1].value < 0.51 && analog[0].value === 0);
  const firstAnalogAt = analog[0].at;
  h2.clock.advance(48); // t=1056, elapsed 48ms < 50
  eq('50ms 限频内不重复发送 analog', h2.events.filter(e => e.type === 'analog').length, 2);
  h2.clock.advance(8); // t=1064, elapsed 56ms >= 50
  analog = h2.events.filter(e => e.type === 'analog');
  eq('超过 50ms 后补发下一对 analog', analog.length, 4);
  check('analog 间隔不小于配置（真实 tick 间隔导致 56ms）', analog[2].at - firstAnalogAt >= 50);
  h2.service.stop();

  const h3 = createHarness({ devices: [XBOX_A] });
  const r3 = h3.service.start({ press: 0.2, release: 0.2 }, h3.listener);
  eq('非法阈值 press=release 启动失败', { ok: r3.ok, code: r3.code }, { ok: false, code: 'invalid_thresholds' });
  eq('非法阈值不创建计时器/不打开句柄', { pending: h3.clock.pending(), opens: h3.sdl.stats.opens }, { pending: 0, opens: 0 });
  const r4 = h3.service.start({ analogIntervalMs: 15, press: 0.5, release: 0.2 }, h3.listener);
  eq('analogIntervalMs 低于 16ms 被拒绝', { ok: r4.ok, code: r4.code }, { ok: false, code: 'invalid_options' });
  const r5 = h3.service.start({ analogIntervalMs: 1001 }, h3.listener);
  eq('analogIntervalMs 高于 1000ms 被拒绝', { ok: r5.ok, code: r5.code }, { ok: false, code: 'invalid_options' });
  const r6 = h3.service.start({ device: '\u0000bad' }, h3.listener);
  eq('含控制字符的 device 选项被拒绝', { ok: r6.ok, code: r6.code }, { ok: false, code: 'invalid_device' });
  const r7 = h3.service.start([], h3.listener);
  eq('数组 options 被拒绝', { ok: r7.ok, code: r7.code }, { ok: false, code: 'invalid_options' });
  const r8 = h3.service.start({}, 'not-a-function');
  eq('非函数回调被拒绝', { ok: r8.ok, code: r8.code }, { ok: false, code: 'invalid_options' });
  eq('所有非法启动均未启动/无定时器', { pending: h3.clock.pending(), opens: h3.sdl.stats.opens, state: h3.service.status().state }, { pending: 0, opens: 0, state: 'stopped' });
  check('press 0.5 / release 0.2 分步启动可用', h3.service.start({ press: 0.5, release: 0.2 }, h3.listener).ok === true);
  h3.service.stop();
}

function reconnectTests() {
  section('service.js · 断开 / 基线重连 / 不静默换同型号 / 歧义不重连');
  const h = createHarness({ devices: [XBOX_A, PS_B] });
  const list = h.service.list();
  const idA = list[0].sessionId;
  const idB = list[1].sessionId;
  const started = h.service.start({ device: idA }, h.listener);
  check('显式 sessionId 启动成功', started.ok && started.selectedId === idA);

  let cursor = h.events.length;
  h.sdl.setButton(1, 2, true);
  h.clock.advance(8);
  eq('拔线前 A west 按下已派发', h.events.slice(cursor).map(e => e.type + ':' + e.code), ['down:west']);
  cursor = h.events.length;

  // A 断开，B 仍在；不得自动切到 B。
  h.sdl.removeDevice(1);
  h.clock.advance(8);
  let batch = h.events.slice(cursor);
  eq('选中断开依次发 disconnect 与 devices(selected null)', batch.map(e => e.type), ['disconnect', 'devices']);
  check('disconnect 带原 sessionId，无伪造 up', batch[0].sessionId === idA && batch[0].code === undefined && !batch.some(e => e.type === 'up'));
  check('devices 事件 selectedId=null 且 B 仍在列表', batch[1].sessionId === null && batch[1].devices.some(d => d.sessionId === idB));
  eq('等待重连进入 250ms idle 定时器', h.clock.delays[h.clock.delays.length - 1], 250);
  cursor = h.events.length;
  h.sdl.setButton(2, 2, true);
  h.clock.advance(750);
  eq('等待重连期间 B 按键被忽略、不自动选中 B', h.events.slice(cursor).filter(e => e.type === 'down' || e.type === 'up').length, 0);
  check('等待重连期间设备数 2->1 后仍 selected=null', h.service.status().state === 'waiting' && h.service.status().selectedId === null);
  h.sdl.setButton(2, 2, false);

  // 插入同型号新设备（新 raw id），且 west 已按住：应先采基线、不派发 down。
  const newA = h.sdl.addDevice({ rawId: 10, name: 'Xbox Pad (replug)', type: 2, vendor: 0x045e, product: 0x0b12 });
  h.sdl.setButton(newA, 2, true);
  cursor = h.events.length;
  h.clock.advance(250);
  batch = h.events.slice(cursor);
  const devicesEv = batch.find(e => e.type === 'devices');
  check('新同签名设备出现后恢复 active 并锁定新 sessionId', !!devicesEv && devicesEv.sessionId !== idA && devicesEv.devices.length === 2 && h.service.status().state === 'active');
  eq('重连基线采样：按住的状态不发伪造 down', batch.filter(e => e.type === 'down' || e.type === 'up').length, 0);
  const idA2 = h.service.status().selectedId;
  cursor = h.events.length;
  h.sdl.setButton(newA, 2, false);
  h.clock.advance(8);
  eq('基线已按住的键释放不发 up', h.events.slice(cursor).length, 0);
  h.sdl.setButton(newA, 2, true);
  h.clock.advance(8);
  h.sdl.setButton(newA, 2, false);
  h.clock.advance(8);
  batch = h.events.slice(cursor);
  eq('重连后再次按下才正常 down/up 且使用新 sessionId', batch.map(e => e.type + ':' + e.code + ':' + e.sessionId), ['down:west:' + idA2, 'up:west:' + idA2]);
  eq('重连恢复 active 后周期回到 8ms', h.clock.delays[h.clock.delays.length - 1], 8);
  h.service.stop();

  // 同 tick 断开并重连 + 扳机基线抑制
  const h2 = createHarness({ devices: [XBOX_A] });
  const id1 = h2.service.list()[0].sessionId;
  h2.service.start({ device: id1 }, h2.listener);
  h2.sdl.setButton(1, 2, true);
  h2.clock.advance(8);
  let cursor2 = h2.events.length;
  h2.sdl.removeDevice(1);
  const newA2 = h2.sdl.addDevice({ rawId: 20, name: 'Xbox Pad 3', type: 2, vendor: 0x045e, product: 0x0b12, axes: { rt: 12000 } });
  h2.clock.advance(8);
  let batch2 = h2.events.slice(cursor2);
  eq('同 tick 断连重连：disconnect -> devices', batch2.map(e => e.type), ['disconnect', 'devices']);
  eq('同 tick 基线抑制不加发 down', batch2.filter(e => e.type === 'down' || e.type === 'up').length, 0);
  const id2 = h2.service.status().selectedId;
  check('新 sessionId 生效', id2 && id2 !== id1);
  cursor2 = h2.events.length;
  h2.sdl.setAxis(newA2, 5, -32768);
  h2.clock.advance(8);
  eq('基线已按下的 RT 释放不发 up', h2.events.slice(cursor2).length, 0);
  h2.sdl.setAxis(newA2, 5, 12000);
  h2.clock.advance(8);
  batch2 = h2.events.slice(cursor2);
  eq('基线后重新按 RT 派发 down', batch2.map(e => e.type + ':' + e.code), ['down:rt']);
  h2.service.stop();

  // 只有不同型号新设备时不得自动替换
  const h3 = createHarness({ devices: [XBOX_A, XBOX_C] });
  const ids3 = h3.service.list();
  h3.service.start({ device: ids3[0].sessionId }, h3.listener);
  let cursor3 = h3.events.length;
  h3.sdl.removeDevice(1);
  h3.clock.advance(8);
  cursor3 = h3.events.length;
  // 新接一台 PS 设备（不同签名）；已有同签名 XBOX_C 仍在。
  const psNew = h3.sdl.addDevice({ rawId: 30, name: 'DualSense 2', type: 5, vendor: 0x054c, product: 0x0ce6 });
  h3.clock.advance(500);
  eq('不同签名新设备不自动重连，原同型号在场也不静默切换', h3.events.slice(cursor3).filter(e => e.type === 'down' || e.type === 'up').length, 0);
  check('保持 waiting / selected=null', h3.service.status().state === 'waiting' && h3.service.status().selectedId === null);
  h3.sdl.setButton(psNew, 2, true);
  h3.clock.advance(24);
  check('waiting 期间新设备按键不产生事件', h3.events.slice(cursor3).every(e => e.type !== 'down' && e.type !== 'up'));
  h3.sdl.removeDevice(psNew);
  h3.service.stop();

  // 同 tick 出现两台同签名新设备 -> 歧义不自动重连
  const h4 = createHarness({ devices: [XBOX_A] });
  const id4 = h4.service.list()[0].sessionId;
  h4.service.start({ device: id4 }, h4.listener);
  let cursor4 = h4.events.length;
  h4.sdl.removeDevice(1);
  h4.sdl.addDevice({ rawId: 41, name: 'Xbox Pad X1', type: 2, vendor: 0x045e, product: 0x0b12 });
  h4.sdl.addDevice({ rawId: 42, name: 'Xbox Pad X2', type: 2, vendor: 0x045e, product: 0x0b12 });
  h4.clock.advance(8);
  let batch4 = h4.events.slice(cursor4);
  eq('歧义重连只发 disconnect 与 devices(selected null)', batch4.map(e => e.type).slice(0, 2), ['disconnect', 'devices']);
  check('两台同签名新设备不选任意一台', h4.service.status().state === 'waiting' && h4.service.status().selectedId === null);
  cursor4 = h4.events.length;
  h4.clock.advance(750);
  check('后续 idle tick 也不自动选择歧义设备', h4.events.slice(cursor4).every(e => e.type !== 'devices' || e.sessionId === null));
  const devices4 = h4.service.list();
  eq('歧义设备仍可列出', devices4.length, 2);
  const recovered = h4.service.start({ device: devices4[1].sessionId }, h4.listener);
  check('用户显式选择可恢复，先采基线', recovered.ok && recovered.selectedId === devices4[1].sessionId && recovered.state === 'active');
  h4.service.stop();
}

function switchAndPreferenceTests() {
  section('service.js · 切设备 / 类别偏好 / 显式设备缺失 / 会话隔离');
  const h = createHarness({ devices: [XBOX_A, PS_B] });
  const list = h.service.list();
  const idA = list[0].sessionId;
  const idB = list[1].sessionId;
  const started = h.service.start({ device: 'auto' }, h.listener);
  check('auto 启动选中 A', started.ok && started.selectedId === idA);
  let cursor = h.events.length;

  // 切到 B 前 B north 已按住：切换后先采基线，不触发 down。
  h.sdl.setButton(2, 3, true);
  const sw = h.service.start({ device: idB }, h.listener);
  check('运行中切到 B 成功', sw.ok && sw.selectedId === idB && sw.state === 'active');
  let batch = h.events.slice(cursor);
  cursor = h.events.length;
  check('切换不发伪造 down，devices 事件通知选中 B', batch.every(e => e.type !== 'down' && e.type !== 'up') && batch.some(e => e.type === 'devices' && e.sessionId === idB));
  h.sdl.setButton(2, 3, false);
  h.clock.advance(8);
  eq('切换基线已按住键释放不发 up', h.events.slice(cursor).length, 0);
  h.sdl.setButton(2, 3, true);
  h.clock.advance(8);
  batch = h.events.slice(cursor);
  cursor = h.events.length;
  eq('切换后 B 新按发 down 使用 B sessionId', batch.map(e => e.type + ':' + e.code + ':' + e.sessionId), ['down:north:' + idB]);
  h.sdl.setButton(1, 7, true); // A ls 按下应被忽略
  h.clock.advance(16);
  eq('切换后旧设备 A 输入被忽略', h.events.slice(cursor).length, 0);
  h.sdl.setButton(1, 7, false);
  h.sdl.setButton(2, 3, false);
  h.clock.advance(8);

  // 切到不存在 sessionId 应失败并保留当前运行。
  cursor = h.events.length;
  const pendingBefore = h.clock.pending();
  const bad = h.service.start({ device: 'gp-999-zz' }, h.listener);
  eq('不存在的 sessionId 返回 device_not_found', { ok: bad.ok, code: bad.code }, { ok: false, code: 'device_not_found' });
  check('失败切换保留原选择与定时器', h.service.status().selectedId === idB && h.service.status().state === 'active' && h.clock.pending() === pendingBefore);
  h.clock.advance(8);
  eq('失败切换不产生事件', h.events.slice(cursor).length, 0);
  h.service.stop();

  // 类别偏好：无匹配时 waiting，出现类别设备后启用；不会因其它类别插入而切换。
  const h2 = createHarness({ devices: [XBOX_A] });
  const r2 = h2.service.start({ device: 'playstation' }, h2.listener);
  check('类别偏好无匹配时 waiting 且 idle 250ms', r2.ok && r2.state === 'waiting' && h2.clock.delays[h2.clock.delays.length - 1] === 250);
  let cursor2 = h2.events.length;
  h2.sdl.addDevice({ rawId: 7, name: 'PS5 Pad', type: 5, vendor: 0x054c, product: 0x0ce6 });
  h2.sdl.setButton(7, 0, true); // south 按住
  h2.clock.advance(250);
  let batch2 = h2.events.slice(cursor2);
  const sel2 = batch2.find(e => e.type === 'devices' && e.sessionId);
  check('类别设备出现后自动启用并采基线', h2.service.status().state === 'active' && !!sel2 && sel2.devices.some(d => d.family === 'playstation') && h2.events.slice(cursor2).every(e => e.type !== 'down'));
  cursor2 = h2.events.length;
  h2.sdl.setButton(1, 7, true); // 原 xbox ls 应忽略
  h2.clock.advance(16);
  eq('类别偏好锁定后不响应其它类别输入', h2.events.slice(cursor2).filter(e => e.type === 'down' || e.type === 'up').length, 0);
  h2.sdl.setButton(1, 7, false);
  h2.sdl.setButton(7, 0, false);
  h2.clock.advance(8);
  eq('类别设备基线已按键释放不发 up', h2.events.slice(cursor2).filter(e => e.type === 'up').length, 0);
  h2.service.stop();

  // 无设备启动：idle 250ms，设备接入后切 active 8ms。
  const h3 = createHarness();
  const r3 = h3.service.start({}, h3.listener);
  check('无设备启动返回 waiting 且 idle 250ms', r3.ok && r3.state === 'waiting' && r3.devices.length === 0 && h3.clock.delays[h3.clock.delays.length - 1] === 250);
  h3.sdl.addDevice({ rawId: 5, name: 'Later Pad', type: 3, vendor: 0x045e, product: 0x0b13 });
  h3.clock.advance(250);
  check('设备接入后 active 并改用 8ms 周期', h3.service.status().state === 'active' && h3.clock.delays[h3.clock.delays.length - 1] === 8);
  h3.service.stop();

  // 显式 sessionId 在 stop 后失效；重启列表使用新会话 id。
  const h4 = createHarness({ devices: [XBOX_A] });
  const firstList = h4.service.list();
  const oldId = firstList[0].sessionId;
  h4.service.start({ device: oldId }, h4.listener);
  h4.service.stop();
  const secondList = h4.service.list();
  check('stop 后重列生成新会话 sessionId', secondList.length === 1 && secondList[0].sessionId !== oldId);
  const stale = h4.service.start({ device: oldId }, h4.listener);
  eq('旧会话 sessionId 不能选中新会话设备', { ok: stale.ok, code: stale.code }, { ok: false, code: 'device_not_found' });
  eq('旧 sessionId 启动失败后无计时器', h4.clock.pending(), 0);
  h4.service.stop();

  // 首次 start 直接显式缺失设备失败并清理
  const h5 = createHarness({ devices: [XBOX_A] });
  const miss = h5.service.start({ device: 'gp-1-9' }, h5.listener);
  eq('首次显式缺失设备失败 device_not_found', { ok: miss.ok, code: miss.code }, { ok: false, code: 'device_not_found' });
  eq('失败后无定时器/无未闭句柄/SDL 已退出', { pending: h5.clock.pending(), opens: h5.sdl.stats.opens, closes: h5.sdl.stats.closes, init: h5.sdl.control.isInitialized() }, { pending: 0, opens: 0, closes: 0, init: false });
}

function steamInputTests() {
  section('service.js · Steam Input 同时出现实体与虚拟同型号设备（不按名称去重/切换）');
  const h = createHarness({
    devices: [
      { rawId: 1, name: 'Xbox 360 Controller', type: 2, vendor: 0x045e, product: 0x028e },
      { rawId: 2, name: 'Xbox 360 Controller', type: 2, vendor: 0x28de, product: 0x11ff }
    ]
  });
  const list = h.service.list();
  eq('同名的实体与 Steam 虚拟设备均列出（不按名称合并）', list.length, 2);
  check('两台同名设备 sessionId 不同', list[0].sessionId !== list[1].sessionId && list[0].name === list[1].name);
  const started = h.service.start({}, h.listener);
  check('auto 锁定枚举顺序第一台', started.ok && started.selectedId === list[0].sessionId);
  let cursor = h.events.length;
  h.sdl.setButton(2, 2, true);
  h.clock.advance(40);
  eq('另一台同名设备输入被隔离', h.events.slice(cursor).length, 0);
  h.sdl.removeDevice(1);
  h.clock.advance(8);
  cursor = h.events.length;
  h.clock.advance(750);
  check('选中断开不按同名跳到在场另一台', h.service.status().state === 'waiting' && h.service.status().selectedId === null);
  h.sdl.setButton(2, 2, false);
  h.sdl.setButton(2, 3, true);
  h.clock.advance(64);
  eq('waiting 期间在场同名设备输入不产生事件', h.events.slice(cursor).filter(e => e.type === 'down' || e.type === 'up').length, 0);
  h.sdl.setButton(2, 3, false);
  const recover = h.service.start({ device: list[1].sessionId }, h.listener);
  check('用户显式选另一台可恢复', recover.ok && recover.selectedId === list[1].sessionId && recover.state === 'active');
  h.sdl.setButton(2, 0, true);
  h.clock.advance(8);
  check('显式恢复后的输入归属于新选择', h.events[h.events.length - 1].type === 'down' && h.events[h.events.length - 1].sessionId === list[1].sessionId);
  h.service.stop();
}

function degradeTests() {
  section('service.js · 缺库 / 初始化失败 / 运行时异常降级');
  let calls = 0;
  const missing = createHarness({ loadNative: () => { calls += 1; return { ok: false, code: 'sdl_missing', message: '未找到 SDL3 原生组件' }; } });
  eq('缺库时 list 返回空数组', missing.service.list(), []);
  const failStart = missing.service.start({}, missing.listener);
  check('缺库启动失败返回可读原因', failStart.ok === false && failStart.available === false && failStart.state === 'unavailable' && failStart.code === 'sdl_missing' && /SDL3/.test(failStart.message));
  eq('缺库启动发出 unavailable 事件', missing.events.filter(e => e.type === 'unavailable').map(e => e.reason), ['sdl_missing']);
  check('缺库启动无定时器无句柄', missing.clock.pending() === 0 && missing.events.every(e => e.type === 'unavailable'));
  eq('缺库失败缓存不重复加载', (missing.service.start({}, missing.listener), calls), 1);
  eq('缺库 stop/dispose 幂等', [missing.service.stop().state, missing.service.dispose().state, missing.service.dispose().state, missing.service.list().length], ['stopped', 'disposed', 'disposed', 0]);

  const hashH = createHarness({ loadNative: () => ({ ok: false, code: 'sdl_hash_mismatch', message: 'SDL3 原生组件完整性校验失败' }) });
  eq('哈希失败原因透传', hashH.service.start({}, hashH.listener).code, 'sdl_hash_mismatch');
  const koffiH = createHarness({ loadNative: () => ({ ok: false, code: 'koffi_missing', message: '缺少 Koffi 原生模块' }) });
  eq('缺 Koffi 原因透传', koffiH.service.start({}, koffiH.listener).code, 'koffi_missing');

  const initH = createHarness({ devices: [XBOX_A] });
  initH.sdl.control.failInit(coded('init_failed', '初始化手柄子系统失败'));
  const initFail = initH.service.start({}, initH.listener);
  eq('初始化失败返回 init_failed', { ok: initFail.ok, code: initFail.code, state: initFail.state, available: initFail.available }, { ok: false, code: 'init_failed', state: 'unavailable', available: false });
  eq('初始化失败发出 unavailable 且无定时器/句柄', { ev: initH.events.filter(e => e.type === 'unavailable').map(e => e.reason), pending: initH.clock.pending(), opens: initH.sdl.stats.opens }, { ev: ['init_failed'], pending: 0, opens: 0 });
  initH.sdl.control.fixInit();
  const retried = initH.service.start({}, initH.listener);
  check('初始化失败后允许重试成功', retried.ok && retried.state === 'active');
  initH.service.stop();

  const pollH = createHarness({ devices: [XBOX_A] });
  pollH.service.start({}, pollH.listener);
  pollH.sdl.setButton(1, 0, true);
  pollH.clock.advance(8);
  const evBefore = pollH.events.length;
  pollH.sdl.control.failPoll(coded('runtime_error', 'SDL3 事件轮询失败'));
  pollH.clock.advance(8);
  const unavailable = pollH.events.slice(evBefore).filter(e => e.type === 'unavailable');
  eq('运行时轮询异常发 unavailable 并降级', unavailable.map(e => e.reason), ['runtime_error']);
  check('降级后状态 unavailable、计时器清空、句柄已释放', pollH.service.status().state === 'unavailable' && pollH.service.status().available === false && pollH.clock.pending() === 0 && pollH.sdl.stats.opens === pollH.sdl.stats.closes && pollH.sdl.control.isInitialized() === false);
  pollH.clock.advance(500);
  eq('降级后不再轮询/派发', pollH.events.slice(evBefore + 1).length, 0);
  pollH.sdl.control.fixPoll();
  const resumed = pollH.service.start({}, pollH.listener);
  check('异常降级后可重新启动（新会话）', resumed.ok && resumed.state === 'active');
  pollH.service.stop();

  const readH = createHarness({ devices: [XBOX_A] });
  readH.service.start({}, readH.listener);
  readH.sdl.control.failRead(coded('runtime_error', '读取手柄按钮失败'));
  readH.clock.advance(8);
  check('读取异常发 unavailable 并释放句柄', readH.events.some(e => e.type === 'unavailable' && e.reason === 'runtime_error') && readH.sdl.stats.opens === readH.sdl.stats.closes && readH.clock.pending() === 0);
  readH.service.stop();

  const openH = createHarness({ devices: [XBOX_A] });
  openH.sdl.control.failOpen(coded('open_failed', '打开手柄失败'));
  const openFail = openH.service.start({}, openH.listener);
  eq('打开句柄失败降级为 open_failed', { ok: openFail.ok, code: openFail.code, state: openFail.state }, { ok: false, code: 'open_failed', state: 'unavailable' });
  check('打开失败发 unavailable、无定时器/无泄漏句柄', openH.events.some(e => e.type === 'unavailable' && e.reason === 'open_failed') && openH.clock.pending() === 0 && openH.sdl.stats.opens === openH.sdl.stats.closes);
  openH.service.stop();

  const throwH = createHarness({ devices: [XBOX_A] });
  let deliveries = 0;
  const badListener = () => { deliveries += 1; throw new Error('listener boom'); };
  throwH.service.start({}, badListener);
  throwH.sdl.setButton(1, 0, true);
  let threw = false;
  try { throwH.clock.advance(8); } catch (err) { threw = true; }
  check('回调抛错不影响轮询循环继续', !threw && deliveries >= 2 && throwH.service.status().state === 'active' && throwH.clock.pending() === 1);
  throwH.service.stop();
}

function lifecycleTests() {
  section('service.js · 幂等 / 退出释放 / 30 轮启停');
  const h = createHarness({ devices: [XBOX_A] });
  eq('stop 未启动幂等', [h.service.stop(), h.service.stop()], [{ ok: true, state: 'stopped' }, { ok: true, state: 'stopped' }]);
  h.service.start({}, h.listener);
  const eventsAtStop = h.events.length;
  const stopped = h.service.stop();
  eq('stop 返回 stopped', stopped, { ok: true, state: 'stopped' });
  eq('stop 清空监听器/定时器/设备缓存', { pending: h.clock.pending(), state: h.service.status().state, selected: h.service.status().selectedId, list: h.service.list().length }, { pending: 0, state: 'stopped', selected: null, list: 1 });
  check('stop 后继续注入按键不产生事件', (() => { h.sdl.setButton(1, 0, true); h.clock.advance(500); h.sdl.setButton(1, 0, false); return h.events.length === eventsAtStop; })());
  const disposed = h.service.dispose();
  eq('dispose 幂等终态', [disposed, h.service.dispose(), h.service.stop()], [{ ok: true, state: 'disposed' }, { ok: true, state: 'disposed' }, { ok: true, state: 'disposed' }]);
  const afterDispose = h.service.start({}, h.listener);
  eq('dispose 后 start 返回 disposed', { ok: afterDispose.ok, code: afterDispose.code, state: afterDispose.state, available: afterDispose.available }, { ok: false, code: 'disposed', state: 'disposed', available: false });
  eq('dispose 后 list 空且无定时器', { list: h.service.list().length, pending: h.clock.pending() }, { list: 0, pending: 0 });

  const rounds = createHarness({ devices: [XBOX_A] });
  let okRounds = 0;
  let downRounds = 0;
  for (let i = 0; i < 30; i += 1) {
    const before = rounds.events.length;
    const res = rounds.service.start({}, rounds.listener);
    if (res.ok && res.state === 'active') okRounds += 1;
    rounds.sdl.setButton(1, 0, true);
    rounds.clock.advance(8);
    rounds.sdl.setButton(1, 0, false);
    rounds.clock.advance(8);
    if (rounds.events.slice(before).some(e => e.type === 'down' && e.code === 'south')) downRounds += 1;
    const st = rounds.service.stop();
    if (st.state !== 'stopped' || rounds.clock.pending() !== 0 || rounds.sdl.stats.opens !== rounds.sdl.stats.closes) break;
  }
  eq('30 轮反复启停全部 active 且每轮可采样', { okRounds, downRounds }, { okRounds: 30, downRounds: 30 });
  eq('30 轮后资源归零：timer/句柄/SDL 初始化', {
    pending: rounds.clock.pending(),
    opens: rounds.sdl.stats.opens,
    closes: rounds.sdl.stats.closes,
    initCount: rounds.sdl.stats.initCount,
    quitCount: rounds.sdl.stats.quitCount,
    initialized: rounds.sdl.control.isInitialized()
  }, { pending: 0, opens: 30, closes: 30, initCount: 30, quitCount: 30, initialized: false });
  eq('30 轮后 repeat stop 幂等', rounds.service.stop(), { ok: true, state: 'stopped' });
  rounds.service.dispose();
}

function main() {
  parseTests();
  nativeLoaderTests();
  serviceBasicsTests();
  triggerAndAnalogTests();
  reconnectTests();
  switchAndPreferenceTests();
  steamInputTests();
  degradeTests();
  lifecycleTests();
  console.log('\n============================================');
  console.log(`CSP-3 单测结果: ${pass} 通过, ${fail} 失败`);
  if (fail > 0) {
    console.log('失败项: ' + failures.join(' | '));
    process.exitCode = 1;
  }
}

try {
  main();
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}