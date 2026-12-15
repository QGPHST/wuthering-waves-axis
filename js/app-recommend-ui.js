/* ============================================================
 * 鸣潮可视化排轴器 · 配队推荐弹窗
 *
 * 从 app-roster.js 拆出:
 *   根据已选角色计算补位推荐（Recommend.compute）
 *   展示评分 / 推荐理由，并支持一键加入队伍
 *
 * 依赖: Recommend / CHARACTERS / AppRoster（加入队伍）/ AppShell
 * 注入: main.js 通过 init(bridge) 提供 els / getTeam / openModal / closeModal
 * ============================================================ */

const AppRecommendUI = (function () {
  'use strict';

  let ctx = null;
  // 从空槽位打开时记录目标位置；-1 = 普通推荐入口，加入后追加到队伍
  let targetSlot = -1;

  function init(bridge) {
    ctx = bridge;
  }

  function team() { return ctx.getTeam(); }

  function open(slotIndex) {
    const els = ctx.els;
    const selected = team();
    targetSlot = Number.isInteger(slotIndex) && slotIndex >= 0 ? slotIndex : -1;

    if (selected.length >= 3) {
      els.modalRecommendDesc.textContent = '队伍已满 3 人。要换人请先在左侧移除一个角色。';
      els.modalRecommendList.innerHTML = '';
      ctx.openModal(els.modalRecommend);
      return;
    }

    const recs = Recommend.compute(selected);

    if (targetSlot >= 0) {
      els.modalRecommendDesc.textContent = selected.length
        ? `当前队伍：${selected.map(id => getChar(id)?.name).filter(Boolean).join(' · ')}。推荐以下角色补入空槽位：`
        : '当前队伍为空。点击「加入」把推荐角色放入空槽位；先选 1-2 个核心推荐会更精准：';
    } else {
      els.modalRecommendDesc.textContent = selected.length
        ? `已选 ${selected.map(id => getChar(id)?.name).filter(Boolean).join(' · ')}，推荐以下角色补位：`
        : '还没有选角色。先选 1-2 个核心，推荐会更精准；也可以参考以下初始评分：';
    }

    els.modalRecommendList.innerHTML = '';

    recs.forEach(r => {
      const color = ELEMENT_COLOR[r.char.element] || ELEMENT_COLOR.neutral;
      const item = document.createElement('div');
      item.className = 'rec-item';
      item.innerHTML = `
        <div class="rec-avatar" style="background:${color}">
          <img src="assets/avatars/${r.char.id}.png" loading="lazy" decoding="async" data-img-fallback="hide">
          <span>${esc(r.char.name[0])}</span>
        </div>
        <div class="rec-info">
          <div class="rec-name">${esc(r.char.name)}
            <span style="font-size:10px;color:var(--ink-mute)">★${esc(r.char.rarity)}</span>
          </div>
          <div class="rec-meta" style="color:${elementInkColor(r.char.element)}">
            ${esc(ELEMENT_LABEL[r.char.element])} · ${esc(WEAPON_LABEL[r.char.weapon] || r.char.weapon)} · ${esc(r.char.role_label || '')}
          </div>
          <div class="rec-reasons">
            ${r.reasons.map(x => `<span class="rec-reason">${esc(x)}</span>`).join('')}
          </div>
        </div>
        <div class="rec-score">+${r.score.toFixed(1)}</div>
      `;

      const addBtn = document.createElement('button');
      addBtn.className = 'btn primary';
      addBtn.textContent = '加入';
      addBtn.style.cssText = 'align-self:center;flex-shrink:0';
      addBtn.addEventListener('click', () => {
        if (team().length >= 3) { AppShell.alertDialog('队伍已满 3 人'); return; }
        if (targetSlot >= 0) {
          // 空槽位入口：按槽位顺序插入，加入后关闭推荐
          AppTeamBar.dropToSlot(r.char.id, targetSlot);
          ctx.closeModal(els.modalRecommend);
          return;
        }
        AppRoster.toggleChar(r.char.id);
        // 补满 3 人后直接关闭推荐回到主界面，不再弹出「队伍已满」提示
        if (team().length >= 3) {
          ctx.closeModal(els.modalRecommend);
          return;
        }
        open();   // 普通入口：继续刷新推荐
      });
      item.appendChild(addBtn);

      els.modalRecommendList.appendChild(item);
    });

    if (!recs.length) {
      els.modalRecommendList.innerHTML = '<div class="empty">暂时没有合适的推荐</div>';
    }

    ctx.openModal(els.modalRecommend);
  }

  function bindEvents() {
    const els = ctx.els;
    if (els.modalRecommendClose) {
      els.modalRecommendClose.addEventListener('click', () => ctx.closeModal(els.modalRecommend));
    }
    if (els.btnRecommend) {
      els.btnRecommend.addEventListener('click', open);
    }
  }

  return {
    init,
    bindEvents,
    open
  };
})();
