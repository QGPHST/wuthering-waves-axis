/* ============================================================
 * 鸣潮可视化排轴器 · 键鼠只读监听（P2）
 *
 * 硬约束（与设计文档 6.1 一致）:
 *   - 只订阅 uiohook-napi 的 keydown/keyup/mousedown/mouseup
 *   - 绝不调用 keyTap / keyToggle / SendInput 等合成接口
 *   - 不拦截、不消费按键: 回调只做标准化后转发
 *
 * 降级:
 *   原生模块缺失 / 加载失败 / start 抛错 → available() 为 false,
 *   主进程自动退回安全模式（计时播放）, 不注册任何全局钩子。
 * ============================================================ */

'use strict';

let backend = null;        // { uIOhook, EventType, UiohookKey }
let loadError = null;      // 加载失败原因
let loaded = false;        // 是否已尝试加载

let active = null; // 每次重新注册都创建独立的监听周期。

/* ---------- 加载原生模块 ---------- */

function loadBackend() {
  if (loaded) return backend;
  loaded = true;

  try {
    // 动态加载: 未安装 / 平台不支持时只降级, 不影响主程序启动
    const mod = require('uiohook-napi');
    if (!mod || !mod.uIOhook) throw new Error('uiohook-napi 导出异常');
    // W2B 生产隔离：必须加载带原生代际隔离与关闭屏障的本地构建包；
    // 旧的官方预编译包（无 __wwaxisIsolated 标记）一律拒绝，退回安全模式。
    if (mod.__wwaxisIsolated !== true) throw new Error('uiohook-napi 不是隔离构建（拒绝加载旧预编译模块）');
    backend = {
      uIOhook: mod.uIOhook,
      EventType: mod.EventType || {},
      UiohookKey: mod.UiohookKey || {}
    };
  } catch (err) {
    backend = null;
    loadError = err;
    console.warn('[input-monitor] 原生监听不可用, 退回安全模式:', err.message);
  }

  return backend;
}

/* ---------- keycode → 标准化键名 ---------- */

function buildKeyMap(UiohookKey) {
  const map = new Map();
  const put = (code, keycode) => {
    if (Number.isFinite(keycode) && code && !map.has(keycode)) map.set(keycode, code);
  };

  for (let i = 0; i < 26; i += 1) {
    const letter = String.fromCharCode(65 + i);
    put('Key' + letter, UiohookKey[letter]);
  }
  for (let i = 0; i <= 9; i += 1) {
    put('Digit' + i, UiohookKey[i]);
    put('Numpad' + i, UiohookKey['Numpad' + i]);
  }
  for (let i = 1; i <= 24; i += 1) {
    put('F' + i, UiohookKey['F' + i]);
  }

  put('Space', UiohookKey.Space);
  put('Enter', UiohookKey.Enter);
  put('Escape', UiohookKey.Escape);
  put('Tab', UiohookKey.Tab);

  put('ControlLeft', UiohookKey.Ctrl);
  put('ControlRight', UiohookKey.CtrlRight);
  put('ShiftLeft', UiohookKey.Shift);
  put('ShiftRight', UiohookKey.ShiftRight);
  put('AltLeft', UiohookKey.Alt);
  put('AltRight', UiohookKey.AltRight);

  return map;
}

let keyMap = null;
function codeOf(keycode) {
  if (!backend) return null;
  if (!keyMap) keyMap = buildKeyMap(backend.UiohookKey);
  return keyMap.get(keycode) || null;
}

// Windows 低级鼠标钩子: 1=左 2=右 3=中 4/5=侧键
const MOUSE_CODE = { 1: 'Mouse0', 2: 'Mouse2', 3: 'Mouse1', 4: 'Mouse3', 5: 'Mouse4' };

function mouseCode(button) {
  return MOUSE_CODE[button] || null;
}

function flags(event) {
  return {
    ctrlKey: !!event.ctrlKey,
    shiftKey: !!event.shiftKey,
    altKey: !!event.altKey,
    metaKey: !!event.metaKey
  };
}

/* ---------- 对外接口 ---------- */

function available() {
  return !!loadBackend();
}

