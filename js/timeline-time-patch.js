/* UI-03 · 时间轴仅耗时变化的原地刷新：复用刻度 / 轨道 / 已挂载卡片，结构变化仍整段重建。 */
const TimelineTimePatch = (function () {
  'use strict';

  let viewCtx = null;
  const t = (key, params) => (typeof I18n !== 'undefined' && I18n.t ? I18n.t(key, params) : key);

  function stepSigPart(step) {
    if (!step || typeof step !== 'object') return step;
    const copy = Object.assign({}, step);
    delete copy.duration;
    if (copy.params && typeof copy.params === 'object') {
      copy.params = Object.assign({}, copy.params);
      delete copy.params.duration;
    }
    return copy;
  }

  function signature(state) {
    const team = typeof App !== 'undefined' ? App.getTeam() : [];
    const ids = new Set(team);
    state.segments.startup.concat(state.segments.loop).forEach(st => {
      const id = st && st.type === 'switch' ? st.to : st && st.charId;
      if (typeof id === 'string' && id) ids.add(id);
    });
    const chars = Array.from(ids).map(id => {
      const c = typeof getChar === 'function' ? getChar(id) : null;
      return c ? [c.id, c.name, c.resonanceCdKnown, c.ultimateCdKnown,
        c.skills && c.skills.resonance && c.skills.resonance.cd,
        c.skills && c.skills.ultimate && c.skills.ultimate.cd] : id;
    });
    const lang = typeof I18n !== 'undefined' ? I18n.getLang() : 'zh';
    const query = document.getElementById('ae-step-search')?.value.trim() || '';
    const keyVer = typeof AppSettingsInput !== 'undefined' && AppSettingsInput.getKeymapVersion
      ? AppSettingsInput.getKeymapVersion() : 0;
    const icon = typeof getIconStyle === 'function' ? getIconStyle() : '';
    const pack = typeof CharacterPacks !== 'undefined' && CharacterPacks.getRevision
      ? CharacterPacks.getRevision() : 0;
    const modes = typeof CharacterModes !== 'undefined' ? JSON.stringify(CharacterModes.current()) : '';
    return JSON.stringify([state.documentId, state.active,
      state.segments.startup.map(stepSigPart), state.segments.loop.map(stepSigPart),
      team, chars, typeof CHARACTERS !== 'undefined' ? CHARACTERS.length : 0,
      lang, query, keyVer, icon, pack, modes, state.pxPerSec]);
  }

  function remember(container, state) {
    viewCtx = {
      container,
      documentId: state.documentId,
      baseSig: signature(state),
      reuse: { startup: {}, loop: {} }
    };
  }

  function reset() {
    viewCtx = null;
  }

  function syncRuler(ruler, layoutInfo) {
    if (!ruler) return;
    if (ruler._p4w !== layoutInfo.totalWidth) {
      ruler.style.width = layoutInfo.totalWidth + 'px';
      ruler._p4w = layoutInfo.totalWidth;
    }
    const ticks = layoutInfo.ticks;
    const children = ruler.children;
    for (let i = 0; i < ticks.length; i += 1) {
      const info = ticks[i];
      let tick = children[i];
      if (!tick) {
        tick = document.createElement('div');
        ruler.appendChild(tick);
      }
      const cls = 'time-tick' + (info.sec === 0 ? ' at-start' : '');
      if (tick._p4cls !== cls) {
        tick.className = cls;
        tick._p4cls = cls;
      }
      if (tick._p4x !== info.x) {
        tick.style.left = info.x + 'px';
        tick._p4x = info.x;
      }
      if (tick._p4sec !== info.sec) {
        tick.textContent = info.sec + 's';
        tick._p4sec = info.sec;
      }
    }
    for (let i = children.length - 1; i >= ticks.length; i -= 1) children[i].remove();
  }

  function stripWarnings(card) {
    card.classList.remove('has-warning');
    delete card.dataset.warningCount;
    card.querySelectorAll('.step-warn-badge').forEach(node => node.remove());
    const base = TimelineTimeView.baseTips.get(card) || '';
    card.dataset.tip = base;
    card.setAttribute('aria-label', base);
  }

  function baseTipOf(card, step, index, duration, status) {
    const actionEl = card.querySelector('.time-action');
    const subEl = card.querySelector('.time-char');
    const keyEl = card.querySelector('.time-keycap');
    const actionText = actionEl ? actionEl.textContent : '';
    const subText = subEl ? subEl.textContent : '';
    const keyLabel = keyEl ? keyEl.textContent : '';
    const titleText = step.type === 'note' ? actionText
      : (step.type === 'switch' ? `${t('切换')} → ${subText}` : `${subText} · ${actionText}`);
    const hintText = step.hint || (step.params && step.params.hint) || '';
    return [String(index + 1), titleText, keyLabel, duration.toFixed(1) + 's', hintText, status.detail]
      .filter(Boolean).join(' · ');
  }

  function updateCard(card, step, index, item, snap, selected, current, warnList) {
    const prev = card._timeView || (card._timeView = {});
    if (prev.x !== item.x) { card.style.left = item.x + 'px'; prev.x = item.x; }
    if (prev.w !== item.width) { card.style.width = item.width + 'px'; prev.w = item.width; }
    if (prev.h !== TimelineTimeView.BLOCK_HEIGHT) {
      card.style.top = '0';
      card.style.height = TimelineTimeView.BLOCK_HEIGHT + 'px';
      card.style.marginRight = '0';
      card.style.flexShrink = '0';
      card.classList.add('time-block');
      prev.h = TimelineTimeView.BLOCK_HEIGHT;
    }
    const durEl = card.querySelector('.step-dur');
    if (durEl) {
      const durText = item.duration.toFixed(1) + 's';
      if (prev.durText !== durText) { durEl.textContent = durText; prev.durText = durText; }
    }
    const status = TimelineTimeView.statusOf(snap);
    const flags = card.querySelector('.time-flags');
    let chip = flags ? flags.querySelector('.time-status') : null;
    if (status.count) {
      if (!chip) {
        chip = document.createElement('span');
        flags.prepend(chip);
        prev.status = null;
      }
      const chipKey = status.text + '|' + status.tone + '|' + status.detail;
      if (prev.status !== chipKey) {
        chip.className = 'step-badge time-status' + (status.tone ? ' ' + status.tone : '');
        chip.textContent = status.text;
        chip.dataset.tip = status.detail;
        chip.setAttribute('aria-label', status.detail);
        prev.status = chipKey;
      }
    } else if (chip) {
      chip.remove();
      prev.status = null;
    }
    const tip = baseTipOf(card, step, index, item.duration, status);
    const warn = Array.isArray(warnList) && warnList.length
      ? warnList.map(w => (w.label || '') + '|' + (w.msg || '')).join('~') : '';
    const oldTip = TimelineTimeView.baseTips.get(card) || '';
    const tipChanged = tip !== oldTip;
    const warningChanged = prev.warn !== warn && (prev.warn !== undefined || !!warn || card.classList.contains('has-warning'));
    if (tipChanged || warningChanged) {
      if (card.classList.contains('has-warning')) stripWarnings(card);
      if (tipChanged) TimelineTimeView.baseTips.set(card, tip);
      card.dataset.tip = tip;
      card.setAttribute('aria-label', tip);
      if (warn && typeof StepWarnings !== 'undefined') {
        StepWarnings.markStep(card, warnList);
        const badge = card.querySelector('.step-warn-badge');
        if (badge && flags) flags.appendChild(badge);
      }
      if (warningChanged) prev.warn = warn;
    }
    if (prev.selected !== !!selected) { card.classList.toggle('selected', !!selected); prev.selected = !!selected; }
    if (prev.current !== !!current) { card.classList.toggle('current', !!current); prev.current = !!current; }
  }

  function updateStage(stage, segment, list, sim, state, tools, warnByStep, cursor, reuse) {
    const offset = segment === 'loop' ? state.segments.startup.length : 0;
    const layoutInfo = TimelineTimeView.layout(tools.durations(list, sim, offset), state.pxPerSec, reuse);
    const meta = typeof TimelineVirtual !== 'undefined' ? TimelineVirtual.metaOf(stage) : null;
    const virtual = !!(meta && meta.type === 'time');
    const items = layoutInfo.items;
    if (virtual) {
      const offsets = meta.offsets || (meta.offsets = []);
      const widths = meta.widths || (meta.widths = []);
      offsets.length = items.length;
      widths.length = items.length;
      for (let i = 0; i < items.length; i += 1) {
        offsets[i] = items[i].x;
        widths[i] = items[i].width;
      }
      meta.totalWidth = layoutInfo.totalWidth;
      meta.height = layoutInfo.height;
      meta.createCard = tools.createCard(segment, list, sim, offset, layoutInfo);
      if (meta.wrapper._p4w !== layoutInfo.totalWidth) {
        meta.wrapper.style.width = layoutInfo.totalWidth + 'px';
        meta.wrapper._p4w = layoutInfo.totalWidth;
      }
    } else {
      const staticTrack = stage.querySelector('.time-track');
      if (staticTrack && staticTrack._p4w !== layoutInfo.totalWidth) {
        staticTrack.style.width = layoutInfo.totalWidth + 'px';
        staticTrack._p4w = layoutInfo.totalWidth;
      }
    }
    syncRuler(stage.querySelector('.time-ruler'), layoutInfo);
    const track = virtual ? meta.wrapper : stage.querySelector('.time-track');
    if (!track) return;
    Array.from(track.children).forEach(card => {
      const idx = Number(card.dataset.index);
      const item = items[idx];
      if (!item || !list[idx]) return;
      updateCard(card, list[idx], idx, item, sim.snapshots[offset + idx] || {},
        state.selection.has(segment + ':' + idx),
        segment === state.active && idx === cursor,
        warnByStep[segment + ':' + idx]);
    });
  }

  function prepare(container, state, tools) {
    const ctx = viewCtx;
    if (!ctx || state.viewMode !== 'time' || ctx.container !== container ||
        ctx.documentId !== state.documentId) return false;
    if (!container.querySelector(':scope > .tl-body-segments')) return false;
    if (ctx.baseSig !== signature(state)) return false;
    if (typeof StepWarnings === 'undefined' || typeof TimelineSummary === 'undefined') return false;
    const sim = StepWarnings.analyzeCurrent(tools.getTeam());
    const summary = container.querySelector(':scope > .tl-summary');
    if (!summary || !TimelineSummary.refresh(summary, sim, state.segments)) return false;
    tools.setWarnings(sim.byStep || {});
    const position = TimelineTimeView.savePosition(container, state.documentId);
    const warnByStep = sim.byStep || {};
    const cursor = tools.cursorOf(state.active);
    const split = sim.snapshots[state.segments.startup.length - 1]?.end || 0;
    ['startup', 'loop'].forEach(segment => {
      const section = container.querySelector(`.tl-segment[data-segment="${segment}"]`);
      const stage = section ? section.querySelector('.tl-segment-stage') : null;
      if (!section || !stage) return;
      const list = state.segments[segment];
      const segTime = segment === 'startup' ? split : sim.totalTime - split;
      const metaEl = section.querySelector('.tl-seg-meta');
      const text = `${list.length} 步 · ${segTime.toFixed(1)}s${segment === 'startup' ? ' · 只打一遍' : ' · 循环播放'}`;
      if (metaEl && metaEl.textContent !== text) metaEl.textContent = text;
      const reuse = ctx.reuse[segment] || (ctx.reuse[segment] = {});
      updateStage(stage, segment, list, sim, state, tools, warnByStep, cursor, reuse);
    });
    TimelineTimeView.restorePosition(container, state.documentId, position);
    if (typeof TimelineVirtual !== 'undefined') TimelineVirtual.refresh();
    return true;
  }

  return { remember, reset, prepare };
})();
