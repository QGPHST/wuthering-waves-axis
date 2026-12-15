/* ============================================================
 * 鸣潮可视化排轴器 · 队伍列表弹窗渲染
 *
 * 从 js/app-teams.js 拆出：只负责「切换 / 编成 / 删除」列表的 DOM。
 * 队伍状态与存档仍由 AppTeams 持有，通过 render(deps) 注入，
 * 避免列表渲染与存储 / 切换逻辑继续堆在同一文件里。
 * ============================================================ */

const AppTeamList = (function () {
  'use strict';

  function render(deps) {
    const {
      els, getTeam, getStore, getActiveId,
      teamBarValue, switchTeam, openManager, deleteTeam
    } = deps;
    const store = getStore();
    const box = els.teamListBox;
    if (!box) return;

    const activeId = getActiveId();
    box.innerHTML = '';

    const current = getTeam();
    if (els.teamListCurrent) {
      const names = current.map(id => (getChar(id) ? getChar(id).name : null)).filter(Boolean);
      els.teamListCurrent.textContent = `当前队伍：${teamBarValue()}${names.length ? '（' + names.join(' · ') + '）' : '（空）'}`;
    }

    if (!store.teams.length) {
      box.innerHTML = '<div class="empty" style="padding:24px">还没有保存过的队伍。<br>点下方「把当前队伍保存为新队伍」，或打开「队伍编成」手动创建。</div>';
      return;
    }

    store.teams.forEach(t => {
      const row = document.createElement('div');
      row.className = 'tm-row' + (activeId === t.id ? ' active' : '');

      const avatars = t.members.map(id => {
        const char = id ? getChar(id) : null;
        const color = char ? (ELEMENT_COLOR[char.element] || ELEMENT_COLOR.neutral) : 'transparent';
        if (!char) {
          return '<span class="tm-slot-avatar empty" style="border:1px dashed var(--border)">＋</span>';
        }
        return `<span class="tm-slot-avatar" style="background:${color}22;border:1px solid ${color}66" title="${esc(char.name)}">
          <img src="${esc(getAvatarPath(id))}" alt="" loading="lazy" decoding="async" data-img-fallback="remove">
        </span>`;
      }).join('');

      row.innerHTML = `
        <div class="tm-info">
          <div class="tm-name">${esc(t.name)}</div>
          <div class="tm-avatars">${avatars}</div>
        </div>
      `;
      // 点整行直接切换队伍（右侧按钮各自 stopPropagation）
      row.title = `点击切换到「${t.name}」`;
      row.addEventListener('click', () => switchTeam(t.id));

      const actions = document.createElement('div');
      actions.className = 'tm-actions';
      actions.addEventListener('click', e => e.stopPropagation());

      if (activeId === t.id) {
        const tag = document.createElement('span');
        tag.className = 'tm-active-tag';
        tag.textContent = '使用中';
        actions.appendChild(tag);
      }

      const editBtn = document.createElement('button');
      editBtn.className = 'btn ghost';
      editBtn.textContent = '编成';
      editBtn.addEventListener('click', () => openManager(t.id));
      actions.appendChild(editBtn);

      const delBtn = document.createElement('button');
      delBtn.className = 'btn ghost danger';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', () => deleteTeam(t.id, false));
      actions.appendChild(delBtn);

      row.appendChild(actions);
      box.appendChild(row);
    });
  }

  return { render };
})();

// Node（单测 / 工具）可直接 require
if (typeof module !== 'undefined' && module.exports) module.exports = AppTeamList;
