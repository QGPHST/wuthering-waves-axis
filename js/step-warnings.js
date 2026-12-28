/* ============================================================
 * 鸣潮可视化排轴器 · 步骤级警告分析（E2）
 *
 * 复用 Simulator.simulate 的既有结果（偏谐互斥 / 同奏提示），
 * 将全局步骤映射为 segment + 段内零基索引，并补充：
 *   - 可信冷却数据下的同角色共鸣解放（R）冲突（启动轴默认冷却就绪、不提示；循环轴从该角色启动轴第一次共鸣解放起算；
 *     心的强化共鸣解放虽在共鸣解放分支，但不计入 R 冷却）
 *   - 角色包缺失（保留原步骤 / 槽位 / 角色 ID）
 *   - 无效目标（空目标或已知但不在当前队伍）
 * 未知 / 状态触发 / 充能等数据不臆造具体剩余秒数。
 * ============================================================ */

const StepWarnings = (function () {
  'use strict';

  const SEGMENT_LABEL = { startup: '启动轴', loop: '循环轴' };
  const EPS = 1e-6;

  function t(key, params) {
    if (typeof I18n !== 'undefined') return I18n.t(key, params);
    return key.replace(/\{(\w+)\}/g, (_, name) => params[name]);
  }

  function segmentName(segment) {
    const key = SEGMENT_LABEL[segment] || segment;
    return typeof I18n !== 'undefined' ? I18n.t(key) : key;
  }

  // 全局索引（启动轴 + 循环轴拼接）→ 段与段内零基索引
  function refAt(globalStep, startupLength) {
    if (!Number.isInteger(globalStep) || globalStep < 0) return null;
    const start = Number.isInteger(startupLength) && startupLength > 0 ? startupLength : 0;
    const segment = globalStep < start ? 'startup' : 'loop';
    const index = segment === 'startup' ? globalStep : globalStep - start;
    return {
      global: globalStep,
      segment,
      index,
      label: segmentName(segment) + ' ' + t('第 {n} 步', { n: index + 1 })
    };
  }

  function refKey(segment, index) {
    return segment + ':' + index;
  }

  function actionLabel(action) {
    if (typeof ACTION_LABEL !== 'undefined' && ACTION_LABEL[action]) {
      return typeof I18n !== 'undefined' ? I18n.t(ACTION_LABEL[action]) : ACTION_LABEL[action];
    }
    return action || '技能';
  }

  function stepTitle(ref, msg, extra) {
    return Object.assign({
      type: 'target',
      step: ref.global,
      segment: ref.segment,
      index: ref.index,
      label: ref.label,
      msg
    }, extra || {});
  }

  // 只检测共鸣解放（R）冷却；只有明确来自冷却数据表的数值才可信，回退默认 / 状态触发 / 充能等返回 null
  function cooldownOf(char, action) {
    if (!char || action !== 'ultimate') return null;
    const skill = char.skills && char.skills.ultimate ? char.skills.ultimate : null;
    const source = char.ultimateCdSource || (skill && skill.cdSource) || '';
    const known = char.ultimateCdKnown === true || (skill && skill.cdKnown === true);
    if (source !== 'data' || !known) return null;
    const cd = Number.isFinite(skill && skill.cd) ? skill.cd : char.ultimateCd;
    if (!Number.isFinite(cd) || cd <= 0) return null;
    return { cd, source };
  }

  // 多段解放只从首段计时，后续段既不报警也不重置冷却。心的强化共鸣解放同样跳过。
  function isNonUltimateCdStep(char, step) {
    if (step.action !== 'ultimate') return false;
    const variant = step.params?.variant ?? step.variant;
    if (variant === 'ultimate2' || variant === 'ultimate3') return true;
    if (variant !== 'enhanced-resonance') return false;
    const extra = typeof getExtraSkillIcon === 'function' ? getExtraSkillIcon(char.id, variant) : null;
    return !!(extra && extra.label === '强化共鸣解放');
  }

  function formatSeconds(value) {
    if (value === 0) return '0.0';
    const rounded = Math.max(0.1, Math.ceil((value - 1e-9) * 10) / 10);
    return rounded.toFixed(1);
  }

  function formatCd(value) {
    return Number.isInteger(value) ? String(value) : value.toFixed(1);
  }

  function warningsAt(warnings, segment, index) {
    return (Array.isArray(warnings) ? warnings : []).filter(w =>
      w && w.segment === segment && w.index === index);
  }

  function byStepMap(warnings) {
    const map = {};
    (Array.isArray(warnings) ? warnings : []).forEach(w => {
      if (!w || !w.segment || !Number.isInteger(w.index)) return;
      const key = refKey(w.segment, w.index);
      (map[key] = map[key] || []).push(w);
    });
    return map;
  }

  function analyze(startupSteps, loopSteps, team, modes) {
    const startup = Array.isArray(startupSteps) ? startupSteps : [];
    const loop = Array.isArray(loopSteps) ? loopSteps : [];
    const all = startup.concat(loop);
    const teamList = (Array.isArray(team) ? team : []).filter(id => typeof id === 'string' && id);
    const startupLength = startup.length;
    const sim = Simulator.simulate(all, teamList, modes);
    const warnings = [];

    // 1. 复用现有模拟结果：偏谐互斥 / 同奏提示保留原有顺序规则
    (sim.warnings || []).forEach(raw => {
      const warning = Object.assign({}, raw);
      if (typeof raw.step !== 'number') {
        warnings.push(warning);
        return;
      }
      const ref = refAt(raw.step, startupLength);
      if (!ref || raw.step >= all.length) {
        warnings.push(warning);
        return;
      }
      warning.step = ref.global;
      warning.segment = ref.segment;
      warning.index = ref.index;
      warning.label = ref.label;
      if (typeof warning.msg === 'string') {
        warning.msg = warning.msg.replace(/^第 \d+ 步\s*/, '');
        if (typeof I18n !== 'undefined') warning.msg = I18n.translate(warning.msg);
      }
      warnings.push(warning);
    });

    // 2. 逐步骤补充共鸣解放冷却冲突、缺失角色包与无效目标
    const lastUse = new Map();
    all.forEach((step, globalIndex) => {
      if (!step || typeof step !== 'object' || step.type === 'note') return;
      const ref = refAt(globalIndex, startupLength);
      const isSwitch = step.type === 'switch';
      const isSkill = step.type === 'skill';
      const rawId = isSwitch ? step.to : step.charId;
      const targetId = typeof rawId === 'string' ? rawId.trim() : '';
      const desc = isSwitch ? t('切换') : actionLabel(step.action);

      if (!targetId) {
        warnings.push(stepTitle(ref, t('{action}缺少有效目标角色', { action: desc }), {
          type: 'target', action: isSwitch ? 'switch' : String(step.action || '')
        }));
        return;
      }

      const char = typeof getChar === 'function' ? getChar(targetId) : null;
      if (!char) {
        warnings.push(stepTitle(ref,
          t('角色包缺失：{action}「{id}」暂未加载，已保留原步骤与槽位', { action: desc, id: targetId }), {
            type: 'missing', charId: targetId,
            action: isSwitch ? 'switch' : String(step.action || '')
          }));
        return;
      }

      if (!teamList.includes(targetId)) {
        warnings.push(stepTitle(ref,
          t('无效目标：{action}指向队外角色 {name}（{id}）', { action: desc, name: char.name, id: targetId }), {
            type: 'target', charId: targetId,
            action: isSwitch ? 'switch' : String(step.action || '')
          }));
        return;
      }

      if (!isSkill) return;
      if (isNonUltimateCdStep(char, step)) return;
      const info = cooldownOf(char, step.action);
      if (!info) return;
      const snap = sim.snapshots && sim.snapshots[globalIndex];
      if (!snap) return;
      const key = targetId + ':' + step.action;
      const prev = lastUse.get(key);
      if (ref.segment === 'loop') {
        if (prev) {
          const elapsed = snap.start - prev.start;
          if (elapsed < info.cd - EPS) {
            const remaining = info.cd - elapsed;
            warnings.push(stepTitle(ref,
              t('{name}·{action}还需冷却 {remaining} 秒（冷却 {cd} 秒，间隔 {elapsed} 秒）', {
                name: char.name, action: desc, remaining: formatSeconds(remaining),
                cd: formatCd(info.cd), elapsed: formatSeconds(elapsed)
              }), {
                type: 'cooldown', charId: targetId, action: step.action,
                cooldown: info.cd, elapsed, remaining,
                from: { segment: prev.segment, index: prev.index, global: prev.global }
              }));
          }
        }
        lastUse.set(key, {
          start: snap.start, segment: ref.segment, index: ref.index, global: ref.global
        });
      } else if (!prev) {
        // 启动轴默认冷却就绪：不提示冷却冲突；只把每个角色启动轴第一次共鸣解放作为循环轴冷却起点
        lastUse.set(key, {
          start: snap.start, segment: ref.segment, index: ref.index, global: ref.global
        });
      }
    });

    return Object.assign({}, sim, {
      warnings,
      byStep: byStepMap(warnings)
    });
  }

  // 同一状态复用分析结果：步骤版本 / 语言 / 队伍未变时不重复模拟与生成警告
  let currentCache = { key: '', result: null };
  function analyzeCurrent(team) {
    if (typeof Timeline === 'undefined' || typeof Timeline.getRevision !== 'function') {
      return analyze([], [], team);
    }
    const teamList = Array.isArray(team) ? team : [];
    const lang = typeof I18n !== 'undefined' && typeof I18n.getLang === 'function' ? I18n.getLang() : '';
    // 角色包增删 / 覆盖（缺包恢复、冷却数据变更）也必须使缓存失效
    const packRev = typeof CharacterPacks !== 'undefined' && typeof CharacterPacks.getRevision === 'function'
      ? CharacterPacks.getRevision() : 0;
    const modes = typeof CharacterModes !== 'undefined' ? CharacterModes.current() : undefined;
    const key = JSON.stringify(modes) + '|' + Timeline.getRevision() + '|' + lang + '|' + packRev + '|' + teamList.join(',');
    if (currentCache.result && currentCache.key === key) return currentCache.result;
    const result = analyze(Timeline.getStartupSteps(), Timeline.getLoopSteps(), teamList, modes);
    currentCache = { key, result };
    return result;
  }

  // 步骤卡片警告标记（DOM）；各视图共用同一份分析结果
  function markStep(el, list) {
    if (!el || !Array.isArray(list) || !list.length) return;
    if (typeof document === 'undefined') return;
    el.classList.add('has-warning');
    el.dataset.warningCount = String(list.length);
    const first = list[0];
    const text = [first.label, first.msg].filter(Boolean).join(' ');
    const baseTip = el.dataset.tip || el.title || '';
    const tip = baseTip ? `${baseTip}  ⚠ ${text}` : `⚠ ${text}`;
    el.dataset.tip = tip;
    if (el.hasAttribute('title')) el.title = tip;
    el.setAttribute('aria-label', tip);
    if (el.querySelector('.step-warn-badge')) return;
    const badge = document.createElement('span');
    badge.className = 'step-warn-badge';
    badge.textContent = list.length > 1 ? '!' + list.length : '!';
    badge.setAttribute('aria-label', text);
    el.appendChild(badge);
  }

  return {
    analyze, analyzeCurrent, refAt, refKey, cooldownOf, warningsAt, byStepMap,
    markStep, formatSeconds, segmentName
  };
})();
