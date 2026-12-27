/* ============================================================
 * 时间轴事件委托
 *
 * 长轴（200 步按键谱 / 分轨窗口）每张步骤卡只创建 DOM，不再逐个绑定
 * click / dblclick / keydown / drag / drop 监听器；由时间轴容器统一处理。
 * 保持原有冒泡顺序：Shift 多选与耗时按钮拦截点击，卡片双击删除，
 * 拖拽重排与插槽落点语义不变。
 * ============================================================ */

const TimelineDelegation = (function () {
  'use strict';

  const bound = new WeakSet();

  function closest(target, selector) {
    return target && typeof target.closest === 'function' ? target.closest(selector) : null;
  }

  function ensure(container, api) {
    if (!container || !api || bound.has(container)) return;
    bound.add(container);

    container.addEventListener('click', e => {
      const dur = closest(e.target, '.step-dur');
      if (dur) {
        const step = closest(dur, '.tl-step');
        if (!step) return;
        e.stopPropagation();
        api.duration(step.dataset.segment, Number(step.dataset.index));
        return;
      }
      const step = closest(e.target, '.tl-step');
      if (!step) return;
      api.click(e, step.dataset.segment, Number(step.dataset.index));
    }, true);

    container.addEventListener('dblclick', e => {
      // 耗时徽章自身响应双击，不触发步骤删除（与原 stopPropagation 一致）
      if (closest(e.target, '.step-dur')) return;
      const step = closest(e.target, '.tl-step');
      if (!step) return;
      api.remove(step.dataset.segment, Number(step.dataset.index));
    }, true);

    container.addEventListener('keydown', e => {
      const target = e.target;
      if (!target || target.tagName !== 'DIV') return;
      const step = closest(target, '.tl-step[role="button"]');
      if (!step || target !== step) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        step.click();
      }
    }, true);

    container.addEventListener('dragstart', e => {
      const step = closest(e.target, '.tl-step');
      if (!step) return;
      api.dragStart(step, e);
    }, true);

    container.addEventListener('dragend', e => {
      const step = closest(e.target, '.tl-step');
      if (!step) return;
      api.dragEnd(step);
    }, true);

    container.addEventListener('dragover', e => {
      const slot = closest(e.target, '.tl-slot');
      if (!slot) return;
      e.preventDefault();
      slot.classList.add('highlight');
    }, true);

    container.addEventListener('dragleave', e => {
      const slot = closest(e.target, '.tl-slot');
      if (!slot) return;
      slot.classList.remove('highlight');
    }, true);

    container.addEventListener('drop', e => {
      const slot = closest(e.target, '.tl-slot');
      if (!slot) return;
      e.preventDefault();
      e.stopPropagation();
      slot.classList.remove('highlight');
      const stage = slot.closest('.tl-segment-stage');
      if (stage) stage.classList.remove('drop-target');
      api.dropSlot(e, slot.dataset.segment, Number(slot.dataset.index));
    }, true);
  }

  return { ensure };
})();
