/* ============================================================
 * 鸣潮可视化排轴器 · 编辑器手柄键帽提示（1.1.0 CSP-7）
 *
 * 只读显示层：根据 GamepadSettingsModel 归一化后的设置与设备模型，
 * 为扁平 / 时间轴 / 分轨 / 按键谱四视图步骤卡追加 GamepadGlyphs 键帽。
 * 不使用真实步骤、历史、选区、草稿或滚动状态，不写 localStorage / IPC。
 *
 * 主窗口接入:
 *   <link rel="stylesheet" href="css/gamepad-editor.css">
 *   <script src="js/gamepad-editor.js"></script>
 *   初始化: GamepadEditor.refresh(); 设置保存后: GamepadEditor.setState(state)
 *   独立面板: GamepadEditor.renderDetailHint(step, team, host)
 *             GamepadEditor.renderSkillHint(def, team, host)
 * 若未提供 window.wwDesktop.gamepad，模型保持 inactive，DOM 原样不动。
 * ============================================================ */

const GamepadEditor = (function () {
  'use strict';

  function settingsModel() {
    return typeof GamepadSettingsModel !== 'undefined' ? GamepadSettingsModel : null;
  }

  let model = {
    active: false,
    family: 'xbox',
    bindings: {}
  };
  let booted = false;
  let applyTimer = 0;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
  }

  function currentTeam() {
    try {
      if (typeof App !== 'undefined' && App && typeof App.getTeam === 'function') return App.getTeam();
    } catch (err) { /* 主窗口尚未初始化时忽略 */ }
    return [];
  }

  function normalizeBindings(raw) {
    const Model = settingsModel();
    if (!Model) return {};
    return Model.normalize({ bindings: raw }).bindings;
  }

  function inactiveModel() {
    const Model = settingsModel();
    return { active: false, family: 'xbox', bindings: Model ? Model.defaultBindings() : {} };
  }

  // 接受完整 getState() 模型，也接受主 Agent 直接提供的显示模型 {active,family,bindings}
  function resolveModel(input) {
    const Model = settingsModel();
    if (!Model || !input || typeof input !== 'object') return inactiveModel();
    if (typeof input.active === 'boolean' && input.bindings && input.settings === undefined) {
      return {
        active: input.active,
        family: Model.resolveLegend(input.legend, input.family),
        bindings: normalizeBindings(input.bindings)
      };
    }
    const settings = Model.normalize(input.settings);
    const available = input.available !== false && input.browser !== true;
    let family = typeof input.family === 'string' ? input.family : '';
    if (!family) {
      const devices = Array.isArray(input.devices) ? input.devices : [];
      const selected = input.selectedId
        ? devices.find(dev => dev && dev.sessionId === input.selectedId)
        : (devices.length === 1 ? devices[0] : null);
      family = (selected && selected.family) || settings.device || 'auto';
    }
    return {
      active: available && settings.source !== 'keyboard',
      family: Model.resolveLegend(settings.legend, family),
      bindings: settings.bindings
    };
  }

  function getModel() {
    return JSON.parse(JSON.stringify(model));
  }

  function setModel(input) {
    model = resolveModel(input);
    applyAll();
    return getModel();
  }

  function setState(state) {
    return setModel(state);
  }

  function refresh(state) {
    if (state !== undefined) {
      setModel(state);
      return Promise.resolve(getModel());
    }
    const api = typeof window !== 'undefined' && window.wwDesktop && window.wwDesktop.gamepad;
    if (!api || typeof api.getState !== 'function') {
      setModel(null);
      return Promise.resolve(getModel());
    }
    return Promise.resolve(api.getDisplayState ? api.getDisplayState() : api.getState())
      .then(next => setModel(next))
      .catch(() => setModel(null));
  }

  /* ---------- 动作映射（与 desktop/gamepad/actions.js 同口径） ---------- */

  function actionId(step, team) {
    if (!step || step.advance === 'auto') return '';
    if (step.type === 'switch') {
      const slot = Array.isArray(team) ? team.indexOf(step.to) + 1 : 0;
      return slot > 0 ? 'switch' + slot : '';
    }
    if (step.type === 'note') return 'note';
    return step.type === 'skill' ? String(step.action || '') : '';
  }

  function customRawLabel(step, team) {
    try {
      if (typeof AxisFile === 'undefined' || !AxisFile.normalizeStep) return '';
      const normalized = AxisFile.normalizeStep(step, team);
      if (!normalized) return '';
      const own = Array.isArray(normalized.inputs)
        ? normalized.inputs.slice()
        : (normalized.input ? [normalized.input] : []);
      if (!own.length) return '';
      const fallback = AxisFile.defaultInput(normalized, team);
      const defaults = Array.isArray(fallback) ? fallback : (fallback ? [fallback] : []);
      if (JSON.stringify(own) === JSON.stringify(defaults)) return '';
      if (typeof AppSettingsInput !== 'undefined' && typeof AppSettingsInput.stepKeyLabel === 'function') {
        const label = AppSettingsInput.stepKeyLabel(step, team);
        if (label) return label;
      }
      return AxisFile.formatInputLabel ? AxisFile.formatInputLabel(own) : '';
    } catch (err) {
      return '';
    }
  }

  function hintFor(step, team) {
    if (!model.active || !step || step.advance === 'auto') return null;
    const flat = typeof StepModel !== 'undefined' && StepModel.flatten ? StepModel.flatten(step) : step;
    const id = actionId(flat, Array.isArray(team) ? team : []);
    const Model = settingsModel();
    if (!id || id === 'assist' || !Model) return null;
    const binding = Model.getBinding(model.bindings, id);
    if (!binding) return null;
    const pad = { family: model.family, binding, hold: id === 'heavy' };
    if (typeof GamepadGlyphs === 'undefined' || !GamepadGlyphs.render(pad)) return null;
    return { id, pad, raw: customRawLabel(step, team || []) };
  }

  /* ---------- DOM 装饰 ---------- */

  function viewOf(el) {
    if (el.classList.contains('keys-step')) return 'keys';
    if (el.classList.contains('lane-step')) return 'lane';
    if (el.classList.contains('time-block')) return 'time';
    return 'flat';
  }

  function directHint(el) {
    return el.querySelector ? el.querySelector('.gp-step-hint') : null;
  }

  function clearCard(el) {
    const old = directHint(el);
    if (old) old.remove();
    el.classList.remove('gp-step-decorated');
  }

  function signatureOf(hint, view, compact) {
    return [model.family, hint.id, hint.pad.binding, hint.pad.hold ? '1' : '0', hint.raw || '', view, compact ? 'c' : 'f'].join('|');
  }

  function buildHint(hint, view, compact, sig) {
    if (typeof GamepadGlyphs === 'undefined') return null;
    const svg = GamepadGlyphs.render(hint.pad, compact ? { compact: true } : undefined);
    if (!svg) return null;
    const label = GamepadGlyphs.label(hint.pad) || hint.pad.binding;
    const fullLabel = hint.raw ? `${label} · 键鼠原键位：${hint.raw}` : label;
    const span = document.createElement('span');
    span.className = 'gp-step-hint gp-step-hint--' + view;
    span.dataset.gpSig = sig || '';
    span.dataset.gpFamily = hint.pad.family;
    span.dataset.gpBinding = hint.pad.binding;
    span.dataset.gpHold = hint.pad.hold ? 'true' : 'false';
    span.title = fullLabel;
    span.setAttribute('data-tip', fullLabel);
    span.setAttribute('aria-label', fullLabel);
    span.innerHTML = svg + (hint.raw
      ? `<span class="gp-editor-raw" title="自定义键鼠原键位：${esc(hint.raw)}">${esc(hint.raw)}</span>`
      : '');
    return span;
  }

  function insertHint(el, hintEl, view) {
    if (view === 'time') {
      const sub = el.querySelector('.time-sub');
      if (sub) {
        const first = sub.querySelector('.time-keycap') || sub.querySelector('.time-char');
        if (first) sub.insertBefore(hintEl, first);
        else sub.appendChild(hintEl);
        return;
      }
    }
    let target = null;
    if (view === 'keys') target = el.querySelector('.keys-action') || el.querySelector('.keys-note-tag');
    else if (view === 'flat') target = el.querySelector('.step-dur');
    if (target && target.parentNode) target.parentNode.insertBefore(hintEl, target);
    else el.appendChild(hintEl);
  }

  function applyCard(el, hint) {
    const view = viewOf(el);
    const compact = view === 'time' || view === 'lane';
    const sig = signatureOf(hint, view, compact);
    const old = directHint(el);
    if (old && old.dataset.gpSig === sig && el.classList.contains('gp-step-decorated')) return;
    if (old) old.remove();
    const next = buildHint(hint, view, compact, sig);
    if (!next) {
      el.classList.remove('gp-step-decorated');
      return;
    }
    insertHint(el, next, view);
    el.classList.add('gp-step-decorated');
  }

  function decorateStep(el, step, team) {
    if (!el || !model.active) return el;
    const hint = hintFor(step, team || currentTeam());
    if (hint) applyCard(el, hint);
    return el;
  }

  function stepAt(segment, index) {
    if (typeof Timeline === 'undefined') return null;
    try {
      const list = segment === 'startup' ? Timeline.getStartupSteps()
        : segment === 'loop' ? Timeline.getLoopSteps() : null;
      return list && list[index] ? list[index] : null;
    } catch (err) { return null; }
  }

  function syncCard(el, team) {
    const segment = el.dataset.segment;
    const index = Number(el.dataset.index);
    if (!Number.isInteger(index) || index < 0) return;
    const step = stepAt(segment, index);
    if (!step) { clearCard(el); return; }
    const hint = model.active ? hintFor(step, team) : null;
    if (!hint) { clearCard(el); return; }
    applyCard(el, hint);
  }

  function applyAll(root) {
    if (typeof document === 'undefined') return 0;
    const scope = root && typeof root.querySelectorAll === 'function' ? root : document;
    const cards = scope.querySelectorAll('.tl-step[data-segment][data-index]');
    const team = currentTeam();
    for (let i = 0; i < cards.length; i += 1) syncCard(cards[i], team);
    return cards.length;
  }

  function scheduleApply() {
    if (applyTimer) return;
    applyTimer = setTimeout(() => {
      applyTimer = 0;
      applyAll();
    }, 0);
  }

  /* ---------- 技能栏 / 步骤详情独立渲染 ---------- */

  function setHostHint(host, hint, mode) {
    if (!host) return null;
    const old = host.querySelector ? host.querySelector('.gp-step-hint') : null;
    if (old) old.remove();
    if (!hint) {
      host.hidden = true;
      return null;
    }
    const el = buildHint(hint, mode, false, '');
    if (!el) {
      host.hidden = true;
      return null;
    }
    host.hidden = false;
    host.appendChild(el);
    return el;
  }

  function renderDetailHint(step, team, host) {
    const mount = host || (typeof document !== 'undefined'
      ? document.querySelector('#step-gamepad-detail, #step-gamepad-hint') : null);
    const hint = model.active ? hintFor(step, team || currentTeam()) : null;
    return setHostHint(mount, hint, 'detail');
  }

  function renderSkillHint(def, team, host) {
    const mount = host || (typeof document !== 'undefined'
      ? document.querySelector('#skills-gamepad-hint') : null);
    let step = null;
    if (typeof def === 'string') {
      step = { type: 'skill', action: def };
    } else if (def && typeof def === 'object') {
      if (def.payload) return renderSkillHint(def.payload, team, mount);
      if (def.type === 'switch') step = { type: 'switch', to: def.to || '' };
      else if (def.type === 'note') step = { type: 'note', text: def.text || '', advance: def.advance || 'manual' };
      else if (def.action) step = { type: 'skill', charId: def.charId || '', action: def.action, variant: def.variant };
    }
    const hint = model.active ? hintFor(step, team || currentTeam()) : null;
    return setHostHint(mount, hint, 'skill');
  }

  /* ---------- 启动与事件 ---------- */

  function boot() {
    if (booted) return;
    booted = true;
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('click', event => {
        const target = event.target;
        if (target && target.closest && target.closest('.mode-btn, .seg-btn')) scheduleApply();
      });
      document.addEventListener('ww:team-changed', scheduleApply);
    }
    const api = typeof window !== 'undefined' && window.wwDesktop && window.wwDesktop.gamepad;
    if (api && typeof api.subscribe === 'function') {
      try {
        api.subscribe(state => {
          if (state?.settings || state?.bindings) setState(state);
        });
      } catch (err) { /* 忽略订阅失败 */ }
    }
    refresh();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }

  return {
    setModel,
    setState,
    refresh,
    getModel,
    actionId,
    hintFor,
    customRawLabel,
    decorateStep,
    applyAll,
    renderDetailHint,
    renderSkillHint,
    viewOf
  };
})();

if (typeof window !== 'undefined') window.GamepadEditor = GamepadEditor;
if (typeof module !== 'undefined' && module.exports) module.exports = GamepadEditor;
