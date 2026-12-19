/* ============================================================
 * 鸣潮可视化排轴器 · 队伍栏
 *
 * 职责:
 *   槽位渲染（3 个固定槽位, 序号即默认切人键）
 *   拖拽入队（拖到卡片任意位置按顺序补位 / 拖到具体槽位指定位置）
 *   长按换位（260ms 长按后拖到另一槽位交换两人）
 *   点击移出 / 清空队伍
 *
 * 依赖: getChar / getAvatarPath（data 层）、AppShell.toast / confirmDialog
 * 注入: main.js 通过 init(bridge) 提供 els / getTeam / setTeam / onTeamChanged / toggleChar
 * ============================================================ */

const AppTeamBar = (function () {
  'use strict';

  let ctx = null;

  // 长按拖拽状态（同一时刻只允许一个槽位处于拖拽）
  let slotDrag = null;
  let slotDragEndedAt = 0;

  const DRAG_HOLD_MS = 260;
  const CLICK_SUPPRESS_MS = 350;
  const MOVE_CANCEL_PX = 8;

  function init(bridge) {
    ctx = bridge;
  }

  function team() {
    return ctx.getTeam();
  }

  /* ---------- 渲染 ---------- */

  function render() {
    const els = ctx.els;
    if (!els.teamSlots) return;
    els.teamSlots.innerHTML = '';

    const list = team();
    for (let i = 0; i < 3; i++) {
      const id = list[i];
      const slot = document.createElement('button');
      slot.type = 'button';
      slot.dataset.slot = String(i);
      slot.dataset.charId = id || '';

      if (id && getChar(id)) {
        const char = getChar(id);
        slot.className = 'team-slot filled';
        slot.title = `${char.name} · ${i + 1} 号位（切人键 ${i + 1}）· 点击移出队伍`;
        slot.innerHTML = `<b class="slot-key">${i + 1}</b><img src="${esc(getAvatarPath(id))}" alt="${esc(char.name)}"><span>${esc(char.name)}</span>`;
        slot.querySelectorAll('img').forEach(img => { img.draggable = false; });
      } else if (id) {
        slot.className = 'team-slot filled';
        slot.title = I18n.t('角色包未加载，保留槽位（{id}）', { id });
        slot.innerHTML = `<b class="slot-key">${i + 1}</b><span>${esc(id)}</span>`;
      } else {
        slot.className = 'team-slot empty';
        slot.title = `空槽位 ${i + 1}：点击打开配队推荐，或把左侧头像拖进来（切人键 ${i + 1}）`;
        slot.textContent = '＋';
      }
      bindSlotDrop(slot, i);
      bindSlotDrag(slot, i);
      els.teamSlots.appendChild(slot);
    }
  }

  /* ---------- 拖拽入队 ---------- */

  // 槽位序号 = 队伍顺序 = 默认切人键 (1/2/3)
  function bindSlotDrop(slot, index) {
    slot.addEventListener('dragover', e => {
      const types = e.dataTransfer ? Array.from(e.dataTransfer.types || []) : [];
      if (!types.includes('text/plain')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      slot.classList.add('drag-over');
    });
    slot.addEventListener('dragleave', () => slot.classList.remove('drag-over'));
    slot.addEventListener('drop', e => {
      slot.classList.remove('drag-over');
      if (ctx.els.teamBar) ctx.els.teamBar.classList.remove('drag-over');
      const payload = readPayload(e);
      if (!payload || payload.source !== 'char' || !getChar(payload.charId)) return;
      e.preventDefault();
      e.stopPropagation();
      dropToSlot(payload.charId, index);
    });
  }

  // 拖到队伍卡片任意位置: 按顺序补进下一个空位
  function bindBarDrop() {
    const bar = ctx.els.teamBar;
    if (!bar) return;

    bar.addEventListener('dragover', e => {
      const types = e.dataTransfer ? Array.from(e.dataTransfer.types || []) : [];
      if (!types.includes('text/plain')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      bar.classList.add('drag-over');
    });
    bar.addEventListener('dragleave', e => {
      if (!bar.contains(e.relatedTarget)) bar.classList.remove('drag-over');
    });
    bar.addEventListener('drop', e => {
      bar.classList.remove('drag-over');
      const payload = readPayload(e);
      if (!payload || payload.source !== 'char') return;
      e.preventDefault();
      appendChar(payload.charId);
    });
  }

  function readPayload(e) {
    try { return JSON.parse(e.dataTransfer.getData('text/plain') || 'null'); }
    catch { return null; }
  }

  function appendChar(charId) {
    const char = getChar(charId);
    if (!char) return;
    const list = team();
    if (list.includes(charId)) {
      ctx.toast(`${char.name} 已经在队伍里`);
      return;
    }
    if (list.length >= 3) {
      ctx.toast('队伍已满，拖到某个槽位可替换');
      return;
    }
    ctx.setTeam(list.concat(charId).slice(0, 3));
    ctx.onTeamChanged();
    ctx.toast(`已把 ${char.name} 加入 ${ctx.getTeam().indexOf(charId) + 1} 号位`);
  }

  function dropToSlot(charId, index) {
    const char = getChar(charId);
    if (!char) return;
    const list = team().slice();
    const from = list.indexOf(charId);
    if (from >= 0) list.splice(from, 1);
    if (list.length >= 3) list[index] = charId;                 // 队伍已满: 替换目标槽位
    else list.splice(Math.min(index, list.length), 0, charId);  // 未满: 插到目标位置

    ctx.setTeam(list.slice(0, 3));
    ctx.onTeamChanged();
    ctx.toast(`已把 ${char.name} 放到 ${ctx.getTeam().indexOf(charId) + 1} 号位`);
  }

  /* ---------- 长按换位 ---------- */

  function bindSlotDrag(slot, index) {
    if (!slot.dataset.charId) return;
    let state = null;

    const cleanup = () => {
      if (!state) return;
      clearTimeout(state.timer);
      if (state.ghost) state.ghost.remove();
      slot.classList.remove('slot-pressing', 'slot-dragging');
      if (ctx.els.teamSlots) {
        ctx.els.teamSlots.querySelectorAll('.team-slot.drag-over')
          .forEach(el => el.classList.remove('drag-over'));
      }
      try { slot.releasePointerCapture(state.pointerId); } catch { /* 合成事件无捕获 */ }
      state = null;
      slotDrag = null;
    };

    slot.addEventListener('pointerdown', e => {
      if (e.button !== 0 || slotDrag) return;
      state = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        active: false,
        ghost: null,
        timer: 0
      };
      slotDrag = state;
      slot.classList.add('slot-pressing');
      try { slot.setPointerCapture(e.pointerId); } catch { /* 合成事件无捕获 */ }

      state.timer = setTimeout(() => {
        if (!state) return;
        state.active = true;
        slot.classList.remove('slot-pressing');
        slot.classList.add('slot-dragging');

        const char = getChar(slot.dataset.charId);
        const ghost = document.createElement('div');
        ghost.className = 'team-slot filled slot-ghost';
        // 用 DOM 节点拼装而不是 innerHTML：角色名可能来自外部角色包，必须当纯文本写入
        const key = document.createElement('b');
        key.className = 'slot-key';
        key.textContent = String(index + 1);
        const avatar = document.createElement('img');
        avatar.src = getAvatarPath(slot.dataset.charId);
        avatar.alt = '';
        const name = document.createElement('span');
        name.textContent = char ? char.name : '';
        ghost.append(key, avatar, name);
        // 挂到 body：页面切换动画会给 .page 留下 transform，fixed 子元素会改以页面为参照而跑偏
        ghost.style.left = state.x + 'px';
        ghost.style.top = state.y + 'px';
        document.body.appendChild(ghost);
        state.ghost = ghost;
        moveGhost(state.x, state.y);
      }, DRAG_HOLD_MS);
    });

    slot.addEventListener('pointermove', e => {
      if (!state || e.pointerId !== state.pointerId) return;
      state.x = e.clientX;
      state.y = e.clientY;

      if (!state.active) {
        // 长按前先滑动 = 取消, 保持点击移出可用
        if (Math.hypot(e.clientX - state.startX, e.clientY - state.startY) > MOVE_CANCEL_PX) cleanup();
        return;
      }
      e.preventDefault();
      moveGhost(e.clientX, e.clientY);
      highlightSlotAt(e.clientX, e.clientY, index);
    });

    slot.addEventListener('pointerup', e => {
      if (!state || e.pointerId !== state.pointerId) return;
      const wasActive = state.active;
      const target = wasActive ? slotIndexAt(e.clientX, e.clientY) : -1;
      cleanup();
      if (!wasActive) return;
      slotDragEndedAt = Date.now();
      swapSlots(index, target);
    });

    slot.addEventListener('pointercancel', cleanup);
    slot.addEventListener('lostpointercapture', cleanup);
  }

  function moveGhost(x, y) {
    if (!slotDrag || !slotDrag.ghost) return;
    slotDrag.ghost.style.left = x + 'px';
    slotDrag.ghost.style.top = y + 'px';
  }

  // 拖拽中高亮指针下方的其它槽位
  function highlightSlotAt(x, y, fromIndex) {
    const target = slotElementAt(x, y);
    ctx.els.teamSlots.querySelectorAll('.team-slot').forEach(item => {
      const hit = item === target && item.dataset.slot !== String(fromIndex);
      item.classList.toggle('drag-over', hit);
    });
  }

  function slotElementAt(x, y) {
    const under = document.elementFromPoint(x, y);
    return under && under.closest ? under.closest('.team-slot') : null;
  }

  function slotIndexAt(x, y) {
    const target = slotElementAt(x, y);
    return target && target.dataset.slot != null ? Number(target.dataset.slot) : -1;
  }

  // 交换两个槽位的角色; 目标为空时提示
  function swapSlots(from, to) {
    if (from === to || from < 0 || to < 0) return;
    const list = team();
    if (!list[from]) return;
    if (!list[to]) {
      ctx.toast('拖到已有角色的槽位可交换位置');
      return;
    }
    const next = list.slice();
    const tmp = next[from];
    next[from] = next[to];
    next[to] = tmp;
    ctx.setTeam(next);
    ctx.onTeamChanged();
    ctx.toast(`已交换 ${from + 1} / ${to + 1} 号位`);
  }

  /* ---------- 点击 / 清空 ---------- */

  function onSlotClick(e) {
    if (Date.now() - slotDragEndedAt < CLICK_SUPPRESS_MS) return; // 刚结束长按拖拽, 不触发点击移出
    const slot = e.target.closest('.team-slot');
    if (!slot) return;
    const id = slot.dataset.charId;
    if (id) ctx.toggleChar(id);
    else openRecommend(Number(slot.dataset.slot));
  }

  // 点击空槽位：打开配队推荐，并按当前队伍补位到该槽
  function openRecommend(slotIndex) {
    if (ctx && typeof ctx.openRecommend === 'function') {
      ctx.openRecommend(slotIndex);
      return;
    }
    if (typeof AppRoster !== 'undefined' && AppRoster.openRecommendModal) {
      AppRoster.openRecommendModal(slotIndex);
    }
  }

  async function clear() {
    if (!team().length) return;
    const ok = await ctx.confirmDialog('清空当前队伍？\n轴里的步骤不会被删除。', {
      title: '清空队伍',
      okText: '清空',
      danger: true
    });
    if (!ok) return;
    ctx.setTeam([]);
    ctx.onTeamChanged();
  }

  /* ---------- 事件 ---------- */

  function bindEvents() {
    const els = ctx.els;
    if (els.teamSlots) els.teamSlots.addEventListener('click', onSlotClick);
    bindBarDrop();
  }

  return {
    init,
    bindEvents,
    render,
    clear,
    appendChar,
    dropToSlot
  };
})();
