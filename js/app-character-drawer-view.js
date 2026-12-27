/* ============================================================
 * 鸣潮可视化排轴器 · 角色抽屉视图层（1.1.0 C1）
 *
 * 只负责生成抽屉骨架与列表 / 槽位 / 筛选的 HTML；
 * 不持有状态、不绑定事件、不改队伍数据。
 * ============================================================ */

const AppCharacterDrawerView = (function () {
  'use strict';

  const FILTER_ROWS = [
    { key: 'role', label: '定位', options: [['', '全部'], ['main', '主C'], ['sub', '副C'], ['support', '辅助'], ['healer', '治疗']] },
    { key: 'weapon', label: '武器', options: [['', '全部'], ['longblade', '长刃'], ['sword', '迅刀'], ['pistol', '佩枪'], ['gauntlet', '臂铠'], ['instrument', '音感仪']] },
    { key: 'rarity', label: '稀有', options: [['', '全部'], ['5', '★5'], ['4', '★4']] }
  ];

  function t(key, params) {
    return typeof I18n !== 'undefined' ? I18n.t(key, params) : key;
  }

  function team() {
    if (typeof App !== 'undefined' && typeof App.getTeam === 'function') {
      const list = App.getTeam();
      return Array.isArray(list) ? list.slice(0, 3) : [];
    }
    return [];
  }

  function charLabel(id) {
    const char = id ? getChar(id) : null;
    return char ? char.name : id;
  }

  function updateSearchClear(dom, keyword) {
    if (!dom.searchClear) return;
    dom.searchClear.classList.toggle('on', !!String(keyword || '').trim());
  }

  function skeleton() {
    return `
      <div class="cd-backdrop" data-cd-close="1"></div>
      <aside class="cd-drawer" id="character-drawer" role="dialog" aria-modal="true" aria-labelledby="character-drawer-title">
        <header class="cd-header">
          <div class="cd-heading">
            <h2 id="character-drawer-title">${esc(t('编队'))}</h2>
            <div class="cd-team-name" id="cd-team-name"></div>
          </div>
          <button type="button" class="cd-icon-btn" id="cd-close-btn" title="${esc(t('关闭'))}" aria-label="${esc(t('关闭'))}">✕</button>
        </header>
        <section class="cd-team" aria-label="${esc(t('当前队伍'))}">
          <div class="cd-slots" id="cd-slots"></div>
          <div class="cd-context" id="cd-context" hidden></div>
          <div class="cd-team-tools">
            <button type="button" class="cd-tool-btn" id="cd-swap-btn" aria-pressed="false">${esc(t('交换槽位'))}</button>
          </div>
        </section>
        <section class="cd-controls">
          <div class="cd-search">
            <span class="cd-search-icon" aria-hidden="true">⌕</span>
            <input class="cd-search-input" id="cd-search-input" type="search" autocomplete="off" spellcheck="false"
              placeholder="${esc(t('搜索角色名'))}" aria-label="${esc(t('搜索角色名'))}">
            <button type="button" class="cd-search-clear" id="cd-search-clear" title="${esc(t('清除搜索'))}" aria-label="${esc(t('清除搜索'))}">✕</button>
          </div>
          <button type="button" class="cd-filter-toggle" id="cd-filter-toggle" aria-expanded="false" aria-controls="cd-filters">
            <span>${esc(t('筛选'))}</span>
            <span class="cd-filter-count" id="cd-filter-count"></span>
            <span class="cd-filter-caret" aria-hidden="true">▾</span>
          </button>
          <div class="cd-filters collapsed" id="cd-filters"></div>
        </section>
        <div class="cd-list" id="cd-list" role="list"></div>
        <footer class="cd-footer">
          <button type="button" class="btn outline" id="cd-recommend">${esc(t('配队推荐'))}</button>
          <button type="button" class="btn ghost" id="cd-team-list">${esc(t('队伍列表'))}</button>
          <button type="button" class="btn ghost" id="cd-team-manager">${esc(t('队伍编成'))}</button>
          <button type="button" class="btn primary" id="cd-done">${esc(t('完成'))}</button>
        </footer>
      </aside>`;
  }

  function collect(root) {
    const q = selector => root.querySelector(selector);
    return {
      backdrop: q('.cd-backdrop'),
      drawer: q('#character-drawer'),
      title: q('#character-drawer-title'),
      teamName: q('#cd-team-name'),
      close: q('#cd-close-btn'),
      slots: q('#cd-slots'),
      context: q('#cd-context'),
      swap: q('#cd-swap-btn'),
      search: q('#cd-search-input'),
      searchClear: q('#cd-search-clear'),
      filterToggle: q('#cd-filter-toggle'),
      filterCount: q('#cd-filter-count'),
      filters: q('#cd-filters'),
      list: q('#cd-list'),
      recommend: q('#cd-recommend'),
      teamList: q('#cd-team-list'),
      teamManager: q('#cd-team-manager'),
      done: q('#cd-done')
    };
  }

  function renderTeam(dom, state) {
    const list = team();
    dom.slots.innerHTML = '';
    for (let i = 0; i < 3; i += 1) {
      const id = list[i] || '';
      const char = id ? getChar(id) : null;
      const slot = document.createElement('button');
      slot.type = 'button';
      slot.className = 'cd-slot';
      slot.dataset.cdSlot = String(i);
      slot.dataset.charId = id;
      if (id) {
        slot.classList.add('filled');
        const color = char ? (ELEMENT_COLOR[char.element] || 'var(--accent)') : 'var(--ink-mute)';
        slot.style.borderColor = color + '66';
        slot.title = t('点击更换 {slot} 号位角色', { slot: i + 1 });
        slot.innerHTML = `<b class="cd-slot-key">${i + 1}</b>` + (char
          ? `<img class="cd-slot-avatar" src="${esc(getAvatarPath(id))}" alt="" loading="lazy" decoding="async" data-img-fallback="hide">
             <span class="cd-slot-name">${esc(char.name)}</span>`
          : `<span class="cd-slot-name">${esc(id)}</span>`);
      } else {
        slot.classList.add('empty');
        slot.title = t('点击为空槽选人');
        slot.innerHTML = `<b class="cd-slot-key">${i + 1}</b><span class="cd-slot-plus">＋</span><span class="cd-slot-name">${esc(t('空槽'))}</span>`;
      }
      if (!state.swapMode && state.targetSlot === i) slot.classList.add('is-target');
      if (state.swapMode && state.swapFrom === i) slot.classList.add('is-swap-from');
      slot.setAttribute('aria-pressed', String(
        (!state.swapMode && state.targetSlot === i) || (state.swapMode && state.swapFrom === i)
      ));
      dom.slots.appendChild(slot);
    }
  }

  function renderContext(dom, state) {
    const box = dom.context;
    if (!box) return;
    let html = '';
    if (state.swapMode) {
      const text = state.swapFrom < 0
        ? t('交换槽位：先点一个已选角色的槽位')
        : t('已选 {slot} 号位，再点另一槽位交换', { slot: state.swapFrom + 1 });
      html = `<span class="cd-context-text">${esc(text)}</span>
        <button type="button" class="cd-link-btn cd-cancel-swap">${esc(t('取消交换'))}</button>`;
    } else if (state.targetSlot >= 0) {
      const id = team()[state.targetSlot] || '';
      if (state.replacing && id) {
        html = `<span class="cd-context-text">${esc(t('正在更换 {slot} 号位：{name}', { slot: state.targetSlot + 1, name: charLabel(id) }))}</span>
          <button type="button" class="cd-link-btn cd-cancel-target">${esc(t('取消更换'))}</button>
          <button type="button" class="cd-link-btn danger cd-remove-slot">${esc(t('移出该角色'))}</button>`;
      } else {
        html = `<span class="cd-context-text">${esc(t('为 {slot} 号位选择角色', { slot: state.targetSlot + 1 }))}</span>
          <button type="button" class="cd-link-btn cd-cancel-target">${esc(t('取消选人'))}</button>`;
      }
    }
    box.hidden = !html;
    box.innerHTML = html;
    dom.swap.disabled = team().filter(Boolean).length < 2;
    dom.swap.classList.toggle('on', state.swapMode);
    dom.swap.setAttribute('aria-pressed', String(state.swapMode));
  }

  function renderFilters(dom, state) {
    const count = typeof CharacterDrawerModel !== 'undefined'
      ? CharacterDrawerModel.activeFilterCount(state.filters)
      : 0;
    dom.filterCount.textContent = count ? String(count) : '';
    dom.filterCount.classList.toggle('on', count > 0);
    dom.filterToggle.classList.toggle('on', state.filtersOpen);
    dom.filterToggle.setAttribute('aria-expanded', String(state.filtersOpen));
    dom.filters.classList.toggle('collapsed', !state.filtersOpen);

    const rows = FILTER_ROWS.map(row => {
      const buttons = row.options.map(([value, label]) => {
        const on = state.filters[row.key] === value;
        return `<button type="button" class="cd-filter-btn${on ? ' active' : ''}" data-cd-filter="${row.key}"
          data-cd-value="${esc(value)}" aria-pressed="${on}">${esc(t(label))}</button>`;
      }).join('');
      return `<div class="cd-filter-row"><span class="cd-filter-label">${esc(t(row.label))}</span>${buttons}</div>`;
    }).join('');
    const clear = count
      ? `<button type="button" class="cd-clear-filters" data-cd-action="clear-filters">${esc(t('清除筛选'))}</button>`
      : '';
    dom.filters.innerHTML = rows + clear;
  }

  function resultEmpty(dom, state) {
    const box = document.createElement('div');
    box.className = 'cd-empty';
    const keyword = state.keyword.trim();
    const text = keyword
      ? t('没有找到「{name}」', { name: keyword })
      : t('没有符合筛选条件的角色');
    const line = document.createElement('div');
    line.className = 'cd-empty-text';
    line.textContent = text;
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'cd-link-btn';
    clear.dataset.cdAction = keyword ? 'clear-search' : 'clear-filters';
    clear.textContent = keyword ? t('清除搜索') : t('清除筛选');
    box.appendChild(line);
    box.appendChild(clear);
    dom.list.appendChild(box);
  }

  function renderList(dom, state) {
    const chars = typeof CHARACTERS !== 'undefined' ? CHARACTERS : [];
    const filtered = typeof CharacterDrawerModel !== 'undefined'
      ? CharacterDrawerModel.filterCharacters(chars, { keyword: state.keyword, filters: state.filters })
      : chars.slice();
    const list = team();
    dom.list.innerHTML = '';
    if (!filtered.length) {
      resultEmpty(dom, state);
      return;
    }
    filtered.forEach(char => {
      const slot = typeof CharacterDrawerModel !== 'undefined'
        ? CharacterDrawerModel.inTeamSlot(list, char.id)
        : list.indexOf(char.id);
      const plan = typeof CharacterDrawerModel !== 'undefined'
        ? CharacterDrawerModel.planSelect(list, state.swapMode ? -1 : state.targetSlot, char.id)
        : { ok: false, reason: 'none' };
      let actionText = state.targetSlot >= 0 && state.replacing ? t('更换') : (state.targetSlot >= 0 ? t('选择') : t('加入'));
      let disabled = !plan.ok;
      if (state.swapMode) {
        actionText = t('交换槽位');
        disabled = true;
      } else if (slot >= 0) {
        actionText = state.targetSlot === slot ? t('当前') : t('已在 {slot} 号位', { slot: slot + 1 });
      } else if (!plan.ok && plan.reason === 'full') {
        actionText = t('队伍已满');
      }

      const color = ELEMENT_COLOR[char.element] || 'var(--accent)';
      const element = ELEMENT_LABEL[char.element] || '';
      const weapon = WEAPON_LABEL[char.weapon] || '';
      const role = char.role_label || ROLE_LABEL[char.role] || '';
      const item = document.createElement('div');
      item.className = 'cd-char-item' + (slot >= 0 ? ' in-team' : '');
      item.dataset.charId = char.id;
      item.setAttribute('role', 'listitem');
      item.innerHTML = `
        <button type="button" class="cd-char-main" data-cd-pick="${esc(char.id)}" ${disabled ? 'disabled' : ''}>
          <span class="cd-char-avatar" style="background:${esc(color)}">
            <img data-src="${esc(getAvatarPath(char.id))}" alt="" loading="lazy" decoding="async" data-img-fallback="hide">
            <span>${esc((char.name || '?')[0])}</span>
          </span>
          <span class="cd-char-info">
            <span class="cd-char-name">${esc(char.name)}<span class="cd-rarity r${esc(char.rarity)}">★${esc(char.rarity)}</span></span>
            <span class="cd-char-meta">${esc(t(element))} · ${esc(t(weapon))} · ${esc(t(role))}</span>
          </span>
          <span class="cd-char-state">${esc(actionText)}</span>
        </button>
        <button type="button" class="cd-char-detail" data-cd-detail="${esc(char.id)}"
          title="${esc(t('查看角色详情'))}" aria-label="${esc(t('查看角色详情'))}">ⓘ</button>`;
      dom.list.appendChild(item);
    });
  }

  function render(dom, state, options) {
    const opts = options && typeof options === 'object' ? options : {};
    if (dom.teamName) dom.teamName.textContent = opts.teamName != null ? opts.teamName : '';
    renderTeam(dom, state);
    renderContext(dom, state);
    renderFilters(dom, state);
    renderList(dom, state);
    if (dom.search && dom.search.value !== state.keyword) dom.search.value = state.keyword;
    updateSearchClear(dom, state.keyword);
  }

  return {
    skeleton,
    collect,
    render,
    updateSearchClear
  };
})();
