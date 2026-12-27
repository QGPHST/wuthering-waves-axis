/* ============================================================
 * 鸣潮可视化排轴器 · 时间轴渲染层
 *
 * 从 js/timeline.js 拆出（1.1.1 结构收尾）:
 *   双段轨道 / 摘要条 / 扁平与时间轴两种视图 / 步骤卡片 /
 *   拖拽插入与重排 / 耗时徽章
 *
 * 状态与 CRUD 仍由 Timeline 负责，本模块通过 init(host) 注入的
 * host 读写状态，不直接保存步骤数据。
 * ============================================================ */

const TimelineRender = (function () {
  'use strict';

  const SEGMENT_LABEL = { startup: '启动轴', loop: '循环轴' };
  const SEGMENTS = ['startup', 'loop'];

  let host = null;
  let dragFrom = null;
  let dragPayload = null;
  let warningIndex = {};

  function init(api) {
    host = api;
  }

  function state() {
    return host.state();
  }

  /* ---------- 渲染入口 ---------- */

  function syncCursor(container, segment, index) {
    const mode = state().viewMode;
    if (mode === 'time') TimelineTimeView.syncCursor(container, segment, index);
    else if (mode === 'lanes') TimelineLaneView.syncCursor(container, index);
    else if (mode === 'keys') TimelineKeysView.syncCursor(container, index);
  }

  function timeTools() {
    return {
      getTeam: () => host.getTeam(),
      durations: (list, sim, offset) => timeDurations(list, sim, offset),
      createCard: (segment, list, sim, offset, layoutInfo) => i => createTimeCard(
        list[i], i, Object.assign({}, sim.snapshots[offset + i] || {},
          { duration: layoutInfo.items[i].duration }), segment),
      setWarnings: byStep => { warningIndex = byStep; },
      cursorOf: segment => Timeline.cursorIndex(segment)
    };
  }

  function render(container) {
    TimelineLaneView.savePosition(container);
    ensureDelegation(container);
    const s = state();
    if (s.viewMode === 'time' && TimelineTimePatch.prepare(container, s, timeTools())) return;
    TimelineTimePatch.reset();
    const timePosition = s.viewMode === 'time' && TimelineTimeView.savePosition(container, s.documentId);
    const lanes = s.viewMode === 'lanes' && container.id === 'timeline-container';
    const keys = s.viewMode === 'keys' && container.id === 'timeline-container';
    if (!lanes) TimelineLaneView.reset();
    if (TimelineKeysView.prepare(container, s)) {
      TimelineVirtual.teardown();
      return;
    }
    if (lanes && !isSearching()) {
      const sim = StepWarnings.analyzeCurrent(host.getTeam());
      warningIndex = sim.byStep || {};
      const offset = s.active === 'loop' ? s.segments.startup.length : 0;
      const list = s.segments[s.active];
      if (TimelineLaneView.patch(container, s, sim, {
        bindDrop,
        snapAt: i => sim.snapshots[offset + i],
        createCard: (i, decorate) => createStepEl(list[i], i, sim.snapshots[offset + i], s.active, decorate)
      })) return;
    }
    TimelineVirtual.teardown();
    container.innerHTML = '';
    const all = s.segments.startup.concat(s.segments.loop);
    // 汇总与步骤标记共用 StepWarnings：既有模拟警告 + 冷却 / 缺包 / 无效目标
    const sim = StepWarnings.analyzeCurrent(host.getTeam());
    warningIndex = sim.byStep || {};
    container.appendChild(TimelineSummary.build(sim, s.segments));
    container.classList.toggle('show-lanes', lanes);
    container.classList.toggle('show-keys', keys);
    if (!keys) container.scrollTop = 0;
    if (lanes) {
      const offset = s.active === 'loop' ? s.segments.startup.length : 0;
      const list = s.segments[s.active];
      TimelineLaneView.render(container, s, {
        searching: isSearching(),
        warningIndex,
        bindDrop,
        snapAt: i => sim.snapshots[offset + i],
        createCard: (i, decorate) => createStepEl(list[i], i, sim.snapshots[offset + i], s.active, decorate)
      });
      return;
    }
    if (keys) {
      const offset = s.active === 'loop' ? s.segments.startup.length : 0;
      const list = s.segments[s.active];
      TimelineKeysView.render(container, s, {
        createCard: (i, decorate) => createStepEl(list[i], i, sim.snapshots[offset + i], s.active, decorate)
      });
      return;
    }

    const body = document.createElement('div');
    body.className = 'tl-body tl-body-segments';
    container.appendChild(body);

    renderSegment(body, 'startup', 0, sim);
    renderSegment(body, 'loop', s.segments.startup.length, sim);

    if (!all.length) {
      const hint = document.createElement('div');
      hint.className = 'tl-empty-hint';
      hint.textContent = '把下面的技能卡片拖到这里开始排轴  ←←←';
      body.appendChild(hint);
    }

    if (s.viewMode === 'time') TimelineTimeView.restorePosition(container, s.documentId, timePosition);
    if (TimelineVirtual.hasStages()) TimelineVirtual.bind(container);
    if (s.viewMode === 'time') TimelineTimePatch.remember(container, s);
  }

  // 单段渲染: 标题 + 步骤轨道（扁平 / 时间轴两种视图）
  function renderSegment(body, segment, snapshotOffset, sim) {
    const s = state();
    const list = s.segments[segment];
    const section = document.createElement('section');
    section.className = 'tl-segment' + (segment === s.active ? ' active' : '');
    section.dataset.segment = segment;

    const head = document.createElement('div');
    head.className = 'tl-segment-head';
    const time = segmentTimeOf(sim, s, segment);
    const badge = segment === 'startup' ? '×1' : '↻';
    head.innerHTML = `
      <span class="tl-seg-badge ${segment}">${badge}</span>
      <span class="tl-seg-title">${SEGMENT_LABEL[segment]}</span>
      <span class="tl-seg-meta">${list.length} 步 · ${time.toFixed(1)}s${
        segment === 'startup' ? ' · 只打一遍' : ' · 循环播放'
      }</span>
    `;
    const editBtn = document.createElement('button');
    editBtn.className = 'tl-seg-edit' + (segment === s.active ? ' on' : '');
    editBtn.type = 'button';
    editBtn.textContent = segment === s.active ? '正在编辑' : '编辑此段';
    editBtn.addEventListener('click', () => host.setActive(segment));
    head.appendChild(editBtn);
    section.appendChild(head);

    const stage = document.createElement('div');
    stage.className = 'tl-segment-stage';
    stage.classList.toggle('tl-time-stage', s.viewMode === 'time');
    // 长轴（>60 步）交给浏览器做视口渲染, 只绘制屏幕附近的卡片
    if (list.length > 60) stage.classList.add('tl-virtual');
    const canVirtual = list.length >= TimelineVirtual.MIN_STEPS && s.viewMode === 'flat' && !isSearching();
    const canTimeVirtual = list.length >= TimelineVirtual.MIN_STEPS && s.viewMode === 'time' && !isSearching();
    if (canVirtual) stage.classList.add('tl-long');
    section.appendChild(stage);

    bindDrop(stage, segment);
    renderTrack(stage, segment, list, sim, snapshotOffset, canVirtual, canTimeVirtual);
    body.appendChild(section);
  }

  function bindDrop(stage, segment) {
    stage.addEventListener('dragover', (e) => {
      e.preventDefault();
      stage.classList.add('drop-target');
      stage.classList.toggle('cross-segment', !!(dragFrom && dragFrom.segment !== segment));
      updateDropHint(stage, dropIndexAt(stage, e.clientX));
      autoScrollOnDrag(e, stage);
    });
    stage.addEventListener('dragleave', (e) => {
      if (!stage.contains(e.relatedTarget)) {
        stage.classList.remove('drop-target', 'cross-segment');
        clearDropHint(stage);
      }
    });
    stage.addEventListener('drop', (e) => {
      e.preventDefault();
      stage.classList.remove('drop-target', 'cross-segment');
      clearDropHint(stage);
      handleDrop(e, segment, dropIndexAt(stage, e.clientX));
    });
  }

  function renderTrack(stage, segment, list, sim, snapshotOffset, canVirtual, canTimeVirtual) {
    const s = state();
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'tl-segment-empty';
      empty.textContent = segment === 'startup'
        ? '启动轴可以留空：留空时直接从循环轴开始。'
        : '循环轴还没有步骤：把技能拖进来，或先排启动轴。';
      stage.appendChild(empty);
      stage.appendChild(createSlot(segment, 0));
    } else if (s.viewMode === 'time') {
      if (canTimeVirtual) renderTimeVirtual(stage, segment, list, sim, snapshotOffset);
      else renderTimeMode(stage, segment, list, sim, snapshotOffset);
    } else if (canVirtual) {
      TimelineVirtual.render({
        stage,
        segment,
        list,
        snapshots: sim.snapshots,
        snapshotOffset,
        createCard: i => createStepEl(list[i], i, sim.snapshots[snapshotOffset + i], segment),
        createSlot: i => createSlot(segment, i)
      });
    } else {
      renderFlatMode(stage, segment, list, sim, snapshotOffset);
    }

  }



  /* ---------- 两种视图 ---------- */

  function isSearching() {
    return !!document.getElementById('ae-step-search')?.value.trim();
  }

  function renderFlatMode(stage, segment, list, sim, snapshotOffset) {
    const wrapper = document.createElement('div'); wrapper.className = 'timeline-steps';

    wrapper.appendChild(createSlot(segment, 0));

    list.forEach((step, i) => {
      wrapper.appendChild(createStepEl(step, i, sim.snapshots[snapshotOffset + i], segment));
      wrapper.appendChild(createSlot(segment, i + 1));
    });

    stage.appendChild(wrapper);
  }

  // UI-03: 时间轴视图统一走 TimelineTimeView 的坐标映射（短步最小宽度 / 刻度 / 卡片 / 落点同源）
  function timeDurations(list, sim, snapshotOffset) {
    return list.map((step, i) => stepDurationOf(step, sim.snapshots[snapshotOffset + i]));
  }

  function createTimeCard(step, index, snap, segment) {
    const s = state();
    const el = TimelineTimeView.createCard({
      step,
      index,
      segment,
      snap,
      team: host.getTeam(),
      selected: s.selection.has(host.keyOf(segment, index))
    });
    if (segment === s.active && index === Timeline.cursorIndex(segment)) el.classList.add('current');
    const warnings = warningIndex[segment + ':' + index];
    if (warnings) {
      StepWarnings.markStep(el, warnings);
      const badge = el.querySelector('.step-warn-badge');
      const flags = el.querySelector('.time-flags');
      if (badge && flags) flags.appendChild(badge);
    }
    return el;
  }

  function renderTimeMode(stage, segment, list, sim, snapshotOffset) {
    const s = state();
    TimelineTimeView.renderStatic({
      stage,
      list,
      durations: timeDurations(list, sim, snapshotOffset),
      pxPerSec: s.pxPerSec,
      createCard: (i, duration) => createTimeCard(
        list[i], i, Object.assign({}, sim.snapshots[snapshotOffset + i] || {}, { duration }), segment)
    });
  }

  /* ---------- 步骤卡片 ---------- */

  // 长时间轴视图: 只渲染可视区附近的卡片，偏移 / 宽度 / 刻度与普通路径共用布局
  function renderTimeVirtual(stage, segment, list, sim, snapshotOffset) {
    const s = state();
    const durations = timeDurations(list, sim, snapshotOffset);
    const layoutInfo = TimelineTimeView.layout(durations, s.pxPerSec);
    stage.appendChild(TimelineTimeView.buildRuler(layoutInfo));

    TimelineVirtual.renderTime({
      stage,
      segment,
      list,
      offsets: layoutInfo.items.map(item => item.x),
      widths: layoutInfo.items.map(item => item.width),
      totalWidth: layoutInfo.totalWidth,
      height: layoutInfo.height,
      createCard: i => createTimeCard(
        list[i], i, Object.assign({}, sim.snapshots[snapshotOffset + i] || {},
          { duration: layoutInfo.items[i].duration }), segment)
    });
  }

  function createStepEl(step, index, snap, segment, decorate) {
    const s = state();
    const el = document.createElement('div');
    el.className = 'tl-step';
    el.dataset.index = index;
    el.dataset.segment = segment;
    el.dataset.stepId = step.id;
    el.dataset.stepIndex = index + 1;

    if (s.selection.has(host.keyOf(segment, index))) el.classList.add('selected');

    // 选择 / 拖拽 / 双击删除由容器统一委托，长轴不再为每张卡绑定监听器
    if (decorate) {
      decorate(el, step, snap);
    } else if (step.type === 'switch') {
      el.classList.add('switched');
      // 切人键默认绑定目标角色的队伍槽位: 1 / 2 / 3
      let keyLabel = '';
      try {
        const normalized = AxisFile.normalizeStep(step, host.getTeam());
        keyLabel = AxisFile.formatInputLabel(normalized && (normalized.input || normalized.inputs)) || '';
      } catch (err) {
        keyLabel = '';
      }
      const switchText = `切换 → ${esc(getChar(step.to)?.name || step.to)}`;
      el.dataset.tip = switchText;
      el.setAttribute('aria-label', switchText);
      el.innerHTML = `
        <div class="step-avatar" style="background:var(--accent);font-size:10px">切</div>
        <div class="step-label" data-type="角色切换">${switchText}</div>
        ${keyLabel ? `<span class="step-keycap" data-tip="切人键（默认跟随队伍槽位）">${esc(keyLabel)}</span>` : ''}
      `;
    } else if (step.type === 'note') {
      el.classList.add('note');
      el.dataset.tip = step.text || '';
      el.setAttribute('aria-label', step.text || '');
      el.innerHTML = `<div class="step-label">${esc(step.text || '---')}</div>`;
    } else {
      const char = getChar(step.charId);
      const element = char ? char.element : 'neutral';
      const color = ELEMENT_COLOR[element] || ELEMENT_COLOR.neutral;
      const actionLabel = typeof stepActionLabel === 'function'
        ? stepActionLabel(step) : (ACTION_LABEL[step.action] || step.action);
      const initial = char ? char.name[0] : '?';
      const label = `${char?.name || '未知'} · ${actionLabel}`;
      el.dataset.tip = label;
      el.setAttribute('aria-label', label);

      el.innerHTML = `
        <div class="step-avatar" data-initial="${esc(initial)}" style="background:${color}">
          <img src="${esc(getAvatarPath(step.charId))}" alt="" loading="lazy" decoding="async" data-img-fallback="remove">
        </div>
        <div class="step-label" data-type="${esc(ELEMENT_LABEL[element] || '')}">${esc(label)}</div>
      `;
    }

    // 模拟徽章
    if (snap && !decorate) appendBadges(el, snap);

    // 耗时徽章: 点击即可改本步占用时间（按键谱由编辑条负责，不生成隐藏按钮以减小长轴 DOM）
    if (!el.classList.contains('keys-step')) {
      const durEl = document.createElement('button');
      durEl.type = 'button';
      durEl.className = 'step-dur';
      durEl.textContent = stepDurationOf(step, snap).toFixed(1) + 's';
      durEl.dataset.tip = '点击修改本步耗时（秒）';
      el.appendChild(durEl);
    }

    // 拖拽源登记（实际事件由容器委托处理）
    el.setAttribute('draggable', 'true');
    const stepWarnings = warningIndex[segment + ':' + index];
    if (stepWarnings) StepWarnings.markStep(el, stepWarnings);
    if (typeof GamepadEditor !== 'undefined' && GamepadEditor && typeof GamepadEditor.decorateStep === 'function') {
      GamepadEditor.decorateStep(el, step, host.getTeam());
    }
    return el;
  }

  /* 步骤耗时（秒）: 优先本步自定义, 否则按动作默认值折算 */
  function stepDurationOf(step, snap) {
    if (snap && Number.isFinite(snap.duration)) return snap.duration;
    try {
      const normalized = AxisFile.normalizeStep(step, host.getTeam());
      return normalized ? normalized.duration : 0.5;
    } catch (err) {
      return 0.5;
    }
  }

  /* 给步骤加模拟徽章: 效应层数 / 满层触发 / 满变奏 */
  function appendBadges(el, snap) {
    if (snap.effect) {
      const chip = document.createElement('div');
      chip.className = 'step-badge';
      const line = ELEMENT_COLOR[snap.effect.key] || ELEMENT_COLOR.neutral;
      chip.style.color = elementInkColor(snap.effect.key);
      chip.style.borderColor = line + '66';
      chip.textContent = `${snap.effect.name} ×${snap.effect.next}`;
      el.appendChild(chip);
    }
    if (snap.triggered) {
      const chip = document.createElement('div');
      chip.className = 'step-badge burst';
      chip.textContent = '满层触发';
      el.appendChild(chip);
    }
    if (snap.variationFull === true) {
      const chip = document.createElement('div');
      chip.className = 'step-badge ok';
      chip.textContent = '✅ 满变奏';
      el.appendChild(chip);
    } else if (snap.variationFull === false) {
      const chip = document.createElement('div');
      chip.className = 'step-badge warn';
      chip.textContent = '⚠️ 未满';
      el.appendChild(chip);
    }
  }

  function createSlot(segment, index) {
    const slot = document.createElement('div');
    slot.className = 'tl-slot';
    slot.dataset.index = index;
    slot.dataset.segment = segment;
    return slot;
  }

  /* ---------- 拖拽 ---------- */

  function segmentTimeOf(sim, s, segment) {
    try {
      const split = sim.snapshots[s.segments.startup.length - 1]?.end || 0;
      return segment === 'startup' ? split : sim.totalTime - split;
    } catch (err) {
      return 0;
    }
  }

  // 时间刻度与卡片同源: 虚拟路径的可视区、定位和拖拽落点直接读取 layout.items 生成的偏移/宽度
  // （见 renderTimeVirtual 传入 TimelineVirtual.renderTime 的 offsets / widths）。

  // 拖到轨道左右边缘时自动滚动时间轴容器（经典布局与工作区共用）
  function autoScrollOnDrag(e, stage) {
    const box = stage.closest('.timeline-container');
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const edge = 56;
    const left = box.querySelector('.lane-rail')?.getBoundingClientRect().right ?? rect.left;
    if (e.clientX < left + edge) box.scrollLeft -= 18;
    else if (e.clientX > rect.right - edge) box.scrollLeft += 18;
  }

  // 按鼠标横坐标算插入位置: 落在某张卡片左半边 → 插到它前面, 否则依次往后
  function dropIndexAt(stage, clientX) {
    if (stage.classList.contains('lane-track')) return TimelineLaneView.dropIndexAt(stage, clientX);
    const virtualIndex = TimelineVirtual.dropIndexAt(stage, clientX);
    if (virtualIndex !== null) return virtualIndex;

    const cards = Array.from(stage.querySelectorAll('.tl-step'));
    if (!cards.length) return 0;
    for (let i = 0; i < cards.length; i++) {
      const rect = cards[i].getBoundingClientRect();
      if (clientX < rect.left + rect.width / 2) return Number(cards[i].dataset.index);
    }
    return cards.length;
  }

  function clearDropHint(stage) {
    stage.style.removeProperty('--drop-left');
    stage.querySelectorAll('.tl-step.drop-before, .tl-step.drop-after')
      .forEach(el => el.classList.remove('drop-before', 'drop-after'));
  }

  function updateDropHint(stage, index) {
    clearDropHint(stage);
    if (stage.classList.contains('lane-track')) {
      stage.style.setProperty('--drop-left', (100 * index / Math.max(1, state().segments[state().active].length)) + '%');
      return;
    }
    const cards = Array.from(stage.querySelectorAll('.tl-step'));
    if (!cards.length) return;

    const meta = TimelineVirtual.metaOf(stage);
    if (meta) {
      if (index >= meta.list.length) {
        cards[cards.length - 1].classList.add('drop-after');
        return;
      }
      const target = cards.find(c => Number(c.dataset.index) === index) ||
        cards.find(c => Number(c.dataset.index) > index) ||
        cards[cards.length - 1];
      target.classList.add('drop-before');
      return;
    }

    if (index >= cards.length) cards[cards.length - 1].classList.add('drop-after');
    else cards[index].classList.add('drop-before');
  }

  function onStepDragStart(el, e) {
    TimelineVirtual.pause();
    dragFrom = {
      segment: el.dataset.segment,
      index: parseInt(el.dataset.index, 10)
    };
    dragPayload = { type: 'reorder', fromSegment: dragFrom.segment, fromIndex: dragFrom.index };
    el.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', JSON.stringify(dragPayload));
    }
    // 落点重排后卡片可能已脱离 DOM，直接监听源节点确保 dragend 仍能收尾
    el.addEventListener('dragend', () => onStepDragEnd(el), { once: true });
  }

  function onStepDragEnd(el) {
    el.classList.remove('dragging');
    dragFrom = null;
    dragPayload = null;
    TimelineVirtual.resume();
  }

  function ensureDelegation(container) {
    if (typeof TimelineDelegation === 'undefined') return;
    TimelineDelegation.ensure(container, {
      duration: async (segment, index) => {
        const edited = await host.editStepDuration(segment, index);
        if (!edited || state().viewMode !== 'time') return;
        const selector = `.time-block[data-segment="${edited.segment}"][data-index="${edited.index}"]`;
        const card = container.querySelector(selector);
        // 极长步骤可能比视口更宽，此时优先保留正在操作的耗时按钮。
        const target = card?.offsetWidth > container.clientWidth ? card.querySelector('.step-dur') : card;
        target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      },
      click: (e, segment, index) => {
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
          host.toggleSelection(segment, index);
          return;
        }
        if (state().selection.size) host.clearSelection();
      },
      remove: (segment, index) => {
        if (segment !== state().active) host.setActive(segment);
        host.removeStep(index);
      },
      dragStart: (el, e) => onStepDragStart(el, e),
      dragEnd: el => onStepDragEnd(el),
      dropSlot: (e, segment, index) => handleDrop(e, segment, index)
    });
  }

  function handleDrop(e, segment, toIndex) {
    const raw = e.dataTransfer.getData('text/plain');
    let data;
    try { data = JSON.parse(raw); } catch (err) { return; }

    if (!data) return;
    if (data.source === 'skill-card') {
      AppSkillsPanel.insertAction(data.payload, { segment, index: toIndex });
    } else if (data.type === 'reorder' && dragFrom) {
      // 轴内重排 / 跨段移动
      if (dragFrom.segment === segment) {
        // 拖拽的可能是非当前编辑段: 先切段, 否则 moveStep 会改到另一段的列表
        if (segment !== state().active) host.setActive(segment);
        host.moveStep(dragFrom.index, toIndex);
      } else {
        host.relocateStep(dragFrom.segment, dragFrom.index, segment, toIndex);
      }
    }
  }

  return {
    init,
    render,
    syncCursor,
    stepDurationOf,
    SEGMENTS,
    SEGMENT_LABEL
  };
})();
