/* ============================================================
 * 鸣潮可视化排轴器 · 角色悬停提示
 *
 * 从 app-roster.js 拆出：只负责 tooltip 内容 / 定位 / 显示隐藏。
 * ============================================================ */

const AppRosterTooltip = (function () {
  'use strict';

  let tip = null;

  function init(bridge) {
    tip = bridge && bridge.els ? bridge.els.tooltip : null;
  }

  function position(e) {
    if (!tip) return;
    const pad = 14;
    let x = e.clientX + pad;
    let y = e.clientY + pad;
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    if (x + w > window.innerWidth - 8) x = e.clientX - w - pad;
    if (y + h > window.innerHeight - 8) y = e.clientY - h - pad;
    if (x < 8) x = 8;
    if (y < 8) y = 8;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  }

  function show(e, char) {
    if (!tip || !char) return;
    const color = ELEMENT_COLOR[char.element];
    const tags = (char.systemTags && char.systemTags.length) ? char.systemTags : (char.marks || []);
    const tagChips = tags.map(tag => `<span class="tt-chip marks">${esc(tag)}</span>`).join('');

    tip.style.setProperty('--tt-color', color);
    tip.innerHTML = `
      <div class="tt-header">
        <div class="tt-avatar" style="background:${color};border-color:${color}88">
          <img src="${esc(getAvatarPath(char.id))}" loading="lazy" decoding="async" data-img-fallback="hide">
          <span>${esc(char.name[0])}</span>
        </div>
        <div class="tt-head">
          <div class="tt-title">${esc(char.name)}<span class="tt-rarity r${esc(char.rarity)}" title="${esc(char.rarity)} 星"><i class="rarity-star" aria-hidden="true"></i>${esc(char.rarity)}</span></div>
          <div class="tt-sub">
            <span style="color:${elementInkColor(char.element)}">${ELEMENT_LABEL[char.element]}</span>
            <span class="tt-sep">·</span>${esc(WEAPON_LABEL[char.weapon] || char.weapon)}
            <span class="tt-sep">·</span><span class="tt-role">${esc(char.role_label)}</span>
          </div>
        </div>
      </div>
      ${tagChips ? `
        <div class="tt-section">
          <div class="tt-section-title">机制 / 体系</div>
          <div class="tt-chips">${tagChips}</div>
        </div>` : ''}
      ${(char.notes && char.notes.length) ? `
        <div class="tt-section">
          <div class="tt-section-title">备注</div>
          <div class="tt-notes">${char.notes.map((n, i) => `<div class="${i === 0 ? 'is-lead' : ''}">${esc(n)}</div>`).join('')}</div>
        </div>` : ''}
    `;

    tip.classList.add('on');
    position(e);
  }

  function move(e) {
    position(e);
  }

  function hide() {
    if (tip) tip.classList.remove('on');
  }

  return { init, show, move, hide };
})();
