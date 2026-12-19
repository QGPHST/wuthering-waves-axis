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

  function init(api) {
    host = api;
  }

  function state() {
    return host.state();
  }

  /* ---------- 渲染入口 ---------- */

  function render(container) {
    TimelineVirtual.teardown();
    container.innerHTML = '';

    const s = state();
    const all = s.segments.startup.concat(s.segments.loop);
    // 先跑一遍模拟 (总时长/变奏/效应层数/警告)
    const sim = Simulator.simulate(all, host.getTeam());

    container.appendChild(buildSummary(sim));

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

    if (TimelineVirtual.hasStages()) TimelineVirtual.bind(container);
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
    const time = segmentTime(list);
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
    // 长轴（>60 步）交给浏览器做视口渲染, 只绘制屏幕附近的卡片
    if (list.length > 60) stage.classList.add('tl-virtual');
    const canVirtual = list.length >= TimelineVirtual.MIN_STEPS && s.viewMode === 'flat' && !isSearching();
    const canTimeVirtual = list.length >= TimelineVirtual.MIN_STEPS && s.viewMode === 'time' && !isSearching();
    if (canVirtual) stage.classList.add('tl-long');
    section.appendChild(stage);

    // 整段都可以接收拖拽: 按鼠标位置自动插到对应顺序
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

    body.appendChild(section);
  }

  /* ---------- 摘要条 ---------- */

  function buildSummary(sim) {
    const s = state();
    const el = document.createElement('div');
    el.className = 'tl-summary';

    const chips = [];
    const startupCount = s.segments.startup.length;
    const loopCount = s.segments.loop.length;
    chips.push(`<span class="sum-chip info"><span class="ui-ico" data-ui="timer"></span>总时长 ${sim.totalTime.toFixed(1)}s</span>`);
    chips.push(`<span class="sum-chip seg">启动 ${startupCount} 步 ×1</span>`);
    chips.push(`<span class="sum-chip seg">循环 ${loopCount} 步 ↻</span>`);

    Object.keys(sim.stacks).forEach(elKey => {
      const n = sim.stacks[elKey];
      if (!n) return;
      const ae = getAnomalyEffect(elKey);
      if (!ae) return;
      const line = ELEMENT_COLOR[elKey] || ELEMENT_COLOR.neutral;
      chips.push(`<span class="sum-chip" style="color:${elementInkColor(elKey)};border-color:${line}66">${ae.name} ×${n}</span>`);
    });

    Object.keys(sim.triggeredCount).forEach(name => {
      chips.push(`<span class="sum-chip" style="color:var(--fusion)"><span class="ui-ico" data-ui="bolt"></span>${name} 触发 ×${sim.triggeredCount[name]}</span>`);
    });

    el.innerHTML = chips.join('');

    // 警告收敛为「图标 + 数量」: 点击切到右侧警告页
    const warnCount = sim.warnings.length;
    if (warnCount) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sum-warn';
      btn.title = `查看 ${warnCount} 条警告：${sim.warnings[0].msg || ''}`;
      btn.setAttribute('aria-label', `查看 ${warnCount} 条警告`);
      btn.innerHTML = `<span class="ui-ico" data-ui="warning"></span><b>${warnCount}</b>`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (typeof AppStepPanel !== 'undefined' && AppStepPanel.setInspectorTab) {
          AppStepPanel.setInspectorTab('warnings');
          const panel = document.getElementById('panel-warnings');
          if (panel) panel.scrollTop = 0;
        }
      });
      el.appendChild(btn);
    }
    return el;
  }

  /* ---------- 两种视图 ---------- */

  function isSearching() {
    const input = document.getElementById('ae-step-search');
    return !!(input && input.value.trim());
  }

  function renderFlatMode(stage, segment, list, sim, snapshotOffset) {
    const wrapper = document.createElement('div');
    wrapper.className = 'timeline-steps';

    wrapper.appendChild(createSlot(segment, 0));

    list.forEach((step, i) => {
      wrapper.appendChild(createStepEl(step, i, sim.snapshots[snapshotOffset + i], segment));
      wrapper.appendChild(createSlot(segment, i + 1));
    });

    stage.appendChild(wrapper);
  }

  function renderTimeMode(stage, segment, list, sim, snapshotOffset) {
    const s = state();
    const time = segmentTime(list);
    const total = Math.max(time, 5);
    const width = total * s.pxPerSec;
    const tickStep = Math.max(5, Math.ceil(80 / s.pxPerSec) * 5);

    const ruler = document.createElement('div');
    ruler.className = 'time-ruler';
    ruler.style.width = width + 'px';
    for (let sec = 0; sec <= Math.ceil(total); sec += tickStep) {
      const tick = document.createElement('div');
      tick.className = 'time-tick';
      tick.style.left = (sec * s.pxPerSec) + 'px';
      tick.textContent = sec + 's';
      ruler.appendChild(tick);
    }
    stage.appendChild(ruler);

    const track = document.createElement('div');
    track.className = 'time-track';
    track.style.width = width + 'px';

    list.forEach((step, i) => {
      const snap = sim.snapshots[snapshotOffset + i] || { duration: 1 };
      const el = createStepEl(step, i, snap, segment);
      el.classList.add('time-block');
      el.style.width = Math.max(snap.duration * s.pxPerSec, 44) + 'px';
      el.style.flexShrink = '0';
      track.appendChild(el);
    });

    stage.appendChild(track);
  }

  /* ---------- 步骤卡片 ---------- */

  // 长时间轴视图: 按累计时长把步骤换算为横向偏移, 只渲染可视区附近的卡片
  function renderTimeVirtual(stage, segment, list, sim, snapshotOffset) {
    const s = state();
    const pxPerSec = s.pxPerSec || 40;
    const offsets = [];
    const widths = [];
    let x = 0;
    list.forEach((step, i) => {
      const snap = sim.snapshots[snapshotOffset + i] || { duration: 1 };
      const dur = stepDurationOf(step, snap);
      const w = Math.max(dur * pxPerSec, 44);
      offsets.push(x);
      widths.push(w);
      x += w + 2;   // 与 .time-block 的 margin-right: 2px 对齐
    });

    const time = segmentTime(list);
    const total = Math.max(time, 5);
    const trackWidth = Math.max(x, total * pxPerSec);
    const tickStep = Math.max(5, Math.ceil(80 / pxPerSec) * 5);

    const ruler = document.createElement('div');
    ruler.className = 'time-ruler';
    ruler.style.width = trackWidth + 'px';
    const tickEnd = Math.ceil(Math.max(total, trackWidth / pxPerSec));
    for (let sec = 0; sec <= tickEnd; sec += tickStep) {
      const tick = document.createElement('div');
      tick.className = 'time-tick';
      tick.style.left = (sec * pxPerSec) + 'px';
      tick.textContent = sec + 's';
      ruler.appendChild(tick);
    }
    stage.appendChild(ruler);

    TimelineVirtual.renderTime({
      stage,
      segment,
      list,
      offsets,
      widths,
      totalWidth: trackWidth,
      createCard: i => createStepEl(list[i], i, sim.snapshots[snapshotOffset + i], segment)
    });
  }

  function createStepEl(step, index, snap, segment) {
    const s = state();
    const el = document.createElement('div');
    el.className = 'tl-step';
    el.dataset.index = index;
    el.dataset.segment = segment;
    el.dataset.stepId = step.id;
    el.dataset.stepIndex = index + 1;

    if (s.selection.has(host.keyOf(segment, index))) el.classList.add('selected');

    // Shift+点击 = 多选；普通点击交给上层（查看详情）
    el.addEventListener('click', (e) => {
      if (e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        host.toggleSelection(segment, index);
        return;
      }
      if (s.selection.size) host.clearSelection();
    });

    if (step.type === 'switch') {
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
      el.title = switchText;
      el.innerHTML = `
        <div class="step-avatar" style="background:var(--accent);font-size:10px">切</div>
        <div class="step-label" data-type="角色切换">${switchText}</div>
        ${keyLabel ? `<span class="step-keycap" title="切人键（默认跟随队伍槽位）">${esc(keyLabel)}</span>` : ''}
      `;
    } else if (step.type === 'note') {
      el.classList.add('note');
      el.title = step.text || '';
      el.innerHTML = `<div class="step-label">${esc(step.text || '---')}</div>`;
    } else {
      const char = getChar(step.charId);
      const element = char ? char.element : 'neutral';
      const color = ELEMENT_COLOR[element] || ELEMENT_COLOR.neutral;
      const actionLabel = ACTION_LABEL[step.action] || step.action;
      const initial = char ? char.name[0] : '?';
      const label = `${char?.name || '未知'} · ${actionLabel}`;
      el.title = label;

      el.innerHTML = `
        <div class="step-avatar" data-initial="${esc(initial)}" style="background:${color}">
          <img src="${esc(getAvatarPath(step.charId))}" alt="" loading="lazy" decoding="async" data-img-fallback="remove">
        </div>
        <div class="step-label" data-type="${esc(ELEMENT_LABEL[element] || '')}">${esc(label)}</div>
      `;
    }

    // 模拟徽章
    if (snap) appendBadges(el, snap);

    // 耗时徽章: 点击即可改本步占用时间
    const durSec = stepDurationOf(step, snap);
    const durEl = document.createElement('button');
    durEl.type = 'button';
    durEl.className = 'step-dur';
    durEl.textContent = durSec.toFixed(1) + 's';
    durEl.title = '点击修改本步耗时（秒）';
    durEl.addEventListener('dblclick', e => e.stopPropagation());
    durEl.addEventListener('click', (e) => {
      e.stopPropagation();
      host.editStepDuration(segment, index);
    });
    el.appendChild(durEl);

    // 拖拽源注册
    el.setAttribute('draggable', 'true');
    el.addEventListener('dragstart', onStepDragStart);
    el.addEventListener('dragend', onStepDragEnd);

    // 点击删除（同时让该段进入编辑态）
    el.addEventListener('dblclick', () => {
      if (segment !== state().active) host.setActive(segment);
      host.removeStep(index);
    });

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

    slot.addEventListener('dragover', (e) => {
      e.preventDefault();
      slot.classList.add('highlight');
    });

    slot.addEventListener('dragleave', () => {
      slot.classList.remove('highlight');
    });

    slot.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      slot.classList.remove('highlight');
      const stage = slot.closest('.tl-segment-stage');
      if (stage) stage.classList.remove('drop-target');
      handleDrop(e, segment, index);
    });

    return slot;
  }

  /* ---------- 拖拽 ---------- */

  function segmentTime(list) {
    try {
      return Simulator.simulate(list, host.getTeam()).totalTime || 0;
    } catch (err) {
      return 0;
    }
  }

  // 拖到轨道左右边缘时自动滚动容器（主编辑器与全屏轴面板都适用）
  function autoScrollOnDrag(e, stage) {
    const box = stage.closest('#ae-timeline') || stage.closest('.timeline-container');
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const edge = 56;
    if (e.clientX < rect.left + edge) box.scrollLeft -= 18;
    else if (e.clientX > rect.right - edge) box.scrollLeft += 18;
  }

  // 按鼠标横坐标算插入位置: 落在某张卡片左半边 → 插到它前面, 否则依次往后
  function dropIndexAt(stage, clientX) {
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
    stage.querySelectorAll('.tl-step.drop-before, .tl-step.drop-after')
      .forEach(el => el.classList.remove('drop-before', 'drop-after'));
  }

  function updateDropHint(stage, index) {
    clearDropHint(stage);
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

  function onStepDragStart(e) {
    TimelineVirtual.pause();
    dragFrom = {
      segment: this.dataset.segment,
      index: parseInt(this.dataset.index, 10)
    };
    dragPayload = { type: 'reorder', fromSegment: dragFrom.segment, fromIndex: dragFrom.index };
    this.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', JSON.stringify(dragPayload));
  }

  function onStepDragEnd() {
    this.classList.remove('dragging');
    dragFrom = null;
    dragPayload = null;
    TimelineVirtual.resume();
  }

  function handleDrop(e, segment, toIndex) {
    const raw = e.dataTransfer.getData('text/plain');
    let data;
    try { data = JSON.parse(raw); } catch (err) { return; }

    if (data.source === 'skill-card') {
      // 从技能面板拖入: 新增到目标段的指定位置
      if (segment !== state().active) host.setActive(segment);
      host.insertStep(toIndex, data.payload);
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
    stepDurationOf,
    SEGMENTS,
    SEGMENT_LABEL
  };
})();
