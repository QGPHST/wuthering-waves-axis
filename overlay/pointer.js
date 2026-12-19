/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗指针与对齐
 *
 * 从 overlay.js 拆出（1.1.1 结构收敛）:
 *   双三角指针定位 / 指针键帽标签 / 对齐当前步骤 / 按错抖动
 *
 * 对齐方式是「移动轨道」而不是移动指针: 指针固定在工作区比例位置，
 * 步骤卡片中心对齐到指针中心，因此缩放窗口后仍然准确。
 * ============================================================ */

const OverlayPointer = (function () {
  'use strict';

  const { els, state, clamp, isLightColor } = OverlayCore;
  let willChangeTimer = 0;

  // 轨道只在滑动动画期间提升为合成层, 静止时用 2D translate, 避免整条长轨道常驻 GPU 层
  function setTrackTransform(offset, animate) {
    clearTimeout(willChangeTimer);
    els.track.style.transform = `translate(${offset}px, 0)`;
    if (animate) {
      els.track.style.willChange = 'transform';
      willChangeTimer = setTimeout(() => {
        els.track.style.willChange = '';
      }, 280);
    } else {
      els.track.style.willChange = '';
    }
  }

  // 按逻辑步骤下标取卡片; 长轴窗口外先重建窗口
  function stepAt(index) {
    const key = String(Number(index));
    let step = els.track.querySelector(`.step[data-gi="${key}"]`);
    if (!step && typeof OverlayRender !== 'undefined' && typeof OverlayRender.ensureWindow === 'function') {
      OverlayRender.ensureWindow(index);
      step = els.track.querySelector(`.step[data-gi="${key}"]`);
    }
    return step;
  }

  function updateSpacers() {
    const width = els.viewport.clientWidth || 1;
    els.spacerLeft.style.width = `${Math.round(width * state.pointerRatio)}px`;
    els.spacerRight.style.width = `${Math.round(width * (1 - state.pointerRatio))}px`;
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
    const icon = key ? key.querySelector('.keycap-ico') : null;
    if (icon) {
      el.innerHTML =
        `<img class="keycap-ico" src="${esc(icon.getAttribute('src') || '')}" alt="">` +
        `<span class="keycap-text">${esc(key.textContent.trim())}</span>`;
    } else {
      el.textContent = key ? key.textContent.trim() : '';
    }
  }

  function updatePointerLabel() {
    const step = stepAt(state.index);
    if (!step) {
      els.pointerLabel.style.display = 'none';
      updateCompactKey();
      return;
    }
    const key = step.querySelector('.keycap');
    // 循环末步注释: 不需要按键, 不显示键帽标签
    if (step.dataset.wrap === '1') {
      els.pointerLabel.style.display = 'none';
      updateCompactKey();
      return;
    }
    const icon = key ? key.querySelector('.keycap-ico') : null;
    if (icon) {
      // 与卡片键帽一致: 图标 + 隐藏文字（保留 textContent 以供读屏与断言）
      els.pointerLabel.innerHTML =
        `<img class="keycap-ico" src="${esc(icon.getAttribute('src') || '')}" alt="">` +
        `<span class="keycap-text">${esc(key.textContent.trim())}</span>`;
    } else {
      els.pointerLabel.textContent = key ? key.textContent : '—';
    }
    els.pointerLabel.style.display = 'flex';
    updateCompactKey();
  }

  function expectedStepLabel() {
    const step = stepAt(state.index);
    if (step && step.dataset.wrap === '1') return '';
    const key = step && step.querySelector('.keycap');
    return key ? key.textContent.trim() : '';
  }

  // 当前是否停在循环末步注释（展示完会自动回到第 1 步）
  function isTerminalWrap() {
    const step = stepAt(state.index);
    return !!(step && step.dataset.wrap === '1');
  }

  function pulsePointer() {
    els.pointer.classList.remove('pulse');
    void els.pointer.offsetWidth;
    els.pointer.classList.add('pulse');
    setTimeout(() => els.pointer.classList.remove('pulse'), 280);
  }

  function alignTo(index, animate = true) {
    const fallbackSteps = Array.from(els.track.querySelectorAll('.step'));
    const total = state.axis
      ? (state.axis.startupSteps.length + state.axis.loopSteps.length)
      : fallbackSteps.length;
    if (!total) {
      state.index = 0;
      setTrackTransform(0, false);
      return;
    }

    const target = clamp(index, 0, total - 1);
    state.index = target;
    const step = stepAt(target);
    if (!step) return;
    const targetGi = Number(step.dataset.gi);

    // 指针上下短条 / 方向箭头 / 键帽标签整体跟随当前卡片,
    // 避免锁定后顶栏收起、视口变高时装饰件仍停在窗口顶端而与卡片脱节。
    const cardTop = step.offsetTop;
    const cardBottom = cardTop + step.offsetHeight;
    const viewportHeight = els.viewport.clientHeight || 0;
    const labelHeight = els.pointerLabel.offsetHeight || 24;
    const labelTop = Math.max(0, Math.round(cardTop - labelHeight - 6));
    const topRow = Math.max(0, Math.round(cardTop - 10));
    const bottomRow = Math.max(0, Math.min(
      Math.max(0, viewportHeight - 3),
      Math.round(cardBottom + 8)
    ));
    const arrowTop = Math.max(0, Math.round(cardTop - 6));
    const arrowBottom = Math.max(0, Math.min(
      Math.max(0, viewportHeight - 6),
      Math.round(cardBottom + 2)
    ));
    els.viewport.style.setProperty('--pointer-label-top', `${labelTop}px`);
    els.viewport.style.setProperty('--pointer-top-row', `${topRow}px`);
    els.viewport.style.setProperty('--pointer-arrow-top', `${arrowTop}px`);
    els.viewport.style.setProperty('--pointer-bottom-row', `${bottomRow}px`);
    els.viewport.style.setProperty('--pointer-arrow-bottom', `${arrowBottom}px`);
    els.viewport.style.setProperty('--countdown-top', `${labelTop + 6}px`);

    const pointerX = els.viewport.clientWidth * state.pointerRatio;
    // 整体缩放由 .overlay-panel 的 transform 统一处理, 这里只做布局坐标位移
    const stepCenter = step.offsetLeft + step.offsetWidth / 2;
    const offset = pointerX - stepCenter;

    els.track.classList.toggle('animated', !!animate);
    setTrackTransform(offset, animate);

    Array.from(els.track.querySelectorAll('.step')).forEach(el => {
      const gi = Number(el.dataset.gi);
      el.classList.toggle('locked', gi === targetGi);
      el.classList.toggle('done', gi < targetGi);
      el.classList.toggle('next', gi === targetGi + 1);
    });

    updatePointerLabel();
    // 指针 / 键帽标签跟随当前卡片属性色（声骸技能为白）
    const glow = step.dataset.glow || '#8b7cf6';
    els.viewport.style.setProperty('--pointer-ink', glow);
    els.pointerLabel.style.setProperty('--pointer-label-ink', isLightColor(glow) ? '#0d0f1a' : '#ffffff');
    if (animate) pulsePointer();
  }

  return {
    updateSpacers,
    updatePointerLabel,
    expectedStepLabel,
    isTerminalWrap,
    pulsePointer,
    alignTo
  };
})();
