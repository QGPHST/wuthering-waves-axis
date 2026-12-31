/* ============================================================
 * 鸣潮可视化排轴器 · 设置 · 键位与播放行为
 *
 * 从 js/app-settings.js 拆出（1.1.1 结构收尾）:
 *   全局键位捕获 / 恢复默认键位
 *   播放行为（重击长按 / 超时推进 / 按错反馈 / 循环重开）
 *
 * 设置页外观 / 主题 / 输入跟随仍由 app-settings.js 负责。
 * ============================================================ */

const AppSettingsInput = (function () {
  'use strict';

  let ctx = null;

  // 全局键位状态
  let keymapState = null;
  let keymapVersion = 0;
  let captureKey = null;
  let keyBoundAt = 0; // 刚绑定完鼠标键时, 抑制同一次点击的 click 重新进入捕获

  const KEYMAP_DEFAULT = {
    normal: 'Mouse0',
    heavy: 'Mouse0',
    resonance: 'KeyE',
    echo: 'KeyQ',
    ultimate: 'KeyR',
    assist: '',
    switch: ['Digit1', 'Digit2', 'Digit3'],
    note: 'F10'
  };

  function init(bridge) {
    ctx = bridge;
  }

  function isCapturing() {
    return !!captureKey;
  }

  function endKeyCapture() {
    captureKey = null;
    renderKeymapInputs();
  }

  /* ---------- 键位 ---------- */

  function keymapValueOf(key, map = keymapState) {
    if (!map) return '';
    if (key.startsWith('switch')) {
      return (map.switch || [])[Number(key.slice(6))] || '';
    }
    return map[key] || '';
  }

  // 与桌面运行时相同，出厂默认跟随全局设置，单步自定义键保留。
  function stepKeyLabel(raw, team, map) {
    const step = AxisFile.normalizeStep(raw, team);
    const key = step.type === 'switch' ? 'switch' + team.indexOf(step.to)
      : step.type === 'note' ? 'note' : step.action;
    const mapped = keymapValueOf(key, map);
    const fallback = AxisFile.defaultInput(step, team);
    const keys = step.inputs || (step.input ? [step.input] : []);
    return AxisFile.formatInputLabel(keys.map(value => value === fallback && AxisFile.isInput(mapped) ? mapped : value));
  }

  function renderKeymapInputs() {
    ctx.els.keymapInputs.forEach(input => {
      // 协奏技能由切人触发, 不参与键位绑定
      if (input.dataset.key === 'assist') {
        input.value = '切人触发';
        input.title = '协奏技能在切人时触发，无需绑定按键';
        input.classList.add('fixed');
        return;
      }
      const value = keymapValueOf(input.dataset.key);
      input.value = value ? AxisFile.formatInputLabel(value) : '未绑定';
      input.title = value || '未绑定';
      input.classList.remove('capturing');
    });
  }

  async function applyKeymap(key, spec) {
    const patch = {};
    if (key.startsWith('switch')) {
      const list = keymapState && Array.isArray(keymapState.switch)
        ? keymapState.switch.slice()
        : KEYMAP_DEFAULT.switch.slice();
      list[Number(key.slice(6))] = spec;
      patch.switch = list;
    } else {
      patch[key] = spec;
    }

    captureKey = null;
    if (!window.wwDesktop || typeof window.wwDesktop.setKeymap !== 'function') {
      renderKeymapInputs();
      ctx.toast('仅桌面程序可修改键位');
      return;
    }

    try {
      keymapState = await window.wwDesktop.setKeymap(patch);
      keymapVersion += 1;
      renderKeymapInputs();
      ctx.toast('键位已更新，悬浮窗键帽同步');
    } catch (err) {
      renderKeymapInputs();
      ctx.toast('键位保存失败: ' + err.message);
    }
  }

  async function loadKeymapIntoForm() {
    const desktop = !!window.wwDesktop && typeof window.wwDesktop.getKeymap === 'function';
    if (!desktop) {
      keymapState = null;
      ctx.els.keymapInputs.forEach(input => {
        input.value = '—';
        input.disabled = true;
      });
      return;
    }

    try {
      keymapState = await window.wwDesktop.getKeymap();
      keymapVersion += 1;
      ctx.els.keymapInputs.forEach(input => { input.disabled = false; });
      renderKeymapInputs();
    } catch (err) {
      console.warn('[settings] 读取键位失败:', err);
    }
  }

  function bindKeymapEvents() {
    const els = ctx.els;
    if (!els.keymapInputs.length) return;

    els.keymapInputs.forEach(input => {
      input.addEventListener('contextmenu', e => e.preventDefault());
      input.addEventListener('click', () => {
        if (input.dataset.key === 'assist') return;
        if (!keymapState) {
          ctx.toast('键位只在桌面程序中可改');
          return;
        }
        if (Date.now() - keyBoundAt < 350) return;
        if (ctx.isStepCapturing()) ctx.endStepCapture();
        captureKey = input.dataset.key;
        els.keymapInputs.forEach(el => el.classList.remove('capturing'));
        input.classList.add('capturing');
        input.value = '按下按键…';
        input.focus();
      });
    });

    document.addEventListener('keydown', e => {
      if (!captureKey) return;
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape') {
        endKeyCapture();
        return;
      }
      if (e.code === 'Backspace' || e.code === 'Delete') {
        applyKeymap(captureKey, '');
        return;
      }

      const spec = InputCapture.fromKeyboard(e);
      if (!spec) {
        ctx.toast('这个键不在支持范围（字母 / 数字 / F1-F12 / 鼠标键）');
        return;
      }
      applyKeymap(captureKey, spec);
    }, true);

    document.addEventListener('mousedown', e => {
      if (!captureKey) return;

      const target = e.target.closest ? e.target.closest('.keymap-input') : null;
      if (target) {
        if (target.dataset.key === captureKey) {
          // 在正在捕获的输入框上再点一次 = 绑定鼠标键
          const spec = InputCapture.fromMouse(e);
          if (spec) {
            e.preventDefault();
            keyBoundAt = Date.now();
            applyKeymap(captureKey, spec);
          }
          return;
        }

        // 直接切换到另一个键位输入框
        captureKey = target.dataset.key;
        els.keymapInputs.forEach(el => el.classList.remove('capturing'));
        target.classList.add('capturing');
        target.value = '按下按键…';
        return;
      }

      // 在弹窗其他区域点击 = 取消捕获
      endKeyCapture();
    }, true);

    document.addEventListener('contextmenu', e => {
      if (captureKey) e.preventDefault();
    }, true);

    els.settingsResetKeymap.addEventListener('click', async () => {
      if (!window.wwDesktop || typeof window.wwDesktop.setKeymap !== 'function') {
        ctx.toast('仅桌面程序可修改键位');
        return;
      }
      try {
        keymapState = await window.wwDesktop.setKeymap(KEYMAP_DEFAULT);
        keymapVersion += 1;
        renderKeymapInputs();
        ctx.toast('已恢复默认键位');
      } catch (err) {
        ctx.toast('恢复失败: ' + err.message);
      }
    });
  }

  /* ---------- 播放行为（全局） ---------- */

  function bindPlayOptionEvents() {
    const els = ctx.els;
    const save = async patch => {
      if (!window.wwDesktop || typeof window.wwDesktop.setPlayOptions !== 'function') {
        ctx.toast('仅桌面程序可调播放行为');
        return;
      }
      try {
        const saved = await window.wwDesktop.setPlayOptions(patch);
        if (ctx.onPlayChanged) ctx.onPlayChanged();
        ctx.toast('播放设置已应用');
        return saved;
      } catch (err) {
        ctx.toast('保存失败: ' + err.message);
      }
    };

    els.setNormalRepeat.addEventListener('change', async () => {
      const field = els.setNormalRepeat;
      const value = field.valueAsNumber;
      if (!Number.isInteger(value) || value < 50 || value > 2000) {
        field.value = field.defaultValue;
        ctx.toast('普攻推进间隔须为 50–2000 毫秒的整数');
        return;
      }
      const saved = await save({ normalRepeatMs: value });
      if (saved && Number.isInteger(saved.normalRepeatMs)) field.defaultValue = String(saved.normalRepeatMs);
      field.value = field.defaultValue;
    });
    els.setHeavyHold.addEventListener('change', () => {
      save({ heavyHoldMs: Number(els.setHeavyHold.value) });
    });
    els.setTimeoutMode.addEventListener('change', () => {
      save({ timeoutSec: Number(els.setTimeoutMode.value) });
    });
    els.setMismatch.addEventListener('change', () => {
      const mode = els.setMismatch.value;
      save({
        ignoreMismatch: mode !== 'warn',
        advanceOnMismatch: mode === 'advance'
      });
    });
    els.setLoopCountdown.addEventListener('change', () => {
      save({ loopCountdown: els.setLoopCountdown.checked });
    });
  }

  async function loadPlayOptionsIntoForm() {
    const els = ctx.els;
    const desktop = !!window.wwDesktop && typeof window.wwDesktop.getPlayOptions === 'function';
    [els.setNormalRepeat, els.setHeavyHold, els.setTimeoutMode, els.setMismatch, els.setLoopCountdown].forEach(el => {
      el.disabled = !desktop;
    });
    if (!desktop) return;

    try {
      const p = await window.wwDesktop.getPlayOptions();
      els.setNormalRepeat.defaultValue = String(Number.isInteger(p.normalRepeatMs) ? p.normalRepeatMs : 150);
      els.setNormalRepeat.value = els.setNormalRepeat.defaultValue;
      els.setHeavyHold.value = String(p.heavyHoldMs || 0);
      els.setTimeoutMode.value = String(p.timeoutSec || 0);
      els.setMismatch.value = p.advanceOnMismatch ? 'advance' : (p.ignoreMismatch ? 'loose' : 'warn');
      els.setLoopCountdown.checked = p.loopCountdown === true;
      if (ctx.onPlayChanged) ctx.onPlayChanged();
    } catch (err) {
      console.warn('[settings] 读取播放行为失败:', err);
    }
  }

  function renderCompatibilityCheckbox(status, desktop) {
    const compatibility = document.getElementById('set-input-game-compatibility');
    const row = document.getElementById('set-input-game-compatibility-row');
    if (row) row.hidden = !desktop || !window.wwDesktop?.supportsGameInput;
    if (compatibility) {
      compatibility.checked = status?.gameCompatibility === true;
      compatibility.disabled = !desktop || !window.wwDesktop?.supportsGameInput ||
        typeof window.wwDesktop?.setGameCompatibility !== 'function';
    }

  }

  function renderCompatibilityStatus(status, els) {
    const view = AppPracticePermission.describe(status);
    if (!view) return false;
    els.setInputFollow.closest('.settings-toggle').classList.remove('disabled');
    const hint = els.setInputFollowStatus;
    if (hint.closest('.page-settings')?.classList.contains('active') === false) return true;
    hint.replaceChildren(document.createTextNode(view.message));
    if (view.gamepad) {
      const note = document.createElement('span');
      note.textContent = ' 手柄仍可用。';
      hint.append(note);
    }
    if (typeof I18n !== 'undefined') I18n.apply(hint);
    return true;
  }

  function bindGameCompatibility(renderInputFollowStatus, toast) {
    const compatibility = document.getElementById('set-input-game-compatibility');
    const page = compatibility?.closest('.page-settings');
    if (page) new MutationObserver(() => {
      if (!page.classList.contains('active')) {
        document.getElementById('set-input-follow-status')?.replaceChildren();
      }
    }).observe(page, { attributes: true, attributeFilter: ['class'] });
    if (compatibility) compatibility.addEventListener('change', async () => {
      if (compatibility.disabled) return;
      const want = compatibility.checked;
      compatibility.disabled = true;
      try {
        if (!window.wwDesktop?.setGameCompatibility) throw new Error('仅支持桌面程序');
        renderInputFollowStatus(await window.wwDesktop.setGameCompatibility(want));
      } catch (err) {
        compatibility.checked = !want;
        toast('设置失败: ' + err.message);
      } finally {
        compatibility.disabled = !window.wwDesktop?.supportsGameInput ||
          typeof window.wwDesktop?.setGameCompatibility !== 'function';
      }
    });

  }

  function bindEvents() {
    bindKeymapEvents();
    bindPlayOptionEvents();
  }

  return {
    init,
    bindEvents,
    renderCompatibilityCheckbox,
    renderCompatibilityStatus,
    bindGameCompatibility,
    isCapturing,
    endKeyCapture,
    renderKeymapInputs,
    stepKeyLabel,
    getKeymapVersion: () => keymapVersion,
    loadKeymapIntoForm,
    loadPlayOptionsIntoForm
  };
})();
