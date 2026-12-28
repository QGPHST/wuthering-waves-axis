/* 推荐轴百分制评分与策略：只读候选方案，不修改步骤对象、模板或用户轴。 */
const RotationStrategies = (function () {
  'use strict';
  const WEIGHTS = Object.freeze({ outro: 25, completeness: 25, order: 15, continuity: 15, uptime: 10, switches: 5, complexity: 5 });
  const PARTS = ['outro', 'completeness', 'order', 'continuity', 'uptime', 'switches', 'complexity'];
  const STRATEGY_LABELS = Object.freeze({
    'verified-team': '已验证专属配队', 'verified-mismatch': '已验证专属配队（顺序不符）',
    'fixed-handoff': '固定交接', 'multi-visit': '多次切入', 'multi-burst': '多段爆发',
    'double-output': '双输出', 'standard-relay': '常规接力'
  });
  const ELEMENT_KEY = { 气动: 'aero', 导电: 'electro', 热熔: 'fusion', 冷凝: 'glacio', 湮灭: 'havoc', 衍射: 'spectro' };
  const TYPE_KEY = [['重击', 'heavy'], ['普攻', 'normal'], ['共鸣解放', 'ultimate'], ['共鸣技能', 'resonance'], ['声骸技能', 'echo'], ['协同攻击', 'coordinated']];
  const registeredRotations = [];

  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
  function toSet(value) { if (!value || typeof value === 'string') return new Set(); return typeof value[Symbol.iterator] === 'function' ? new Set(value) : new Set(); }
  function rolesOf(c) { if (!c) return new Set(); const roles = new Set(Array.isArray(c.roles) ? c.roles : []); if (c.role) roles.add(c.role); return roles; }
  function isBuffer(c) { const roles = rolesOf(c); return !!c && (c.role === 'buffer' || (roles.has('support') && c.role !== 'output')); }
  function isOutput(c) { if (!c) return false; const roles = rolesOf(c); return c.role === 'output' || roles.has('main') || roles.has('sub'); }
  function charOf(id) { try { return typeof getChar === 'function' ? getChar(id) || null : null; } catch (error) { return null; } }

  function parseProfile(c) {
    const outroText = (c && c.kit && c.kit.outro) || '';
    const elements = new Set(); Object.keys(ELEMENT_KEY).forEach(label => { if (outroText.includes('下一位' + label + '伤害')) elements.add(ELEMENT_KEY[label]); });
    const outroTypes = new Set(); TYPE_KEY.forEach(([keyword, key]) => { if (new RegExp(keyword + '(伤害|命中|加深)').test(outroText)) outroTypes.add(key); });
    const damageText = [(c && c.kit && c.kit.core) || '', c && c.role === 'output' ? (c.notes || []).join(' ') : ''].filter(Boolean).join(' ');
    const types = new Set(); TYPE_KEY.forEach(([keyword, key]) => { if (damageText.includes(keyword)) types.add(key); });
    if (!types.size && c && c.role === 'output') types.add('normal');
    return { types: types, outro: { elements: elements, types: outroTypes, generic: /全伤害/.test(outroText), utility: /治疗|回复|回能|护盾|充能|聚怪|停滞|牵引/.test(outroText) } };
  }
  function normalizeProfile(profile, c) {
    if (!profile || typeof profile !== 'object') return parseProfile(c);
    const out = profile.outro || {};
    return { types: toSet(profile.types), outro: { elements: toSet(out.elements), types: toSet(out.types), generic: !!out.generic, utility: !!out.utility } };
  }
  function durationOf(step) {
    try {
      const d = typeof Simulator !== 'undefined' && Simulator && typeof Simulator.stepDuration === 'function' ? Simulator.stepDuration(step) : NaN;
      if (Number.isFinite(d)) return Math.max(0, d);
    } catch (error) { /* 回退到本地估算 */ }
    if (Number.isFinite(step && step.duration)) return Math.max(0, Math.min(60, step.duration));
    return step && step.type === 'switch' ? 0.3 : step && step.type === 'note' ? 0.5 : 1;
  }
  function scanSegment(rawSteps) {
    const steps = Array.isArray(rawSteps) ? rawSteps.filter(s => s && typeof s === 'object') : [];
    const blocks = []; const switches = []; const skills = []; let current = null; let implicit = 0;
    for (const step of steps) {
      if (step.type === 'switch') { switches.push(step); current = { charId: step.to, skills: [], startedBySwitch: true }; blocks.push(current); }
      else if (step.type === 'skill') {
        skills.push(step);
        if (!current || current.charId !== step.charId) {
          if (current) implicit++;
          current = { charId: step.charId, skills: [], startedBySwitch: false }; blocks.push(current);
        }
        current.skills.push(step);
      }
    }
    const visitIds = blocks.filter(b => b.skills.length).map(b => b.charId);
    const time = steps.reduce((sum, step) => sum + durationOf(step), 0);
    return { steps, switches, skills, blocks, visitIds, implicit, time, orderKey: visitIds.join('>'), lastSkillChar: skills.length ? skills[skills.length - 1].charId : null };
  }
  function operationsFor(id) {
    if (typeof CharacterOperations === 'undefined' || !CharacterOperations) return [];
    const op = CharacterOperations[id];
    return op && Array.isArray(op.sequences) ? op.sequences : [];
  }
  function hasOwn(obj, key) { return !!obj && Object.prototype.hasOwnProperty.call(obj, key); }
  function selectedSequence(charId, phase, id) {
    if (typeof id !== 'string' || !id) return null;
    return operationsFor(charId).find(seq => seq && seq.id === id && seq.status === 'verified' && (!seq.phase || seq.phase === 'both' || seq.phase === phase)) || null;
  }
  function selectedTemplateInfo(seq, visitNumber) {
    if (!seq) return null;
    const multi = seq.kind === 'multi-visit' && Array.isArray(seq.visits) && seq.visits.length > 0;
    const visit = multi ? seq.visits[visitNumber - 1] || null : seq;
    const last = !multi || (!!visit && visitNumber === seq.visits.length);
    return { exitTarget: visit && hasOwn(visit, 'exitTarget') ? visit.exitTarget || null : (last ? seq.exitTarget || null : null),
      placement: (visit && visit.placement) || seq.placement || null, entryConditions: (visit && visit.entryConditions) || seq.entryConditions || [],
      exitConditions: (visit && visit.exitConditions) || seq.exitConditions || [] };
  }
  function addSelectedUse(facts, phase, entry) {
    if (!entry || typeof entry !== 'object' || typeof entry.charId !== 'string' || !entry.charId) return;
    if (entry.phase && entry.phase !== 'both' && entry.phase !== phase) return;
    const countKey = phase + '|' + entry.charId, state = facts.counts.get(countKey) || { current: 0 };
    const filler = entry.kind === 'filler' || entry.placement === 'filler';
    const explicitVisit = Number.isInteger(entry.visitNumber) && entry.visitNumber > 0 ? entry.visitNumber : 0;
    let visit;
    if (filler) visit = explicitVisit || Math.max(1, state.current);
    else { state.current = explicitVisit || state.current + 1; visit = state.current; }
    facts.counts.set(countKey, state);
    const seq = selectedSequence(entry.charId, phase, entry.id), info = selectedTemplateInfo(seq, visit);
    const exitTarget = hasOwn(entry, 'exitTarget') ? entry.exitTarget || null : (info && info.exitTarget) || null;
    const placement = hasOwn(entry, 'placement') ? entry.placement || null : (info && info.placement) || null;
    const key = phase + '|' + entry.charId + '|' + visit, existing = facts.visits.get(key);
    if (existing) {
      if (exitTarget) existing.exitTarget = exitTarget;
      if (placement) existing.placement = placement;
    } else facts.visits.set(key, { charId: entry.charId, phase: phase, visitNumber: visit, kind: entry.kind || (seq && seq.kind) || 'basic',
      id: entry.id || (seq && seq.id) || null, exitTarget: exitTarget, placement: placement,
      entryConditions: (entry.entryConditions || (info && info.entryConditions) || []).slice(),
      exitConditions: (entry.exitConditions || (info && info.exitConditions) || []).slice() });
    if (placement === 'lead-first') facts.leadIds.add(entry.charId);
  }
  function handoffFacts(selectedUses) {
    const facts = { visits: new Map(), leadIds: new Set(), counts: new Map() };
    if (!selectedUses || typeof selectedUses !== 'object') return facts;
    if (Array.isArray(selectedUses)) {
      selectedUses.forEach(entry => { if (entry && (entry.phase === 'startup' || entry.phase === 'loop')) addSelectedUse(facts, entry.phase, entry); });
      return facts;
    }
    ['startup', 'loop'].forEach(phase => {
      (Array.isArray(selectedUses[phase]) ? selectedUses[phase] : []).forEach(entry => addSelectedUse(facts, phase, entry));
    });
    return facts;
  }
  function requiresExitFor(facts, phase, charId, visit) {
    const info = facts && facts.visits.get(phase + '|' + charId + '|' + visit);
    return !!info && info.exitTarget === 'main-output';
  }
  function normalizeRotation(def) {
    if (!def || def.verified !== true) return null;
    const members = Array.from(new Set((Array.isArray(def.members) ? def.members : Array.isArray(def.team) ? def.team : []).filter(id => typeof id === 'string' && id)));
    const source = def.source || def.evidence || def.reviewedBy || def.review;
    if (!members.length || typeof source !== 'string' || !source.trim()) return null;
    const pickOrder = value => Array.isArray(value) && value.length && value.every(id => typeof id === 'string' && members.includes(id)) ? value.slice() : null;
    const order = pickOrder(def.order) || pickOrder(def.sequence);
    return { id: typeof def.id === 'string' && def.id ? def.id : members.join('+'), name: typeof def.name === 'string' ? def.name : '', verified: true, members: members, order: order, startupOrder: pickOrder(def.startupOrder) || order, loopOrder: pickOrder(def.loopOrder) || order, source: source.trim() };
  }
  function globalRotations() {
    let raw = null;
    try { raw = typeof TeamRotations !== 'undefined' && TeamRotations ? TeamRotations : (typeof TEAM_ROTATIONS !== 'undefined' && TEAM_ROTATIONS ? TEAM_ROTATIONS : null); } catch (error) { raw = null; }
    if (!raw) return [];
    return Array.isArray(raw) ? raw : Array.isArray(raw.rotations) ? raw.rotations : Array.isArray(raw.teams) ? raw.teams : [];
  }
  function rotationsFor(args) {
    let rawList;
    if (args && args.teamRotations !== undefined) rawList = Array.isArray(args.teamRotations) ? args.teamRotations : (args.teamRotations && Array.isArray(args.teamRotations.rotations) ? args.teamRotations.rotations : []);
    else rawList = registeredRotations.concat(globalRotations());
    return rawList.map(normalizeRotation).filter(Boolean);
  }
  function orderMatches(expected, actual) { return !expected || !expected.length || (expected.length === actual.length && expected.every((id, i) => id === actual[i])); }
  function findVerified(args, ids, scans) {
    const rotations = rotationsFor(args);
    if (!rotations.length) return null;
    const teamKey = ids.slice().sort().join('|');
    let fallback = null;
    for (const rotation of rotations) {
      if (rotation.members.slice().sort().join('|') !== teamKey) continue;
      if (!fallback) fallback = rotation;
      const startupOk = !scans.startup.visitIds.length || orderMatches(rotation.startupOrder, scans.startup.visitIds);
      const loopOk = !scans.loop.visitIds.length || orderMatches(rotation.loopOrder, scans.loop.visitIds);
      if (startupOk && loopOk) return { entry: rotation, matched: true };
    }
    return fallback ? { entry: fallback, matched: false } : null;
  }
  function hasRepeat(scan) { const seen = new Set(); for (const id of scan.visitIds) { if (seen.has(id)) return true; seen.add(id); } return false; }
  function isMultiUltStep(step) { return step.action === 'ultimate' && typeof step.variant === 'string' && /^ultimate\d+/.test(step.variant); }
  function burstChars(scans) {
    const found = new Set();
    [scans.startup, scans.loop].forEach(scan => {
      const perChar = new Map();
      scan.skills.forEach(step => {
        if (step.action !== 'ultimate') return;
        if (!perChar.has(step.charId)) perChar.set(step.charId, []);
        perChar.get(step.charId).push(step);
      });
      perChar.forEach((list, id) => { if (list.length >= 2 || list.some(isMultiUltStep)) found.add(id); });
    });
    return found;
  }
  function hasMultiBurst(scan, id) { const ults = scan.skills.filter(step => step.charId === id && step.action === 'ultimate'); return ults.length >= 2 || ults.some(isMultiUltStep); }
  function fixedHandoffCheck(chars, scans, charMap, facts) {
    let total = 0; let valid = 0;
    const violations = []; const pending = [];
    ['startup', 'loop'].forEach(phase => {
      const blocks = scans[phase].blocks.filter(b => b.skills.length);
      const seen = new Map();
      blocks.forEach((block, index) => {
        const visit = (seen.get(block.charId) || 0) + 1; seen.set(block.charId, visit);
        if (!requiresExitFor(facts, phase, block.charId, visit)) return;
        total++;
        let next = blocks[index + 1] || (phase === 'loop' ? blocks[0] : scans.loop.blocks.find(b => b.skills.length));
        const nextChar = next ? charMap.get(next.charId) : null;
        const label = phase + ' ' + block.charId + ' 第' + visit + '次登场';
        if (nextChar && rolesOf(nextChar).has('main')) { valid++; return; }
        // 只有队内存在「另一位」主C时才算违规；自身/无主C时保留候选并标注主C未确认
        const otherMain = chars.some(c => c.id !== block.charId && rolesOf(c).has('main'));
        if (otherMain) violations.push(label + '未交接至主C');
        else pending.push(label + '要求交接主C，但主C未确认');
      });
    });
    return { total: total, valid: valid, ratio: total ? valid / total : 1, violations: violations, pending: pending };
  }
  function handoffFit(sourceChar, targetChar, profileGetter) {
    if (!sourceChar || !targetChar) return { fit: 0, kind: 'none' };
    const out = profileGetter(sourceChar).outro || {};
    const targetProfile = profileGetter(targetChar);
    const element = !!targetChar.element && out.elements.has(targetChar.element);
    let type = false;
    out.types.forEach(item => { if (targetProfile.types.has(item)) type = true; });
    if (element || type) return { fit: 1, kind: 'strong', element: element, type: type };
    if (out.generic) return { fit: 0.7, kind: 'generic' };
    return out.utility ? { fit: 0.4, kind: 'utility' } : { fit: 0, kind: 'none' };
  }
  function outroFeatures(scans, charMap, profileGetter) {
    const transitions = [];
    [scans.startup, scans.loop].forEach(scan => {
      const blocks = scan.blocks.filter(b => b.skills.length);
      for (let i = 0; i < blocks.length - 1; i++) if (blocks[i].charId !== blocks[i + 1].charId) transitions.push([blocks[i].charId, blocks[i + 1].charId]);
    });
    const counts = { strong: 0, generic: 0, utility: 0, none: 0 }; let fitSum = 0;
    transitions.forEach(([from, to]) => { const fit = handoffFit(charMap.get(from), charMap.get(to), profileGetter); counts[fit.kind]++; fitSum += fit.fit; });
    const raw = transitions.length ? 25 * (fitSum / transitions.length) : 12.5;
    const text = transitions.length ? `延奏衔接 ${transitions.length} 段：强适配 ${counts.strong}、全伤 ${counts.generic}、功能 ${counts.utility}、无适配 ${counts.none}` : '单人队无队伍延奏衔接，按中位计';
    return { raw: raw, transitions: transitions.length, counts: counts, text: text };
  }
  function completenessFeatures(args, ids) {
    const n = ids.length || 1;
    let legacy = toSet(args.legacyIds);
    if (args.legacyIds === undefined && typeof CharacterOperations !== 'undefined') {
      legacy = new Set(ids.filter(id => {
        const ops = operationsFor(id);
        return !ops.some(seq => seq && seq.status === 'verified' &&
          (!seq.phase || seq.phase === 'both' || seq.phase === 'startup' || seq.phase === 'loop'));
      }));
    }
    const shortSet = toSet(args.shortIds);
    const legacyCount = ids.filter(id => legacy.has(id)).length;
    const shortCount = ids.filter(id => shortSet.has(id)).length;
    const omitted = Array.isArray(args.omittedGroups) ? args.omittedGroups.length : Number.isFinite(args.omittedGroups) ? Math.max(0, args.omittedGroups) : 0;
    const raw = 18 * Math.max(0, (n - legacyCount) / n) + 4 * Math.max(0, 1 - shortCount * 0.5 / n) + 3 * Math.max(0, 1 - omitted * 0.25);
    return { raw: raw, legacyCount: legacyCount, shortCount: shortCount, omitted: omitted, n: n,
      text: `已核实模板 ${n - legacyCount}/${n} 人，回退 ${legacyCount} 人，短版 ${shortCount} 人，省略 ${omitted} 组` };
  }
  function orderFeatures(ids, chars, scans, facts, strategyKey, fixedInfo, burstSet) {
    const charMap = new Map(ids.map((id, index) => [id, chars[index]]));
    const roleOfId = id => rolesOf(charMap.get(id));
    const blocks = (scans.startup.visitIds.length ? scans.startup : scans.loop).blocks.filter(b => b.skills.length);
    const mainIds = ids.filter(id => roleOfId(id).has('main')); const outputIds = ids.filter(id => isOutput(charMap.get(id)));
    const subIds = ids.filter(id => roleOfId(id).has('sub')); const bufferIds = ids.filter(id => isBuffer(charMap.get(id)));
    const anchors = mainIds.length ? mainIds : outputIds;
    let mainLast = 1;
    if (blocks.length && anchors.length) mainLast = anchors.includes(blocks[blocks.length - 1].charId) ? 1 : 0;
    let bufferEarly = 1;
    if (blocks.length && bufferIds.length && anchors.length) {
      const firstAnchor = blocks.findIndex(b => anchors.includes(b.charId));
      const before = blocks.slice(0, firstAnchor < 0 ? blocks.length : firstAnchor);
      bufferEarly = bufferIds.filter(id => before.some(b => b.charId === id)).length / bufferIds.length;
    }
    let subToMain = 1;
    if (blocks.length && subIds.length && mainIds.length) {
      let ok = 0;
      subIds.forEach(id => blocks.forEach((block, index) => {
        const next = blocks[index + 1];
        if (block.charId === id && next && mainIds.includes(next.charId)) ok++;
      }));
      subToMain = clamp(ok / Math.max(1, blocks.filter(b => subIds.includes(b.charId)).length), 0, 1);
    }
    const leadIds = ids.filter(id => facts.leadIds.has(id));
    let leadOrder = 1;
    if (blocks.length && leadIds.length) leadOrder = leadIds.includes(blocks[0].charId) ? 1 : 0;
    const activeSegments = [scans.startup, scans.loop].filter(seg => seg.skills.length);
    let visitCoverage = 1; let outputCoverage = 1;
    if (ids.length && activeSegments.length) {
      let visited = 0;
      ids.forEach(id => { if (activeSegments.every(seg => seg.blocks.some(b => b.charId === id && b.skills.length))) visited++; });
      visitCoverage = visited / ids.length;
      const outputAnchors = mainIds.length >= 2 ? mainIds : outputIds;
      if (outputAnchors.length) {
        let outputCount = 0;
        outputAnchors.forEach(id => { if (activeSegments.every(seg => seg.blocks.some(b => b.charId === id && b.skills.length))) outputCount++; });
        outputCoverage = outputCount / outputAnchors.length;
      }
    }
    const patternSame = scans.startup.orderKey && scans.loop.orderKey
      ? (scans.startup.orderKey === scans.loop.orderKey ? 1 : 0) : (scans.startup.orderKey || scans.loop.orderKey ? 0.5 : 0);
    let burstRatio = 1;
    if (strategyKey === 'multi-burst' && burstSet.size) {
      const list = [...burstSet];
      burstRatio = list.filter(id => hasMultiBurst(scans.startup, id) && hasMultiBurst(scans.loop, id)).length / list.length;
    }
    const handoffRatio = fixedInfo.total ? fixedInfo.ratio : 1;
    let raw, text;
    if (strategyKey === 'fixed-handoff') {
      raw = 5 * handoffRatio + 4 * mainLast + 3 * subToMain + 3 * bufferEarly;
      text = `固定交接：核实交接 ${fixedInfo.valid}/${fixedInfo.total || 1}、主C收尾 ${mainLast ? '是' : '否'}、副C→主C ${subToMain.toFixed(2)}、辅助前置 ${bufferEarly.toFixed(2)}`;
      if (fixedInfo.pending.length) text += `、主C未确认 ${fixedInfo.pending.length} 处`;
    } else if (strategyKey === 'multi-visit') {
      raw = 4 * leadOrder + 3 * visitCoverage + 3 * patternSame + 2 * bufferEarly + 3 * mainLast;
      text = `多次切入：首出 ${leadOrder ? '符合' : '不符'}、两段覆盖 ${visitCoverage.toFixed(2)}、循环同序 ${patternSame.toFixed(2)}、辅助前置 ${bufferEarly.toFixed(2)}、主C收尾 ${mainLast ? '是' : '否'}`;
    } else if (strategyKey === 'multi-burst') {
      raw = 5 * burstRatio + 4 * mainLast + 3 * subToMain + 3 * bufferEarly;
      text = `多段爆发：多段终结保留 ${burstRatio.toFixed(2)}、主C收尾 ${mainLast ? '是' : '否'}、副C→主C ${subToMain.toFixed(2)}、辅助前置 ${bufferEarly.toFixed(2)}`;
    } else if (strategyKey === 'double-output') {
      raw = 4 * bufferEarly + 3 * subToMain + 2 * mainLast + 4 * outputCoverage + 2 * leadOrder;
      text = `双输出：辅助前置 ${bufferEarly.toFixed(2)}、双输出覆盖 ${outputCoverage.toFixed(2)}、副C→主C ${subToMain.toFixed(2)}、主C收尾 ${mainLast ? '是' : '否'}、首出 ${leadOrder ? '符合' : '不符'}`;
    } else {
      raw = 5 * bufferEarly + 4 * subToMain + 3 * mainLast + 3 * leadOrder;
      text = `常规接力：辅助前置 ${bufferEarly.toFixed(2)}、副C→主C ${subToMain.toFixed(2)}、主C收尾 ${mainLast ? '是' : '否'}、固定首出/交接 ${leadOrder ? '符合' : '不符'}`;
    }
    return { raw: raw, text: text, bufferEarly: bufferEarly, subToMain: subToMain, mainLast: mainLast, leadOrder: leadOrder, visitCoverage: visitCoverage, outputCoverage: outputCoverage, patternSame: patternSame, burstRatio: burstRatio, handoffRatio: handoffRatio };
  }
  function continuityFeatures(ids, scans, strategyKey, burstSet, effectiveWait) {
    const blocks = scans.loop.blocks.filter(b => b.skills.length);
    const lastAction = scans.loop.steps.filter(s => s.type !== 'note').slice(-1)[0];
    let wrap = 0;
    if (scans.loop.skills.length) {
      const lastSkill = !!lastAction && lastAction.type === 'skill';
      const different = ids.length > 1 && blocks.length ? blocks[0].charId !== blocks[blocks.length - 1].charId : true;
      wrap = lastSkill && different ? 1 : (lastSkill ? 0.5 : 0);
    }
    let join = 0;
    if (scans.startup.skills.length && scans.loop.skills.length) join = (scans.startup.lastSkillChar === scans.loop.lastSkillChar ? 0.5 : 0) + (scans.startup.orderKey === scans.loop.orderKey ? 0.5 : 0);
    else if (scans.startup.skills.length || scans.loop.skills.length) join = 0.5;
    const waitRatio = clamp(1 - effectiveWait / 10, 0, 1);
    let burstChain = 1;
    if (strategyKey === 'multi-burst' && burstSet.size) {
      const list = [...burstSet];
      burstChain = list.filter(id => scans.startup.skills.some(s => s.charId === id && s.action === 'ultimate') && scans.loop.skills.some(s => s.charId === id && s.action === 'ultimate')).length / list.length;
    }
    const raw = strategyKey === 'multi-burst' ? 5 * wrap + 3 * join + 5 * waitRatio + 2 * burstChain : 7 * wrap + 3 * join + 5 * waitRatio;
    return { raw: raw, wrap: wrap, join: join, waitRatio: waitRatio, burstChain: burstChain, text: `循环回卷 ${wrap.toFixed(2)}、启动/循环收尾与顺序衔接 ${join.toFixed(2)}、有效等待 ${effectiveWait.toFixed(1)}s、多段衔接 ${burstChain.toFixed(2)}` };
  }
  function uptimeFeatures(scans, effectiveWait, waitInSteps) {
    const skillTime = scans.startup.skills.reduce((sum, s) => sum + durationOf(s), 0) + scans.loop.skills.reduce((sum, s) => sum + durationOf(s), 0);
    const totalTime = scans.startup.time + scans.loop.time + Math.max(0, effectiveWait - waitInSteps);
    const skillCount = scans.startup.skills.length + scans.loop.skills.length;
    const allCount = scans.startup.steps.length + scans.loop.steps.length;    const ratio = totalTime > 0 ? clamp(skillTime / totalTime, 0, 1) : (allCount ? clamp(skillCount / allCount, 0, 1) : 0);
    return { raw: 10 * ratio, skillTime: skillTime, totalTime: totalTime, ratio: ratio, text: `有效操作 ${skillTime.toFixed(1)}s / 总模拟 ${totalTime.toFixed(1)}s = ${(ratio * 100).toFixed(1)}%` };
  }
  function switchFeatures(ids, scans) {
    let switchBlocks = 0; let validBlocks = 0; let switchCount = 0;
    [scans.startup, scans.loop].forEach(scan => {
      switchCount += scan.switches.length;
      scan.blocks.forEach(block => {
        if (!block.startedBySwitch) return;
        switchBlocks++;
        if (block.skills.length && block.skills.every(s => s.charId === block.charId)) validBlocks++;
      });
    });
    const validity = switchBlocks ? validBlocks / switchBlocks : 1;
    const active = [scans.startup, scans.loop].filter(seg => seg.skills.length);
    let covered = 0;
    ids.forEach(id => { if (active.length && active.every(seg => seg.blocks.some(b => b.charId === id && b.skills.length))) covered++; });
    const coverage = ids.length ? covered / ids.length : 0;
    return { raw: 5 * (0.7 * validity + 0.3 * coverage), validity: validity, coverage: coverage, switchBlocks: switchBlocks, validBlocks: validBlocks, switchCount: switchCount, text: `有效切人块 ${validBlocks}/${switchBlocks || 1}，队员两段覆盖 ${covered}/${ids.length || 1}，切人步骤 ${switchCount} 次` };
  }
  function complexityFeatures(scans, effectiveWait) {
    const skills = scans.startup.skills.concat(scans.loop.skills); const switchCount = scans.startup.switches.length + scans.loop.switches.length;
    const noteCount = scans.startup.steps.concat(scans.loop.steps).filter(s => s.type === 'note').length;
    const longPress = skills.filter(s => (Number.isFinite(s.holdMs) && s.holdMs > 0) || (typeof s.hint === 'string' && s.hint.includes('长按'))).length;
    const load = skills.length + switchCount * 0.75 + noteCount * 0.5 + effectiveWait * 0.15;
    const penalty = Math.min(3.5, Math.max(0, load - 16) * 0.1) + Math.min(0.75, longPress * 0.25);
    return { raw: clamp(5 - penalty, 0, 5), load: load, longPress: longPress, text: `操作负载 ${load.toFixed(1)}（技能 ${skills.length}、切人 ${switchCount}、等待 ${effectiveWait.toFixed(1)}s、长按/标注 ${longPress}）` };
  }
  function score(args) {
    const opts = args && typeof args === 'object' ? args : {};
    const ids = Array.isArray(opts.ids) ? Array.from(new Set(opts.ids.filter(id => typeof id === 'string' && id))) : [];
    const startupSteps = Array.isArray(opts.startupSteps) ? opts.startupSteps : [];
    const loopSteps = Array.isArray(opts.loopSteps) ? opts.loopSteps : [];
    const scans = { startup: scanSegment(startupSteps), loop: scanSegment(loopSteps) };
    const chars = ids.map(id => charOf(id) || { id, name: id, element: '', role: '', roles: [], kit: {}, notes: [] });
    const charMap = new Map(ids.map((id, index) => [id, chars[index]]));
    const facts = handoffFacts(opts.selectedUses);
    const profileCache = new Map();
    const profileGetter = c => {
      if (!c) return parseProfile(c);
      if (profileCache.has(c.id)) return profileCache.get(c.id);
      let profile = null;
      if (typeof opts.profileOf === 'function') {
        try { profile = normalizeProfile(opts.profileOf(c), c); } catch (error) { profile = null; }
      }
      if (!profile) profile = parseProfile(c);
      profileCache.set(c.id, profile);
      return profile;
    };

    const fixedInfo = fixedHandoffCheck(chars, scans, charMap, facts);
    const verified = findVerified(opts, ids, scans);
    const burstSet = burstChars(scans);
    let strategyKey, strategyLabel;
    const strategyTraits = []; let multiVisit = !!opts.multi;
    if (verified) {
      strategyKey = verified.matched ? 'verified-team' : 'verified-mismatch';
      strategyLabel = verified.matched ? (verified.entry.name ? STRATEGY_LABELS['verified-team'] + ' · ' + verified.entry.name : STRATEGY_LABELS['verified-team']) : STRATEGY_LABELS['verified-mismatch'];
    } else {
      const fixed = fixedInfo.total > 0;
      multiVisit = multiVisit || hasRepeat(scans.startup) || hasRepeat(scans.loop);
      const multiBurst = burstSet.size > 0;
      const mainCount = chars.filter(c => rolesOf(c).has('main')).length;
      const outputCount = chars.filter(isOutput).length;
      const doubleOutput = mainCount >= 2 || (outputCount >= 2 && mainCount === 0);
      if (fixed) strategyTraits.push('fixed-handoff');
      if (multiVisit) strategyTraits.push('multi-visit');
      if (multiBurst) strategyTraits.push('multi-burst');
      if (doubleOutput) strategyTraits.push('double-output');
      strategyKey = fixed ? 'fixed-handoff' : multiVisit ? 'multi-visit' : multiBurst ? 'multi-burst' : doubleOutput ? 'double-output' : 'standard-relay';
      strategyLabel = STRATEGY_LABELS[strategyKey];
    }

    const conflicts = []; const idSet = new Set(ids);
    if (!ids.length) conflicts.push('队伍为空');
    let totalSkills = 0;
    const hasSimulator = typeof Simulator !== 'undefined' && Simulator && typeof Simulator.stepDuration === 'function';
    let waitInSteps = 0;
    ['startup', 'loop'].forEach(phase => {
      const scan = scans[phase];
      totalSkills += scan.skills.length;
      scan.skills.forEach(step => { if (!idSet.has(step.charId)) conflicts.push(phase + ' 技能归属不在队伍：' + step.charId); });
      scan.switches.forEach(step => { if (!idSet.has(step.to)) conflicts.push(phase + ' 切人目标不在队伍：' + step.to); });
      if (scan.implicit) conflicts.push(phase + ' 存在未切人连续技能或技能归属不符');
      scan.blocks.forEach(block => { if (block.startedBySwitch && !block.skills.length) conflicts.push(phase + ' 存在空切人：' + block.charId); });
      for (let i = 1; i < scan.switches.length; i++) { if (scan.switches[i].to === scan.switches[i - 1].to) conflicts.push(phase + ' 连续切向同一角色：' + scan.switches[i].to); }
      const baseUlt = new Map();
      scan.skills.forEach(step => { if (step.action === 'ultimate' && !step.variant) baseUlt.set(step.charId, (baseUlt.get(step.charId) || 0) + 1); });
      baseUlt.forEach((count, id) => { if (count > 1) conflicts.push(phase + ' 同段重复共鸣解放：' + id); });
      scan.steps.forEach(step => { if (step.type === 'note' && Number.isFinite(step.duration)) waitInSteps += Math.max(0, step.duration); });
      if (hasSimulator && scan.time > 30.05) conflicts.push(phase + ' 估算时长超过30秒：' + scan.time.toFixed(1) + 's');
    });
    if (!totalSkills) conflicts.push('没有技能步骤');
    conflicts.push(...fixedInfo.violations);

    const givenWait = Number.isFinite(opts.wait) ? Math.max(0, opts.wait) : 0;
    const effectiveWait = Math.max(givenWait, waitInSteps);
    const outro = outroFeatures(scans, charMap, profileGetter);
    const completeness = completenessFeatures(opts, ids);
    const order = orderFeatures(ids, chars, scans, facts, strategyKey, fixedInfo, burstSet);
    const continuity = continuityFeatures(ids, scans, strategyKey, burstSet, effectiveWait);
    const uptime = uptimeFeatures(scans, effectiveWait, waitInSteps);
    const switches = switchFeatures(ids, scans);
    const complexity = complexityFeatures(scans, effectiveWait);

    const raw = { outro: outro.raw, completeness: completeness.raw, order: order.raw, continuity: continuity.raw, uptime: uptime.raw, switches: switches.raw, complexity: complexity.raw };
    const reasons = { outro: outro.text, completeness: completeness.text, order: order.text, continuity: continuity.text, uptime: uptime.text, switches: switches.text, complexity: complexity.text };
    const eligible = conflicts.length === 0;
    const verifiedMatch = !!(verified && verified.matched);
    if (eligible && verified && verified.matched) {
      raw.outro = WEIGHTS.outro; raw.completeness = WEIGHTS.completeness; raw.order = WEIGHTS.order; raw.continuity = WEIGHTS.continuity; raw.switches = WEIGHTS.switches;
      reasons.order = `已验证整队资料（${verified.entry.source}）：顺序匹配 ${verified.entry.order ? verified.entry.order.join('→') : '队伍成员'}，按核实衔接优先`;
      if (!verified.entry.order) reasons.order += '（资料未限定具体顺序）';
    } else if (eligible && verified) {
      raw.order *= 0.4; raw.continuity *= 0.6;
      reasons.order += '；与已验证整队顺序不符，顺序分降权';
    }
    if (!eligible) PARTS.forEach(part => { raw[part] = 0; reasons[part] = '存在硬性冲突，不计分：' + conflicts[0]; });

    const breakdown = {};
    let totalTenths = 0;
    PARTS.forEach(part => {
      const max = WEIGHTS[part];
      const tenths = eligible ? clamp(Math.round(clamp(raw[part], 0, max) * 10), 0, max * 10) : 0;
      breakdown[part] = tenths / 10;
      totalTenths += tenths;
    });
    const orderList = scans.startup.visitIds.length ? scans.startup.visitIds : scans.loop.visitIds;
    return {
      score: totalTenths / 10, breakdown: breakdown, strategy: strategyLabel, eligible: eligible, hardConflicts: conflicts,
      strategyKey: strategyKey, strategyTraits: strategyTraits.map(key => STRATEGY_LABELS[key]), reasons: reasons,
      detail: {
        order: orderList.slice(), loopOrder: scans.loop.visitIds.slice(), wait: effectiveWait, verifiedMatch: verifiedMatch,
        pending: fixedInfo.pending.slice(),
        verifiedTeam: verified ? { id: verified.entry.id, name: verified.entry.name, source: verified.entry.source, order: verified.entry.order } : null,
        features: {
          outroTransitions: outro.transitions, bufferEarly: order.bufferEarly, subToMain: order.subToMain, mainLast: order.mainLast,
          patternSame: order.patternSame, outputCoverage: order.outputCoverage, burstRatio: order.burstRatio,
          handoffValid: fixedInfo.valid, handoffTotal: fixedInfo.total, wrap: continuity.wrap, join: continuity.join,
          switchValidity: switches.validity, switchCoverage: switches.coverage, skillTime: uptime.skillTime,
          totalTime: uptime.totalTime, complexityLoad: complexity.load
        },
        multi: multiVisit, shortIds: Array.from(toSet(opts.shortIds)), legacyIds: Array.from(toSet(opts.legacyIds))
      }
    };
  }
  function rank(candidates, defaults) {
    const list = Array.isArray(candidates) ? candidates : [];
    const scored = [];
    list.forEach((candidate, index) => {
      const args = Object.assign({}, defaults && typeof defaults === 'object' ? defaults : {}, candidate && typeof candidate === 'object' ? candidate : {});
      scored.push({ index: index, candidate: candidate, evaluation: score(args) });
    });
    const eligible = scored.filter(item => item.evaluation.eligible !== false);
    eligible.sort((a, b) => {
      const diff = b.evaluation.score - a.evaluation.score;
      if (Math.abs(diff) > 1e-9) return diff;
      const av = a.evaluation.detail && a.evaluation.detail.verifiedMatch ? 1 : 0;
      const bv = b.evaluation.detail && b.evaluation.detail.verifiedMatch ? 1 : 0;
      if (av !== bv) return bv - av;
      const aw = Number(a.evaluation.detail && a.evaluation.detail.wait) || 0;
      const bw = Number(b.evaluation.detail && b.evaluation.detail.wait) || 0;
      return aw !== bw ? aw - bw : a.index - b.index;
    });
    return eligible;
  }
  function select(candidates, defaults) { const ranked = rank(candidates, defaults); return ranked.length ? ranked[0] : null; }
  function registerTeamRotation(def) {
    const normalized = normalizeRotation(def);
    if (!normalized) return null;
    const index = registeredRotations.findIndex(item => item.id === normalized.id);
    if (index >= 0) registeredRotations[index] = normalized;
    else registeredRotations.push(normalized);
    return normalized;
  }
  function clearTeamRotations() { registeredRotations.length = 0; }

  return { WEIGHTS: WEIGHTS, PARTS: PARTS, STRATEGY_LABELS: STRATEGY_LABELS, score: score, rank: rank, select: select, registerTeamRotation: registerTeamRotation, clearTeamRotations: clearTeamRotations };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = RotationStrategies;