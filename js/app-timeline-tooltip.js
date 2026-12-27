/* ============================================================
 * 鸣潮可视化排轴器 · 时间轴步骤主题化悬停提示
 *
 * 替换时间轴卡片上的原生 title 提示（浏览器原生提示无法随主题着色），
 * 使用与当前界面一致的面板底色 / 边框 / 高亮色 / 圆角 / 阴影。
 * 通过 [data-tip] 读取文案，aria-label 保留无障碍说明。
 * ============================================================ */

const AppTimelineTooltip = (function () {
  'use strict';

  const SHOW_DELAY = 110;
  const HIDE_DELAY = 50;

  let tip = null;
  let active = null;
  let pending = null;
  let showTimer = null;
  let hideTimer = null;
  const pointer = { x: 0, y: 0 };

  function clearPending() {
    clearTimeout(showTimer);
    showTimer = null;
    pending = null;
  }

  function clearTimers() {
    clearPending();
    clearTimeout(hideTimer);
    hideTimer = null;
  }

  function tipTarget(target, container) {
    if (!target || !target.closest) return null;
    const el = target.closest('[data-tip]');
    if (!el || (container && !container.contains(el))) return null;
    return el;
  }

  function place(x, y) {
    if (!tip) return;
    const pad = 14;
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    let left = x + pad;
    let top = y + pad;
    if (left + w > window.innerWidth - 8) left = x - w - pad;
    if (top + h > window.innerHeight - 8) top = y - h - pad;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    top = Math.max(8, Math.min(top, window.innerHeight - h - 8));
    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
  }

  function show(el, x, y) {
    if (!tip || !el) return;
    const text = el.dataset.tip || '';
    if (!text.trim()) return;
    pending = null;
    active = el;
    tip.textContent = text;
    tip.classList.add('on');
    tip.setAttribute('aria-hidden', 'false');
    place(x, y);
  }

  function hide() {
    clearTimers();
    active = null;
    if (!tip) return;
    tip.classList.remove('on');
    tip.setAttribute('aria-hidden', 'true');
  }

  function bind(container, tipEl) {
    if (!container || container.__timelineTooltipBound) return;
    tip = tipEl || document.getElementById('timeline-tooltip');
    if (!tip) return;
    container.__timelineTooltipBound = true;

    container.addEventListener('mouseover', (e) => {
      const el = tipTarget(e.target, container);
      if (!el) {
        // 指针进入无提示区域（摘要栏 / 刻度 / 空白）时，取消等待并收起不再对应的提示
        if (pending) clearPending();
        if (active) hide();
        return;
      }
      if (el === active) {
        clearTimers();
        return;
      }
      if (el === pending) return;
      clearTimers();
      if (active) hide();
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pending = el;
      showTimer = setTimeout(() => {
        showTimer = null;
        const target = pending;
        pending = null;
        if (!target || !target.isConnected || !container.contains(target)) return;
        show(target, pointer.x, pointer.y);
      }, SHOW_DELAY);
    });

    container.addEventListener('mousemove', (e) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      if (!active) return;
      // 已显示的提示必须仍对应指针下的目标；移出卡片或卡片被重建后立即收起，避免提示跟随鼠标残留
      if (!active.isConnected || !container.contains(active) ||
          tipTarget(e.target, container) !== active) {
        hide();
        return;
      }
      place(pointer.x, pointer.y);
    });

    container.addEventListener('mouseout', (e) => {
      const el = tipTarget(e.target, container);
      if (!el) return;
      const to = e.relatedTarget;
      if (to && el.contains(to)) return;
      // 延迟显示期间离开卡片时必须取消等待，否则鼠标移到别处后提示才弹出并残留
      if (el === pending) clearPending();
      if (el === active) {
        clearTimeout(hideTimer);
        hideTimer = setTimeout(hide, HIDE_DELAY);
      }
    });

    container.addEventListener('mouseleave', () => {
      if (pending) clearPending();
      if (active) hide();
    });

    container.addEventListener('focusin', (e) => {
      const el = tipTarget(e.target, container);
      if (!el) return;
      clearTimers();
      const rect = el.getBoundingClientRect();
      show(el, Math.min(rect.left + rect.width / 2, window.innerWidth - 24), rect.bottom - 4);
    });
    container.addEventListener('focusout', (e) => {
      const el = tipTarget(e.target, container);
      if (!el) return;
      const to = e.relatedTarget;
      if (to && el.contains(to)) return;
      if (el === pending) clearPending();
      if (el === active) hide();
    });

    container.addEventListener('scroll', hide, true);
    container.addEventListener('dragstart', hide, true);
    window.addEventListener('resize', hide);
    window.addEventListener('blur', hide);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
    // 悬停期间时间轴重绘可能替换卡片节点：节点脱离文档时立即收起，避免提示粘在鼠标上
    if (typeof MutationObserver === 'function') {
      const observer = new MutationObserver(() => {
        if (pending && (!pending.isConnected || !container.contains(pending))) clearPending();
        if (active && (!active.isConnected || !container.contains(active))) hide();
      });
      observer.observe(container, { childList: true, subtree: true });
    }
  }

  return {
    bind,
    hide,
    isOpen: () => !!active
  };
})();