function status() {
  const ok = !!loadBackend();
  const counts = ok ? capacity() : null;
  const running = !!active?.started;
  const reason = !ok ? 'module-unavailable' : !counts ? 'cleanup-unknown' :
    !running && counts.reserved.some(n => n >= LIMIT) ? 'cleanup-limit' :
      failure === 'handoff-failed' ? 'handoff-failed' :
        running ? '' : failure === 'start-failed' ? failure : '';
  const error = reason.startsWith('cleanup-') ? CLEANUP_ERROR :
    reason === 'module-unavailable' ? (loadError?.message || '原生模块未安装') :
      reason === 'handoff-failed' ? '键鼠监听消费者交接失败，已保留原会话' :
        reason === 'start-failed' ? (loadError?.message || '全局键鼠监听启动失败') : null;
  return {
    available: ok, running, canStart: ok && (running || !!counts &&
      !active && counts.reserved.every(n => n < LIMIT)),
    backend: ok ? 'uiohook-napi' : null, error, reason,
    residual: counts?.residual ?? null, reserved: counts?.reserved ?? null
  };
}

function createHandlers(owner) {
  // 解绑前已进入派发快照的函数仍可被调用，只允许当前周期转发。
  function forward(event) {
    if (active !== owner) return;
    try {
      owner.consume(event);
    } catch (err) {
      console.warn('[input-monitor] 事件回调异常:', err.message);
    }
  }

  return {
    keydown: (e) => {
      const code = codeOf(e.keycode);
      if (code) forward(Object.assign({ type: 'keydown', code }, flags(e)));
    },
    keyup: (e) => {
      const code = codeOf(e.keycode);
      if (code) forward(Object.assign({ type: 'keyup', code }, flags(e)));
    },
    mousedown: (e) => {
      const code = mouseCode(e.button);
      if (code) forward(Object.assign({ type: 'mousedown', code, x: e.x, y: e.y }, flags(e)));
    },
    mouseup: (e) => {
      const code = mouseCode(e.button);
      if (code) forward(Object.assign({ type: 'mouseup', code, x: e.x, y: e.y }, flags(e)));
    }
  };
}

// D10: 记录本模块的精确函数身份（包括尚未提交的注册）。
const TYPES = ['keydown', 'keyup', 'mousedown', 'mouseup'];
const LIMIT = 3;
const owned = new Map(TYPES.map(type => [type, new Set()]));
const registering = new Set();
let checking = false;
let sweeping = false;
let needsSweep = false;
let failure = '';
const CLEANUP_ERROR = '键鼠监听尚未清理完成，请显式重试；若仍失败请重启 WWAxis。';

function isCurrent(type, fn) {
  return active?.handlers[type] === fn;
}

function readListeners(type) {
  if (checking) throw new Error('监听数量检查重入');
  checking = true;
  try {
    const listeners = backend.uIOhook.listeners(type);
    if (!Array.isArray(listeners)) throw new Error('监听列表不可用');
    return new Set(listeners);
  } finally {
    checking = false;
  }
}

// 只信任实际后端列表；在途 on 与现役预留即使尚未出现在列表中也须占位。
function capacity() {
  const residual = [];
  const reserved = [];
  try {
    for (const type of TYPES) {
      const live = readListeners(type);
      const set = owned.get(type);
      let count = 0;
      for (const fn of set) {
        const current = isCurrent(type, fn);
        if (!current && live.has(fn)) count++;
        if (!current && !registering.has(fn) && !live.has(fn)) set.delete(fn);
      }
      residual.push(count);
      reserved.push(set.size);
    }
    return { residual, reserved };
  } catch {
    return null;
  }
}

function refusal(reason) {
  failure = reason;
  return false;
}

// 显式启动（含录制准备）可补清一次；查询绝不补清，也不启动业务。
function prepareStart() {
  if (!loadBackend()) return refusal('module-unavailable');
  if (checking) return refusal('cleanup-unknown');
  if (active) return active.started || refusal('starting');
  let counts = capacity();
  if (!counts || counts.reserved.some(n => n >= LIMIT - 1)) {
    sweepRetired(true);
    if (active) return false; // 补清回调可能已创建新的合法会话，不能接管。
    counts = capacity();
  }
  if (!counts) return refusal('cleanup-unknown');
  if (counts.reserved.some(n => n >= LIMIT)) return refusal('cleanup-limit');
  failure = '';
  return true;
}

