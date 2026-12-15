/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗轨道渲染
 *
 * 从 overlay.js 拆出（1.1.1 结构收敛）:
 *   步骤卡片 / 分界标识 / 双段轨道装配
 *
 * 1.1.3 起按「步骤签名」复用已有 DOM:
 *   轴数据里只有个别步骤变化时，未变化的卡片直接复用，
 *   不再整条轨道重建（避免图片重新加载与布局抖动）。
 * ============================================================ */

const OverlayRender = (function () {
  'use strict';

  const {
    els, state, esc, safeChar, avatarPath, skillIconPath, assetUrl,
    elementColor, keyLabel, counts, stepsOf, firstPhase, domIndex,
    ACTION_KEY, ACTION_NAME, normalizeAxis
  } = OverlayCore;

  // 分界标识只创建一次并复用
  let dividerEl = null;

  // 键帽提示图标: 左键 / E / R / 切人 1·2·3 用键帽素材, 其余键（Q / 组合键）继续显示文字
  function keycapIcon(step, action, key) {
    const raw = step && (step.input || step.inputs);
    if (raw) {
      // 自定义键位只在恰好命中映射时换图标, 否则保留用户设置的文字
      return typeof resolveKeyIcon === 'function' ? resolveKeyIcon(raw) : null;
    }
    const fallback = {
      normal: 'Mouse0', heavy: 'Mouse0', resonance: 'KeyE', ultimate: 'KeyR'
    }[action];
    if (fallback && typeof KEY_ICON_PATH !== 'undefined') return KEY_ICON_PATH[fallback] || null;
    // 切人步骤没有自定义键位时, 按槽位 1 / 2 / 3 使用数字键帽图标
    if ((key === '1' || key === '2' || key === '3') && typeof KEY_ICON_PATH !== 'undefined') {
      return KEY_ICON_PATH['Digit' + key] || null;
    }
    return null;
  }

  // 图标 + 隐藏文字: 指针标签与 e2e 仍能通过 textContent 取到键名
  function keycapHTML(key, icon) {
    if (!icon) return esc(key);
    return `<img class="keycap-ico" src="${esc(assetUrl(icon))}" alt=""><span class="keycap-text">${esc(key)}</span>`;
  }

  function buildThumb(char, iconSrc) {
    const id = char ? char.id : null;
    const src = id ? assetUrl(avatarPath(id)) : null;
    const initial = char ? char.name[0] : '?';
    const badge = iconSrc
      ? `<span class="skill-badge"><img src="${assetUrl(iconSrc)}" alt="" data-img-fallback="remove-parent"></span>`
      : '';

    return `
      <div class="thumb">
        ${src ? `<img src="${src}" alt="" data-img-fallback="remove">` : ''}
        <span class="fallback">${esc(initial)}</span>
        ${badge}
      </div>
    `;
  }

  function buildStep(step, index, phase) {
    const div = document.createElement('div');
    div.className = 'step';
    div.dataset.index = String(index);
    div.dataset.phase = phase;

    if (!step || step.type === 'note') {
      // 循环轴末步注释不需要按键: 展示完自动回到第 1 步, 不显示 F10
      const terminalWrap = !!step && phase === 'loop' && index === stepsOf(phase).length - 1;
      // note: advance=manual 时键帽为 F10（推进一步）, auto 时没有键帽
      const noteKey = step && step.advance !== 'auto' && !terminalWrap ? keyLabel(step, '') : '';
      const noteHint = step && step.hint ? `<div class="step-hint">${esc(step.hint)}</div>` : '';
      div.classList.add('note');
      if (terminalWrap) div.dataset.wrap = '1';
      div.style.setProperty('--step-glow', '#8b7cf6');
      div.dataset.glow = '#8b7cf6';
      div.innerHTML = `
        <div class="note-text">${esc(step && step.text ? step.text : '注释')}</div>
        ${noteHint}
        ${noteKey ? `<div class="keycap">${esc(noteKey)}</div>` : ''}
        <div class="step-index">${index + 1}</div>
      `;
      return div;
    }

    if (step.type === 'switch') {
      const char = safeChar(step.to);
      const color = char ? elementColor(char.element) : '#6b7280';
      const slot = state.axis && Array.isArray(state.axis.team)
        ? state.axis.team.indexOf(step.to) + 1
        : 0;
      const key = keyLabel(step, slot > 0 ? String(slot) : '?');

      div.style.setProperty('--step-color', color);
      div.style.setProperty('--step-glow', color);
      div.dataset.glow = color;
      div.innerHTML = `
        ${buildThumb(char, null)}
        <div class="step-main">
          <div class="step-name">${esc(char ? char.name : step.to || '未知')}</div>
          <div class="step-action">切换角色</div>
          ${step.hint ? `<div class="step-hint">${esc(step.hint)}</div>` : ''}
        </div>
        <div class="keycap">${keycapHTML(key, keycapIcon(step, null, key))}</div>
        <div class="step-index">${index + 1}</div>
      `;
      return div;
    }

    // skill
    const char = safeChar(step.charId);
    const color = char ? elementColor(char.element) : '#6b7280';
    const action = step.action || 'normal';
    const actionName = ACTION_NAME[action] || action;
    const key = keyLabel(step, ACTION_KEY[action] || '?');
    const iconSrc = char ? skillIconPath(char.id, action) : null;
    // 声骸技能不属于角色属性, 光圈与指针统一用默认白色
    const glow = action === 'echo' ? '#ffffff' : color;

    div.style.setProperty('--step-color', color);
    div.style.setProperty('--step-glow', glow);
    div.dataset.glow = glow;
    div.innerHTML = `
      ${buildThumb(char, iconSrc)}
      <div class="step-main">
        <div class="step-name">${esc(char ? char.name : step.charId || '未知')}</div>
        <div class="step-action">${esc(actionName)}</div>
        ${step.hint ? `<div class="step-hint">${esc(step.hint)}</div>` : ''}
      </div>
      <div class="keycap">${keycapHTML(key, keycapIcon(step, action))}</div>
      <div class="step-index">${index + 1}</div>
    `;
    return div;
  }

  function buildDivider() {
    if (dividerEl) return dividerEl;
    dividerEl = document.createElement('div');
    dividerEl.className = 'segment-divider';
    dividerEl.innerHTML = '<span>循环 ↻</span>';
    return dividerEl;
  }

  // 步骤签名: 内容或队伍变化才需要重建这张卡片
  function stepSignature(step, phase, team) {
    return JSON.stringify([phase, step, team]);
  }

  function currentTargetIndex() {
    const phase = OverlayCore.hasAPI ? state.runtimePhase : state.localPhase;
    const index = OverlayCore.hasAPI ? state.runtimeIndex : state.localIndex;
    return domIndex(
      phase && (phase === 'startup' || phase === 'loop') ? phase : firstPhase(),
      index
    );
  }

  function renderAxis(axis, options) {
    const forceRebuild = !!(options && options.forceRebuild);
    OverlayPlay.pausePlayback();

    const hadAxis = !!state.axis;
    const nextAxis = normalizeAxis(axis);
    const changed = JSON.stringify(nextAxis) !== JSON.stringify(state.axis);
    state.axis = nextAxis;
    state.index = 0;

    const c = counts();
    // 1.1.1 切轴 / 轴数据变化: 指针、阶段、倒计时、本地预览全部回到起点,
    // 避免把上一根轴的索引进度、预输入与倒计时残留到新轴
    if (!hadAxis || changed) {
      state.localPhase = firstPhase();
      state.localIndex = 0;
      state.runtimePhase = firstPhase();
      state.runtimeIndex = 0;
      state.runtimeTotal = 0;
      state.runtimeStep = null;
      state.countdown = 0;
      if (state.axis && typeof state.axis.loop === 'boolean') state.loop = state.axis.loop;
      OverlayPlay.updateLoopButton();
    } else if (!stepsOf(state.localPhase).length) {
      state.localPhase = firstPhase();
      state.localIndex = 0;
    }

    els.axisName.textContent = state.axis.name || '';
    els.axisName.title = state.axis.name || '';

    // 轴数据刷新时, 同步当前步快照里的 hint
    if (state.runtimeStep && stepsOf(state.runtimePhase)[state.runtimeIndex]) {
      state.runtimeStep = Object.assign({}, state.runtimeStep, {
        hint: stepsOf(state.runtimePhase)[state.runtimeIndex].hint || ''
      });
    }

    if (!c.startup && !c.loop) {
      els.track.querySelectorAll('.step, .segment-divider').forEach(el => el.remove());
      els.emptyHint.style.display = 'flex';
      els.pointer.style.display = 'none';
      els.pointerLabel.style.display = 'none';
      els.track.style.transform = 'translate3d(0,0,0)';
      OverlayPointer.updatePointerLabel();
      OverlayPlay.updateChrome();
      OverlayPlay.updateStatusPill();
      return;
    }

    els.emptyHint.style.display = 'none';
    els.pointer.style.display = 'block';

    // 数据没变（例如只调整透明度时主窗口的重复推送）: 不重建卡片
    if (!changed && !forceRebuild && els.track.querySelector('.step')) {
      OverlayPointer.updateSpacers();
      OverlayPointer.updatePointerLabel();
      const target = currentTargetIndex();
      requestAnimationFrame(() => OverlayPointer.alignTo(target, false));
      OverlayPlay.updateChrome();
      OverlayPlay.updateStatusPill();
      return;
    }

    const team = state.axis.team || [];
    // 以 phase:index 为键复用旧卡片, 只重建内容变化的步骤
    const pool = new Map();
    els.track.querySelectorAll('.step').forEach(el => {
      pool.set(el.dataset.phase + ':' + el.dataset.index, el);
    });

    els.track.querySelectorAll('.step, .segment-divider').forEach(el => el.remove());

    const pick = (step, index, phase) => {
      const signature = stepSignature(step, phase, team);
      const old = pool.get(phase + ':' + index);
      if (!forceRebuild && old && old.dataset.sig === signature) return old;
      const el = buildStep(step, index, phase);
      el.dataset.sig = signature;
      return el;
    };

    // 启动段
    state.axis.startupSteps.forEach((step, i) => {
      els.track.insertBefore(pick(step, i, 'startup'), els.spacerRight);
    });
    // 两段都有时插入分界标识
    if (c.startup && c.loop) {
      els.track.insertBefore(buildDivider(), els.spacerRight);
    }
    // 循环段
    state.axis.loopSteps.forEach((step, i) => {
      els.track.insertBefore(pick(step, i, 'loop'), els.spacerRight);
    });

    OverlayPointer.updateSpacers();
    OverlayPointer.updatePointerLabel();

    const target = currentTargetIndex();
    requestAnimationFrame(() => OverlayPointer.alignTo(target, false));
    OverlayPlay.updateChrome();
    OverlayPlay.updateStatusPill();
  }

  return {
    buildStep,
    renderAxis
  };
})();
