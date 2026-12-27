/* 分轨等距显示。拖动只预览刻度，松开后走已有的时长编辑与撤销路径。 */
const TimelineLaneTiming = (function () {
  'use strict';

  const bound = new WeakSet();
  const pixelsPerTick = 8;
  let active = null;

  function bind(container) {
    if (bound.has(container)) return;
    bound.add(container);
    container.addEventListener('pointerdown', begin);
  }

  function cancel(container) {
    if (active?.container === container) active.stop();
  }

  function begin(event) {
    const container = event.currentTarget;
    const card = event.target.closest('.lane-step');
    if (!card || active || event.button !== 0 || !event.isPrimary ||
        event.altKey || event.shiftKey || event.ctrlKey || event.metaKey ||
        card.closest('.pr-playing, [inert]')) return;
    const index = Number(card.dataset.index);
    const segment = card.dataset.segment;
    const id = event.pointerId;
    const origin = event.clientX;
    const controller = new AbortController();
    const { signal } = controller;
    const column = card.closest('.lane-column');
    const draggable = card.draggable;
    // 按下前已完成的程序化滚动（如选中定位 reveal）可能在下一帧才派发 scroll 事件；
    // 只有滚动位置相对按下时确实变化才取消拖动，避免误杀刚按下的拖动。
    const originScroll = { left: container.scrollLeft, top: container.scrollTop };
    // 原生 DnD 会发 pointercancel。仅在本次普通按下时让位，Alt 拖动继续走原有重排。
    card.draggable = false;
    let preview = null;
    let previousTicks = null;
    active = { container, stop };

    function startPreview() {
      const { columns } = Timeline.getLanes(segment);
      const times = [];
      for (const el of container.querySelectorAll('.lane-time')) {
        const i = Number(el.parentElement.dataset.index);
        if (i >= index) times.push({ el, start: columns[i].start, text: el.textContent });
      }
      const badge = document.createElement('span');
      badge.className = 'lane-shift';
      if (card.getBoundingClientRect().top - column.getBoundingClientRect().top < 29) {
        badge.classList.add('below');
      }
      const summary = container.querySelector('.tl-summary');
      const interval = summary.querySelector('.lane-current');
      const original = { hidden: interval.hidden, text: interval.textContent };
      card.append(badge);
      column.classList.add('timing');
      container.classList.add('adjusting-time');
      // 将拖动后的 click 留在容器，避免误选或双击删除。普通单击仍落在原卡片。
      container.setPointerCapture(id);
      preview = { columns, times, badge, interval, original };
    }

    function move(e) {
      if (e.pointerId !== id || !index || (e.type === 'pointermove' && !(e.buttons & 1))) return;
      const dx = e.clientX - origin;
      const ticks = Math.sign(dx) * Math.round(Math.abs(dx) / pixelsPerTick);
      if (ticks === previousTicks || (!preview && !ticks)) return;
      if (!preview) startPreview();
      previousTicks = ticks;
      const { delta, duration } = TimelineLanes.shiftStart(preview.columns, index, ticks);
      preview.duration = duration;
      for (const { el, start } of preview.times) el.textContent = (start + delta).toFixed(1);
      const step = preview.columns[index];
      const start = step.start + delta;
      preview.badge.textContent = start.toFixed(1) + 's  ' + (delta > 0 ? '+' : '') + delta.toFixed(1) + 's';
      preview.interval.hidden = false;
      preview.interval.textContent = start.toFixed(1) + 's  →  ' + (start + step.duration).toFixed(1) + 's';
      TimelineSummary.updateTarget(container, AppAxisEditor.getTargetLength(), delta, segment);
      column.style.setProperty('--shift-x', Math.max(-14, Math.min(14, delta * pixelsPerTick * 10)) + 'px');
    }

    function stop() {
      controller.abort();
      active = null;
      card.draggable = draggable;
      if (!preview) return;
      for (const { el, text } of preview.times) el.textContent = text;
      preview.interval.hidden = preview.original.hidden;
      preview.interval.textContent = preview.original.text;
      TimelineSummary.updateTarget(container, AppAxisEditor.getTargetLength());
      preview.badge.remove();
      column.classList.remove('timing');
      column.style.removeProperty('--shift-x');
      container.classList.remove('adjusting-time');
      if (container.hasPointerCapture(id)) container.releasePointerCapture(id);
    }

    window.addEventListener('pointermove', move, { signal, capture: true });
    window.addEventListener('pointerup', e => {
      if (e.pointerId !== id) return;
      if (preview) move(e);
      stop();
      if (!preview || !card.isConnected || card.closest('.pr-playing, [inert]') ||
          preview.duration === preview.columns[index - 1].duration) return;
      Timeline.setCursor(segment, index);
      Timeline.setStepDuration(segment, index - 1, preview.duration);
    }, { signal, capture: true });
    window.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      stop();
    }, { signal, capture: true });
    window.addEventListener('blur', stop, { signal });
    window.addEventListener('pointercancel', e => {
      if (e.pointerId === id) stop();
    }, { signal, capture: true });
    container.addEventListener('lostpointercapture', e => {
      if (e.target === container && e.pointerId === id) stop();
    }, { signal });
    container.addEventListener('scroll', () => {
      if (container.scrollLeft === originScroll.left && container.scrollTop === originScroll.top) return;
      stop();
    }, { signal });
  }

  return { bind, cancel };
})();
