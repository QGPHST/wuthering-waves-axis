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

let started = false;
let handlers = null;       // 已挂载的监听函数, 便于解绑
let forward = null;        // 当前事件转发回调

/* ---------- 加载原生模块 ---------- */

function loadBackend() {
  if (loaded) return backend;
  loaded = true;

  try {
    // 动态加载: 未安装 / 平台不支持时只降级, 不影响主程序启动
    const mod = require('uiohook-napi');
    if (!mod || !mod.uIOhook) throw new Error('uiohook-napi 导出异常');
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
  return {
    available: ok,
    running: started,
    backend: ok ? 'uiohook-napi' : null,
    error: ok ? null : (loadError ? loadError.message : '原生模块未安装')
  };
}

function start(onEvent) {
  if (typeof onEvent !== 'function') return false;

  const b = loadBackend();
  if (!b) return false;

  // 已经在跑时也更新转发回调: 避免上一个消费者（播放 / 录制）结束后
  // 新消费者复用一个仍指向旧回调的监听
  forward = (event) => {
    try {
      onEvent(event);
    } catch (err) {
      // 回调异常不能影响钩子线程
      console.warn('[input-monitor] 事件回调异常:', err.message);
    }
  };
  if (started) return true;

  handlers = {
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

  try {
    b.uIOhook.on('keydown', handlers.keydown);
    b.uIOhook.on('keyup', handlers.keyup);
    b.uIOhook.on('mousedown', handlers.mousedown);
    b.uIOhook.on('mouseup', handlers.mouseup);
    b.uIOhook.start();
    started = true;
    return true;
  } catch (err) {
    loadError = err;
    console.warn('[input-monitor] 启动全局监听失败, 退回安全模式:', err.message);
    detach();
    return false;
  }
}

function detach() {
  if (!handlers || !backend) {
    handlers = null;
    return;
  }
  try {
    backend.uIOhook.removeListener('keydown', handlers.keydown);
    backend.uIOhook.removeListener('keyup', handlers.keyup);
    backend.uIOhook.removeListener('mousedown', handlers.mousedown);
    backend.uIOhook.removeListener('mouseup', handlers.mouseup);
  } catch {}
  handlers = null;
  forward = null;
}

function stop() {
  if (!started) {
    detach();
    return;
  }
  try {
    backend.uIOhook.stop();
  } catch (err) {
    console.warn('[input-monitor] 停止监听异常:', err.message);
  }
  detach();
  started = false;
}

module.exports = { available, status, start, stop };
