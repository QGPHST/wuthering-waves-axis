/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗轨道渲染
 *
 * 1.1.0 重构:
 *   - 每步为「技能图标在上 + 实际键帽在下」的竖向模块，作为整体随轨道滑动
 *   - 顶栏当前角色 / 动作 / 段名 / 步号 / 临近切人预告
 *   - 长轴窗口化（≥80 步只渲染当前 ±24 步）与步骤签名复用保持不变
 *   - 循环开启时在末尾追加下一轮开头预告副本（仅展示，不参与计数/判定）
 * ============================================================ */

const OverlayRender = (function () {
  'use strict';

  const {
    els, state, hasAPI, esc, safeChar, avatarPath, skillIconPath, assetUrl,
    elementColor, keyLabel, counts, stepsOf, firstPhase, domIndex,
    ACTION_KEY, ACTION_NAME, normalizeAxis, currentStepInfo
  } = OverlayCore;

  let dividerEl = null;

  const LONG_AXIS_THRESHOLD = 80;
  const WINDOW_RADIUS = 24;
  const GHOST_COUNT = 8;
  let windowState = { virtual: false, start: 0, end: 0, total: 0, loop: false, ghosts: 0 };
  let renderedLoop = null;
  let lastHeadAvatar = '';

  /* ---------- 小工具 ---------- */

  function tr(key, params) {
    if (typeof I18n !== 'undefined') return I18n.t(key, params);
    if (!params) return key;
    return Object.keys(params).reduce(
      (out, name) => out.split('{' + name + '}').join(String(params[name])), key);
  }

  // 手柄键帽: 复用 Agent A 的公共组件；缺失 / 非法 / 抛错时返回 null 回退键鼠键帽
  function padGlyph(pad) {
    return OverlayView.padKeycap(pad, typeof GamepadGlyphs !== 'undefined' ? GamepadGlyphs : null);
  }

  function padLangKey(pad) {
    if (!OverlayView.padSignature(pad)) return '';
    return typeof I18n !== 'undefined' && typeof I18n.getLang === 'function' ? I18n.getLang() : '';
  }

  function keycapIcon(step, action, key) {
    const raw = step && (step.input || step.inputs);
    if (raw) return typeof resolveKeyIcon === 'function' ? resolveKeyIcon(raw) : null;
    const fallback = {
      normal: 'Mouse0', heavy: 'Mouse0', resonance: 'KeyE', ultimate: 'KeyR',
      dodge: 'ShiftLeft', jump: 'Space'
    }[action];
    if (fallback && typeof KEY_ICON_PATH !== 'undefined') return KEY_ICON_PATH[fallback] || null;
    if ((key === '1' || key === '2' || key === '3') && typeof KEY_ICON_PATH !== 'undefined') {
      return KEY_ICON_PATH['Digit' + key] || null;
    }
    return null;
  }

  // 图标 + 隐藏文字: 读屏 / 指针标签 / 断言仍能通过 textContent 取到键名
  function keycapHTML(key, icon) {
    if (!key) return '';
    if (!icon || /^[a-z0-9]$/i.test(key)) return esc(key);
    if (/mouse-left/.test(icon)) {
      // 轮廓沿用键帽前景色，金底与暗底均能分辨左键。
      return '<svg class="mouse-symbol" viewBox="0 0 16 22" fill="none" aria-hidden="true">' +
        '<rect x="1" y="1" width="14" height="20" rx="7" stroke="currentColor" stroke-width="1.7"/>' +
        '<path d="M1 9h14M8 1v8" stroke="currentColor" stroke-width="1.5"/>' +
        '<path d="M1 9V8a7 7 0 0 1 7-7v8Z" fill="currentColor"/></svg>' +
        `<span class="keycap-text">${esc(key)}</span>`;
    }
    return `<img class="keycap-ico" src="${esc(assetUrl(icon))}" alt="" decoding="async" data-img-fallback="remove">` +
      `<span class="keycap-text">${esc(key)}</span>`;
  }

  function imgHTML(cls, path, eager) {
    if (!path) return '';
    const load = eager ? 'eager' : 'lazy';
    return `<img class="${cls}" src="${esc(assetUrl(path))}" alt="" loading="${load}" decoding="async" data-img-fallback="remove">`;
  }

  function stepInner(info, eager) {
    const hold = info.hold ? '<span class="step-hold">长按</span>' : '';
    const key = info.pad ? info.pad.html : (info.keycap ? `<div class="keycap">${info.keycap}</div>` : '');
    return `
      <div class="step-art">
        <span class="art-fallback">${esc(info.glyph)}</span>
        ${imgHTML('art-face', info.face, eager)}
        ${imgHTML('art-skill', info.skill, eager)}
      </div>
      <div class="step-info">
        <div class="step-name">${esc(info.name)}</div>
        <div class="step-action">${esc(info.action)}</div>
      </div>
      ${key || hold ? `<div class="step-key">${key}${hold}</div>` : ''}
      ${info.hint ? `<div class="step-hint">${esc(info.hint)}</div>` : ''}
      ${info.note ? `<div class="step-note-text note-text">${esc(info.note)}</div>` : ''}
    `;
  }

  function padData(pad) {
    if (!pad) return {};
    return {
      pad: '1',
      padFamily: pad.family,
      padBinding: pad.binding,
      padHold: pad.hold ? '1' : '0'
    };
  }

  function describeForRender(step, phase, index, team) {
    if (!step || step.type === 'note') {
      const terminalWrap = !!step && phase === 'loop' && index === stepsOf(phase).length - 1;
      const noteText = step && step.text ? step.text : '注释';
      const noteKey = step && step.advance !== 'auto' && !terminalWrap ? keyLabel(step, 'F10') : '';
      const pad = noteKey && step && step.pad ? padGlyph(step.pad) : null;
      const glyph = '注';
      return {
        cls: 'note' + (terminalWrap ? ' terminal' : '') + (pad ? ' has-pad' : ''),
        data: Object.assign({
          type: 'note',
          wrap: terminalWrap ? '1' : '',
          glow: '#8b7cf6'
        }, padData(pad)),
        color: '#8b7cf6',
        glyph,
        name: '注释',
        action: noteText,
        keycap: pad ? '' : (noteKey ? esc(noteKey) : ''),
        pad,
        hold: false,
        hint: step && step.hint ? step.hint : '',
        note: noteText,
        hasKey: !!noteKey,
        skill: typeof ACTION_ICON_PATH !== 'undefined' ? ACTION_ICON_PATH.note : null
      };
    }

    if (step.type === 'switch') {
      const char = safeChar(step.to);
      const color = char ? elementColor(char.element) : '#6b7280';
      const slot = Array.isArray(team) ? team.indexOf(step.to) + 1 : 0;
      const key = keyLabel(step, slot > 0 ? String(slot) : '?');
      const name = char ? char.name : (step.to || '未知');
      const pad = step.pad ? padGlyph(step.pad) : null;
      return {
        cls: 'switch' + (pad ? ' has-pad' : ''),
        data: Object.assign({ type: 'switch', to: step.to || '', glow: color }, padData(pad)),
        color,
        glyph: name[0] || '?',
        name,
        action: '切入',
        keycap: pad ? '' : keycapHTML(key, keycapIcon(step, null, key)),
        pad,
        hold: false,
        hint: step.hint || '',
        note: '',
        hasKey: true,
        face: step.to ? avatarPath(step.to) : null,
        skill: null
      };
    }

    const char = safeChar(step.charId);
    const color = char ? elementColor(char.element) : '#6b7280';
    const action = step.action || 'normal';
    const extra = step.variant && typeof getExtraSkillIcon === 'function'
      ? getExtraSkillIcon(step.charId, step.variant) : null;
    const override = typeof hasActionLabelOverride === 'function' && hasActionLabelOverride(step.charId, action)
      ? actionLabelFor(step.charId, action) : '';
    const actionName = extra ? extra.label : (override || ACTION_NAME[action] || action);
    const key = keyLabel(step, ACTION_KEY[action] || '?');
    const iconSrc = char ? skillIconPath(char.id, action, step.variant) : null;
    const name = char ? char.name : (step.charId || '未知');
    const heavy = action === 'heavy';
    const pad = step.pad ? padGlyph(step.pad) : null;
    return {
      cls: 'skill' + (heavy ? ' heavy' : '') + (action === 'echo' ? ' echo' : '') + (pad ? ' has-pad' : ''),
      data: Object.assign({ type: 'skill', action, glow: action === 'echo' ? '#ffffff' : color }, padData(pad)),
      color,
      glyph: OverlayView.ACTION_GLYPH[action] || '?',
      name,
      action: actionName,
      keycap: pad ? '' : keycapHTML(key, keycapIcon(step, action, key)),
      pad,
      hold: heavy,
      hint: step.hint || '',
      note: '',
      hasKey: true,
      face: step.charId ? avatarPath(step.charId) : null,
      skill: iconSrc
    };
  }

  function buildStep(step, index, phase, gi, options) {
    const team = state.axis && Array.isArray(state.axis.team) ? state.axis.team : [];
    const info = describeForRender(step, phase, index, team);
    const div = document.createElement('div');
    div.className = 'step ' + info.cls;
    div.dataset.index = String(index);
    div.dataset.phase = phase;
    if (Number.isFinite(Number(gi))) div.dataset.gi = String(gi);
    Object.keys(info.data).forEach(key => {
      if (info.data[key] !== '' && info.data[key] != null) div.dataset[key] = String(info.data[key]);
    });
    div.style.setProperty('--step-color', info.color);
    div.style.setProperty('--step-glow', info.data.glow || info.color);
    div.innerHTML = stepInner(info, !!(options && options.eager));
    const keyEl = div.querySelector('.keycap');
    const key = keyEl ? (keyEl.dataset.keyLabel || keyEl.textContent.trim()) : '';
    div.title = [info.name, info.action, key].filter(Boolean).join(' · ');
    div.setAttribute('aria-label', `${index + 1} ${div.title}`);
    return div;
  }

  function buildGhost(step, index) {
    const total = counts().startup + counts().loop;
    const el = buildStep(step, index, 'loop', total + index, { eager: true });
    el.className = 'step-ghost ' + el.className.replace(/^step /, '');
    el.dataset.ghost = '1';
    el.dataset.gi = String(total + index);
    return el;
  }

  function buildDivider() {
    if (dividerEl) return dividerEl;
    dividerEl = document.createElement('div');
    dividerEl.className = 'segment-divider';
    dividerEl.innerHTML = '<span>循环 ↻</span>';
    return dividerEl;
  }

  function stepSignature(step, phase, team) {
    return JSON.stringify([phase, step, team, OverlayView.padSignature(step && step.pad), padLangKey(step && step.pad)]);
  }

  function currentTargetIndex() {
    const phase = hasAPI ? state.runtimePhase : state.localPhase;
    const index = hasAPI ? state.runtimeIndex : state.localIndex;
    return domIndex(
      phase && (phase === 'startup' || phase === 'loop') ? phase : firstPhase(),
      index
    );
  }

  function ghostsWanted(end, total, loopLen) {
    if (!state.loop || !loopLen) return 0;
    return end >= total - 1 ? Math.min(loopLen, GHOST_COUNT) : 0;
  }

  function renderWindow(center, forceRebuild) {
    if (!state.axis) return;
    const team = state.axis.team || [];
    const startupSteps = state.axis.startupSteps || [];
    const loopSteps = state.axis.loopSteps || [];
    const total = startupSteps.length + loopSteps.length;
    if (!total) return;

    const virtual = total > LONG_AXIS_THRESHOLD;
    const wanted = Number.isFinite(Number(center)) ? Math.round(Number(center)) : 0;
    const target = Math.max(0, Math.min(wanted, total - 1));
    const start = virtual ? Math.max(0, target - WINDOW_RADIUS) : 0;
    const end = virtual ? Math.min(total - 1, target + WINDOW_RADIUS) : total - 1;

    const pool = new Map();
    els.track.querySelectorAll('.step, .step-ghost').forEach(el => {
      const ghost = el.dataset.ghost === '1';
      const key = ghost ? 'ghost:' + el.dataset.index : el.dataset.phase + ':' + el.dataset.index;
      pool.set(key, el);
    });
    els.track.querySelectorAll('.step, .step-ghost, .segment-divider').forEach(el => el.remove());

    const pick = (step, index, phase, gi) => {
      const signature = stepSignature(step, phase, team);
      const key = phase + ':' + index;
      const old = pool.get(key);
      if (!forceRebuild && old && old.dataset.sig === signature && old.dataset.gi === String(gi)) {
        return old;
      }
      const el = buildStep(step, index, phase, gi);
      el.dataset.sig = signature;
      return el;
    };

    const offset = startupSteps.length;
    startupSteps.forEach((step, i) => {
      if (i < start || i > end) return;
      els.track.insertBefore(pick(step, i, 'startup', i), els.spacerRight);
    });
    const showDivider = offset > 0 && loopSteps.length > 0 && start <= offset - 1 && end >= offset;
    if (showDivider) els.track.insertBefore(buildDivider(), els.spacerRight);
    loopSteps.forEach((step, i) => {
      const gi = offset + i;
      if (gi < start || gi > end) return;
      els.track.insertBefore(pick(step, i, 'loop', gi), els.spacerRight);
    });

    const ghostCount = ghostsWanted(end, total, loopSteps.length);
    for (let g = 0; g < ghostCount; g += 1) {
      const step = loopSteps[g];
      const key = 'ghost:' + g;
      const signature = JSON.stringify(['ghost', g, step, team, OverlayView.padSignature(step && step.pad), padLangKey(step && step.pad)]);
      const old = pool.get(key);
      if (!forceRebuild && old && old.dataset.sig === signature) {
        old.dataset.gi = String(total + g);
        els.track.insertBefore(old, els.spacerRight);
        continue;
      }
      const el = buildGhost(step, g);
      el.dataset.sig = signature;
      els.track.insertBefore(el, els.spacerRight);
    }

    windowState = { virtual, start, end, total, loop: !!state.loop, ghosts: ghostCount };
    renderedLoop = !!state.loop;
    if (typeof I18n !== 'undefined' && I18n.getLang() === 'en') I18n.apply(els.track);
    if (typeof OverlayRoleMotion !== 'undefined') OverlayRoleMotion.refresh();
  }

  function ensureWindow(index) {
    if (!state.axis) return;
    const startup = state.axis.startupSteps || [];
    const loop = state.axis.loopSteps || [];
    const total = startup.length + loop.length;
    if (total <= LONG_AXIS_THRESHOLD) return false;
    const target = Math.max(0, Math.min(Math.round(Number(index) || 0), total - 1));
    // 在目标接近窗口边缘时补足后续预告，不能等当前卡片也移出窗口。
    const left = Math.max(0, target - 4);
    const right = Math.min(total - 1, target + GHOST_COUNT);
    if (windowState.virtual && left >= windowState.start && right <= windowState.end) return false;
    renderWindow(target, false);
    OverlayPointer.updateSpacers();
    return true;
  }

  // 循环开关变化时补齐 / 移除末尾下一轮预告副本
  function syncPreviews() {
    if (!state.axis) return;
    if (renderedLoop === !!state.loop) return;
    const total = counts().startup + counts().loop;
    if (!total) return;
    renderWindow(currentTargetIndex(), false);
  }

  /* ---------- 顶栏当前步与段内进度 ---------- */

  function updateHead() {
    if (!els.headChar) return;
    const info = currentStepInfo();
    const desc = OverlayView.describeStep(info.step, safeChar);
    const nameZh = desc.name || '';
    const actionZh = desc.action || '';
    const en = typeof I18n !== 'undefined' && I18n.getLang() === 'en';
    const nameOut = en && nameZh ? I18n.t(nameZh) : nameZh;

    els.headChar.textContent = desc.kind === 'empty' ? '' : nameOut;
    els.headAction.textContent = desc.kind === 'empty' ? '' : tr(actionZh);
    if (els.headAvatar) {
      const char = desc.avatarId ? safeChar(desc.avatarId) : null;
      els.headAvatar.style.setProperty('--head-color', char ? elementColor(char.element) : '#8b7cf6');
      if (els.headAvatarFallback) {
        els.headAvatarFallback.textContent = desc.kind === 'empty' ? '·' : (desc.glyph || nameOut[0] || '·');
      }
      const src = desc.avatarId ? assetUrl(avatarPath(desc.avatarId)) : '';
      if (els.headAvatarImg) {
        if (!src) {
          els.headAvatarImg.hidden = true;
          lastHeadAvatar = '';
        } else if (src !== lastHeadAvatar) {
          els.headAvatarImg.hidden = false;
          els.headAvatarImg.src = src;
          lastHeadAvatar = src;
        }
      }
    }

    if (els.headNext) {
      const layout = state.layout || 'track';
      const countsView = OverlayView.countsFor(els.root.clientWidth || 980, layout);
      // 完整轨道默认可见 2 已完成 + 当前 + 5 后续；临近切人只看在当前可见预告范围内
      const fittedAhead = Number(els.root.dataset.miniAhead);
      const horizon = layout === 'track'
        ? Math.max(2, countsView.visible - 3)
        : layout === 'mini' && Number.isFinite(fittedAhead) && fittedAhead > 0
          ? fittedAhead
          : Math.max(1, countsView.ahead);
      const next = state.axis && info.step
        ? OverlayView.findNextSwitch(state.axis, info.phase, info.index, state.loop, horizon)
        : null;
      if (next) {
        const targetChar = safeChar(next.step.to);
        const targetNameZh = targetChar ? targetChar.name : (next.step.to || '');
        const targetName = en ? I18n.t(targetNameZh) : targetNameZh;
        const template = next.nextRound ? '下轮切{name}'
          : next.stepsAhead === 1 ? '下步切{name}' : '{n} 步后切{name}';
        els.headNext.textContent = tr(template, { name: targetName, n: next.stepsAhead });
        els.headNext.dataset.nextRound = next.nextRound ? '1' : '0';
      } else {
        els.headNext.textContent = '';
        els.headNext.dataset.nextRound = '0';
      }
    }

    if (els.panelProgressFill && state.axis) {
      const progress = OverlayView.segmentProgress(state.axis, info.phase, info.index);
      els.panelProgressFill.style.width = (progress.ratio * 100).toFixed(2) + '%';
    }
    if (en && els.headChar && els.headChar.parentElement) I18n.apply(els.headChar.parentElement);
  }

  /* ---------- 整轴装配 ---------- */

  function renderAxis(axis, options) {
    const forceRebuild = !!(options && options.forceRebuild);
    const hadAxis = !!state.axis;
    const nextAxis = normalizeAxis(axis);

    // 只切换图例 / 绑定 / 输入源（pad 元数据变化）时保留当前步、播放与滑动动画
    if (hadAxis && OverlayView.sameAxisExceptPad(state.axis, nextAxis)) {
      state.axis = nextAxis;
      els.axisName.textContent = state.axis.name || '';
      els.axisName.title = state.axis.name || '';
      const target = currentTargetIndex();
      renderWindow(target, forceRebuild);
      if (typeof OverlayPointer !== 'undefined' && OverlayPointer.refreshDisplay) OverlayPointer.refreshDisplay(target);
      if (typeof OverlayPlay !== 'undefined' && OverlayPlay.updateStatusPill) OverlayPlay.updateStatusPill();
      return;
    }

    OverlayPlay.pausePlayback();
    const changed = JSON.stringify(nextAxis) !== JSON.stringify(state.axis);
    state.axis = nextAxis;
    state.index = 0;

    const c = counts();
    if (!hadAxis || changed) {
      state.localPhase = firstPhase();
      state.localIndex = 0;
      state.runtimePhase = firstPhase();
      state.runtimeIndex = 0;
      state.runtimeTotal = 0;
      state.runtimeStep = null;
      state.countdown = 0;
      if (state.axis && typeof state.axis.loop === 'boolean') state.loop = state.axis.loop;
      if (typeof OverlayRoleMotion !== 'undefined') OverlayRoleMotion.reset();
      OverlayPlay.updateLoopButton();
    } else if (!stepsOf(state.localPhase).length) {
      state.localPhase = firstPhase();
      state.localIndex = 0;
    }

    els.axisName.textContent = state.axis.name || '';
    els.axisName.title = state.axis.name || '';

    if (state.runtimeStep && stepsOf(state.runtimePhase)[state.runtimeIndex]) {
      state.runtimeStep = Object.assign({}, state.runtimeStep, {
        hint: stepsOf(state.runtimePhase)[state.runtimeIndex].hint || ''
      });
    }

    if (!c.startup && !c.loop) {
      els.track.querySelectorAll('.step, .step-ghost, .segment-divider').forEach(el => el.remove());
      if (typeof OverlayRoleMotion !== 'undefined') OverlayRoleMotion.reset();
      els.emptyHint.style.display = 'flex';
      if (els.pointer) els.pointer.style.display = 'none';
      if (els.pointerLabel) els.pointerLabel.style.display = 'none';
      els.track.style.transform = 'translate(0, 0)';
      els.track.style.willChange = '';
      if (els.panelProgressFill) els.panelProgressFill.style.width = '0%';
      if (els.headChar) els.headChar.textContent = '';
      if (els.headAction) els.headAction.textContent = '';
      if (els.headNext) els.headNext.textContent = '';
      if (els.headAvatarImg) els.headAvatarImg.hidden = true;
      if (els.headAvatarFallback) els.headAvatarFallback.textContent = '·';
      OverlayPointer.updatePointerLabel();
      OverlayPlay.updateChrome();
      OverlayPlay.updateStatusPill();
      return;
    }

    els.emptyHint.style.display = 'none';
    if (els.pointer) els.pointer.style.display = 'block';

    // 同一帧可能紧跟运行时快照，不能留一个旧的首步回调覆盖新位置。
    const target = currentTargetIndex();
    if (changed || forceRebuild || !els.track.querySelector('.step')) renderWindow(target, forceRebuild);
    OverlayPointer.updateSpacers();
    OverlayPointer.alignTo(target, false);
    OverlayPlay.updateChrome();
    OverlayPlay.updateStatusPill();
  }

  // 中英文切换后刷新手柄键帽的可见标签 / aria-label，不重置步骤与播放
  function refreshPadLanguage() {
    if (!state.axis || !els.track) return;
    const steps = (state.axis.startupSteps || []).concat(state.axis.loopSteps || []);
    if (!steps.some(step => step && step.pad)) return;
    const target = currentTargetIndex();
    renderWindow(target, false);
    if (typeof OverlayPointer !== 'undefined' && OverlayPointer.refreshDisplay) OverlayPointer.refreshDisplay(target);
    if (typeof OverlayPlay !== 'undefined' && OverlayPlay.updateStatusPill) OverlayPlay.updateStatusPill();
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('ww:language-changed', refreshPadLanguage);
  }

  return {
    buildStep,
    renderAxis,
    ensureWindow,
    syncPreviews,
    updateHead,
    refreshPadLanguage,
    windowState: () => Object.assign({}, windowState)
  };
})();
