/* ============================================================
 * 鸣潮可视化排轴器 · 按键谱分组（E1 纯逻辑）
 *
 * 按当前段的原始步序，把连续在场角色分成出场组：
 *   - 切人步骤归入目标角色组，保留为独立步骤
 *   - 技能按释放角色归组；角色离场后再登场会新起一组
 *   - 注释不改变在场角色；段首 / 纯注释段有独立注释组
 * 每一步保留 segment 与零基原始 index，视图只按索引读取数据。
 * ============================================================ */

const TimelineKeys = (function () {
  'use strict';

  const SHORT = {
    normal: '普攻',
    heavy: '重击',
    dodge: '闪避',
    jump: '跳跃',
    resonance: '共鸣',
    echo: '声骸',
    assist: '协奏',
    ultimate: '解放'
  };

  function resolveKeyLabel(step, team, options) {
    if (options && typeof options.keyLabel === 'function') {
      return String(options.keyLabel(step, team) || '');
    }
    if (typeof AppSettingsInput !== 'undefined' && AppSettingsInput.stepKeyLabel) {
      return String(AppSettingsInput.stepKeyLabel(step, team) || '');
    }
    if (typeof AxisFile !== 'undefined') {
      const normalized = AxisFile.normalizeStep(step, team);
      const keys = normalized && (normalized.inputs || (normalized.input ? [normalized.input] : []));
      return AxisFile.formatInputLabel(keys || []);
    }
    return '';
  }

  function project(segment, steps, team, options) {
    const list = Array.isArray(steps) ? steps : [];
    const teamList = (Array.isArray(team) ? team : []).filter(id => typeof id === 'string' && id);
    const groups = [];
    let current = null;

    function groupFor(owner, noteOnly) {
      const id = noteOnly ? null : String(owner == null ? '' : owner);
      const char = !noteOnly && id && typeof getChar === 'function' ? getChar(id) : null;
      const group = {
        index: groups.length,
        charId: id,
        isNote: !!noteOnly,
        name: noteOnly ? '注释' : (char ? char.name : (id || '未指定角色')),
        slot: id ? teamList.indexOf(id) + 1 : 0,
        known: !!char,
        missing: !!id && !char,
        inTeam: !!id && teamList.includes(id),
        steps: []
      };
      groups.push(group);
      return group;
    }

    list.forEach((raw, index) => {
      const step = raw && typeof raw === 'object' ? raw : {};
      const flat = typeof StepModel !== 'undefined' ? StepModel.flatten(step) : step;
      const type = flat.type === 'note' ? 'note' : flat.type === 'switch' ? 'switch' : 'skill';
      const isNote = type === 'note';
      const isSwitch = type === 'switch';
      let owner = '';
      let keyLabel = '';
      let keys = [];
      let action = '';
      let label = '';
      let fullLabel = '';

      if (isNote) {
        if (!current) current = groupFor(null, true);
        owner = current.charId;
        const text = String(flat.text == null ? '' : flat.text);
        action = 'note';
        label = text || '注释';
        fullLabel = label;
      } else {
        owner = String(isSwitch ? (flat.to == null ? '' : flat.to) : (flat.charId == null ? '' : flat.charId));
        if (!current || current.isNote || current.charId !== owner) current = groupFor(owner, false);
        keyLabel = resolveKeyLabel(step, teamList, options);
        keys = keyLabel ? keyLabel.split(' / ').filter(Boolean) : [];
        const actionKey = isSwitch ? 'switch' : String(flat.action || step.action || 'normal');
        action = actionKey;
        if (isSwitch) {
          label = '切换';
          const target = owner && typeof getChar === 'function' ? getChar(owner) : null;
          fullLabel = `切换 → ${target ? target.name : (owner || '未指定角色')}`;
        } else {
          const extra = typeof getExtraSkillIcon === 'function'
            ? getExtraSkillIcon(owner, flat.variant) : null;
          const override = typeof hasActionLabelOverride === 'function' && hasActionLabelOverride(owner, actionKey)
            ? actionLabelFor(owner, actionKey) : '';
          label = extra ? extra.label
            : (override || SHORT[actionKey] || (typeof ACTION_LABEL !== 'undefined' && ACTION_LABEL[actionKey]) || actionKey);
          const char = owner && typeof getChar === 'function' ? getChar(owner) : null;
          fullLabel = `${char ? char.name : (owner || current.name)} · ${label}`;
        }
      }

      const holdMs = Number.isFinite(Number(flat.holdMs)) ? Math.max(0, Number(flat.holdMs)) : 0;
      const duration = Number.isFinite(flat.duration)
        ? Math.min(Math.max(flat.duration, 0), 60)
        : (typeof Simulator !== 'undefined' ? Simulator.stepDuration(step) : 0.5);
      current.steps.push({
        segment,
        index,
        type,
        charId: owner,
        action,
        label,
        fullLabel,
        keyLabel,
        keys,
        duration,
        holdMs: action === 'heavy' ? holdMs : 0,
        isSwitch,
        isNote,
        normal: !isNote && !isSwitch && action === 'normal',
        heavy: !isNote && !isSwitch && action === 'heavy',
        missing: current.missing,
        compact: false
      });
    });

    groups.forEach(group => {
      let previousNormal = false;
      group.steps.forEach(entry => {
        entry.compact = entry.normal && previousNormal;
        previousNormal = entry.normal;
      });
    });

    return {
      segment,
      groups,
      totalSteps: list.length,
      charOrder: groups.map(group => group.charId)
    };
  }

  return { project, SHORT };
})();
