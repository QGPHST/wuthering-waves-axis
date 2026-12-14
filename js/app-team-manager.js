/* ============================================================
 * 鸣潮可视化排轴器 · 队伍编成面板 / 选人弹窗
 *
 * 从 js/app-teams.js 拆出（1.1.1 结构收尾）:
 *   编成面板（命名 / 槽位 / 保存 / 删除）
 *   角色选择弹窗（搜索 / 清空槽位）
 *
 * 存储与「使用中队伍」状态仍由 app-teams.js 持有，通过 init(ctx) 注入。
 * ============================================================ */

const AppTeamManager = (function () {
  'use strict';

  const TEAM_SIZE = 3;
  const MAX_TEAMS = 30;

  let ctx = null;
  let pickTarget = null;
  let returnToList = false;

  function init(bridge) {
    ctx = bridge;
  }

  function isOpen() {
    return ctx.els.modalTeamManager.classList.contains('on');
  }

  function open(teamId) {
    // 从队伍列表进入时记录来源，关闭编成后回到列表
    returnToList = ctx.els.modalTeamList.classList.contains('on');
    ctx.closeModal(ctx.els.modalTeamList);
    render();
    ctx.openModal(ctx.els.modalTeamManager);
    if (teamId) {
      const row = ctx.els.teamManagerList.querySelector(`[data-team-id="${teamId}"]`);
      if (row) row.scrollIntoView({ block: 'center' });
    }
  }

  // 关闭编成面板: 若来自队伍列表则返回列表, 否则正常退出
  function close() {
    ctx.closeModal(ctx.els.modalTeamManager);
    if (returnToList) {
      returnToList = false;
      ctx.openTeamList();
    }
  }

  function render() {
    const store = ctx.getStore();
    const box = ctx.els.teamManagerList;
    box.innerHTML = '';

    if (ctx.els.teamManagerCount) {
      ctx.els.teamManagerCount.textContent = `已保存 ${store.teams.length} / ${MAX_TEAMS} 只队伍`;
    }

    if (!store.teams.length) {
      box.innerHTML = '<div class="empty" style="padding:24px">还没有队伍。点上方「＋ 新增队伍」创建，每队可命名、选择角色后点「保存」。</div>';
      return;
    }

    store.teams.forEach(t => {
      const card = document.createElement('div');
      card.className = 'tm-edit-card';
      card.dataset.teamId = t.id;

      // 名称
      const nameInput = document.createElement('input');
      nameInput.className = 'tm-name-input';
      nameInput.type = 'text';
      nameInput.maxLength = 30;
      nameInput.value = t.name;
      nameInput.placeholder = '队伍名称';
      nameInput.addEventListener('change', () => {
        t.name = nameInput.value.trim() || '未命名队伍';
        nameInput.value = t.name;
      });

      // 角色槽
      const slots = document.createElement('div');
      slots.className = 'tm-edit-slots';
      for (let i = 0; i < TEAM_SIZE; i++) {
        const slot = document.createElement('button');
        slot.type = 'button';
        slot.className = 'tm-edit-slot';
        slot.dataset.slot = String(i);
        const char = t.members[i] ? getChar(t.members[i]) : null;
        if (char) {
          const color = ELEMENT_COLOR[char.element] || ELEMENT_COLOR.neutral;
          slot.innerHTML = `<b>${i + 1}</b><img src="${getAvatarPath(char.id)}" alt="" data-img-fallback="remove"><span>${char.name}</span>`;
          slot.style.borderColor = color + '66';
        } else {
          slot.innerHTML = `<b>${i + 1}</b><span>＋ 选择角色</span>`;
        }
        slot.title = char ? `点击更换 / 清空 ${i + 1} 号位角色` : `点击选择 ${i + 1} 号位角色`;
        slot.addEventListener('click', () => openPick(t.id, i));
        slots.appendChild(slot);
      }

      // 操作
      const actions = document.createElement('div');
      actions.className = 'tm-edit-actions';

      const saveBtn = document.createElement('button');
      saveBtn.className = 'btn primary';
      saveBtn.textContent = '保存';
      saveBtn.addEventListener('click', () => ctx.saveTeam(t.id, nameInput.value));
      actions.appendChild(saveBtn);

      const delBtn = document.createElement('button');
      delBtn.className = 'btn ghost danger';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', () => ctx.deleteTeam(t.id, false));
      actions.appendChild(delBtn);

      card.appendChild(nameInput);
      card.appendChild(slots);
      card.appendChild(actions);
      box.appendChild(card);
    });
  }

  function add() {
    const store = ctx.getStore();
    if (store.teams.length >= MAX_TEAMS) {
      AppShell.alertDialog(`最多保存 ${MAX_TEAMS} 只队伍，请先删除不用的队伍`);
      return;
    }
    const team = {
      id: ctx.genId(),
      name: `队伍 ${store.teams.length + 1}`,
      members: [null, null, null]
    };
    store.teams.push(team);
    ctx.saveStore(store);

    // 新队伍立即设为当前队伍，并清空编辑器里的旧轴
    if (ctx.activateNewTeam) ctx.activateNewTeam(team.id);
    render();
    const last = ctx.els.teamManagerList.lastElementChild;
    if (last) last.scrollIntoView({ block: 'center' });
  }

  /* ---------- 角色选择弹窗 ---------- */

  function openPick(teamId, slotIndex) {
    pickTarget = { teamId, slotIndex };
    renderPick();
    ctx.openModal(ctx.els.modalTeamPick);
  }

  function renderPick() {
    const box = ctx.els.teamPickList;
    const search = ctx.els.teamPickSearch ? ctx.els.teamPickSearch.value.trim().toLowerCase() : '';
    box.innerHTML = '';

    const store = ctx.getStore();
    const team = store.teams.find(t => t.id === (pickTarget && pickTarget.teamId));
    const currentId = team && team.members[pickTarget.slotIndex];

    // 顶部: 清空此槽
    const clearBtn = document.createElement('button');
    clearBtn.className = 'btn ghost';
    clearBtn.innerHTML = '<span class="ui-ico" data-ui="trash"></span>清空此槽位';
    clearBtn.addEventListener('click', () => {
      if (team) {
        team.members[pickTarget.slotIndex] = null;
        ctx.saveStore(store);
      }
      closePickAndRefresh();
    });
    box.appendChild(clearBtn);

    CHARACTERS.filter(c => {
      if (!search) return true;
      return c.name.toLowerCase().includes(search) || c.id.toLowerCase().includes(search);
    }).forEach(c => {
      const color = ELEMENT_COLOR[c.element] || ELEMENT_COLOR.neutral;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'choose-item' + (c.id === currentId ? ' on' : '');
      item.innerHTML = `<img src="${getAvatarPath(c.id)}" alt="" data-img-fallback="remove">
        <div><div>${c.name}</div><small>${ELEMENT_LABEL[c.element] || ''} · ${WEAPON_LABEL[c.weapon] || ''}</small></div>`;
      item.addEventListener('click', () => {
        if (team) {
          team.members[pickTarget.slotIndex] = c.id;
          ctx.saveStore(store);
        }
        closePickAndRefresh();
      });
      box.appendChild(item);
    });
  }

  function closePickAndRefresh() {
    ctx.closeModal(ctx.els.modalTeamPick);
    pickTarget = null;
    render();
  }

  /* ---------- 事件 ---------- */

  function bindEvents() {
    const els = ctx.els;

    // 动作栏: 打开队伍编成
    if (els.btnOpenTeamManager) {
      els.btnOpenTeamManager.addEventListener('click', () => open());
    }

    // 队伍编成面板
    els.teamManagerClose.addEventListener('click', close);
    els.modalTeamManager.addEventListener('click', (e) => {
      if (e.target === els.modalTeamManager) close();
    });
    els.teamManagerAdd.addEventListener('click', add);

    // Esc 关闭编成时同样回到队伍列表（对话框 / 选人弹窗优先处理）
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!els.modalTeamManager.classList.contains('on')) return;
      if (els.modalTeamPick.classList.contains('on')) return;
      const dialog = document.getElementById('modal-ui-dialog');
      if (dialog && dialog.classList.contains('on')) return;
      e.stopPropagation();
      close();
    }, true);

    // 角色选择弹窗
    els.teamPickClose.addEventListener('click', () => ctx.closeModal(els.modalTeamPick));
    els.modalTeamPick.addEventListener('click', (e) => {
      if (e.target === els.modalTeamPick) ctx.closeModal(els.modalTeamPick);
    });
    if (els.teamPickSearch) {
      els.teamPickSearch.addEventListener('input', renderPick);
    }
  }

  return { init, isOpen, open, close, render, add, bindEvents, openPick };
})();
