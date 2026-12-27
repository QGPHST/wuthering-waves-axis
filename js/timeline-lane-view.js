/* B2 · 段内等距分轨。位置来自 B1，卡片行为与扁平、时间轴视图共用。 */
const TimelineLaneView = (function () {
  'use strict';

  const positions = { startup: 0, loop: 0 };
  let documentId;
  let avatarDrag = null;
  let avatarDragEndedAt = 0;
  const AVATAR_HOLD_MS = 260;
  const AVATAR_CANCEL_PX = 8;
  const AVATAR_CLICK_SUPPRESS_MS = 350;
  const percent = n => (100 * n) + '%';

  function cancelAvatarDrag() {
    if (avatarDrag && typeof avatarDrag.cleanup === 'function') avatarDrag.cleanup(true);
  }

  function reset() {
    if (typeof TimelineLaneMarquee !== 'undefined') TimelineLaneMarquee.cancel();
    cancelAvatarDrag();
    TimelineLanePatch.reset();
  }

  function node(tag, className, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  function picture(src) {
    const img = node('img', 'lane-image');
    img.alt = '';
    img.draggable = false;
    img.dataset.imgFallback = 'remove';
    img.src = src;
    return img;
  }

  function colorOf(id) {
    return elementInkColor(getChar(id)?.element || 'neutral');
  }

  function portrait(row) {
    const char = getChar(row.charId);
    const name = char?.name || row.charId || '—';
    const btn = node('button', 'lane-avatar');
    btn.type = 'button';
    btn.dataset.charId = row.charId || '';
    btn.dataset.slot = String(row.slot - 1);
    btn.disabled = !row.charId;
    btn.style.setProperty('--lane-color', colorOf(row.charId));
    btn.dataset.tip = name + ' · ' + I18n.t('选择头像切换技能') + ' · ' + I18n.t('长按拖动交换位置');
    btn.setAttribute('aria-label', btn.dataset.tip);
    const face = node('span', 'lane-face', char ? name[0] : '?');
    if (char) face.append(picture(getAvatarPath(row.charId)));
    btn.append(face, node('b', 'lane-slot', row.slot), node('span', 'lane-name', name));
    btn.addEventListener('click', () => {
      if (Date.now() - avatarDragEndedAt < AVATAR_CLICK_SUPPRESS_MS) return;
      AppSkillsPanel.selectCharacter(row.charId);
    });
    if (row.charId) bindAvatarSwap(btn, row);
    return btn;
  }

  /* ---------- 头像长按上下换位 ---------- */

  function buildAvatarGhost(row) {
    const char = getChar(row.charId);
    const ghost = node('div', 'lane-avatar-ghost');
    ghost.style.setProperty('--lane-color', colorOf(row.charId));
    const face = node('span', 'lane-face');
    if (char) face.append(picture(getAvatarPath(row.charId)));
    else face.textContent = '?';
    ghost.append(
      node('b', 'lane-avatar-ghost-key', String(row.slot)),
      face,
      node('span', 'lane-avatar-ghost-name', char ? char.name : (row.charId || '—'))
    );
    return ghost;
  }

  function avatarRowAt(x, y) {
    const under = document.elementFromPoint(x, y);
    const direct = under && under.closest ? under.closest('.lane-avatar') : null;
    if (direct && direct.dataset.slot != null) return Number(direct.dataset.slot);
    const container = document.getElementById('timeline-container');
    const track = container && container.querySelector('.lane-track');
    if (!track) return -1;
    const boxRect = container.getBoundingClientRect();
    if (x < boxRect.left || x > boxRect.right) return -1;
    const rect = track.getBoundingClientRect();
    const board = track.closest('.lane-board') || track.parentElement;
    const bcs = getComputedStyle(board);
    const ruler = parseFloat(bcs.getPropertyValue('--ruler')) || 32;
    const rows = parseFloat(board.style.getPropertyValue('--rows')) ||
      parseFloat(bcs.getPropertyValue('--rows')) || 0;
    const gridTop = rect.top + ruler;
    const gridHeight = rect.height - ruler;
    if (!rows || gridHeight <= 0 || y < gridTop || y > rect.bottom) return -1;
    const row = Math.floor(((y - gridTop) / gridHeight) * rows);
    if (row < 0 || row >= rows) return -1;
    return container.querySelector('.lane-avatar[data-slot="' + row + '"]') ? row : -1;
  }

  function highlightAvatarTarget(box, from, x, y) {
    const target = avatarRowAt(x, y);
    box.querySelectorAll('.lane-avatar').forEach(el => {
      const slot = Number(el.dataset.slot);
      el.classList.toggle('drag-over', slot === target && slot !== from);
    });
  }

  function bindAvatarSwap(btn, row) {
    const from = row.slot - 1;
    let state = null;

    function cleanup(suppress) {
      const s = state;
      if (!s) return;
      state = null;
      if (avatarDrag === s) avatarDrag = null;
      clearTimeout(s.timer);
      if (s.keyHandler) window.removeEventListener('keydown', s.keyHandler, true);
      if (s.blurHandler) window.removeEventListener('blur', s.blurHandler);
      if (s.ghost) s.ghost.remove();
      btn.classList.remove('slot-pressing', 'slot-dragging');
      const box = btn.closest('.timeline-container');
      if (box) box.querySelectorAll('.lane-avatar.drag-over').forEach(el => el.classList.remove('drag-over'));
      if (s.active || suppress) avatarDragEndedAt = Date.now();
      try { btn.releasePointerCapture(s.pointerId); } catch (err) { /* 合成事件无捕获 */ }
    }

    btn.addEventListener('pointerdown', e => {
      if (e.button !== 0 || avatarDrag || btn.closest('.pr-playing, [inert]')) return;
      state = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        active: false,
        ghost: null,
        timer: 0,
        keyHandler: null,
        blurHandler: null,
        cleanup
      };
      avatarDrag = state;
      btn.classList.add('slot-pressing');
      try { btn.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件无捕获 */ }

      state.timer = setTimeout(() => {
        if (!state) return;
        state.active = true;
        btn.classList.remove('slot-pressing');
        btn.classList.add('slot-dragging');
        state.ghost = buildAvatarGhost(row);
        document.body.appendChild(state.ghost);
        if (avatarDrag === state && avatarDrag.ghost) {
          avatarDrag.ghost.style.left = state.x + 'px';
          avatarDrag.ghost.style.top = state.y + 'px';
        }
        const box = btn.closest('.timeline-container');
        if (box) highlightAvatarTarget(box, from, state.x, state.y);
        state.keyHandler = ev => {
          if (ev.key !== 'Escape') return;
          ev.preventDefault();
          ev.stopPropagation();
          if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
          cleanup(true);
        };
        state.blurHandler = () => cleanup(true);
        window.addEventListener('keydown', state.keyHandler, true);
        window.addEventListener('blur', state.blurHandler);
      }, AVATAR_HOLD_MS);
    });

    btn.addEventListener('pointermove', e => {
      if (!state || e.pointerId !== state.pointerId) return;
      state.x = e.clientX;
      state.y = e.clientY;
      if (!state.active) {
        if (Math.hypot(e.clientX - state.startX, e.clientY - state.startY) > AVATAR_CANCEL_PX) cleanup(false);
        return;
      }
      e.preventDefault();
      if (state.ghost) {
        state.ghost.style.left = state.x + 'px';
        state.ghost.style.top = state.y + 'px';
      }
      const box = btn.closest('.timeline-container');
      if (box) highlightAvatarTarget(box, from, state.x, state.y);
    });

    btn.addEventListener('pointerup', e => {
      if (!state || e.pointerId !== state.pointerId) return;
      const wasActive = state.active;
      const target = wasActive ? avatarRowAt(e.clientX, e.clientY) : -1;
      cleanup(wasActive);
      if (!wasActive) return;
      if (target >= 0 && target !== from && typeof AppTeamBar !== 'undefined' &&
          typeof AppTeamBar.swapSlots === 'function') {
        AppTeamBar.swapSlots(from, target);
      }
    });

    btn.addEventListener('pointercancel', () => cleanup(true));
    btn.addEventListener('lostpointercapture', () => cleanup(true));
  }

  function syncCharacter(charId) {
    document.querySelectorAll('#timeline-container .lane-avatar').forEach(btn => {
      btn.setAttribute('aria-pressed', String(!!charId && btn.dataset.charId === charId));
    });
  }

  function decorate(card, step, snap, col, team) {
    const char = getChar(col.charId);
    const name = char?.name || col.charId || '?';
    const key = AppSettingsInput.stepKeyLabel(step, team);
    const actionText = step.type === 'skill' && typeof stepActionLabel === 'function'
      ? stepActionLabel(step) : (ACTION_LABEL[step.action] || step.action);
    const label = step.type === 'note' ? step.text || I18n.t('注释')
      : step.type === 'switch' ? '⇄ ' + name : name + ' · ' + actionText;
    const extra = [snap?.effect?.name, snap?.triggered && '满层触发',
      snap?.variationFull === false && '未满', snap?.variationFull === true && '满变奏'].filter(Boolean);
    card.classList.add('lane-step');
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.dataset.row = col.row ?? 'other';
    card.dataset.label = label;
    card.dataset.key = key;
    const tip = [col.index + 1, label, key, ...extra].filter(Boolean).join('  ') + '\n' +
      I18n.t(col.index
        ? '左右拖动调整起点和后续时间 · Alt 拖动重排'
        : '首步固定从 0 秒开始 · Alt 拖动重排');
    card.dataset.tip = tip;
    card.setAttribute('aria-label', tip);
    if (col.row === null) {
      card.classList.add('lane-other');
      card.append(node('span', 'lane-caption', label));
    } else if (step.type === 'switch') {
      card.classList.add('lane-switch');
      card.append(node('strong', 'lane-number', key || '?'), node('b', 'lane-key', '⇄'));
    } else {
      const face = node('span', 'lane-skill', (actionText || '?')[0]);
      const variant = typeof StepModel !== 'undefined' ? StepModel.flatten(step).variant : step.variant;
      const src = char && resolveSkillIcon(col.charId, step.action, variant);
      if (src) face.append(picture(src));
      card.append(face);
    }
    if (step.type !== 'switch' && key) card.append(node('b', 'lane-key', key));
    card.append(node('span', 'lane-accessible', label));
  }

  // 坐标统一以整段宽度、所有角色行的总高度为基准，缩放时连线与卡片同步。
  function linkPath(svg, link, columns) {
    const from = columns[link.from];
    const to = columns[link.to];
    const x = from.index + 0.5;
    const y = from.row + 0.5;
    const u = to.index + 0.5;
    const v = to.row + 0.5;
    const mid = (x + u) / 2;
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.dataset.link = link.type;
    path.setAttribute('d', 'M' + x + ' ' + y + ' C' + mid + ' ' + y + ' ' + mid + ' ' + v + ' ' + u + ' ' + v);
    path.setAttribute('stroke', link.type === 'switch' ? 'var(--ink-mute)' : colorOf(to.charId));
    path.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.append(path);
  }

  function savePosition(container) {
    TimelineLaneTiming.cancel(container);
    const track = container.querySelector('.lane-track');
    if (track) positions[track.dataset.segment] = container.scrollLeft;
  }

  function dropIndexAt(track, clientX) {
    const rect = track.getBoundingClientRect();
    const length = Number(track.dataset.length);
    if (!length || !rect.width) return 0;
    return Math.min(length, Math.max(0, Math.round((clientX - rect.left) * length / rect.width)));
  }

  function reveal(container, track, index) {
    if (index < 0 || !container.clientWidth) return;
    const rect = container.getBoundingClientRect();
    const left = container.querySelector('.lane-rail').getBoundingClientRect().right;
    const bounds = track.getBoundingClientRect();
    const stride = bounds.width / Number(track.dataset.length);
    const x = bounds.left + index * stride;
    const right = rect.left + container.clientWidth;
    if (x < left - 1) container.scrollLeft -= left - x;
    else if (x + stride > right + 1) container.scrollLeft += x + stride - right;
    TimelineVirtual.refresh();
  }

  function syncCursor(container, index) {
    const track = container.querySelector('.lane-track');
    if (!track) return;
    reveal(container, track, index);
    track.querySelectorAll('.lane-column').forEach(col => {
      col.classList.toggle('current', Number(col.dataset.index) === index);
    });
    const label = container.querySelector('.lane-current');
    const selected = track.querySelector('.current .lane-step');
    label.hidden = !selected;
    if (selected) {
      label.textContent = selected.dataset.interval;
      const tip = selected.dataset.tip || '';
      if (tip) {
        label.dataset.tip = tip;
        label.setAttribute('aria-label', tip);
      } else {
        delete label.dataset.tip;
        label.removeAttribute('aria-label');
      }
    }
  }

  function patch(container, state, sim, tools) {
    if (typeof TimelineLaneMarquee !== 'undefined') TimelineLaneMarquee.cancel(container);
    return TimelineLanePatch.patch(container, state, sim, Object.assign({
      decorate,
      syncCursor: (el, idx) => syncCursor(el, idx)
    }, tools));
  }

  function render(container, state, tools) {
    cancelAvatarDrag();
    if (typeof TimelineLaneMarquee !== 'undefined') {
      TimelineLaneMarquee.cancel(container);
      TimelineLaneMarquee.bind(container);
    }
    TimelineLaneTiming.bind(container);
    TimelineLanePatch.reset();
    const segment = state.active;
    const { rows, columns, links, notes, unassigned } = Timeline.getLanes(segment);
    const length = columns.length;
    const team = rows.map(r => r.charId);
    const count = Math.max(1, rows.length + Number(!!(notes.length || unassigned.length)));
    const board = node('div', 'lane-board');
    board.style.setProperty('--rows', count);
    board.style.setProperty('--columns', Math.max(1, length));
    const rail = node('div', 'lane-rail');
    rail.append(node('div', 'lane-origin', I18n.t('起点 (s)')));
    const track = node('div', 'lane-track');
    track.dataset.segment = segment;
    track.dataset.length = length;
    const grid = node('div', 'lane-grid');
    rows.forEach(row => {
      rail.append(portrait(row));
      const band = node('div', 'lane-band');
      band.style.setProperty('--lane-color', colorOf(row.charId));
      grid.append(band);
    });
    if (count > rows.length) {
      rail.append(node('div', 'lane-special', I18n.t(unassigned.length ? '未归行' : '注释')));
      grid.append(node('div', 'lane-band'));
    }
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 ' + Math.max(1, length) + ' ' + count);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    grid.append(svg);
    track.append(grid);
    tools.bindDrop(track, segment);
    board.append(rail, track);
    const label = node('button', 'lane-current');
    label.type = 'button';
    label.hidden = true;
    label.addEventListener('click', () => {
      reveal(container, track, Timeline.cursorIndex());
      track.querySelector('.current .step-dur')?.click();
    });
    container.querySelector('.tl-summary').append(label);
    container.append(board);
    syncCharacter(AppSkillsPanel.getSelectedCharacter());
    if (documentId !== state.documentId) {
      documentId = state.documentId;
      positions.startup = positions.loop = 0;
    }
    container.scrollLeft = positions[segment];
    container.scrollTop = 0;
    if (!length) {
      track.append(node('div', 'lane-empty', I18n.t('点击下方技能或拖到这里添加第一步')));
      return;
    }

    const mounted = new Map();
    const cache = {
      container,
      documentId: state.documentId,
      segment,
      env: TimelineLanePatch.envKey(),
      teamKey: team.join(','),
      length,
      count,
      columns,
      rows,
      team,
      links,
      contentKeys: state.segments[segment].map(TimelineLanePatch.contentKey),
      warnKeys: [],
      mounted,
      label,
      virtual: false,
      tools,
      draw: null
    };
    function draw(start, end) {
      const cols = cache.columns;
      for (const [i, item] of mounted) {
        if (i < start || i >= end) {
          item.remove();
          mounted.delete(i);
        }
      }
      svg.replaceChildren();
      cache.links.forEach(link => {
        if (link.to >= start && link.from < end) linkPath(svg, link, cols);
      });
      const current = Timeline.cursorIndex(segment);
      for (let i = start; i < end; i++) {
        if (mounted.has(i)) continue;
        const col = cols[i];
        const item = node('div', 'lane-column');
        item.dataset.index = i;
        item.classList.toggle('current', i === current);
        item.style.left = percent(i / length);
        item.style.setProperty('--lane-color', colorOf(col.charId));
        const card = cache.tools.createCard(i, (el, step, snap) => decorate(el, step, snap, col, cache.team));
        card.dataset.interval = col.start.toFixed(1) + 's  →  ' + (col.start + col.duration).toFixed(1) + 's';
        card.style.top = percent(((col.row ?? cache.rows.length) + 0.5) / count);
        item.append(node('span', 'lane-time', col.start.toFixed(1)), card);
        track.append(item);
        mounted.set(i, item);
      }
    }
    cache.draw = draw;
    const warn = tools.warningIndex || {};
    const snapAt = typeof tools.snapAt === 'function' ? tools.snapAt : () => null;
    cache.warnKeys = columns.map((_, i) => TimelineLanePatch.cardKey(warn, segment, i, snapAt(i)));
    if (length >= TimelineVirtual.MIN_STEPS && !tools.searching) {
      track.classList.add('virtual');
      cache.virtual = true;
      cache.track = track;
      TimelineLanePatch.remember(cache);
      TimelineVirtual.renderLanes(track, columns, draw);
      TimelineVirtual.bind(container);
    } else {
      draw(0, length);
      if (tools.searching) TimelineLanePatch.reset();
      else TimelineLanePatch.remember(cache);
    }
    syncCursor(container, Timeline.cursorIndex(segment));
  }

  return { render, patch, reset, savePosition, syncCursor, syncCharacter, dropIndexAt };
})();
