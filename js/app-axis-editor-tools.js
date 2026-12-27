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

  function t(key, params) {
    return typeof I18n !== 'undefined' ? I18n.t(key, params) : key;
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

  function splitAt(index) {
    const result = Timeline.splitStartupAt(index);
    if (!result.ok) {
      ctx.toast(result.overflow
        ? I18n.t('拆分后循环轴将超过 {max} 步上限，请先减少 {n} 步', {
          max: Timeline.MAX_STEPS, n: result.overflow
        })
        : '该位置无法拆分');
      return;
    }
    ctx.toast(`已从该步拆到循环轴（${result.moved} 步，Ctrl+Z 可撤销）`);
    ctx.scrollTimelineEnd();
  }

  // 批量操作失败提示：容量不足时说明剩余空间与实际所需，整批未改动
  function rejectBatch(target, needed) {
    const list = target === 'startup' ? Timeline.getStartupSteps() : Timeline.getLoopSteps();
    const free = Math.max(0, Timeline.MAX_STEPS - list.length);
    if (needed > 0 && needed > free) {
      ctx.toast(I18n.t('目标{segment}仅剩 {free} 步，所选需要 {needed} 步，已整批取消（每段最多 {max} 步）', {
        segment: Timeline.SEGMENT_LABEL[target], free, needed, max: Timeline.MAX_STEPS
      }));
      return;
    }
    ctx.toast(I18n.t('目标段已满或没有选中步骤（每段最多 {n} 步）', { n: Timeline.MAX_STEPS }));
  }

  // 批注同时写入顶层与 v4 params（params 优先于顶层字段）
  function writeHint(target, hint) {
    if (hint) target.hint = hint;
    else delete target.hint;
    if (!target.params || typeof target.params !== 'object') return;
    if (hint) target.params.hint = hint;
    else delete target.params.hint;
  }

  /* ---------- 批量选区右键操作（委托 step-batch-menu.js） ---------- */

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
      const refs = Timeline.getSelection();
      const count = Timeline.copySelected(target);
      if (count) {
        ctx.toast(`已复制 ${count} 步到${Timeline.SEGMENT_LABEL[target]}`);
        ctx.scrollTimelineEnd();
      } else {
        rejectBatch(target, refs.length);
      }
    });

    els.aeSelMove.addEventListener('click', () => {
      const target = otherSegment();
      const refs = Timeline.getSelection();
      const count = Timeline.moveSelected(target);
      if (count) {
        ctx.toast(`已移动 ${count} 步到${Timeline.SEGMENT_LABEL[target]}`);
        ctx.scrollTimelineEnd();
      } else {
        rejectBatch(target, refs.filter(ref => ref.segment !== target).length);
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
        splitAt(ref.index);
      });
    }

    els.aeSelClear.addEventListener('click', () => Timeline.clearSelection());
  }

  /* ---------- 步骤右键菜单（更换图标 / 拆分 / 耗时 / 批注 / 删除） ---------- */

  function stepMenuHtml(hasVariant) {
    const variant = hasVariant
      ? `<button type="button" data-act="variant" role="menuitem" aria-haspopup="menu" aria-expanded="false" aria-controls="step-variant-submenu"><span class="ui-ico" data-ui="image"></span>${esc(t('更换图标'))}<span class="ae-sub-arrow" aria-hidden="true"></span></button>`
      : '';
    return `${variant}
      <button type="button" data-act="split" role="menuitem"><span class="ui-ico" data-ui="grid"></span>${esc(t('从该步拆分'))}</button>
      <button type="button" data-act="duration" role="menuitem"><span class="ui-ico" data-ui="timer"></span>${esc(t('耗时'))}</button>
      <button type="button" data-act="hint" role="menuitem"><span class="ui-ico" data-ui="edit"></span>${esc(t('批注'))}</button>
      <button type="button" data-act="delete" role="menuitem" class="danger"><span class="ui-ico" data-ui="trash"></span>${esc(t('删除步骤'))}</button>
    `;
  }

  function ensureStepMenu() {
    if (stepMenu) return stepMenu;
    stepMenu = document.createElement('div');
    stepMenu.className = 'ae-step-menu';
    stepMenu.setAttribute('role', 'menu');
    stepMenu.addEventListener('click', onStepMenuClick);
    stepMenu.addEventListener('keydown', onStepMenuKey);
    document.body.appendChild(stepMenu);
    return stepMenu;
  }

  function hideStepMenu() {
    if (typeof StepVariantMenu !== 'undefined') StepVariantMenu.close();
    if (stepMenu) {
      stepMenu.classList.remove('on');
      const variantBtn = stepMenu.querySelector('[data-act="variant"]');
      if (variantBtn) variantBtn.setAttribute('aria-expanded', 'false');
    }
    menuCtx = null;
  }

  function isMenuOpen() {
    return !!(stepMenu && stepMenu.classList.contains('on'));
  }

  function showStepMenu(x, y) {
    const menu = ensureStepMenu();
    if (typeof SkillsBranches !== 'undefined') SkillsBranches.close();
    if (typeof StepVariantMenu !== 'undefined') StepVariantMenu.close();
    let hasVariant = false;
    if (menuCtx && menuCtx.batch) {
      const batchInfo = StepBatchMenu.variantInfo(menuCtx.refs);
      menuCtx.variant = batchInfo;
      hasVariant = !!batchInfo;
      menu.innerHTML = StepBatchMenu.menuHtml(hasVariant, menuCtx.refs.length);
    } else {
      const info = menuCtx && menuCtx.step && typeof StepVariantMenu !== 'undefined'
        ? StepVariantMenu.inspect(menuCtx.step) : null;
      if (menuCtx) menuCtx.variant = info;
      hasVariant = !!info;
      menu.innerHTML = stepMenuHtml(hasVariant);
    }
    menu.classList.add('on');
    const w = menu.offsetWidth || 150;
    const h = menu.offsetHeight || 116;
    const maxLeft = Math.max(8, window.innerWidth - w - 8);
    const maxTop = Math.max(8, window.innerHeight - h - 8);
    menu.style.left = Math.round(Math.max(8, Math.min(x, maxLeft))) + 'px';
    menu.style.top = Math.round(Math.max(8, Math.min(y, maxTop))) + 'px';
    const first = menu.querySelector('button[data-act]');
    if (first) {
      try { first.focus({ preventScroll: true }); } catch (err) { first.focus(); }
    }
  }

  function applyVariantPick(target, variant, row) {
    if (target.batch) {
      hideStepMenu();
      StepBatchMenu.applyVariant(target, variant, row, ctx);
      return;
    }
    const result = Timeline.setStepVariant(target.segment, target.index, variant, {
      expectedStep: target.step,
      expectedDocumentId: target.documentId
    });
    hideStepMenu();
    if (!result || result.ok) return;
    if (result.reason === 'variant' || result.reason === 'target') {
      ctx.toast(t('该技能形态已不可用，请重新操作'));
    } else {
      ctx.toast(t('步骤已变化，请重新操作'));
    }
  }

  function toggleVariantSubmenu(btn) {
    if (!menuCtx || !menuCtx.variant || typeof StepVariantMenu === 'undefined') return;
    if (StepVariantMenu.isOpen()) {
      StepVariantMenu.close({ restoreFocus: true });
      return;
    }
    const target = menuCtx;
    const batch = !!target.batch;
    const opened = StepVariantMenu.open({
      step: target.step,
      info: batch ? target.variant.info : undefined,
      currentVariant: batch ? target.variant.currentVariant : undefined,
      menuLabel: batch ? t('更换图标（已选 {n} 步）', { n: target.refs.length }) : undefined,
      anchor: btn,
      mainMenu: stepMenu,
      onPick: (variant, row) => applyVariantPick(target, variant, row),
      onDismiss: hideStepMenu
    });
    if (!opened) hideStepMenu();
  }

  function onStepMenuKey(e) {
    if (!isMenuOpen() || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    const btn = e.target && e.target.closest ? e.target.closest('button[data-act]') : null;
    if (!btn) return;
    const buttons = Array.from(stepMenu.querySelectorAll('button[data-act]'));
    const at = buttons.indexOf(btn);
    if (at < 0) return;
    let next = -1;
    if (e.key === 'ArrowDown') next = (at + 1) % buttons.length;
    else if (e.key === 'ArrowUp') next = (at - 1 + buttons.length) % buttons.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = buttons.length - 1;
    else if (e.key === 'ArrowRight' && btn.dataset.act === 'variant') {
      e.preventDefault();
      e.stopPropagation();
      toggleVariantSubmenu(btn);
      return;
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) btn.click();
      return;
    }
    if (next >= 0) {
      e.preventDefault();
      e.stopPropagation();
      buttons[next].focus();
    }
  }

  function onStepMenuClick(e) {
    const btn = e.target.closest ? e.target.closest('button[data-act]') : null;
    if (!btn || !menuCtx) return;
    const act = btn.dataset.act;
    if (act === 'variant') {
      e.preventDefault();
      toggleVariantSubmenu(btn);
      return;
    }
    const currentCtx = menuCtx;
    const { segment, index, batch, refs, documentId } = currentCtx;
    hideStepMenu();
    if (batch) {
      StepBatchMenu.applyAct(act, refs, documentId, ctx);
      return;
    }

    // 耗时不需要切换编辑段，直接改对应段
    if (act === 'duration') {
      Timeline.editStepDuration(segment, index);
      return;
    }

    if (act === 'split') {
      if (segment !== 'startup') {
        ctx.toast('只有启动轴可以拆分到循环轴');
        return;
      }
      splitAt(index);
      return;
    }

    if (Timeline.getActive() !== segment) Timeline.setActive(segment);

    if (act === 'delete') {
      Timeline.removeStep(index);
      ctx.toast('已删除该步骤');
      return;
    }
    if (act !== 'hint') return;

    const steps = Timeline.getSteps();
    const step = steps[index];
    if (!step) return;
    const flat = typeof StepModel !== 'undefined' ? StepModel.flatten(step) : step;
    ctx.promptDialog('本步批注（会显示在悬浮窗等待提示里，留空 = 清除）', flat.hint || '', {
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
      const hint = text.trim();
      writeHint(list[at], hint);
      Timeline.setSegmentSteps(segment, list);
      ctx.toast(hint ? '批注已保存' : '已清除本步批注');
    });
  }

  /* ---------- 时间轴缩放 / 平移 ---------- */

  function applyZoom() {
    if (ctx.els.timelineContainer) ctx.els.timelineContainer.style.setProperty('--studio-zoom', zoom);
  }

  function onWheelZoom(e) {
    if (!ctx.isOpen()) return;
    const el = e.currentTarget;
    // 小窗口需要正常滚动；工作区用 Alt + 滚轮缩放卡片。
    if (el === ctx.els.timelineContainer && !e.ctrlKey && !e.metaKey && !e.altKey) return;
    e.preventDefault();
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
    TimelineVirtual.refresh();
    requestAnimationFrame(() => {
      el.scrollLeft = ratio * el.scrollWidth - mx;
    });
  }

  function onPanDown(e) {
    if (!ctx.isOpen() || e.button !== 0) return;
    if (e.target.closest('.tl-step, .tl-slot, button, input, a')) return;
    // 分轨步骤区空白留给鼠标框选；扁平 / 时间轴视图仍可拖动空白平移。
    if (e.target.closest('.lane-track')) return;
    const el = e.currentTarget;
    pan = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      left: el.scrollLeft,
      top: el.scrollTop
    };
    el.classList.add('panning');
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件没有真实指针 */ }
  }

  function onPanMove(e) {
    if (!pan || e.pointerId !== pan.pointerId) return;
    e.currentTarget.scrollLeft = pan.left - (e.clientX - pan.x);
    e.currentTarget.scrollTop = pan.top - (e.clientY - pan.y);
  }

  function onPanUp(e) {
    if (!pan) return;
    const el = e.currentTarget;
    el.classList.remove('panning');
    if (el.hasPointerCapture(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }
    pan = null;
  }

  function bindSurface(el) {
    el.addEventListener('wheel', onWheelZoom, { passive: false });
    el.addEventListener('pointerdown', onPanDown);
    el.addEventListener('pointermove', onPanMove);
    el.addEventListener('pointerup', onPanUp);
    el.addEventListener('pointercancel', onPanUp);

    el.addEventListener('contextmenu', (e) => {
      if (!ctx.isOpen()) return;
      const stepEl = e.target.closest('.tl-step');
      if (!stepEl) return;
      e.preventDefault();
      const segment = stepEl.dataset.segment;
      const index = Number(stepEl.dataset.index);
      const list = segment === 'startup' ? Timeline.getStartupSteps() : Timeline.getLoopSteps();
      const step = list[index];
      if (!step) return;
      const refs = Timeline.getSelection();
      const inSelection = refs.some(ref => ref.segment === segment && ref.index === index);
      const batch = inSelection && refs.length > 1;
      hideStepMenu();
      menuCtx = {
        segment,
        index,
        step,
        documentId: typeof Timeline.getDocumentId === 'function' ? Timeline.getDocumentId() : undefined,
        batch,
        refs: batch ? refs : null
      };
      showStepMenu(e.clientX, e.clientY);
    });
    el.addEventListener('scroll', hideStepMenu, { passive: true });
  }

  function insideMenus(target) {
    if (!target) return false;
    if (stepMenu && stepMenu.contains(target)) return true;
    return typeof StepVariantMenu !== 'undefined' && StepVariantMenu.contains(target);
  }

  function bindTimelineTools() {
    bindSurface(ctx.els.timelineContainer);
    document.addEventListener('mousedown', (e) => {
      if (isMenuOpen() && !insideMenus(e.target)) hideStepMenu();
    }, true);
    document.addEventListener('click', (e) => {
      if (isMenuOpen() && !insideMenus(e.target)) hideStepMenu();
    }, true);
    document.addEventListener('scroll', (e) => {
      if (isMenuOpen() && !insideMenus(e.target)) hideStepMenu();
    }, true);
    window.addEventListener('blur', hideStepMenu);
    window.addEventListener('resize', hideStepMenu);
    document.addEventListener('ww:team-changed', hideStepMenu);
    document.addEventListener('ww:icon-style-changed', hideStepMenu);
    document.addEventListener('ww:language-changed', hideStepMenu);
    if (typeof Timeline !== 'undefined' && Timeline.onChange) {
      Timeline.onChange(() => { if (isMenuOpen()) hideStepMenu(); });
    }
  }

  return {
    init,
    renderSelectionBar,
    bindSelectionBar,
    hideStepMenu,
    isMenuOpen,
    editDuration: Timeline.editStepDuration,
    applyZoom,
    bindTimelineTools
  };
})();
