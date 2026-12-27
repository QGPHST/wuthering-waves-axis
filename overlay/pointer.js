/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗指针与滑动对齐
 *
 * 1.1.0 重构:
 *   - 固定高亮位置（随指针位置设置变化），整条技能轨道向左 / 向右滑动
 *   - 当前模块与指针中心误差保持在 1 CSS 像素内
 *   - 不同布局按窗口宽度计算可见步数，后续步骤按距离递进弱化
 *   - 循环开启时末步 → 首步通过预告副本继续向左衔接，不整轨倒滑
 * ============================================================ */

const OverlayPointer = (function () {
  'use strict';

  const { els, state, clamp } = OverlayCore;
  const SLIDE_MS = 195;
  let willChangeTimer = 0;
  let wrapTimer = 0;
  let wrapping = false;
  let lastTx = 0;
  let lastDuration = SLIDE_MS;

  function animationEnabled(animate) {
    if (!animate) return false;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    if (state.animation === false) return false;
    if (els.root && els.root.classList.contains('no-anim')) return false;
    return true;
  }

  // 正在进行的 CSS 过渡的当前位移；中断时从这里继续，不排队等旧动画
  function currentTrackX() {
    if (!els.track) return lastTx;
    try {
      const transform = getComputedStyle(els.track).transform;
      const match = /matrix\(([^)]+)\)/.exec(transform);
      if (match) {
        const parts = match[1].split(',').map(Number);
        if (parts.length === 6 && Number.isFinite(parts[4])) return parts[4];
      }
    } catch (err) { /* 使用上一次目标位移 */ }
    return lastTx;
  }

  // 轨道只在滑动动画期间提升为合成层，静止时用 2D translate
  function setTrackTransform(offset, animate, duration) {
    const ms = Number.isFinite(duration) ? Math.max(0, duration) : lastDuration;
    lastDuration = ms;
    lastTx = offset;
    clearTimeout(willChangeTimer);
    if (els.root) els.root.style.setProperty('--slide-ms', ms + 'ms');
    // 动画期间的位移由 OverlayRoleMotion 逐帧写入，和色框 / 金色共用时间基准
    const jsMotion = animate && typeof OverlayRoleMotion !== 'undefined';
    if (!jsMotion) els.track.style.transform = `translate(${offset}px, 0)`;
    if (animate) {
      els.track.style.willChange = 'transform';
      willChangeTimer = setTimeout(() => {
        els.track.style.willChange = '';
      }, ms + 60);
    } else {
      els.track.style.willChange = '';
    }
  }

  function setAnimatedClass(on) {
    els.track.classList.toggle('animated', !!on);
  }

  function stepAt(index) {
    if (wrapping && index === state.index) return els.track.querySelector('.step-ghost.arriving');
    const key = String(Number(index));
    let step = els.track.querySelector(`.step[data-gi="${key}"]`);
    if (!step && typeof OverlayRender !== 'undefined' && typeof OverlayRender.ensureWindow === 'function') {
      OverlayRender.ensureWindow(index);
      step = els.track.querySelector(`.step[data-gi="${key}"]`);
    }
    return step;
  }

  function syncDensity() {
    const width = (els.root && els.root.clientWidth) || 980;
    const layout = state.layout || 'track';
    const counts = OverlayView.countsFor(width, layout);
    if (els.root) {
      els.root.dataset.layout = layout;
      els.root.dataset.density = String(counts.visible);
      els.root.dataset.focusAhead = String(OverlayView.focusAheadCount(width));
      els.root.dataset.miniAhead = String(counts.ahead);
      els.root.dataset.miniHistory = String(counts.history || 0);
    }
    return counts;
  }

  function updateSpacers() {
    if (!els.viewport) return;
    const width = els.viewport.clientWidth || 1;
    els.spacerLeft.style.width = `${Math.round(width * state.pointerRatio)}px`;
    els.spacerRight.style.width = `${Math.round(width * (1 - state.pointerRatio))}px`;
    els.track.style.setProperty('--pad-left', els.spacerLeft.style.width);
    els.track.style.setProperty('--pad-right', els.spacerRight.style.width);
    syncDensity();
    if (typeof OverlayRoleMotion !== 'undefined') OverlayRoleMotion.refresh();
  }

  function updateCompactKey() {
    const el = els.compactKey;
    if (!el) return;
    const step = stepAt(state.index);
    if (!step || step.dataset.wrap === '1') {
      el.innerHTML = '';
      return;
    }
    const key = step.querySelector('.keycap');
    const label = key ? (key.dataset.keyLabel || key.textContent.trim()) : '';
    const glyph = key ? key.querySelector('.gp-glyph') : null;
    const icon = key ? key.querySelector('.keycap-ico') : null;
    if (glyph) {
      el.innerHTML = glyph.outerHTML +
        `<span class="keycap-text">${escAttr(label)}</span>`;
    } else if (icon) {
      el.innerHTML =
        `<img class="keycap-ico" src="${escAttr(icon.getAttribute('src') || '')}" alt="">` +
        `<span class="keycap-text">${escAttr(label)}</span>`;
    } else {
      el.textContent = label;
    }
  }

  function escAttr(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  // 重复键名标签已收进模块本身；保留隐藏节点供旧接口读取，不再显示
  function updatePointerLabel() {
    if (els.pointerLabel) els.pointerLabel.style.display = 'none';
    updateCompactKey();
  }

  function expectedStepLabel() {
    const step = stepAt(state.index);
    if (step && step.dataset.wrap === '1') return '';
    const key = step && step.querySelector('.keycap');
    return key ? (key.dataset.keyLabel || key.textContent.trim()) : '';
  }

  function isTerminalWrap() {
    const step = stepAt(state.index);
    return !!(step && step.dataset.wrap === '1');
  }

  function pulsePointer() {
    if (!els.pointer) return;
    els.pointer.classList.remove('pulse');
    void els.pointer.offsetWidth;
    els.pointer.classList.add('pulse');
    setTimeout(() => els.pointer.classList.remove('pulse'), 280);
  }

  // 完整滑轨: 相邻步骤之间的右向小三角连接 (纯装饰, 不参与布局与命中)
  function isStepNode(el) {
    return !!(el && el.matches && el.matches('.step, .step-ghost'));
  }

  function isNoteNode(el) {
    return el.dataset.type === 'note';
  }

  function linkMetrics(node) {
    const cs = getComputedStyle(node);
    const w = parseFloat(cs.getPropertyValue('--link-w')) || 6;
    const h = parseFloat(cs.getPropertyValue('--link-h')) || 8;
    const scale = (els.root.getBoundingClientRect().width || 980) / 980 || 1;
    return { w, h, scale };
  }

  function setLink(node, stateName, target) {
    const { w, h, scale } = linkMetrics(node);
    const sr = node.getBoundingClientRect();
    const tr = target.getBoundingClientRect();
    // 完整布局下卡片横向间隙居中；跨段落分界时三角落在分界条与下一步之间。
    const centerX = (sr.right + tr.left) / 2;
    const paddingLeft = sr.left + node.clientLeft * scale;
    const paddingTop = sr.top + node.clientTop * scale;
    // 纵向位于卡片竖直方向的中线（跨分界时对齐下一步卡片中线）。
    const centerY = node.classList.contains('segment-divider')
      ? tr.top + tr.height / 2
      : sr.top + sr.height / 2;
    const top = (centerY - paddingTop) / scale;
    node.dataset.link = stateName;
    node.style.setProperty('--link-left', ((centerX - paddingLeft) / scale - w / 2).toFixed(2) + 'px');
    node.style.setProperty('--link-top', top.toFixed(2) + 'px');
    node.style.setProperty('--link-w', w + 'px');
    node.style.setProperty('--link-h', h + 'px');
  }

  function clearLinks() {
    els.track.querySelectorAll('[data-link]').forEach(el => {
      delete el.dataset.link;
      el.style.removeProperty('--link-left');
      el.style.removeProperty('--link-top');
      el.style.removeProperty('--link-w');
      el.style.removeProperty('--link-h');
    });
  }

  function syncLinks() {
    if (!els.track) return;
    clearLinks();
    if ((state.layout || 'track') !== 'track') return;
    const nodes = Array.from(els.track.children)
      .filter(el => el.matches('.step, .step-ghost, .segment-divider'));
    const current = els.track.querySelector('.step.locked, .step-ghost.arriving');
    nodes.forEach((node, i) => {
      if (node.classList.contains('segment-divider')) {
        const prev = nodes[i - 1];
        const next = nodes[i + 1];
        if (!isStepNode(prev) || !isStepNode(next) || isNoteNode(prev) || isNoteNode(next)) return;
        setLink(node, prev === current ? 'next' : 'chain', next);
        return;
      }
      if (!isStepNode(node) || isNoteNode(node)) return;
      const next = nodes[i + 1];
      if (!isStepNode(next) || isNoteNode(next)) return;
      setLink(node, node === current ? 'next' : 'chain', next);
    });
  }

  // 极简: 先按宽度规划历史 / 预告，再用实际卡片宽度裁剪，绝不压缩字号
  function fitMini(targetGi) {
    // 面板整体缩放，布局宽度恒为 980；容量要按窗口实际像素宽度收敛
    const width = (els.root && els.root.clientWidth) || 980;
    const plan = OverlayView.miniPlan(width, targetGi);
    let history = plan.history;
    let ahead = plan.ahead;
    const nodes = Array.from(els.track.querySelectorAll('.step, .step-ghost'));

    const apply = () => {
      nodes.forEach(el => {
        const gi = Number(el.dataset.gi);
        if (!Number.isFinite(gi)) return;
        const delta = gi - targetGi;
        el.classList.toggle('mini-history', delta < 0 && -delta <= history);
        el.classList.toggle('mini-ahead', delta > 0 && delta <= ahead);
      });
    };

    const measure = () => {
      let historyWidth = 0;
      let aheadWidth = 0;
      let historyCount = 0;
      let aheadCount = 0;
      let currentWidth = 0;
      nodes.forEach(el => {
        if (!el.getClientRects().length) return;
        const gi = Number(el.dataset.gi);
        const box = el.getBoundingClientRect();
        if (gi < targetGi) {
          historyWidth += box.width;
          historyCount += 1;
        } else if (gi > targetGi) {
          aheadWidth += box.width;
          aheadCount += 1;
        } else {
          currentWidth = box.width;
        }
      });
      // 当前步中心固定在指针位置: 左右各占一半；间距按 8px 计
      return {
        left: historyWidth + historyCount * 8 + currentWidth / 2,
        right: currentWidth / 2 + aheadWidth + aheadCount * 8
      };
    };

    const pointer = state.pointerRatio || 0.3;
    const leftBudget = Math.max(40, width * pointer - 14);
    const rightBudget = Math.max(80, width * (1 - pointer) - 14);
    for (let i = 0; i < 12; i += 1) {
      apply();
      const used = measure();
      if (used.left <= leftBudget && used.right <= rightBudget) break;
      if (used.right > rightBudget && ahead > 1) ahead -= 1;
      else if (used.left > leftBudget && history > 0) history -= 1;
      else break;
    }
    apply();
    return { history, ahead };
  }

  // 给真实步骤与预告副本标记距离 / 布局可见类
  function applyAheadClasses(targetGi) {
    const layout = state.layout || 'track';
    const width = (els.root && els.root.clientWidth) || 980;
    const counts = OverlayView.countsFor(width, layout);
    const focusAhead = layout === 'focus' ? counts.ahead : 0;
    const miniAhead = layout === 'mini' ? counts.ahead : 0;
    const total = OverlayCore.counts().startup + OverlayCore.counts().loop;

    els.track.querySelectorAll('.step').forEach(el => {
      const gi = Number(el.dataset.gi);
      const ahead = gi - targetGi;
      el.classList.toggle('locked', ahead === 0);
      el.classList.toggle('done', ahead < 0);
      el.classList.toggle('next', ahead === 1);
    });

    const mini = layout === 'mini' ? fitMini(targetGi) : { history: 0, ahead: miniAhead };

    els.track.querySelectorAll('.step').forEach(el => {
      const gi = Number(el.dataset.gi);
      const ahead = gi - targetGi;
      el.classList.toggle('focus-ahead', focusAhead > 0 && ahead >= 1 && ahead <= focusAhead);
      el.classList.toggle('mini-ahead', layout === 'mini' && ahead >= 1 && ahead <= mini.ahead);
      el.classList.toggle('mini-history', layout === 'mini' && ahead < 0 && -ahead <= mini.history);
      if (ahead > 0) el.dataset.ahead = String(ahead);
      else delete el.dataset.ahead;
    });

    els.track.querySelectorAll('.step-ghost').forEach(el => {
      const index = Number(el.dataset.index) || 0;
      const ahead = (total - targetGi) + index;
      el.classList.remove('locked', 'done', 'mini-history');
      el.classList.toggle('next', ahead === 1);
      el.classList.toggle('focus-ahead', focusAhead > 0 && ahead >= 1 && ahead <= focusAhead);
      el.classList.toggle('mini-ahead', layout === 'mini' && ahead >= 1 && ahead <= mini.ahead);
      el.dataset.ahead = String(ahead);
    });

    if (layout === 'mini' && els.root) {
      els.root.dataset.miniAhead = String(mini.ahead);
      els.root.dataset.miniHistory = String(mini.history);
    }
    syncLinks();
  }

  function setPointerVars(step, ink) {
    if (els.viewport) {
      if (step) {
        els.viewport.style.setProperty('--current-top', `${Math.round(step.offsetTop)}px`);
        els.viewport.style.setProperty('--current-height', `${Math.round(step.offsetHeight)}px`);
        els.viewport.style.setProperty('--current-width', `${Math.round(step.offsetWidth)}px`);
        els.viewport.style.setProperty('--countdown-top', `${Math.max(2, Math.round(step.offsetTop - 8))}px`);
      }
      els.viewport.style.setProperty('--pointer-ink', ink || '#8b7cf6');
    }
    if (els.root) els.root.style.setProperty('--current-color', ink || '#8b7cf6');
  }

  function offsetFor(step) {
    const pointerX = (els.viewport.clientWidth || 1) * state.pointerRatio;
    const center = step.offsetLeft + step.offsetWidth / 2;
    return pointerX - center;
  }

  function clearWrap() {
    clearTimeout(wrapTimer);
    wrapTimer = 0;
    wrapping = false;
    els.track.querySelectorAll('.step-ghost.arriving').forEach(el => el.classList.remove('arriving'));
  }

  // 末步 → 下一轮首步：先滑到预告副本（继续向左），动画结束后无感切回真实首步
  function startWrap(ghost, targetGi) {
    clearWrap();
    wrapping = true;
    const fromPos = typeof OverlayRoleMotion !== 'undefined' ? OverlayRoleMotion.position() : lastGiOf();
    const fromTx = currentTrackX();
    const canAnim = animationEnabled(true);
    const ms = typeof OverlayRoleMotion !== 'undefined' ? OverlayRoleMotion.duration() : SLIDE_MS;
    state.index = targetGi;
    els.track.querySelectorAll('.step').forEach(el => {
      el.classList.remove('locked', 'next', 'focus-ahead', 'mini-ahead', 'mini-history');
      el.classList.add('done');
      delete el.dataset.ahead;
    });
    els.track.querySelectorAll('.step-ghost').forEach(el => el.classList.remove('arriving', 'next'));
    ghost.classList.add('arriving');
    syncLinks();
    updatePointerLabel();
    if (els.root && els.root.clientWidth) syncDensity();
    setPointerVars(ghost, ghost.dataset.glow || '#8b7cf6');
    setAnimatedClass(canAnim);
    setTrackTransform(offsetFor(ghost), canAnim, ms);
    if (typeof OverlayRoleMotion !== 'undefined') {
      OverlayRoleMotion.onAlign({
        from: fromPos,
        to: Number(ghost.dataset.gi),
        fromTx,
        toTx: offsetFor(ghost),
        animate: canAnim,
        duration: ms
      });
    }
    if (typeof OverlayRender !== 'undefined' && OverlayRender.updateHead) OverlayRender.updateHead();
    pulsePointer();
    wrapTimer = setTimeout(() => {
      wrapTimer = 0;
      wrapping = false;
      els.track.querySelectorAll('.step-ghost.arriving').forEach(el => el.classList.remove('arriving'));
      alignTo(targetGi, false);
      if (typeof OverlayPlay !== 'undefined' && OverlayPlay.updateStatusPill) OverlayPlay.updateStatusPill();
    }, ms + 15);
  }

  function lastGiOf() {
    const total = OverlayCore.counts().startup + OverlayCore.counts().loop;
    return Math.max(0, total - 1);
  }

  function alignTo(index, animate = true) {
    if (!els.track || !els.viewport) return;
    OverlayRender.syncPreviews();
    syncDensity();

    const prev = state.index;
    const startup = state.axis ? (state.axis.startupSteps || []).length : 0;
    const loopLen = state.axis ? (state.axis.loopSteps || []).length : 0;
    const total = startup + loopLen;
    if (!total) {
      clearWrap();
      state.index = 0;
      setAnimatedClass(false);
      setTrackTransform(0, false);
      if (typeof OverlayRoleMotion !== 'undefined') OverlayRoleMotion.reset();
      return;
    }

    const target = clamp(Math.round(Number(index) || 0), 0, total - 1);
    const canAnim = animationEnabled(animate);
    const loopFirst = startup;
    const lastGi = total - 1;
    // 进度和状态快照可能连续指向同一首步，保留正在滑入的预告。
    if (wrapping && target === prev && canAnim && state.layout === 'track' &&
        els.track.querySelector('.step-ghost.arriving')) return;
    const isForwardWrap = prev !== target && prev === lastGi && target === loopFirst && loopLen > 0;
    let fromPos = typeof OverlayRoleMotion !== 'undefined' ? OverlayRoleMotion.position() : prev;
    let fromTx = currentTrackX();

    if (isForwardWrap) {
      const ghost = state.loop ? els.track.querySelector('.step-ghost[data-index="0"]') : null;
      if (ghost && canAnim && state.layout === 'track') {
        startWrap(ghost, target);
        return;
      }
      // 关闭循环或关闭动画时的末步 → 首步：立即对齐，不整轨倒滑
      if (wrapping) clearWrap();
      animate = false;
    }

    const hadPendingWrap = wrapping;
    if (wrapping) clearWrap();
    state.index = target;

    const rebased = OverlayRender.ensureWindow(target);
    if (rebased && animate && state.layout === 'track') {
      // 更换渲染窗口会改变 offsetLeft。先在新坐标系复位上一格，再滑动。
      const previous = els.track.querySelector(`.step[data-gi="${prev}"]`);
      if (previous && Math.abs(target - prev) === 1) {
        setAnimatedClass(false);
        setTrackTransform(offsetFor(previous), false);
        void els.track.offsetWidth;
        fromPos = prev;
        fromTx = offsetFor(previous);
      } else {
        animate = false;
      }
    }
    const step = stepAt(target);
    if (!step) return;
    const targetGi = Number(step.dataset.gi);

    applyAheadClasses(targetGi);
    const alignedStep = els.track.querySelector(`.step[data-gi="${targetGi}"]`) || step;
    // 极简模式的历史 / 预告集合随当前步变化，色条几何必须同步更新
    if (state.layout === 'mini' && typeof OverlayRoleMotion !== 'undefined') OverlayRoleMotion.refresh();
    const targetAnimate = hadPendingWrap ? false : animationEnabled(animate) && canAnim;
    const ms = typeof OverlayRoleMotion !== 'undefined' ? OverlayRoleMotion.duration() : SLIDE_MS;
    const offset = offsetFor(alignedStep);

    setPointerVars(alignedStep, alignedStep.dataset.glow || '#8b7cf6');
    setAnimatedClass(targetAnimate);
    setTrackTransform(offset, targetAnimate, ms);
    if (typeof OverlayRoleMotion !== 'undefined') {
      OverlayRoleMotion.onAlign({
        from: fromPos,
        to: targetGi,
        fromTx,
        toTx: offset,
        animate: targetAnimate,
        duration: ms
      });
    }

    updatePointerLabel();
    if (typeof OverlayRender !== 'undefined' && OverlayRender.updateHead) OverlayRender.updateHead();
    if (targetAnimate) pulsePointer();
  }

  // 仅手柄键帽 / 图例 / 语言刷新时重算卡片与连接，不打断正在进行的滑动
  function refreshDisplay(index) {
    if (!els.track || !els.viewport) return;
    syncDensity();
    const total = OverlayCore.counts().startup + OverlayCore.counts().loop;
    if (!total) return;
    const target = clamp(Math.round(Number(index) || 0), 0, total - 1);
    const step = stepAt(target);
    if (!step) return;
    if (wrapping) {
      updatePointerLabel();
      if (typeof OverlayRoleMotion !== 'undefined') OverlayRoleMotion.refresh();
      return;
    }
    const targetGi = Number(step.dataset.gi);
    state.index = target;
    applyAheadClasses(targetGi);
    setPointerVars(step, step.dataset.glow || '#8b7cf6');
    // 图例 / 语言 / pad 刷新只换键帽，不重新计时滑动，也不改当前视觉位置
    const animated = els.track.classList.contains('animated') &&
      (typeof OverlayRoleMotion === 'undefined' || !OverlayRoleMotion.stats().animating);
    setAnimatedClass(animated);
    if (!animated) setTrackTransform(offsetFor(step), false);
    if (typeof OverlayRoleMotion !== 'undefined') {
      OverlayRoleMotion.refresh();
      if (!animated) OverlayRoleMotion.paintStatic(OverlayRoleMotion.position(), lastTx);
    }
    updatePointerLabel();
    if (typeof OverlayRender !== 'undefined' && OverlayRender.updateHead) OverlayRender.updateHead();
  }

  return {
    updateSpacers,
    updatePointerLabel,
    expectedStepLabel,
    isTerminalWrap,
    pulsePointer,
    alignTo,
    syncDensity,
    refreshDisplay
  };
})();
