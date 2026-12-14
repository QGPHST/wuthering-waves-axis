/* ============================================================
 * 鸣潮可视化排轴器 · 设置 · 悬浮窗快捷键
 *
 * 从 js/app-settings.js 拆出:
 *   播放 / 暂停、锁定 / 解锁、临时隐藏 / 恢复三个系统级快捷键的显示 / 捕获 / 恢复默认
 *
 * 规则:
 *   - F1–F24 可直接使用；其他键必须带 Ctrl / Alt / Shift / Super
 *   - Backspace / Delete 清空 = 禁用，Esc 取消
 *   - 三个动作不能使用同一个快捷键，主进程会拒绝并提示
 *   - 快捷键由主进程在悬浮窗可见时注册，隐藏后自动释放
 * ============================================================ */

const AppSettingsHotkey = (function () {
  'use strict';

  const ITEMS = [
    {
      action: 'play',
      label: '播放 / 暂停',
      input: 'setPlayHotkey',
      hint: 'setPlayHotkeyHint',
      reset: 'setPlayHotkeyReset'
    },
    {
      action: 'lock',
      label: '锁定 / 解锁',
      input: 'setLockHotkey',
      hint: 'setLockHotkeyHint',
      reset: 'setLockHotkeyReset'
    },
    {
      action: 'peek',
      label: '临时隐藏 / 恢复',
      input: 'setPeekHotkey',
      hint: 'setPeekHotkeyHint',
      reset: 'setPeekHotkeyReset'
    }
  ];

  let ctx = null;
  let state = null;
  let capturing = '';

  function init(bridge) {
    ctx = bridge;
  }

  function isCapturing() {
    return !!capturing;
  }

  function endCapture() {
    if (!capturing) return;
    capturing = '';
    render();
  }

  function itemOf(action) {
    return ITEMS.find(item => item.action === action) || ITEMS[0];
  }

  function actionState(action) {
    return (state && state.actions && state.actions[action]) || null;
  }

  /* ---------- 显示 ---------- */

  function renderItem(item) {
    const els = ctx.els;
    const input = els[item.input];
    if (!input) return;
    const hint = els[item.hint];
    const reset = els[item.reset];

    if (!state) {
      input.classList.remove('capturing');
      input.disabled = true;
      input.value = '—';
      if (hint) hint.textContent = '仅桌面程序可设置';
      if (reset) reset.disabled = true;
      return;
    }

    input.disabled = false;
    if (reset) reset.disabled = false;

    if (capturing === item.action) {
      input.classList.add('capturing');
      input.value = '按下快捷键…';
      if (hint) hint.textContent = '等待按键（Esc 取消）';
      return;
    }

    const info = actionState(item.action) || {};
    input.classList.remove('capturing');
    input.value = info.hotkey ? (info.label || info.hotkey) : '未设置';
    input.title = info.hotkey
      ? info.hotkey
      : '未设置（点击后按快捷键重新启用）';
    if (hint) {
      hint.textContent = !info.hotkey
        ? '已禁用'
        : (state.visible ? '悬浮窗可见，快捷键生效' : '悬浮窗显示时生效');
    }
  }

  function render() {
    ITEMS.forEach(renderItem);
  }

  /* ---------- 读取 / 保存 ---------- */

  async function load() {
    if (!ctx.els.setPlayHotkey) return;
    capturing = '';
    const desktop = !!window.wwDesktop &&
      typeof window.wwDesktop.getOverlayHotkeys === 'function';
    if (!desktop) {
      state = null;
      render();
      return;
    }

    try {
      const info = await window.wwDesktop.getOverlayHotkeys();
      state = {
        visible: !!(info && info.visible),
        defaults: Object.assign(
          { play: HotkeyAccel.DEFAULT, lock: '', peek: 'F5' },
          (info && info.defaults) || {}
        ),
        actions: Object.assign({}, (info && info.actions) || {})
      };
      render();
    } catch (err) {
      console.warn('[settings] 读取悬浮窗快捷键失败:', err);
      state = null;
      render();
    }
  }

  async function save(action, value) {
    if (!window.wwDesktop || typeof window.wwDesktop.setOverlayHotkey !== 'function') {
      ctx.toast('仅桌面程序可修改快捷键');
      return false;
    }

    try {
      const result = await window.wwDesktop.setOverlayHotkey(action, value);
      if (!result || result.ok !== true) {
        ctx.toast((result && result.error) || '快捷键保存失败');
        return false;
      }

      const item = itemOf(action);
      if (!state) state = { visible: false, defaults: {}, actions: {} };
      state.actions[action] = {
        hotkey: result.hotkey || '',
        label: result.label || HotkeyAccel.label(result.hotkey || ''),
        active: result.active || ''
      };
      if (result.defaultHotkey) state.defaults[action] = result.defaultHotkey;

      capturing = '';
      render();
      ctx.toast(result.hotkey
        ? item.label + '快捷键已更新为 ' + state.actions[action].label
        : item.label + '快捷键已禁用');
      return true;
    } catch (err) {
      ctx.toast('快捷键保存失败: ' + err.message);
      return false;
    }
  }

  /* ---------- 事件 ---------- */

  function bindItem(item) {
    const els = ctx.els;
    const input = els[item.input];
    if (!input) return;

    input.addEventListener('click', () => input.focus());

    input.addEventListener('focus', () => {
      if (!state) {
        input.blur();
        return;
      }
      // 与步骤详情 / 全局键位捕获互斥, 避免同一次按键被两处消费
      if (ctx.isStepCapturing && ctx.isStepCapturing()) ctx.endStepCapture();
      if (typeof AppSettingsInput !== 'undefined') AppSettingsInput.endKeyCapture();
      capturing = item.action;
      render();
    });

    input.addEventListener('blur', () => {
      if (capturing !== item.action) return;
      capturing = '';
      render();
    });

    input.addEventListener('keydown', e => {
      if (capturing !== item.action) return;
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape') {
        capturing = '';
        render();
        input.blur();
        return;
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        save(item.action, '').then(ok => { if (ok) input.blur(); });
        return;
      }

      const result = HotkeyAccel.fromEvent(e);
      if (result.pending) return;
      if (!result.ok) {
        ctx.toast(result.error || '不支持的快捷键');
        return;
      }
      save(item.action, result.accel).then(ok => { if (ok) input.blur(); });
    });

    const reset = els[item.reset];
    if (reset) {
      reset.addEventListener('click', () => {
        if (!state) {
          ctx.toast('仅桌面程序可修改快捷键');
          return;
        }
        save(item.action, state.defaults[item.action] || '');
      });
    }
  }

  function bindEvents() {
    ITEMS.forEach(bindItem);
  }

  return {
    init,
    bindEvents,
    load,
    endCapture,
    isCapturing
  };
})();
