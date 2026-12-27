/* 工作区单步编辑条。选区和撤销都由 Timeline 维护，输入中的文字只留在输入框内。 */
const AppStepEdit = (function () {
  'use strict';

  let bar;
  let seconds;
  let editing;

  function button(action) {
    return bar.querySelector('[data-edit="' + action + '"]');
  }

  function setText(selector, text) {
    const el = bar.querySelector(selector);
    el.textContent = text;
    el.title = text;
  }

  function describe(step) {
    if (step.type === 'note') return step.text || I18n.t('注释');
    const flat = typeof StepModel !== 'undefined' ? StepModel.flatten(step) : step;
    const id = step.type === 'switch' ? step.to : step.charId;
    const name = getChar(id)?.name || id || '?';
    const extra = typeof getExtraSkillIcon === 'function'
      ? getExtraSkillIcon(flat.charId, flat.variant) : null;
    const actionText = extra
      ? extra.label
      : (typeof actionLabelFor === 'function' ? actionLabelFor(flat.charId, flat.action) : (ACTION_LABEL[step.action] || step.action));
    return step.type === 'switch' ? '⇄ ' + name
      : name + ' · ' + I18n.t(actionText);
  }

  function refresh() {
    if (!bar) return;
    const steps = Timeline.getSteps();
    const index = Timeline.cursorIndex();
    const step = steps[index];
    const hidden = !AppEditorLayout.isStudio() || !steps.length || Timeline.getSelection().length > 0;
    if (hidden || editing?.step !== step || editing?.segment !== Timeline.getActive() || editing?.index !== index) {
      editing = null;
    }
    bar.hidden = hidden;
    if (hidden) return;
    bar.classList.toggle('se-idle', !step);
    if (!step) {
      setText('.se-name', I18n.t(Timeline.getViewMode() === 'lanes'
        ? '左右拖动图标调整起点 · Alt 拖动重排 · 点击编辑耗时'
        : '点击步骤调整时长或顺序'));
      return;
    }
    const duration = Simulator.stepDuration(step);
    setText('.se-index', (index + 1) + ' / ' + steps.length);
    setText('.se-name', describe(step));
    setText('.se-key', AppSettingsInput.stepKeyLabel(step, App.getTeam()));
    setText('.se-hint', step.params?.hint ?? step.hint ?? '');
    if (!editing) seconds.value = duration.toFixed(1);
    button('less').disabled = duration <= 0.1;
    button('more').disabled = duration >= 60;
    button('earlier').disabled = index === 0;
    button('later').disabled = index === steps.length - 1;
  }

  function run(action) {
    if (bar.hidden || Timeline.getSelection().length) return false;
    const index = Timeline.cursorIndex();
    const step = Timeline.getSteps()[index];
    if (!step) return false;
    if (action === 'earlier') return Timeline.moveStep(index, index - 1);
    if (action === 'later') return Timeline.moveStep(index, index + 2);
    if (action === 'remove') return !!Timeline.removeStep(index);
    if (action !== 'more' && action !== 'less') return false;
    const units = Math.round(Simulator.stepDuration(step) * 10) + (action === 'more' ? 1 : -1);
    return Timeline.setStepDuration(Timeline.getActive(), index, units / 10);
  }

  function begin() {
    const index = Timeline.cursorIndex();
    editing = { segment: Timeline.getActive(), index, step: Timeline.getSteps()[index] };
  }

  function finish(cancel) {
    const target = editing;
    editing = null;
    if (!target || !target.step) return;
    const { segment, index, step } = target;
    if (segment !== Timeline.getActive() || index !== Timeline.cursorIndex() || step !== Timeline.getSteps()[index]) {
      refresh();
      return;
    }
    const text = seconds.value.trim().replace(/s$/i, '').replace(',', '.');
    const value = Number(text);
    if (!cancel && text !== Simulator.stepDuration(step).toFixed(1)) {
      if (!/^(?:\d+\.?\d*|\.\d+)$/.test(text) || value < 0.1 || value > 60) {
        AppShell.toast(I18n.t('时长应为 0.1 到 60 秒'));
      } else if (Timeline.setStepDuration(segment, index, value)) return;
    }
    refresh();
  }

  function onKey(e) {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.shiftKey ||
        bar.hidden || !bar.closest('.page-editor.active[data-layout="studio"]') ||
        AppShortcuts.isTyping(e.target)) return;
    const action = e.altKey ? ({ ArrowLeft: 'earlier', ArrowRight: 'later' })[e.key]
      : e.key === 'Delete' ? 'remove' : null;
    if (!action || Timeline.cursorIndex() < 0 || Timeline.getSelection().length ||
        AppStepPanel.isCapturing() || AppSettings.isCapturing() || AppRecorder.isRunning() ||
        AppCharacterDrawer.isOpen() || AppAxisEditorTools.isMenuOpen() ||
        AppDialogs.isOpen() || document.querySelector('.modal-overlay.on')) return;
    const card = e.target.closest?.('.tl-step');
    if (card && (Number(card.dataset.index) !== Timeline.cursorIndex() ||
        card.dataset.segment !== Timeline.getActive())) return;
    if (!card && !bar.contains(e.target) && e.target !== document && e.target !== document.body) return;
    e.preventDefault();
    if (action === 'remove' && e.repeat) return;
    if (run(action) && card) {
      document.querySelector('#timeline-container .current .lane-step')?.focus({ preventScroll: true });
    }
  }

  function bindEvents() {
    if (bar) return;
    bar = document.getElementById('step-edit');
    seconds = document.getElementById('step-seconds');
    bar.addEventListener('click', e => {
      const btn = e.target.closest('button[data-edit]');
      if (btn && !btn.disabled) run(btn.dataset.edit);
    });
    seconds.addEventListener('focus', () => {
      begin();
      seconds.select();
    });
    seconds.addEventListener('blur', () => finish(false));
    seconds.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229 || (e.key !== 'Enter' && e.key !== 'Escape')) return;
      e.stopPropagation();
      e.preventDefault();
      const segment = editing ? editing.segment : Timeline.getActive();
      const index = editing ? editing.index : Timeline.cursorIndex();
      finish(e.key === 'Escape');
      seconds.blur();
      const card = document.querySelector(
        `#timeline-container .tl-step[data-segment="${segment}"][data-index="${index}"]`);
      if (card) card.focus({ preventScroll: true });
    });
    document.addEventListener('keydown', onKey);
    document.addEventListener('ww:selection-changed', refresh);
  }

  return { bindEvents, refresh, describe };
})();
