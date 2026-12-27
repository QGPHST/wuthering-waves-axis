/* ============================================================
 * 鸣潮可视化排轴器 · 多选步骤右键批量操作（1.1.1）
 *
 * 与 app-axis-editor-tools.js 的右键菜单配合：当右键命中的步骤属于
 * 多选集合时，菜单针对整批选区提供「更换图标 / 耗时 / 批注 / 删除所选」。
 * 所有写入走 Timeline.updateSelected / removeSelected，整批原子、一次撤销。
 * ============================================================ */

const StepBatchMenu = (function () {
  'use strict';

  function t(key, params) {
    return typeof I18n !== 'undefined' ? I18n.t(key, params) : key;
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function selectedSteps(refs) {
    return (Array.isArray(refs) ? refs : []).map(ref => {
      const list = ref.segment === 'startup' ? Timeline.getStartupSteps() : Timeline.getLoopSteps();
      return list[ref.index];
    }).filter(Boolean);
  }

  function matches(refs) {
    const current = Timeline.getSelection();
    if (!Array.isArray(refs) || current.length !== refs.length) return false;
    const keys = new Set(current.map(ref => ref.segment + ':' + ref.index));
    return refs.every(ref => keys.has(ref.segment + ':' + ref.index));
  }

  function contextValid(refs, documentId) {
    if (!matches(refs)) return false;
    return documentId === undefined || typeof Timeline.getDocumentId !== 'function' ||
      Timeline.getDocumentId() === documentId;
  }

  // 批量「更换图标」仅在所有所选步骤为同一角色同一技能且支持形态时提供
  function variantInfo(refs) {
    if (typeof StepVariant === 'undefined' || typeof StepVariantMenu === 'undefined') return null;
    const steps = selectedSteps(refs);
    if (!steps.length || steps.length !== refs.length) return null;
    const infos = steps.map(step => StepVariantMenu.inspect(step));
    if (infos.some(info => !info)) return null;
    if (infos.some(info => info.charId !== infos[0].charId || info.action !== infos[0].action)) return null;
    const currents = infos.map(info => info.currentVariant);
    const same = currents.every(key => key === currents[0]);
    return { info: infos[0], currentVariant: same ? currents[0] : null };
  }

  function menuHtml(hasVariant, count) {
    const variant = hasVariant
      ? `<button type="button" data-act="variant" role="menuitem" aria-haspopup="menu" aria-expanded="false" aria-controls="step-variant-submenu"><span class="ui-ico" data-ui="image"></span>${esc(t('更换图标'))}<span class="ae-sub-arrow" aria-hidden="true"></span></button>`
      : '';
    return `<div class="ae-step-menu-head" role="presentation">${esc(t('已选 {n} 步 · 批量操作', { n: count }))}</div>
      ${variant}
      <button type="button" data-act="duration" role="menuitem"><span class="ui-ico" data-ui="timer"></span>${esc(t('批量耗时'))}</button>
      <button type="button" data-act="hint" role="menuitem"><span class="ui-ico" data-ui="edit"></span>${esc(t('批量批注'))}</button>
      <button type="button" data-act="delete" role="menuitem" class="danger"><span class="ui-ico" data-ui="trash"></span>${esc(t('删除所选'))}</button>
    `;
  }

  function applyDuration(refs, documentId, ctx) {
    const steps = selectedSteps(refs);
    if (!steps.length) return;
    const current = Simulator.stepDuration(steps[0]);
    ctx.promptDialog(
      t('批量设置 {n} 步耗时（秒，0.1 – 60）。安全计时模式按这个时间自动推进，总时长也会同步更新。', { n: refs.length }),
      current.toFixed(1),
      { title: t('批量设置耗时'), placeholder: '例如 0.5' }
    ).then(text => {
      if (text === null) return;
      if (!contextValid(refs, documentId)) {
        ctx.toast(t('步骤已变化，请重新操作'));
        return;
      }
      const value = Number(String(text).trim().replace(/s$/i, ''));
      if (!Number.isFinite(value) || value < 0.1 || value > 60) {
        ctx.toast(t('耗时需要填 0.1 – 60 之间的数字（秒）'));
        return;
      }
      const rounded = Math.round(value * 10) / 10;
      const result = Timeline.updateSelected(step => {
        if (rounded === Simulator.stepDuration(step)) return step;
        const next = Object.assign({}, step, { duration: rounded });
        if (step.params && typeof step.params === 'object') {
          next.params = Object.assign({}, step.params, { duration: rounded });
        }
        return next;
      });
      if (result && result.ok && result.changed) {
        ctx.toast(t('已将 {n} 步耗时设为 {seconds}s', { n: result.count, seconds: rounded.toFixed(1) }));
      }
    });
  }

  function applyHint(refs, documentId, ctx) {
    const steps = selectedSteps(refs);
    if (!steps.length) return;
    const hints = steps.map(step => {
      const flat = typeof StepModel !== 'undefined' ? StepModel.flatten(step) : step;
      return flat.hint || '';
    });
    const initial = hints.every(h => h === hints[0]) ? hints[0] : '';
    ctx.promptDialog(
      t('批量批注（{n} 步，留空 = 清除）', { n: refs.length }),
      initial,
      { title: t('批量批注'), placeholder: '如：等 E 冷却 / 先叠 3 层' }
    ).then(text => {
      if (text === null) return;
      if (!contextValid(refs, documentId)) {
        ctx.toast(t('步骤已变化，请重新操作'));
        return;
      }
      const hint = text.trim();
      const result = Timeline.updateSelected(step => {
        const flat = typeof StepModel !== 'undefined' ? StepModel.flatten(step) : step;
        if ((flat.hint || '') === hint) return step;
        const next = Object.assign({}, step);
        if (step.params && typeof step.params === 'object') next.params = Object.assign({}, step.params);
        if (hint) next.hint = hint;
        else delete next.hint;
        if (next.params) {
          if (hint) next.params.hint = hint;
          else delete next.params.hint;
        }
        return next;
      });
      if (result && result.ok && result.changed) {
        ctx.toast(hint
          ? t('已为 {n} 步保存批注', { n: result.count })
          : t('已清除 {n} 步批注', { n: result.count }));
      }
    });
  }

  function applyAct(act, refs, documentId, ctx) {
    if (!contextValid(refs, documentId)) {
      ctx.toast(t('步骤已变化，请重新操作'));
      return;
    }
    if (act === 'duration') {
      applyDuration(refs, documentId, ctx);
      return;
    }
    if (act === 'hint') {
      applyHint(refs, documentId, ctx);
      return;
    }
    if (act === 'delete') {
      const removed = Timeline.removeSelected();
      if (removed) ctx.toast(t('已删除所选 {n} 步（Ctrl+Z 可撤销）', { n: removed }));
    }
  }

  function applyVariant(target, variant, row, ctx) {
    if (!contextValid(target.refs, target.documentId)) {
      ctx.toast(t('步骤已变化，请重新操作'));
      return;
    }
    const result = Timeline.updateSelected(step => {
      const edited = StepVariant.edit(step, variant);
      if (!edited.ok) return false;
      return edited.changed ? edited.step : step;
    });
    if (!result || !result.ok) {
      if (result && (result.reason === 'variant' || result.reason === 'target')) {
        ctx.toast(t('所选步骤不支持该图标'));
      } else {
        ctx.toast(t('步骤已变化，请重新操作'));
      }
      return;
    }
    if (result.changed) {
      const label = row && row.label ? row.label : (variant || t('基础图标'));
      ctx.toast(variant
        ? t('已将 {n} 步更换为「{label}」', { n: result.count, label })
        : t('已恢复 {n} 步基础图标', { n: result.count }));
    }
  }

  return { matches, variantInfo, menuHtml, applyAct, applyVariant, selectedSteps };
})();
