/* ============================================================
 * 鸣潮可视化排轴器 · 轴编辑面板工具层
 *
 * 从 js/app-axis-editor.js 拆出（1.1.1 结构收尾）:
 *   多选批量操作条 / 步骤右键菜单（耗时 / 批注 / 删除）/
 *   时间轴缩放与平移
 *
 * 面板本体只负责布局与渲染，本模块通过 init(ctx) 注入依赖。
 * ============================================================ */

const AppAxisEditorTools = (function () {
  'use strict';

  let ctx = null;

  // 右键菜单
  let stepMenu = null;
  let menuCtx = null;

  // 缩放 / 平移
  let zoom = 1;
  const ZOOM_MIN = 0.5;
  const ZOOM_MAX = 1.8;
  let pan = null;

  function init(bridge) {
    ctx = bridge;
  }

  /* ---------- 多选批量操作 ---------- */

  function renderSelectionBar(selection) {
    const bar = ctx.els.aeSelectionBar;
    if (!bar) return;
    const refs = selection || Timeline.getSelection();
    bar.classList.toggle('on', refs.length > 0);
    if (ctx.els.aeSelCount) ctx.els.aeSelCount.textContent = `已选 ${refs.length} 步`;
  }

  // 批量操作目标段: 当前编辑段的另一段
  function otherSegment() {
    return Timeline.getActive() === 'loop' ? 'startup' : 'loop';
  }

  function bindSelectionBar() {
    const els = ctx.els;
    if (!els.aeSelectionBar) return;

    document.addEventListener('ww:selection-changed', (e) => {
      renderSelectionBar(e.detail ? e.detail.selection : null);
    });

    els.aeSelDelete.addEventListener('click', () => {
      const removed = Timeline.removeSelected();
      if (removed) ctx.toast(`已删除所选 ${removed} 步（Ctrl+Z 可撤销）`);
    });

    els.aeSelCopy.addEventListener('click', () => {
      const target = otherSegment();
      const count = Timeline.copySelected(target);
      if (count) {
        ctx.toast(`已复制 ${count} 步到${Timeline.SEGMENT_LABEL[target]}`);
        ctx.scrollTimelineEnd();
      } else {
        ctx.toast(typeof I18n !== 'undefined'
          ? I18n.t('目标段已满或没有选中步骤（每段最多 {n} 步）', { n: Timeline.MAX_STEPS })
          : `目标段已满或没有选中步骤（每段最多 ${Timeline.MAX_STEPS} 步）`);
      }
    });

    els.aeSelMove.addEventListener('click', () => {
      const target = otherSegment();
      const count = Timeline.moveSelected(target);
      if (count) {
        ctx.toast(`已移动 ${count} 步到${Timeline.SEGMENT_LABEL[target]}`);
        ctx.scrollTimelineEnd();
      } else {
        ctx.toast(typeof I18n !== 'undefined'
          ? I18n.t('目标段已满或没有选中步骤（每段最多 {n} 步）', { n: Timeline.MAX_STEPS })
          : `目标段已满或没有选中步骤（每段最多 ${Timeline.MAX_STEPS} 步）`);
      }
    });

    // 从所选步骤起，拆分为「启动轴 + 循环轴」两段
    if (els.aeSelSplit) {
      els.aeSelSplit.addEventListener('click', () => {
        const refs = Timeline.getSelection();
        if (refs.length !== 1) {
          ctx.toast('请只选中启动轴的一个步骤再拆分');
          return;
        }
        const ref = refs[0];
        if (ref.segment !== 'startup') {
          ctx.toast('只有启动轴可以拆分到循环轴');
          return;
        }
        const result = Timeline.splitStartupAt(ref.index);
        if (!result.ok) {
          ctx.toast('该位置无法拆分');
          return;
        }
        ctx.toast(`已从所选步骤拆到循环轴（${result.moved} 步，Ctrl+Z 可撤销）`);
        ctx.scrollTimelineEnd();
      });
    }

    els.aeSelClear.addEventListener('click', () => Timeline.clearSelection());
  }

  /* ---------- 步骤右键菜单（批注 / 删除） ---------- */

  function ensureStepMenu() {
    if (stepMenu) return stepMenu;
    stepMenu = document.createElement('div');
    stepMenu.className = 'ae-step-menu';
    stepMenu.innerHTML = `
      <button type="button" data-act="split"><span class="ui-ico" data-ui="grid"></span>从该步拆分</button>
      <button type="button" data-act="duration"><span class="ui-ico" data-ui="timer"></span>耗时</button>
      <button type="button" data-act="hint"><span class="ui-ico" data-ui="edit"></span>批注</button>
      <button type="button" data-act="delete" class="danger"><span class="ui-ico" data-ui="trash"></span>删除步骤</button>
    `;
    stepMenu.addEventListener('click', onStepMenuClick);
    document.body.appendChild(stepMenu);
    return stepMenu;
  }

  function hideStepMenu() {
    if (!stepMenu) return;
    stepMenu.classList.remove('on');
    menuCtx = null;
  }

  function isMenuOpen() {
    return !!(stepMenu && stepMenu.classList.contains('on'));
  }

  function showStepMenu(x, y) {
    ensureStepMenu();
    stepMenu.classList.add('on');
    const w = stepMenu.offsetWidth || 150;
    const h = stepMenu.offsetHeight || 116;
    stepMenu.style.left = Math.min(x, window.innerWidth - w - 8) + 'px';
    stepMenu.style.top = Math.min(y, window.innerHeight - h - 8) + 'px';
  }

  function onStepMenuClick(e) {
    const btn = e.target.closest('button[data-act]');
    if (!btn || !menuCtx) return;
    const { segment, index } = menuCtx;
    const act = btn.dataset.act;
    hideStepMenu();

    // 耗时不需要切换编辑段，直接改对应段
    if (act === 'duration') {
      editDuration(segment, index);
      return;
    }

    if (Timeline.getActive() !== segment) Timeline.setActive(segment);

    if (act === 'split') {
      if (segment !== 'startup') {
        ctx.toast('只有启动轴可以拆分到循环轴');
        return;
      }
      const result = Timeline.splitStartupAt(index);
      if (!result.ok) {
        ctx.toast('该位置无法拆分');
        return;
      }
      ctx.toast(`已从该步拆到循环轴（${result.moved} 步，Ctrl+Z 可撤销）`);
      ctx.scrollTimelineEnd();
      return;
    }

    if (act === 'delete') {
      Timeline.removeStep(index);
      ctx.toast('已删除该步骤');
      return;
    }

    const steps = Timeline.getSteps();
    const step = steps[index];
    if (!step) return;
    ctx.promptDialog('本步批注（会显示在悬浮窗等待提示里，留空 = 清除）', step.hint || '', {
      title: '步骤批注',
      placeholder: '如：等 E 冷却 / 先叠 3 层'
    }).then(text => {
      if (text === null) return;
      const list = segment === 'startup' ? Timeline.getStartupSteps() : Timeline.getLoopSteps();
      const at = list.indexOf(step);
      if (at < 0) {
        ctx.toast('步骤已变化，请重新操作');
        return;
      }
      const target = list[at];
      const hint = text.trim();
      if (hint) target.hint = hint;
      else delete target.hint;
      Timeline.setSegmentSteps(segment, list);
      ctx.toast(hint ? '批注已保存' : '已清除本步批注');
    });
  }

  /* ---------- 步骤耗时 ---------- */

  async function editDuration(segment, index) {
    const list = segment === 'startup' ? Timeline.getStartupSteps() : Timeline.getLoopSteps();
    const step = list[index];
    if (!step) return;

    const normalized = AxisFile.normalizeStep(step, ctx.getTeam());
    const current = normalized ? normalized.duration : 0.5;
    const text = await ctx.promptDialog(
      '本步耗时（秒，0.1 – 60）。安全计时模式按这个时间自动推进，总时长也会同步更新。',
      current.toFixed(1),
      { title: '步骤耗时', placeholder: '例如 0.5' }
    );
    if (text === null) return;

    const value = Number(String(text).trim().replace(/s$/i, ''));
    if (!Number.isFinite(value) || value < 0.1 || value > 60) {
      ctx.toast('耗时需要填 0.1 – 60 之间的数字（秒）');
      return;
    }

    const rounded = Math.round(value * 10) / 10;
    const latest = segment === 'startup' ? Timeline.getStartupSteps() : Timeline.getLoopSteps();
    const at = latest.indexOf(step);
    if (at < 0) {
      ctx.toast('步骤已变化，请重新操作');
      return;
    }
    const target = latest[at];
    latest[at] = Object.assign({}, target, { duration: rounded });
    Timeline.setSegmentSteps(segment, latest);
    ctx.toast(`本步耗时已设为 ${rounded.toFixed(1)}s`);
  }

  /* ---------- 时间轴缩放 / 平移 ---------- */

  function applyZoom() {
    if (ctx.els.aeZoom) ctx.els.aeZoom.style.zoom = zoom;
  }

  function onWheelZoom(e) {
    if (!ctx.isOpen()) return;
    e.preventDefault();
    const el = ctx.els.aeTimeline;
    const rect = el.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const ratio = (el.scrollLeft + mx) / Math.max(1, el.scrollWidth);

    // Ctrl+滚轮 = 调整时间轴比例（px/s），普通滚轮 = 缩放整个面板
    if (e.ctrlKey || e.metaKey) {
      const before = Timeline.getPxPerSec();
      const next = Timeline.setPxPerSec(before + (e.deltaY > 0 ? -4 : 4));
      if (next === before) return;
      ctx.refreshTimeline();
      requestAnimationFrame(() => {
        el.scrollLeft = ratio * el.scrollWidth - mx;
      });
      return;
    }

    const factor = e.deltaY > 0 ? 0.92 : 1.08;
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(zoom * factor * 100) / 100));
    if (next === zoom) return;
    zoom = next;
    applyZoom();
    requestAnimationFrame(() => {
      el.scrollLeft = ratio * el.scrollWidth - mx;
    });
  }

  function onPanDown(e) {
    if (!ctx.isOpen() || e.button !== 0) return;
    if (e.target.closest('.tl-step, .tl-slot, button, input, a')) return;
    pan = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      left: ctx.els.aeTimeline.scrollLeft,
      top: ctx.els.aeTimeline.scrollTop
    };
    ctx.els.aeTimeline.classList.add('panning');
    try { ctx.els.aeTimeline.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件没有真实指针 */ }
  }

  function onPanMove(e) {
    if (!pan || e.pointerId !== pan.pointerId) return;
    ctx.els.aeTimeline.scrollLeft = pan.left - (e.clientX - pan.x);
    ctx.els.aeTimeline.scrollTop = pan.top - (e.clientY - pan.y);
  }

  function onPanUp(e) {
    if (!pan) return;
    ctx.els.aeTimeline.classList.remove('panning');
    if (ctx.els.aeTimeline.hasPointerCapture(e.pointerId)) {
      ctx.els.aeTimeline.releasePointerCapture(e.pointerId);
    }
    pan = null;
  }

  function bindTimelineTools() {
    const el = ctx.els.aeTimeline;
    el.addEventListener('wheel', onWheelZoom, { passive: false });
    el.addEventListener('pointerdown', onPanDown);
    el.addEventListener('pointermove', onPanMove);
    el.addEventListener('pointerup', onPanUp);
    el.addEventListener('pointercancel', onPanUp);

    el.addEventListener('contextmenu', (e) => {
      const stepEl = e.target.closest('.tl-step');
      if (!stepEl) return;
      e.preventDefault();
      menuCtx = {
        segment: stepEl.dataset.segment,
        index: Number(stepEl.dataset.index)
      };
      showStepMenu(e.clientX, e.clientY);
    });
    el.addEventListener('scroll', hideStepMenu, { passive: true });

    document.addEventListener('mousedown', (e) => {
      if (stepMenu && stepMenu.classList.contains('on') && !stepMenu.contains(e.target)) hideStepMenu();
    }, true);
  }

  return {
    init,
    renderSelectionBar,
    bindSelectionBar,
    hideStepMenu,
    isMenuOpen,
    editDuration,
    applyZoom,
    bindTimelineTools
  };
})();
