/* B2 · 分轨局部更新：仅耗时变化时原地刷新摘要、已挂载列与虚拟绘制数据。 */
const TimelineLanePatch = (function () {
  'use strict';

  let viewCache = null;
  const percent = n => (100 * n) + '%';

  function envKey() {
    const lang = typeof I18n !== 'undefined' ? I18n.getLang() : 'zh';
    const keyVer = typeof AppSettingsInput !== 'undefined' && AppSettingsInput.getKeymapVersion
      ? AppSettingsInput.getKeymapVersion() : 0;
    const icon = typeof getIconStyle === 'function' ? getIconStyle() : '';
    const pack = typeof CharacterPacks !== 'undefined' && CharacterPacks.getRevision
      ? CharacterPacks.getRevision() : 0;
    return [lang, keyVer, icon, pack, JSON.stringify(CharacterModes.current())].join('|');
  }

  // 仅时长变化的编辑/撤销重做走局部更新；结构、文本、键位、语言或角色包变化仍整板重建
  function contentKey(step) {
    if (!step || typeof step !== 'object') return '';
    const copy = Object.assign({}, step);
    delete copy.duration;
    if (copy.params && typeof copy.params === 'object') {
      copy.params = Object.assign({}, copy.params);
      delete copy.params.duration;
    }
    return JSON.stringify(copy);
  }

  function warningKey(warn, segment, index) {
    const list = warn && warn[segment + ':' + index];
    if (!Array.isArray(list) || !list.length) return '';
    return list.map(w => [w.type || '', w.label || '', w.msg || ''].join('\u0001')).join('\u0002');
  }

  function snapKey(snap) {
    if (!snap) return '';
    return [
      snap.effect && snap.effect.key,
      snap.effect && snap.effect.next,
      snap.triggered,
      snap.variationFull
    ].join(',');
  }

  function cardKey(warn, segment, index, snap) {
    return warningKey(warn, segment, index) + '\u0003' + snapKey(snap);
  }

  function remember(cache) {
    viewCache = cache;
  }

  function reset() {
    viewCache = null;
  }

  function patch(container, state, sim, tools) {
    const c = viewCache;
    if (!c || c.container !== container || c.documentId !== state.documentId ||
        c.segment !== state.active || c.env !== envKey() || state.viewMode !== 'lanes') return false;
    const segment = state.active;
    const { rows, columns, notes, unassigned } = Timeline.getLanes(segment);
    const team = rows.map(r => r.charId);
    const length = columns.length;
    const count = Math.max(1, rows.length + Number(!!(notes.length || unassigned.length)));
    if (length !== c.length || team.join(',') !== c.teamKey || count !== c.count) return false;
    for (let i = 0; i < length; i += 1) {
      const col = columns[i];
      const old = c.columns[i];
      if (!old || col.type !== old.type || col.charId !== old.charId ||
          col.row !== old.row || col.index !== i) return false;
    }
    const list = state.segments[segment];
    if (!Array.isArray(list) || list.length !== length) return false;
    const contentKeys = list.map(contentKey);
    for (let i = 0; i < length; i += 1) {
      if (contentKeys[i] !== c.contentKeys[i]) return false;
    }
    const virtualNow = length >= TimelineVirtual.MIN_STEPS && !tools.searching;
    if (virtualNow !== !!c.virtual) return false;

    const oldSummary = container.querySelector('.tl-summary');
    if (!oldSummary || !TimelineSummary.refresh(oldSummary, sim, state.segments)) {
      const summary = TimelineSummary.build(sim, state.segments);
      if (oldSummary && oldSummary.parentNode) oldSummary.replaceWith(summary);
      else container.prepend(summary);
      if (c.label) summary.appendChild(c.label);
    }

    const warn = sim.byStep || {};
    const offset = segment === 'loop' ? state.segments.startup.length : 0;
    const cursor = Timeline.cursorIndex(segment);
    const warnKeys = new Array(length);
    for (let i = 0; i < length; i += 1) {
      warnKeys[i] = cardKey(warn, segment, i, sim.snapshots[offset + i]);
    }
    for (const [i, item] of c.mounted) {
      const col = columns[i];
      const wkey = warnKeys[i];
      const interval = col.start.toFixed(1) + 's  →  ' + (col.start + col.duration).toFixed(1) + 's';
      const time = item.querySelector('.lane-time');
      if (time) time.textContent = col.start.toFixed(1);
      item.classList.toggle('current', i === cursor);
      const oldCard = item.querySelector('.lane-step');
      if (wkey !== c.warnKeys[i]) {
        const nextCard = tools.createCard(i, (el, step, snap) => tools.decorate(el, step, snap, col, team));
        nextCard.dataset.interval = interval;
        nextCard.style.top = percent(((col.row ?? rows.length) + 0.5) / count);
        if (oldCard) oldCard.replaceWith(nextCard);
        else item.append(nextCard);
      } else if (oldCard) {
        oldCard.dataset.interval = interval;
        oldCard.classList.toggle('selected', state.selection.has(segment + ':' + i));
        const durEl = oldCard.querySelector('.step-dur');
        if (durEl) {
          const snap = sim.snapshots[offset + i];
          const duration = snap && Number.isFinite(snap.duration)
            ? snap.duration : Simulator.stepDuration(list[i]);
          durEl.textContent = duration.toFixed(1) + 's';
        }
      }
    }
    c.warnKeys = warnKeys;
    c.columns = columns;
    c.contentKeys = contentKeys;
    c.tools = tools;
    if (c.virtual) {
      const meta = TimelineVirtual.metaOf(c.track);
      if (meta) {
        meta.list = columns;
        meta.draw = c.draw;
      }
    }
    tools.syncCursor(container, cursor);
    return true;
  }

  return { envKey, contentKey, warningKey, cardKey, remember, reset, patch };
})();
