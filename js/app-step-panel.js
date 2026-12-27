/* ============================================================
 * 鸣潮可视化排轴器 · 右侧详情面板
 *
 * 职责:
 *   检查器标签切换（步骤 / 机制 / 警告）
 *   步骤详情渲染（技能 / 切人 / 注释）
 *   单步按键捕获（主键 / 容错键）、重击长按阈值、步骤提示
 *   轴级警告列表（来自 Simulator）
 *
 * 依赖: Timeline、AxisFile、Simulator、InputCapture、AppSettings（全局）
 * 注入: main.js 通过 init(bridge) 提供 els / getTeam / toast / pushAxisUpdate
 * ============================================================ */

const AppStepPanel = (function () {
  'use strict';

  let ctx = null;

  // 当前选中的步骤下标（-1 = 未选中）
  let selectedIndex = -1;
  let renderSig = '';

  // 单步按键捕获状态
  let stepCaptureIndex = null;
  let stepCaptureMode = 'primary'; // primary = 覆盖主键, extra = 添加容错键
  let stepKeyBoundAt = 0;

  function init(bridge) {
    ctx = bridge;
  }

  /* ---------- 选中步骤 ---------- */

  function setSelectedIndex(index) {
    const segment = Timeline.getActive();
    Timeline.setCursor(segment, index);
    selectedIndex = Timeline.cursorIndex(segment);
    TimelineRender.syncCursor(ctx.els.timelineContainer, segment, selectedIndex);
    if (AppEditorLayout.isStudio()) AppSkillsPanel.render();
  }

  // 统一定位入口（搜索 / 警告 / 按键谱共用）：切段 → 选中 → 刷新详情与编辑条 → 滚入视野
  function locateStep(segment, index, options) {
    const list = segment === 'startup' ? Timeline.getStartupSteps() : Timeline.getLoopSteps();
    if (!Timeline.SEGMENTS.includes(segment) || !Number.isInteger(index) || index < 0 || index >= list.length) return false;
    if (Timeline.getActive() !== segment) Timeline.setActive(segment);
    setSelectedIndex(index); renderStepPanel();
    if (options && options.details) setInspectorTab('step');
    const container = ctx.els.timelineContainer;
    if (!container) return true;
    const selector = `.tl-step[data-segment="${segment}"][data-index="${index}"]`;
    if (!container.querySelector(selector) && !['lanes', 'keys'].includes(Timeline.getViewMode()) &&
        typeof TimelineVirtual !== 'undefined' && TimelineVirtual.reveal) TimelineVirtual.reveal(segment, index);
    container.querySelector(selector)?.scrollIntoView({ block: 'nearest', inline: options?.inline || 'center' });
    return true;
  }

  function resetSelection() {
    for (const segment of Timeline.SEGMENTS) Timeline.setCursor(segment, -1);
    selectedIndex = -1;
  }

  function getInsertAfterIndex(segment) {
    return Timeline.cursorIndex(segment);
  }

  function selectInsertedStep(segment, index) {
    if (segment !== Timeline.getActive() || !Number.isInteger(index) || !Timeline.getSteps()[index]) return;
    setSelectedIndex(index);
    renderStepPanel();
  }

  /* ---------- 标签页 ---------- */

  function setInspectorTab(tab) {
    const els = ctx.els;
    if (!els.inspectorTabs) return;
    AppEditorLayout.showPanel('details');
    els.inspectorTabs.querySelectorAll('.inspector-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    els.panelStep.classList.toggle('active', tab === 'step');
    els.panelMechanics.classList.toggle('active', tab === 'mechanics');
    els.panelWarnings.classList.toggle('active', tab === 'warnings');
    if (tab === 'warnings') renderWarnings();
  }

  function renderInspector() {
    renderStepPanel();
    renderWarnings();
  }

  /* ---------- 步骤详情 ---------- */

  function escapeAttr(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  // 写/清步骤字段时同步 v4 params（params 优先于顶层字段），保留其余字段
  function setStepField(target, key, value) {
    const remove = value === undefined || value === null || value === '';
    if (remove) delete target[key];
    else target[key] = value;
    if (!target.params || typeof target.params !== 'object') return;
    if (remove) delete target.params[key];
    else target.params[key] = value;
  }

  // 所有步骤通用: 按键覆盖 + 多键容错 + 悬浮窗提示
  function stepEditorCells(rawStep, step) {
    const raw = typeof StepModel !== 'undefined' ? StepModel.flatten(rawStep) : rawStep;
    const hasCustom = !!(raw.input || (Array.isArray(raw.inputs) && raw.inputs.length));
    const effective = AppSettingsInput.stepKeyLabel(rawStep, ctx.getTeam()) || '无按键';
    const extras = Array.isArray(raw.inputs) ? raw.inputs : [];
    const chips = extras.map((key, i) => `
      <span class="step-extra-chip">${escapeAttr(AxisFile.formatInputLabel(key))}
        <button type="button" data-remove-input="${i}" title="移除这个容错键">✕</button>
      </span>`).join('');

    return `
      <div class="step-detail-cell" style="grid-column:1/-1"><small>按键
          <i class="step-input-src${hasCustom ? ' custom' : ''}">${hasCustom ? '自定义' : '跟随默认'}</i>
        </small>
        <div class="step-input-row">
          <input id="step-input" class="inline-input step-input-capture" readonly
            value="${escapeAttr(effective)}" placeholder="点击设置" title="点击后按下按键即可单独设置本步按键">
          <button class="btn ghost" id="step-input-manual" title="本步改为按 F10 手动确认（适合无法判断技能是否释放时）">F10</button>
          <button class="btn ghost" id="step-input-clear" title="清除自定义按键，跟随全局键位">↺</button>
        </div>
        <div class="step-detail-hint">点击按键框可单独捕获按键；技能是否真正释放 / 重击前置条件无法自动判断，需要时点「F10」改为手动确认。</div>
      </div>
      <div class="step-detail-cell" style="grid-column:1/-1"><small>容错键（可选，任一命中即算，最多 3 个）</small>
        <div class="step-extra-row">
          ${chips || '<span class="step-extra-empty">未添加</span>'}
          <button class="btn ghost step-extra-add" id="step-input-add">＋ 容错键</button>
        </div>
        ${step.type === 'switch'
          ? '<div class="step-detail-hint">鼠标点队伍栏无法被单独识别；需要时把 Mouse0 加为容错键。</div>'
          : ''}
      </div>
      <div class="step-detail-cell" style="grid-column:1/-1"><small>提示（悬浮窗等待时显示，可写无法自动判断的条件）</small>
        <input id="step-hint" class="inline-input" maxlength="60"
          value="${escapeAttr(step.hint || '')}" placeholder="如：需先叠层 / 等 E 冷却">
      </div>`;
  }

  function bindStepEditor() {
    const els = ctx.els;
    if (!els.panelStep) return;

    const hintInput = els.panelStep.querySelector('#step-hint');
    if (hintInput) {
      hintInput.addEventListener('change', () => {
        const steps = Timeline.getSteps();
        const target = steps[selectedIndex];
        if (!target) return;
        const hint = hintInput.value.trim().slice(0, 60);
        setStepField(target, 'hint', hint);
        Timeline.setSteps(steps);
        ctx.pushAxisUpdate();
        ctx.toast(hint ? '提示会显示在悬浮窗等待文案里' : '已清除本步提示');
      });
    }

    const captureInput = els.panelStep.querySelector('#step-input');
    if (captureInput) {
      captureInput.addEventListener('contextmenu', e => e.preventDefault());
      captureInput.addEventListener('click', () => {
        if (Date.now() - stepKeyBoundAt < 350) return;
        if (AppSettings.isCapturing()) AppSettings.endKeyCapture();
        stepCaptureIndex = selectedIndex;
        stepCaptureMode = 'primary';
        captureInput.classList.add('capturing');
        captureInput.value = '按下按键…';
        captureInput.focus();
      });
    }

    const manualBtn = els.panelStep.querySelector('#step-input-manual');
    if (manualBtn) {
      manualBtn.addEventListener('click', () => {
        stepCaptureIndex = null;
        stepCaptureMode = 'primary';
        const steps = Timeline.getSteps();
        const target = steps[selectedIndex];
        if (!target) return;
        setStepField(target, 'input', 'F10');
        setStepField(target, 'inputs', undefined);
        Timeline.setSteps(steps);
        ctx.pushAxisUpdate();
        ctx.toast('本步已改为 F10 手动确认（观察技能释放后再按）');
      });
    }

    const clearBtn = els.panelStep.querySelector('#step-input-clear');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        stepCaptureIndex = null;
        stepCaptureMode = 'primary';
        const steps = Timeline.getSteps();
        const target = steps[selectedIndex];
        if (!target) return;
        setStepField(target, 'input', undefined);
        setStepField(target, 'inputs', undefined);
        Timeline.setSteps(steps);
        ctx.pushAxisUpdate();
        ctx.toast('已恢复为默认键位（跟随全局键位设置）');
      });
    }

    const addBtn = els.panelStep.querySelector('#step-input-add');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        if (AppSettings.isCapturing()) AppSettings.endKeyCapture();
        stepCaptureIndex = selectedIndex;
        stepCaptureMode = 'extra';
        addBtn.classList.add('capturing');
        addBtn.textContent = '按下按键…';
        ctx.toast('按下要添加的容错键（键盘或鼠标，Esc 取消）');
      });
    }

    els.panelStep.querySelectorAll('[data-remove-input]').forEach(btn => {
      btn.addEventListener('click', () => {
        const steps = Timeline.getSteps();
        const target = steps[selectedIndex];
        const raw = StepModel.flatten(target);
        if (!Array.isArray(raw?.inputs)) return;
        const index = Number(btn.dataset.removeInput);
        const next = raw.inputs.slice();
        next.splice(index, 1);
        setStepInputList(target, next);
        Timeline.setSteps(steps);
        ctx.pushAxisUpdate();
        ctx.toast('已移除容错键');
      });
    });
  }

  // 写入多键 inputs；只剩一个键时退回单键 input，便于继续跟随全局键位
  function setStepInputList(target, list) {
    const unique = [];
    (Array.isArray(list) ? list : []).forEach(key => {
      if (key && !unique.includes(key)) unique.push(key);
    });
    const capped = unique.slice(0, 3);
    if (!capped.length) {
      setStepField(target, 'input', undefined);
      setStepField(target, 'inputs', undefined);
    } else if (capped.length === 1) {
      setStepField(target, 'input', capped[0]);
      setStepField(target, 'inputs', undefined);
    } else {
      setStepField(target, 'input', undefined);
      setStepField(target, 'inputs', capped);
    }
  }

  function renderStepPanel(force) {
    AppStepEdit.refresh();
    const els = ctx.els;
    if (!els.panelStep) return;
    const steps = Timeline.getSteps();
    const segment = Timeline.getActive();
    const segLabel = segment === 'startup' ? '启动轴 ×1' : '循环轴 ↻';
    selectedIndex = Timeline.cursorIndex();
    if (steps.length && (selectedIndex < 0 || selectedIndex >= steps.length)) selectedIndex = 0;
    const key = JSON.stringify([segment, I18n.getLang(), ctx.getTeam(), AppSettingsInput.getKeymapVersion(),
      CharacterPacks.getRevision(), selectedIndex, steps[selectedIndex] || null]);
    if (!force && key === renderSig) return;
    renderSig = key;

    if (!steps.length) {
      selectedIndex = -1;
      els.panelStep.innerHTML = `<div class="empty-hint">${segLabel}还没有步骤。<br>从技能面板点击技能，或使用轴下方「＋切人 / ＋注释」。<br>可用「启动轴 / 循环轴」切换编辑段。</div>`;
      return;
    }

    const rawStep = steps[selectedIndex] || {}, step = AxisFile.normalizeStep(rawStep, ctx.getTeam());
    const stepTitle = `${segLabel} · 第 ${selectedIndex + 1} 步`;

    if (step.type === 'note') {
      els.panelStep.innerHTML = `
        <div class="step-detail-head">
          <div class="step-avatar" style="width:46px;height:46px;border-radius:50%;background:var(--bg-card);display:flex;align-items:center;justify-content:center;font-size:18px"><span class="ui-ico" data-ui="file-text" style="width:18px;height:18px"></span></div>
          <div>
            <div class="step-detail-name">注释</div>
            <div class="step-detail-sub">${stepTitle}</div>
          </div>
        </div>
        <div class="step-detail-grid">
          <div class="step-detail-cell" style="grid-column:1/-1"><small>内容</small><b style="font-weight:400;line-height:1.6">${escapeAttr(step.text || '—')}</b></div>
          <div class="step-detail-cell"><small>推进方式</small>
            <select id="note-advance" class="inline-select">
              <option value="manual"${step.advance === 'auto' ? '' : ' selected'}>手动（按绑定键）</option>
              <option value="auto"${step.advance === 'auto' ? ' selected' : ''}>自动（按耗时）</option>
            </select>
          </div>
          <div class="step-detail-cell"><small>耗时</small><b>${(step.duration || 0).toFixed(1)}s</b></div>
          ${stepEditorCells(rawStep, step)}
        </div>`;

      const select = els.panelStep.querySelector('#note-advance');
      if (select) {
        select.addEventListener('change', () => {
          const list = Timeline.getSteps();
          const target = list[selectedIndex];
          if (!target || target.type !== 'note') return;
          target.advance = select.value === 'auto' ? 'auto' : 'manual';
          Timeline.setSteps(list);
          ctx.pushAxisUpdate();
          ctx.toast(target.advance === 'auto' ? '注释将按耗时自动推进' : '注释改为手动推进');
        });
      }
      bindStepEditor();
      return;
    }

    if (step.type === 'switch') {
      const char = getChar(step.to);
      const team = ctx.getTeam ? ctx.getTeam() : [];
      const slot = Array.isArray(team) ? team.indexOf(step.to) + 1 : 0;
      // 切人键默认跟随队伍槽位: 1 / 2 / 3
      const switchKey = AppSettingsInput.stepKeyLabel(rawStep, team) || (slot > 0 ? String(slot) : '—');
      els.panelStep.innerHTML = `
        <div class="step-detail-head">
          ${char ? `<img src="${escapeAttr(getAvatarPath(char.id))}" alt="${escapeAttr(char.name)}">` : ''}
          <div>
            <div class="step-detail-name">${escapeAttr(char ? char.name : step.to)}<span class="step-detail-tag switch">角色切换</span></div>
            <div class="step-detail-sub">${stepTitle}</div>
          </div>
        </div>
        <div class="step-detail-grid">
          <div class="step-detail-cell"><small>切人键</small>
            <b class="step-key-value">${escapeAttr(switchKey)}</b>${slot > 0 ? `<span class="step-cell-note">队伍第 ${slot} 位</span>` : ''}
          </div>
          <div class="step-detail-cell"><small>耗时</small><b>${(step.duration || 0).toFixed(1)}s</b></div>
          <div class="step-detail-cell" style="grid-column:1/-1"><small>说明</small><b style="font-weight:400">切入该角色，触发变奏 / 协奏</b></div>
          ${stepEditorCells(rawStep, step)}
        </div>`;
      bindStepEditor();
      return;
    }

    const char = getChar(step.charId);
    const color = char ? (ELEMENT_COLOR[char.element] || '#6b7280') : '#6b7280';
    const ink = char ? elementInkColor(char.element) : '#6b7280';
    const actionName = typeof stepActionLabel === 'function'
      ? stepActionLabel(step) : (ACTION_LABEL[step.action] || step.action);
    // 重击由长按普攻派生, 允许按角色单独覆盖长按阈值（蓄力二段等）
    const holdCell = step.action === 'heavy' ? `
        <div class="step-detail-cell"><small>长按阈值 ms（0 = 全局）</small>
          <input id="step-hold-ms" class="inline-input" type="number" min="0" max="2000" step="50" value="${step.holdMs || 0}">
        </div>` : '';

    els.panelStep.innerHTML = `
      <div class="step-detail-head">
        ${char ? `<img src="${escapeAttr(getAvatarPath(char.id))}" alt="${escapeAttr(char.name)}" style="border-color:${color}">` : ''}
        <div>
          <div class="step-detail-name">${escapeAttr(char ? char.name : step.charId)}<span class="step-detail-tag">${escapeAttr(actionName)}</span></div>
          <div class="step-detail-sub">${stepTitle}</div>
        </div>
      </div>
      <div class="step-detail-grid">
        <div class="step-detail-cell"><small>耗时</small><b>${(step.duration || 0).toFixed(1)}s</b></div>
        ${holdCell}
        <div class="step-detail-cell"><small>元素</small><b style="color:${ink}">${escapeAttr(char ? (ELEMENT_LABEL[char.element] || '—') : '—')}</b></div>
        <div class="step-detail-cell"><small>定位</small><b>${escapeAttr(char ? (char.role_label || '—') : '—')}</b></div>
        ${stepEditorCells(rawStep, step)}
      </div>
      ${step.action === 'heavy'
        ? '<div class="step-detail-hint">重击由长按普攻派生；部分角色需先满足叠层 / 技能条件才能触发，程序只能判断按键与按住时长，条件是否满足请写进本步「提示」。</div>'
        : ''}`;

    const holdInput = els.panelStep.querySelector('#step-hold-ms');
    if (holdInput) {
      holdInput.addEventListener('change', () => {
        const value = Math.min(Math.max(Number(holdInput.value) || 0, 0), 2000);
        const list = Timeline.getSteps();
        const target = list[selectedIndex];
        if (!target || target.type !== 'skill' || target.action !== 'heavy') return;
        setStepField(target, 'holdMs', value > 0 ? value : undefined);
        Timeline.setSteps(list);
        ctx.pushAxisUpdate();
        ctx.toast(value > 0 ? `本步重击需按住 ${value}ms` : '本步重击跟随全局阈值');
      });
    }
    bindStepEditor();
  }

  /* ---------- 轴级警告 ---------- */

  function renderWarnings() {
    const els = ctx.els;
    if (!els.panelWarnings) return;
    // 警告页未激活时不生成隐藏列表，打开或切换到警告页时再同步，降低长轴下的常驻 DOM
    if (!els.panelWarnings.classList.contains('active')) { els.panelWarnings.dataset.dirty = '1'; return; }
    delete els.panelWarnings.dataset.dirty;
    const startup = Timeline.getStartupSteps(); const loop = Timeline.getLoopSteps();
    if (!startup.length && !loop.length) { els.panelWarnings.innerHTML = '<div class="empty-hint">暂无警告</div>'; return; }
    let sim = null;
    try {
      sim = StepWarnings.analyzeCurrent(ctx.getTeam());
    } catch (err) {
      const msg = typeof I18n !== 'undefined' ? I18n.t('模拟失败：{msg}', { msg: err.message }) : '模拟失败：' + err.message;
      els.panelWarnings.innerHTML = '<div class="empty-hint">' + escapeAttr(msg) + '</div>';
      return;
    }
    const warnings = (sim && sim.warnings) || [];
    if (!warnings.length) {
      els.panelWarnings.innerHTML = '<div class="empty-hint">未发现轴级警告</div>';
      return;
    }
    const INFO_TYPES = ['resonance', 'concert'];
    const html = warnings.map(w => {
      const info = INFO_TYPES.includes(w.type); const tone = w.type === 'cooldown' ? 'cooldown' : '';
      const icon = info ? 'info' : 'warning'; const ref = w.segment && Number.isInteger(w.index);
      const body = '<span class="warning-body">' +
        (ref ? `<span class="warning-head"><span class="warning-loc">${escapeAttr(w.label || '')}</span>` +
          `<span class="warning-go">${escapeAttr(I18n.t('跳到该步'))}</span></span>` : '') +
        `<span class="warning-msg">${escapeAttr(w.msg || '')}</span></span>`;
      if (!ref) {
        return `<div class="warning-item ${info ? 'info' : ''} ${tone}">` +
          `<span class="ui-ico" data-ui="${icon}"></span>${body}</div>`;
      }
      return `<button type="button" class="warning-item warning-link ${info ? 'info' : ''} ${tone}" ` +
        `data-segment="${w.segment}" data-index="${w.index}">` +
        `<span class="ui-ico" data-ui="${icon}"></span>${body}</button>`;
    }).join('');
    els.panelWarnings.innerHTML = `<div class="inspector-section-title">共 ${warnings.length} 条</div>` + html;
    els.panelWarnings.querySelectorAll('button.warning-link').forEach(btn => {
      btn.addEventListener('click', () => locateStep(btn.dataset.segment, Number(btn.dataset.index), { details: true }));
    });
  }

  /* ---------- 单步按键捕获 ---------- */

  function isCapturing() {
    return stepCaptureIndex != null;
  }

  function endStepCapture() {
    stepCaptureIndex = null;
    stepCaptureMode = 'primary';
    renderStepPanel(true);
  }

  function applyStepInput(spec) {
    const index = stepCaptureIndex;
    const mode = stepCaptureMode;
    stepCaptureIndex = null;
    stepCaptureMode = 'primary';
    renderSig = '';

    const steps = Timeline.getSteps();
    const target = steps[index];
    if (!target) {
      renderStepPanel();
      return;
    }

    if (mode === 'extra') {
      if (!spec) {
        renderStepPanel();
        return;
      }

      const raw = StepModel.flatten(target);
      const current = Array.isArray(raw.inputs) && raw.inputs.length
        ? raw.inputs.slice()
        : (raw.input ? [raw.input] : []);
      if (!current.length) {
        const normalized = AxisFile.normalizeStep(target, ctx.getTeam());
        if (Array.isArray(normalized.inputs) && normalized.inputs.length) {
          current.push(...normalized.inputs);
        } else if (normalized.input) {
          current.push(normalized.input);
        }
      }

      if (current.includes(spec)) {
        renderStepPanel();
        ctx.toast('这个键已经在容错键里');
        return;
      }
      if (current.length >= 3) {
        renderStepPanel();
        ctx.toast('最多只能添加 3 个容错键');
        return;
      }

      setStepInputList(target, current.concat(spec));
      Timeline.setSteps(steps);
      ctx.pushAxisUpdate();
      ctx.toast(`已添加容错键 ${AxisFile.formatInputLabel(spec)}`);
      return;
    }

    setStepField(target, 'inputs', undefined);
    setStepField(target, 'input', spec || undefined);

    Timeline.setSteps(steps);
    ctx.pushAxisUpdate();
    ctx.toast(spec
      ? `本步按键已改为 ${AxisFile.formatInputLabel(spec)}（不影响全局键位）`
      : '已恢复为默认键位（跟随全局键位设置）');
  }

  // 文档级监听：捕获态下拦截键鼠，Esc 取消
  function bindStepInputCapture() {
    document.addEventListener('keydown', e => {
      if (stepCaptureIndex == null) return;
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape') {
        endStepCapture();
        return;
      }
      if (e.code === 'Backspace' || e.code === 'Delete') {
        if (stepCaptureMode === 'extra') endStepCapture();
        else applyStepInput('');
        return;
      }

      const spec = InputCapture.fromKeyboard(e);
      if (!spec) {
        ctx.toast('这个键不在支持范围（字母 / 数字 / F1-F12 / 鼠标键）');
        return;
      }
      applyStepInput(spec);
    }, true);

    document.addEventListener('mousedown', e => {
      if (stepCaptureIndex == null) return;

      // 追加容错键: 键盘或鼠标都可以, 鼠标键直接写入 inputs
      if (stepCaptureMode === 'extra') {
        if (e.target.closest && e.target.closest('#step-input-add')) return;
        const spec = InputCapture.fromMouse(e);
        if (spec) {
          e.preventDefault();
          applyStepInput(spec);
        }
        return;
      }

      const target = e.target.closest ? e.target.closest('#step-input') : null;
      if (target) {
        // 在正在捕获的输入框上再点一次 = 绑定鼠标键
        const spec = InputCapture.fromMouse(e);
        if (spec) {
          e.preventDefault();
          stepKeyBoundAt = Date.now();
          applyStepInput(spec);
        }
        return;
      }
      // 点「↺ 跟随默认」时不打断, 交给按钮自己的 click
      if (e.target.closest && e.target.closest('#step-input-clear')) return;
      endStepCapture();
    }, true);

    document.addEventListener('contextmenu', (e) => {
      if (stepCaptureIndex == null) return;
      // 捕获中屏蔽右键菜单, 避免打断按键设置
      e.preventDefault();
    }, true);
  }

  return {
    init,
    setSelectedIndex,
    locateStep,
    getInsertAfterIndex,
    selectInsertedStep,
    resetSelection,
    setInspectorTab,
    renderStepPanel,
    renderWarnings,
    renderInspector,
    isCapturing,
    endStepCapture,
    bindStepInputCapture
  };
})();
