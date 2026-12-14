/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗快捷键
 *
 * 把键盘事件转换成 Electron globalShortcut 加速键:
 *   F1–F24 可直接使用；其他按键必须带 Ctrl / Alt / Shift / Super，
 *   避免把 E / Q / 空格等游戏按键注册成系统级快捷键。
 *
 * 纯逻辑模块，浏览器与主进程共用；无 DOM 依赖。
 * ============================================================ */

const HotkeyAccel = (function () {
  'use strict';

  const DEFAULT = 'F7';
  const MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Super'];
  const MOD_ALIASES = {
    ctrl: 'Ctrl',
    control: 'Ctrl',
    alt: 'Alt',
    shift: 'Shift',
    super: 'Super',
    meta: 'Super',
    cmd: 'Super',
    command: 'Super'
  };
  const MODIFIER_KEYS = {
    Control: 'Ctrl',
    Alt: 'Alt',
    Shift: 'Shift',
    Meta: 'Super'
  };
  const SPECIAL = {
    ' ': 'Space',
    Spacebar: 'Space',
    Enter: 'Enter',
    Tab: 'Tab',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    Insert: 'Insert',
    Delete: 'Delete',
    Backspace: 'Backspace',
    Escape: 'Esc'
  };
  const FUNCTION_KEY = /^F(?:[1-9]|1[0-9]|2[0-4])$/;

  // 统一修饰键顺序 / 大小写；无法识别返回空字符串
  function normalize(accel) {
    if (typeof accel !== 'string') return '';
    const parts = accel.split('+').map(part => part.trim()).filter(Boolean);
    if (!parts.length) return '';

    const mods = [];
    let main = '';
    parts.forEach(part => {
      const mod = MOD_ALIASES[part.toLowerCase()];
      if (mod) {
        if (!mods.includes(mod)) mods.push(mod);
      } else if (/^f(?:[1-9]|1[0-9]|2[0-4])$/i.test(part)) {
        main = part.toUpperCase();
      } else if (/^[a-z]$/i.test(part)) {
        main = part.toUpperCase();
      } else {
        main = part;
      }
    });
    if (!main || MOD_ORDER.includes(main)) return '';

    mods.sort((a, b) => MOD_ORDER.indexOf(a) - MOD_ORDER.indexOf(b));
    return mods.concat(main).join('+');
  }

  function isSupported(accel) {
    const value = normalize(accel);
    if (!value) return false;
    const parts = value.split('+');
    const main = parts[parts.length - 1];
    // 功能键可以单独使用
    if (FUNCTION_KEY.test(main)) return true;
    // 其他键必须带修饰键，避免抢走游戏里的单键操作
    if (parts.length < 2) return false;
    return /^[A-Z0-9]$/.test(main) || Object.values(SPECIAL).includes(main);
  }

  // 键盘事件 → 加速键；纯修饰键返回 pending，让界面继续等待
  function fromEvent(event) {
    if (!event || typeof event.key !== 'string') {
      return { ok: false, error: '无法识别按键' };
    }
    const key = event.key;
    if (MODIFIER_KEYS[key]) return { ok: false, pending: true };

    const mods = [];
    if (event.ctrlKey) mods.push('Ctrl');
    if (event.altKey) mods.push('Alt');
    if (event.shiftKey) mods.push('Shift');
    if (event.metaKey) mods.push('Super');

    let main = '';
    if (FUNCTION_KEY.test(key)) {
      main = key;
    } else if (mods.length) {
      if (/^[a-zA-Z0-9]$/.test(key)) {
        main = key.toUpperCase();
      } else if (SPECIAL[key]) {
        main = SPECIAL[key];
      } else {
        // Shift + 数字在不同键盘布局下 key 是符号，用 code 还原主键
        const digit = /^Digit([0-9])$/.exec(event.code || '');
        if (digit) main = digit[1];
      }
    }

    if (!main) {
      return { ok: false, error: '请使用 F1–F12，或带 Ctrl / Alt / Shift 的组合键' };
    }
    const accel = mods.concat(main).join('+');
    return isSupported(accel)
      ? { ok: true, accel }
      : { ok: false, error: '不支持的快捷键' };
  }

  function label(accel) {
    return normalize(accel) || '未设置';
  }

  return { DEFAULT, normalize, isSupported, fromEvent, label };
})();

// Node（主进程 / 单测）可直接 require
if (typeof module !== 'undefined' && module.exports) module.exports = HotkeyAccel;
