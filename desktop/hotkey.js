/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗快捷键注册
 *
 * 管理三个系统级动作:
 *   play  开始 / 暂停（默认 F7）
 *   lock  锁定 / 解锁（默认 F6，切换鼠标穿透）
 *   peek  临时隐藏 / 恢复（默认 F5，切换内容与底板的显隐）
 *
 * 规则:
 *   - 只在悬浮窗可见时注册, 隐藏 / 关闭 / 退出立刻注销
 *   - 三个动作不能使用同一个快捷键, 修改时先校验冲突
 *   - 设置改动后先注销旧键, 新键注册失败则回滚
 *   - 快捷键值来自 overlay-settings.json 的 hotkey.*（空 = 禁用）
 * ============================================================ */

'use strict';

const { globalShortcut } = require('electron');
const HotkeyAccel = require('../js/hotkey-accel.js');

const ACTIONS = ['play', 'lock', 'peek'];
const DEFAULTS = { play: HotkeyAccel.DEFAULT, lock: 'F6', peek: 'F5' };
const LABELS = { play: '播放 / 暂停', lock: '锁定 / 解锁', peek: '临时隐藏 / 恢复' };

let desired = Object.assign({}, DEFAULTS);
let active = { play: '', lock: '', peek: '' };
let visible = false;
let onTrigger = null;

function isAction(action) {
  return ACTIONS.includes(action);
}

function setHandler(fn) {
  onTrigger = typeof fn === 'function' ? fn : null;
}

function trigger(action) {
  if (onTrigger) onTrigger(action);
}

function tryRegister(action, accel) {
  try {
    return globalShortcut.register(accel, () => trigger(action));
  } catch (err) {
    return false;
  }
}

function unregisterAction(action) {
  const accel = active[action];
  if (!accel) return;
  try { globalShortcut.unregister(accel); } catch (err) { /* 忽略 */ }
  active[action] = '';
}

function unregisterAll() {
  ACTIONS.forEach(unregisterAction);
}

function applyAction(action, value) {
  const next = String(value || '').trim();
  if (next === active[action]) return { ok: true, active: next };
  unregisterAction(action);
  if (!next) return { ok: true, active: '' };
  if (!tryRegister(action, next)) {
    return { ok: false, error: '快捷键已被其他程序占用' };
  }
  active[action] = next;
  return { ok: true, active: next };
}

function applyAll() {
  const failures = [];
  ACTIONS.forEach(action => {
    const result = applyAction(action, desired[action]);
    if (!result.ok) failures.push({ action, error: result.error });
  });
  if (failures.length) console.warn('[Hotkey] 部分快捷键注册失败:', failures);
  return failures;
}

function normalizeDesired(map) {
  const source = map && typeof map === 'object' ? map : {};
  ACTIONS.forEach(action => {
    desired[action] = typeof source[action] === 'string'
      ? source[action].trim()
      : DEFAULTS[action];
  });
  // 旧配置或手改配置可能让动作撞键: 后出现的动作回落到默认值, 仍冲突则禁用
  const seen = new Set();
  ACTIONS.forEach(action => {
    const value = desired[action];
    if (!value) return;
    if (!seen.has(value)) {
      seen.add(value);
      return;
    }
    const fallback = DEFAULTS[action] === value ? '' : DEFAULTS[action];
    desired[action] = seen.has(fallback) ? '' : fallback;
    if (desired[action]) seen.add(desired[action]);
  });
}

function setDesired(value) {
  normalizeDesired(value);
}

function setVisible(value) {
  visible = !!value;
  let failures = [];
  if (visible) failures = applyAll();
  else unregisterAll();
  return { ok: failures.length === 0, failures };
}

function conflictOf(action, value) {
  return ACTIONS.find(other => other !== action && desired[other] === value) || '';
}

// 设置页修改快捷键: 隐藏态做一次临时注册验证, 可见态直接切换
function update(action, value) {
  if (!isAction(action)) return { ok: false, error: '未知快捷键动作' };
  const next = String(value || '').trim();
  if (next && !HotkeyAccel.isSupported(next)) {
    return { ok: false, error: '不支持的快捷键格式' };
  }

  const other = next ? conflictOf(action, next) : '';
  if (other) {
    return { ok: false, error: '「' + LABELS[other] + '」已使用该快捷键' };
  }

  const previous = desired[action];
  desired[action] = next;

  if (!visible) {
    if (next) {
      if (!tryRegister(action, next)) {
        desired[action] = previous;
        return { ok: false, error: '快捷键已被其他程序占用' };
      }
      globalShortcut.unregister(next);
    }
    return { ok: true, action, hotkey: desired[action], active: '' };
  }

  const result = applyAction(action, next);
  if (!result.ok) {
    desired[action] = previous;
    applyAction(action, previous);
    return result;
  }
  return { ok: true, action, hotkey: desired[action], active: active[action] };
}

function get(action) {
  const key = isAction(action) ? action : 'play';
  return {
    action: key,
    hotkey: desired[key],
    active: active[key],
    visible,
    label: HotkeyAccel.label(desired[key]),
    defaultHotkey: DEFAULTS[key]
  };
}

function getAll() {
  return {
    visible,
    defaults: Object.assign({}, DEFAULTS),
    actions: ACTIONS.reduce((out, action) => {
      out[action] = get(action);
      return out;
    }, {})
  };
}

function dispose() {
  unregisterAll();
  onTrigger = null;
}

module.exports = {
  ACTIONS,
  DEFAULTS,
  setHandler,
  setDesired,
  setVisible,
  update,
  get,
  getAll,
  dispose
};
