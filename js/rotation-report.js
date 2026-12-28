/* ============================================================
 * 推荐轴生成报告（任务 D）
 *
 * 纯内存展示层：报告只用于界面，不写入轴文件，也不改动任何步骤。
 *   normalize(raw, ctx)  把生成结果里的 report 规范成固定字段，缺项保持 null / 空数组
 *   verify(...)          用 StepWarnings.analyze 复核最终步骤的冷却与切人
 *   show / sync / clear  记录当前报告；队伍或轴变化后标记过期，避免误标为当前轴
 *   render / toggle      可折叠面板（原生按钮 + aria-expanded，键盘可用）
 * 所有文本走 textContent，不拼接 HTML；时长一律标注为本地模拟估算。
 * ============================================================ */

const RotationReport = (function () {
  'use strict';

  const HOST_ID = 'rotation-report';
  const BODY_ID = 'rotation-report-body';

  // 分项顺序与满分固定（任务 C 的评分口径）
  const BREAKDOWN = [
    ['outro', '延奏适配', 25],
    ['completeness', '手法完整度', 25],
    ['order', '出场顺序', 15],
    ['continuity', '循环衔接', 15],
    ['uptime', '有效操作占比', 10],
    ['switches', '切人合理性', 5],
    ['complexity', '操作复杂度', 5]
  ];

  // 步骤提示里代表「尚未实战确认」的写法
  const PENDING_RE = /需确认|待确认|未确认|需协奏就绪/;

  let state = emptyState();
  let host = null;

  function emptyState() {
    return {
      report: null,
      teamIds: [],
      startupSteps: [],
      loopSteps: [],
      fingerprint: '',
      stale: false,
      expanded: false,
      checks: null
    };
  }

  /* ---------- 文案与名称 ---------- */

  function t(key, params) {
    if (typeof I18n !== 'undefined' && typeof I18n.t === 'function') return I18n.t(key, params);
    if (!params) return key;
    return Object.keys(params).reduce(
      (out, name) => out.split('{' + name + '}').join(String(params[name])), key);
  }

  function nameOf(id) {
    const char = typeof getChar === 'function' ? getChar(id) : null;
    return t((char && char.name) || id || '?');
  }

  function namesOf(ids) {
    return ids.map(nameOf).join('、');
  }

  /* ---------- 取值规范化 ---------- */

  // 数组或带 size 的可迭代集合（Set）；用特征判断，跨 realm 传入的集合也能识别
  function listOf(value) {
    if (Array.isArray(value)) return value;
    if (value && typeof value.size === 'number' && typeof value.forEach === 'function') {
      try { return Array.from(value); } catch (err) { return []; }
    }
    return [];
  }

  function toList(value, keepDuplicates) {
    const out = [];
    listOf(value).forEach(item => {
      if (typeof item !== 'string' || !item.trim()) return;
      const text = item.trim();
      if (!keepDuplicates && out.includes(text)) return;
      out.push(text);
    });
    return out;
  }

  // 允许字符串或 {label|text|name|id} 形态的说明项
  function toTextList(value) {
    const out = [];
    listOf(value).forEach(item => {
      const raw = typeof item === 'string' ? item
        : item && typeof item === 'object'
          ? (item.label || item.text || item.name || item.id || '')
          : '';
      const text = typeof raw === 'string' ? raw.trim() : '';
      if (text && !out.includes(text)) out.push(text);
    });
    return out;
  }

  function toNumber(value) {
    return Number.isFinite(value) ? value : null;
  }

  function countOf(value) {
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (Number.isFinite(value)) return value;
    if (Array.isArray(value)) return value.length;
    if (value && typeof value.size === 'number') return value.size;
    return null;
  }

  function seconds(value) {
    return Number.isFinite(value) ? (Math.round(value * 10) / 10).toFixed(1) : '';
  }

  function scoreText(value) {
    if (!Number.isFinite(value)) return '';
    return Number.isInteger(value) ? String(value) : value.toFixed(1);
  }

  /* ---------- 从步骤推导（只读，不生成新数据） ---------- */

  function deriveOrder(steps) {
    const order = [];
    (Array.isArray(steps) ? steps : []).forEach(step => {
      if (!step || typeof step !== 'object') return;
      if (step.type === 'switch' && typeof step.to === 'string' && step.to) order.push(step.to);
      else if (step.type === 'skill' && typeof step.charId === 'string' && step.charId && !order.length) {
        order.push(step.charId);
      }
    });
    return order;
  }

  function simulateTime(steps, ids) {
    if (typeof Simulator === 'undefined' || !Array.isArray(steps) || !steps.length) return null;
    try {
      const total = Simulator.simulate(steps, ids).totalTime;
      return Number.isFinite(total) ? total : null;
    } catch (err) {
      return null;
    }
  }

  function derivedConditions(steps) {
    const out = [];
    (Array.isArray(steps) ? steps : []).forEach(step => {
      const hint = step && typeof step.hint === 'string' ? step.hint : '';
      hint.split(/[；;]/).forEach(part => {
        const text = part.trim();
        if (text && PENDING_RE.test(text) && !out.includes(text)) out.push(text);
      });
    });
    return out;
  }

  function lastActive(steps) {
    let current = null;
    (Array.isArray(steps) ? steps : []).forEach(step => {
      if (!step || typeof step !== 'object') return;
      if (step.type === 'switch' && typeof step.to === 'string' && step.to) current = step.to;
      else if (step.type === 'skill' && typeof step.charId === 'string' && step.charId) current = step.charId;
    });
    return current;
  }

  // 只在该段已经确定在场角色时才判定重复切入与技能归属，段首不臆测在场角色
  function switchIssues(steps, ids, active, segment) {
    const issues = [];
    const label = segment === 'startup' ? t('启动轴') : t('循环轴');
    let current = active || null;
    (Array.isArray(steps) ? steps : []).forEach((step, index) => {
      if (!step || typeof step !== 'object') return;
      const where = label + ' ' + t('第 {n} 步', { n: index + 1 });
      if (step.type === 'switch') {
        const to = typeof step.to === 'string' ? step.to.trim() : '';
        if (!to) issues.push(where + ' ' + t('切换缺少目标角色'));
        else if (ids.length && !ids.includes(to)) issues.push(where + ' ' + t('切换到队外角色 {name}', { name: nameOf(to) }));
        else if (current && to === current) issues.push(where + ' ' + t('重复切入已在场的 {name}', { name: nameOf(to) }));
        current = to || current;
        return;
      }
      if (step.type !== 'skill') return;
      const owner = typeof step.charId === 'string' ? step.charId : '';
      if (ids.length > 1 && owner && current && owner !== current) {
        issues.push(where + ' ' + t('技能归属与在场角色不一致（{name}）', { name: nameOf(owner) }));
      }
      current = owner || current;
    });
    return issues;
  }

  /* ---------- 冷却与切人校验（沿用 StepWarnings.analyze） ---------- */

  function verify(startupSteps, loopSteps, teamIds) {
    if (typeof StepWarnings === 'undefined' || typeof Simulator === 'undefined') return null;
    const startup = Array.isArray(startupSteps) ? startupSteps : [];
    const loop = Array.isArray(loopSteps) ? loopSteps : [];
    if (!startup.length && !loop.length) return null;
    const ids = toList(teamIds, true);
    let warnings = [];
    try {
      // 用完整循环的两个副本验证：启动接循环、循环接循环
      warnings = StepWarnings.analyze(startup, loop.concat(loop), ids).warnings || [];
    } catch (err) {
      return null;
    }
    const cooldown = [];
    const other = [];
    warnings.forEach(warning => {
      if (!warning || typeof warning !== 'object') return;
      const secondRound = warning.segment === 'loop' && loop.length &&
        Number.isInteger(warning.index) && warning.index >= loop.length;
      const index = Number.isInteger(warning.index)
        ? (warning.segment === 'loop' && loop.length ? warning.index % loop.length : warning.index)
        : null;
      const where = index === null ? ''
        : (warning.segment === 'startup' ? t('启动轴') : t('循环轴')) + ' ' + t('第 {n} 步', { n: index + 1 }) +
          (secondRound ? t('（下一轮）') : '');
      const text = [where, warning.msg].filter(Boolean).join(' ');
      (warning.type === 'cooldown' ? cooldown : other).push(text);
    });
    const issues = switchIssues(startup, ids, null, 'startup')
      .concat(switchIssues(loop, ids, lastActive(startup), 'loop'));
    return {
      cooldown,
      other,
      switchIssues: issues,
      ok: !cooldown.length && !other.length && !issues.length
    };
  }

  /* ---------- 报告规范化 ---------- */

  function normalize(raw, context) {
    if (!raw || typeof raw !== 'object') return null;
    const ctx = context && typeof context === 'object' ? context : {};
    const startup = Array.isArray(ctx.startupSteps) ? ctx.startupSteps : [];
    const loop = Array.isArray(ctx.loopSteps) ? ctx.loopSteps : [];
    const teamIds = toList(ctx.teamIds, true);
    const breakdown = {};
    BREAKDOWN.forEach(([key]) => {
      const value = toNumber(raw.breakdown && raw.breakdown[key]);
      if (value !== null) breakdown[key] = value;
    });
    const report = {
      score: toNumber(raw.score),
      breakdown,
      strategy: typeof raw.strategy === 'string' ? raw.strategy.trim() : '',
      order: Array.isArray(raw.order)
        ? raw.order.filter(id => typeof id === 'string' && id)
        : deriveOrder(loop.length ? loop : startup),
      startupTime: toNumber(raw.startupTime) ?? simulateTime(startup, teamIds),
      loopTime: toNumber(raw.loopTime) ?? simulateTime(loop, teamIds),
      wait: toNumber(raw.wait),
      shortIds: toList(raw.shortIds),
      transitionIds: toList(raw.transitionIds),
      fillerIds: toList(raw.fillerIds),
      fallbackIds: toList(raw.fallbackIds),
      compressed: countOf(raw.compressed),
      savedSeconds: toNumber(raw.savedSeconds),
      omittedGroups: toTextList(raw.omittedGroups),
      legacyTrimmed: countOf(raw.legacyTrimmed),
      candidates: countOf(raw.candidates),
      validCandidates: countOf(raw.validCandidates),
      conditional: toTextList(raw.conditional).concat(derivedConditions(startup.concat(loop)))
    };
    // 附加字段：省略组只给数量时保留数量；回退裁剪给 ID 列表时保留列表
    report.omittedCount = Number.isFinite(raw.omittedGroups) ? raw.omittedGroups : null;
    report.legacyTrimmedIds = toList(raw.legacyTrimmed);
    report.conditional = report.conditional
      .map(text => t(text))
      .filter((text, index, list) => text && list.indexOf(text) === index);
    return report;
  }

  function fingerprint(teamIds, startupSteps, loopSteps) {
    try {
      return JSON.stringify([
        toList(teamIds, true),
        Array.isArray(startupSteps) ? startupSteps : [],
        Array.isArray(loopSteps) ? loopSteps : []
      ]);
    } catch (err) {
      return '';
    }
  }

  /* ---------- 状态 ---------- */

  function hasReport() {
    return !!state.report;
  }

  function current() {
    if (!state.report) return null;
    return { report: state.report, teamIds: state.teamIds.slice(), stale: state.stale, checks: state.checks };
  }

  // 成功生成后登记：只保存内存快照，不写轴文件
  function show(result, meta) {
    const info = meta && typeof meta === 'object' ? meta : {};
    const startup = Array.isArray(result && result.startupSteps) ? result.startupSteps : [];
    const loop = Array.isArray(result && result.loopSteps) ? result.loopSteps : [];
    const teamIds = toList(info.teamIds, true);
    const report = normalize(result && result.report, { startupSteps: startup, loopSteps: loop, teamIds });
    if (!report) {
      clear();
      return null;
    }
    state = {
      report,
      teamIds,
      startupSteps: startup,
      loopSteps: loop,
      fingerprint: fingerprint(teamIds, startup, loop),
      stale: false,
      expanded: state.expanded,
      checks: verify(startup, loop, teamIds)
    };
    render();
    return report;
  }

  // 队伍或轴变化后重新判定；不改动步骤，也不清除上一次报告
  function sync(axis) {
    if (!state.report) return false;
    const info = axis && typeof axis === 'object' ? axis : {};
    const stale = fingerprint(info.teamIds, info.startupSteps, info.loopSteps) !== state.fingerprint;
    if (stale !== state.stale) {
      state.stale = stale;
      render();
    }
    return stale;
  }

  function clear() {
    state = emptyState();
    render();
  }

  /* ---------- 渲染 ---------- */

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function section(title, lines) {
    const box = el('section', 'rot-report-sec');
    box.appendChild(el('h4', 'rot-report-sec-title', t(title)));
    const list = el('ul', 'rot-report-list');
    lines.filter(line => typeof line === 'string' && line).forEach(line => {
      list.appendChild(el('li', 'rot-report-item', line));
    });
    box.appendChild(list);
    return box;
  }

  function buildHead() {
    const report = state.report;
    const head = el('button', 'rot-report-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', String(state.expanded));
    head.setAttribute('aria-controls', BODY_ID);
    head.setAttribute('title', t(state.expanded ? '收起报告' : '展开报告'));
    const caret = el('span', 'rot-report-caret', state.expanded ? '▾' : '▸');
    caret.setAttribute('aria-hidden', 'true');
    head.appendChild(caret);
    head.appendChild(el('span', 'rot-report-title', t('推荐轴报告')));
    if (state.stale) head.appendChild(el('span', 'rot-report-badge', t('已过期')));
    const parts = [];
    if (report.strategy) parts.push(t('策略') + '：' + t(report.strategy));
    if (report.score !== null) parts.push(t('评分') + ' ' + scoreText(report.score));
    if (report.startupTime !== null) {
      parts.push(t('启动 {sec} 秒（模拟）', { sec: seconds(report.startupTime) }));
    }
    if (report.loopTime !== null) {
      parts.push(t('循环 {sec} 秒（模拟）', { sec: seconds(report.loopTime) }));
    }
    head.appendChild(el('span', 'rot-report-summary', parts.join(' · ')));
    head.addEventListener('click', () => toggle());
    head.addEventListener('keydown', event => {
      if (event && event.key === 'Escape') setExpanded(false);
    });
    return head;
  }

  function buildBody() {
    const report = state.report;
    const body = el('div', 'rot-report-body');
    body.id = BODY_ID;
    body.hidden = !state.expanded;
    // 正文自行滚动：可聚焦才能用键盘翻到底，Esc 同样能收起
    body.setAttribute('tabindex', '0');
    body.setAttribute('role', 'region');
    body.setAttribute('aria-label', t('推荐轴报告'));
    body.addEventListener('keydown', event => {
      if (event && event.key === 'Escape') setExpanded(false);
    });

    if (state.stale) {
      body.appendChild(el('p', 'rot-report-stale',
        t('报告已过期：队伍或轴已变更，以下为上次生成结果，不代表当前轴')));
    }

    if (report.order.length) {
      body.appendChild(section('出场顺序', [report.order.map(nameOf).join(' → ')]));
    }

    const breakdown = BREAKDOWN
      .filter(([key]) => Number.isFinite(report.breakdown[key]))
      .map(([key, label, max]) => t(label) + ' ' + scoreText(report.breakdown[key]) + ' / ' + max);
    if (breakdown.length) body.appendChild(section('分项得分', breakdown));

    const exclusive = report.order
      .filter((id, index) => !report.fallbackIds.includes(id) && report.order.indexOf(id) === index);
    const techniques = [];
    if (exclusive.length) techniques.push(t('专属手法') + '：' + namesOf(exclusive));
    if (report.fallbackIds.length) techniques.push(t('回退手法') + '：' + namesOf(report.fallbackIds));
    if (report.shortIds.length) techniques.push(t('短版手法') + '：' + namesOf(report.shortIds));
    if (report.transitionIds.length) techniques.push(t('过渡手法') + '：' + namesOf(report.transitionIds));
    if (report.fillerIds.length) techniques.push(t('补充手法') + '：' + namesOf(report.fillerIds));
    if (techniques.length) body.appendChild(section('专属与回退手法', techniques));

    const timing = [];
    if (report.compressed) {
      timing.push(report.savedSeconds !== null
        ? t('压缩 {n} 处按键间隔，节省 {sec} 秒', { n: report.compressed, sec: seconds(report.savedSeconds) })
        : t('压缩 {n} 处按键间隔', { n: report.compressed }));
    }
    if (report.omittedGroups.length) {
      timing.push(t('省略可选动作组：{list}', { list: report.omittedGroups.map(text => t(text)).join('、') }));
    } else if (report.omittedCount) {
      timing.push(t('省略可选动作组 {n} 组', { n: report.omittedCount }));
    }
    if (report.legacyTrimmedIds.length) {
      timing.push(t('裁剪通用回退动作：{list}', { list: namesOf(report.legacyTrimmedIds) }));
    } else if (report.legacyTrimmed) {
      timing.push(t('裁剪通用回退动作 {n} 步', { n: report.legacyTrimmed }));
    }
    if (timing.length) body.appendChild(section('按键间隔压缩', timing));

    if (report.wait) {
      body.appendChild(section('自动等待', [t('循环入口自动等待 {sec} 秒（无需按键）', { sec: seconds(report.wait) })]));
    }

    const checks = state.checks;
    if (checks) {
      const lines = [];
      if (checks.cooldown.length) lines.push(t('冷却冲突 {n} 项', { n: checks.cooldown.length }));
      else lines.push(t('未发现共鸣解放冷却冲突'));
      lines.push(...checks.cooldown);
      if (checks.switchIssues.length) lines.push(t('切人问题 {n} 项', { n: checks.switchIssues.length }));
      else lines.push(t('未发现切人问题'));
      lines.push(...checks.switchIssues);
      if (checks.other.length) {
        lines.push(t('其他提示 {n} 项', { n: checks.other.length }));
        lines.push(...checks.other);
      }
      body.appendChild(section('冷却与切人校验', lines));
    }

    if (report.candidates !== null) {
      body.appendChild(section('候选统计', [
        t('候选方案 {valid}/{total} 个通过硬性检查', {
          valid: report.validCandidates !== null ? report.validCandidates : '?',
          total: report.candidates
        })
      ]));
    }

    if (report.conditional.length) {
      body.appendChild(section('尚待实战确认的条件',
        [t('以下条件来自步骤提示或生成记录，未经实战验证：')].concat(report.conditional)));
    }

    body.appendChild(el('p', 'rot-report-foot', t('时长为本地模拟估算，非实战测量值')));
    return body;
  }

  function ensureHost() {
    if (host && host.ownerDocument === document) return host;
    let node = document.getElementById(HOST_ID);
    if (!node) {
      node = document.createElement('section');
      node.id = HOST_ID;
      const anchor = document.getElementById('timeline-container');
      if (anchor && anchor.parentNode && typeof anchor.parentNode.insertBefore === 'function') {
        anchor.parentNode.insertBefore(node, anchor);
      } else if (document.body && typeof document.body.appendChild === 'function') {
        document.body.appendChild(node);
      }
    }
    host = node;
    return host;
  }

  function render() {
    if (typeof document === 'undefined') return;
    const node = ensureHost();
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
    node.classList.add('rot-report');
    node.setAttribute('data-i18n-skip', '');
    node.hidden = !state.report;
    node.dataset.state = !state.report ? 'empty' : state.stale ? 'stale' : 'current';
    node.dataset.expanded = String(state.expanded);
    if (!state.report) return;
    node.appendChild(buildHead());
    node.appendChild(buildBody());
  }

  // 折叠/展开会整块重绘，焦点所在节点随之脱离文档；重绘后把焦点还给摘要头
  function focusHead() {
    const node = host && typeof host.querySelector === 'function' ? host.querySelector('.rot-report-head') : null;
    if (node && typeof node.focus === 'function') {
      try { node.focus(); } catch (err) { /* 焦点恢复失败不影响展开收起 */ }
    }
  }

  function focusInsideHost() {
    if (typeof document === 'undefined' || !host) return false;
    const active = document.activeElement;
    return !!(active && typeof host.contains === 'function' && host.contains(active));
  }

  function mount(node) {
    host = node && node.id === HOST_ID ? node : host;
    render();
    return host;
  }

  function setExpanded(value) {
    const next = !!value;
    if (state.expanded === next) return state.expanded;
    const keepFocus = focusInsideHost();
    state.expanded = next;
    render();
    if (keepFocus) focusHead();
    return state.expanded;
  }

  function toggle() {
    return setExpanded(!state.expanded);
  }

  return {
    BREAKDOWN,
    normalize,
    verify,
    deriveOrder,
    fingerprint,
    show,
    sync,
    clear,
    current,
    hasReport,
    mount,
    render,
    toggle,
    setExpanded,
    isExpanded: () => state.expanded
  };
})();
