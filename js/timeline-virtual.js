/* ============================================================
 * 鸣潮可视化排轴器 · 长轴窗口化渲染
 *
 * 扁平视图超过阈值后只渲染可视区附近的卡片, 其余用空白占位;
 * 卡片固定宽度, 通过绝对定位保持滚动宽度稳定。
 * ============================================================ */

const TimelineVirtual = (function () {
  'use strict';

  const MIN_STEPS = 80;
  const BUFFER = 8;
  const CARD_W = 112;
  const SLOT_W = 10;
  const STRIDE = CARD_W + SLOT_W;

  let container = null;
  let stages = [];
  let raf = 0;
  let paused = false;
  let observer = null;

  function renderLanes(stage, list, draw) {
    stages.push({ type: 'lanes', stage, list, draw });
  }

  function render(opts) {
    const wrapper = document.createElement('div');
    wrapper.className = 'timeline-steps virtual';
    wrapper.style.width = (opts.list.length * STRIDE + SLOT_W) + 'px';
    wrapper.style.height = '82px';
    opts.stage.appendChild(wrapper);

    const meta = Object.assign({}, opts, { wrapper });
    stages.push(meta);
  }

  function visibleRange(meta) {
    if (!container) {
      return { start: 0, end: Math.min(meta.list.length, BUFFER * 2) };
    }

    const boxRect = container.getBoundingClientRect();
    const stageRect = meta.stage.getBoundingClientRect();
    // DOM 坐标是缩放后的像素，虚拟轨道的偏移量以未缩放的 CSS 像素计。
    const scale = stageRect.width / meta.stage.offsetWidth || 1;
    const startPx = (boxRect.left - stageRect.left) / scale;
    const endPx = startPx + container.clientWidth / scale;
    if (meta.type === 'lanes') {
      const stride = stageRect.width / meta.list.length;
      return {
        start: Math.max(0, Math.floor((boxRect.left - stageRect.left) / stride) - BUFFER),
        end: Math.min(meta.list.length, Math.ceil((boxRect.right - stageRect.left) / stride) + BUFFER)
      };
    }

    // 时间视图: 卡片宽度随步骤时长变化, 用累积偏移 + 二分查找可视区
    if (meta.type === 'time') {
      const offsets = meta.offsets || [];
      const widths = meta.widths || [];
      const pad = 480;
      const from = startPx - pad;
      const to = endPx + pad;
      let lo = 0;
      let hi = offsets.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (offsets[mid] + (widths[mid] || 0) < from) lo = mid + 1;
        else hi = mid;
      }
      const start = lo;
      let end = start;
      while (end < offsets.length && offsets[end] <= to) end += 1;
      return { start, end: Math.max(end, Math.min(offsets.length, start)) };
    }

    return {
      start: Math.max(0, Math.floor(startPx / STRIDE) - BUFFER),
      end: Math.min(meta.list.length, Math.ceil(endPx / STRIDE) + BUFFER)
    };
  }

  function placeSlot(slot, left) {
    Object.assign(slot.style, {
      position: 'absolute',
      left: left + 'px',
      top: '50%',
      transform: 'translateY(-50%)',
      margin: '0'
    });
  }

  function renderTime(opts) {
    const wrapper = document.createElement('div');
    wrapper.className = 'time-track time-track-virtual';
    wrapper.style.position = 'relative';
    wrapper.style.width = opts.totalWidth + 'px';
    wrapper.style.height = (opts.height || 80) + 'px';
    opts.stage.appendChild(wrapper);

    const meta = Object.assign({}, opts, { wrapper, type: 'time' });
    stages.push(meta);
  }

  function refreshStage(meta, force) {
    if (!meta || paused) return;

    const { start, end } = visibleRange(meta);
    if (!force && meta.lastStart === start && meta.lastEnd === end) return;
    meta.lastStart = start;
    meta.lastEnd = end;
    if (meta.type === 'lanes') {
      meta.draw(start, end);
      return;
    }
    meta.wrapper.innerHTML = '';

    // 时间视图窗口: 按布局层给出的偏移绝对定位, 只渲染可视区附近的卡片
    if (meta.type === 'time') {
      for (let i = start; i < end; i += 1) {
        const card = meta.createCard(i);
        card.classList.add('time-block');
        Object.assign(card.style, {
          position: 'absolute',
          left: meta.offsets[i] + 'px',
          top: '0',
          width: meta.widths[i] + 'px',
          height: (meta.height || 80) + 'px',
          marginRight: '0',
          flexShrink: '0'
        });
        meta.wrapper.appendChild(card);
      }
      return;
    }

    for (let i = start; i < end; i += 1) {
      const slot = meta.createSlot(i);
      placeSlot(slot, i * STRIDE + (SLOT_W - 2) / 2);
      meta.wrapper.appendChild(slot);

      const card = meta.createCard(i);
      Object.assign(card.style, {
        position: 'absolute',
        left: (i * STRIDE + SLOT_W) + 'px',
        top: '6px'
      });
      meta.wrapper.appendChild(card);
    }

    if (end >= meta.list.length) {
      const tail = meta.createSlot(meta.list.length);
      placeSlot(tail, meta.list.length * STRIDE + (SLOT_W - 2) / 2);
      meta.wrapper.appendChild(tail);
    }
  }

  function refreshAll(force) {
    if (paused) return;
    stages.forEach(meta => refreshStage(meta, force));
  }

  function onScroll() {
    if (paused || raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      refreshAll();
    });
  }

  function bind(el) {
    if (container === el) return;
    if (container) container.removeEventListener('scroll', onScroll);
    container = el;
    el.addEventListener('scroll', onScroll, { passive: true });
    observer = new ResizeObserver(onScroll);
    observer.observe(el);
    refreshAll(true);
    const max = Math.max(0, el.scrollWidth - el.clientWidth);
    if (el.scrollLeft > max) { el.scrollLeft = max; refreshAll(true); }
  }

  function unbind() {
    observer?.disconnect();
    observer = null;
    if (container) container.removeEventListener('scroll', onScroll);
    container = null;
    stages = [];
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  function teardown() {
    paused = false;
    unbind();
  }

  function pause() {
    paused = true;
  }

  function resume() {
    paused = false;
    refreshAll(true);
  }

  function metaOf(stage) {
    return stages.find(meta => meta.stage === stage) || null;
  }

  // 将窗口化扁平 / 时间轴中指定段的步骤滚入视野并立即重绘附近卡片
  function reveal(segment, index) {
    if (!container) return false;
    const meta = stages.find(item => item.segment === segment && item.type !== 'lanes');
    if (!meta) return false;
    const boxRect = container.getBoundingClientRect();
    const stageRect = meta.stage.getBoundingClientRect();
    const scale = stageRect.width / meta.stage.offsetWidth || 1;
    const left = meta.type === 'time'
      ? (meta.offsets && meta.offsets[index]) || 0
      : index * STRIDE + SLOT_W;
    const width = meta.type === 'time'
      ? (meta.widths && meta.widths[index]) || 44
      : CARD_W;
    const targetLeft = container.scrollLeft + (stageRect.left - boxRect.left) + left * scale;
    const targetWidth = width * scale;
    if (targetLeft < container.scrollLeft + 12) {
      container.scrollLeft = Math.max(0, targetLeft - 12);
    } else if (targetLeft + targetWidth > container.scrollLeft + container.clientWidth - 12) {
      container.scrollLeft = Math.max(0, targetLeft + targetWidth - container.clientWidth + 12);
    }
    refreshAll(true);
    return true;
  }

  function dropIndexAt(stage, clientX) {
    const meta = metaOf(stage);
    if (!meta) return null;

    const rect = meta.wrapper.getBoundingClientRect();
    const scale = rect.width / meta.wrapper.offsetWidth || 1;
    const offset = Math.max(0, (clientX - rect.left) / scale);
    if (meta.type === 'time') {
      const offsets = meta.offsets || [];
      const widths = meta.widths || [];
      let lo = 0;
      let hi = offsets.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (offsets[mid] + (widths[mid] || 0) / 2 < offset) lo = mid + 1;
        else hi = mid;
      }
      return Math.max(0, Math.min(lo, meta.list.length));
    }
    const bucket = Math.floor(offset / STRIDE);
    const within = offset - bucket * STRIDE;
    const index = within < SLOT_W + CARD_W / 2 ? bucket : bucket + 1;
    return Math.max(0, Math.min(meta.list.length, index));
  }

  return {
    MIN_STEPS,
    render,
    renderTime,
    renderLanes,
    bind,
    teardown,
    pause,
    resume,
    refresh: refreshAll,
    metaOf,
    reveal,
    hasStages: () => stages.length > 0,
    dropIndexAt
  };
})();