function start(onEvent) {
  if (typeof onEvent !== 'function') return false;
  if (checking) return refusal('cleanup-unknown');
  const b = loadBackend();
  if (!b) return refusal('module-unavailable');
  if (active) {
    if (!active.started) return false;
    // 同一原生代更换业务消费者：先建立原生交接栅栏（旧票由原生结算为 D(handoff)），
    // 再切换消费者；函数缺失、抛错或返回 -1（不可交接）时一律拒绝交接，保留原消费者。
    try {
      if (typeof b.uIOhook.handoff !== 'function') throw new Error('后端缺少交接栅栏');
      const fence = b.uIOhook.handoff();
      if (typeof fence !== 'number' || !Number.isFinite(fence) || fence < 0) {
        throw new Error('交接栅栏拒绝（fence=' + String(fence) + '）');
      }
    } catch (err) {
      console.warn('[input-monitor] 消费者交接失败:', err.message);
      return refusal('handoff-failed');
    }
    active.consume = onEvent;
    failure = '';
    return true;
  }
  if (!prepareStart() || active) return false;

  const owner = { consume: onEvent, started: false };
  const handlers = createHandlers(owner);
  owner.handlers = handlers;
  // 整组预留无外部调用，newListener 在任何位置重入都能看到占位。
  for (const [type, fn] of Object.entries(handlers)) owned.get(type).add(fn);
  active = owner;
  try {
    for (const [type, fn] of Object.entries(handlers)) {
      registering.add(fn);
      try {
        b.uIOhook.on(type, fn);
      } finally {
        registering.delete(fn);
        if (active !== owner) removeHandler(type, fn);
      }
      if (active !== owner) return false;
    }
    b.uIOhook.start();
    if (active !== owner) return false;
    owner.started = true;
    failure = '';
    return true;
  } catch (err) {
    loadError = err;
    if (active === owner) {
      active = null;
      failure = 'start-failed';
      detach(owner);
    }
    console.warn('[input-monitor] 启动全局监听失败, 退回安全模式:', err.message);
    return false;
  }
}

function removeHandler(type, fn) {
  const hook = backend.uIOhook;
  try {
    hook.removeListener(type, fn);
  } catch {
    try { hook.off(type, fn); }
    catch {
      needsSweep = true;
      console.warn('[input-monitor] 监听解绑未确认:', type);
      return false;
    }
  }
  // 成功返回不等于已经枚举确认。后续 capacity 会按真实身份结算。
  return true;
}

function sweepRetired(force = false) {
  if (!backend || sweeping || checking || (!needsSweep && !force)) return;
  sweeping = true;
  needsSweep = false;
  try {
    for (const type of TYPES) {
      const listeners = readListeners(type);
      const set = owned.get(type);
      for (const fn of [...set]) {
        if (isCurrent(type, fn) || registering.has(fn)) continue;
        if (listeners.has(fn)) removeHandler(type, fn);
        else set.delete(fn);
      }
    }
  } catch {
    needsSweep = true;
    console.warn('[input-monitor] 残留监听检查未完成');
  } finally {
    sweeping = false;
  }
}

function detach(owner) {
  owner.consume = null;
  let clean = true;
  for (const [type, fn] of Object.entries(owner.handlers)) {
    if (!removeHandler(type, fn)) clean = false;
  }
  if (clean) sweepRetired();
}

function stop() {
  const owner = active;
  if (!owner) {
    // 无现役会话时仍允许向后端发起幂等 stop：若上次原生停止失败，这里用于重试恢复；
    // 正常无待停止代时后端 stop 为空操作。
    try {
      if (backend && backend.uIOhook && typeof backend.uIOhook.stop === 'function') backend.uIOhook.stop();
    } catch (err) {
      console.warn('[input-monitor] 停止重试异常:', err.message);
    }
    return sweepRetired(true);
  }
  active = null;
  try {
    if (owner.started) backend.uIOhook.stop();
  } catch (err) {
    console.warn('[input-monitor] 停止监听异常:', err.message);
  } finally {
    detach(owner);
  }
}

function recordingError() {
  const info = status();
  if (info.reason.startsWith('cleanup-') || failure.startsWith('cleanup-')) {
    return '键鼠监听尚未清理完成，暂时无法开始录制。请重试，若仍失败请重启 WWAxis。';
  }
  if (!info.available) return '原生键鼠监听不可用（未安装 uiohook-napi），无法记录操作';
  return '全局键鼠监听启动失败，请重试';
}

module.exports = { available, status, prepareStart, recordingError, start, stop };
